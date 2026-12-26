import { afterEach, describe, expect, test } from "bun:test";
import { GAPS, modelName } from "../src/llm/choices.ts";
import { LlmDriver } from "../src/llm/driver.ts";
import { SIZES } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";
import { MODELS } from "../server/providers.ts";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

/** Plays `ticks` ticks against a model that needs `think` ticks. Gives the ticks at which a report went out. */
async function play({ gap, wait = false }: { gap: number; wait?: boolean }, ticks: number, think: number): Promise<number[]> {
  const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), sent: number[] = [];
  let answer: (() => void) | null = null;
  globalThis.fetch = (async (url: string) => {
    if (url.endsWith("/open")) return Response.json({ id: "x" });
    if (url.endsWith("/close")) return Response.json({ ok: true });
    sent.push(sim.tick);
    await new Promise<void>((ok) => { answer = ok; });
    return Response.json({ reply: { plan: "", orders: [] }, ms: 1, costUsd: null });
  }) as unknown as typeof fetch;
  const d = new LlmDriver(sim, 0, { model: "m", effort: "low", style: "", gap, wait });
  const settle = () => new Promise((ok) => setImmediate(ok)); // no timer: thousands of those take seconds, and far more on a busy machine
  for (let thought = 0; sim.tick < ticks; ) {
    if (d.busy && ++thought > think) { answer!(); thought = 0; await settle(); }
    if (wait && d.busy) continue; // as in main.ts: the clock stands still
    d.tick(); sim.step(); await settle();
  }
  d.close();
  return sent;
}
/** Ticks from one report to the next. Not from the first: opening the conversation makes it look a tick late. */
const steps = (at: number[]) => at.slice(2).map((t, i) => t - at[i + 1]!);

test("a report shows what the last orders did, also with no pause", async () => {
  const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), b = sim.commander(0)!, at = sim.findPlacement("land_factory", b.x + 90, b.z)!, reports: string[] = [];
  const f = sim.spawn("land_factory", 0, at.x, at.z, 1);
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url.endsWith("/open")) return Response.json({ id: "x" });
    if (url.endsWith("/turn")) reports.push(JSON.parse(String(init.body)).report);
    return Response.json({ reply: { plan: "", orders: reports.length === 1 ? [{ do: "produce", who: `#${f.id}`, what: "tank", count: 2 }] : [] }, ms: 1, costUsd: null });
  }) as unknown as typeof fetch;
  const d = new LlmDriver(sim, 0, { model: "m", effort: "low", style: "", gap: 0, wait: false });
  while (reports.length < 2 && sim.tick < 50) { d.tick(); sim.step(); await new Promise((ok) => setTimeout(ok, 1)); }
  d.close();
  const line = (i: number) => reports[i]!.split("\n").find((l) => l.includes(`#${f.id} land_factory`)) ?? "no such line";
  expect(line(0)).toContain("EMPTY");
  expect(line(1)).toContain("making tank");
});

describe("the pause between reports", () => {
  test("with no pause the next report goes out once the model has answered, and never before", async () => {
    const s = steps(await play({ gap: 0 }, 200, 12));
    expect(s.length).toBeGreaterThan(10);
    for (const n of s) { expect(n).toBeGreaterThanOrEqual(12); expect(n).toBeLessThanOrEqual(14); }
  });
  test("a pause counts from the last report, not from the answer", async () => {
    expect(new Set(steps(await play({ gap: 5 }, 300, 12)))).toEqual(new Set([50]));
  });
  test("with the clock stopped the match still moves a second between reports", async () => {
    expect(new Set(steps(await play({ gap: 0, wait: true }, 100, 3)))).toEqual(new Set([10]));
    expect(new Set(steps(await play({ gap: 3, wait: true }, 200, 3)))).toEqual(new Set([30]));
  });
  test("a match with no pause is not cut short after 500 turns", async () => {
    expect((await play({ gap: 0 }, 1150, 0)).length).toBeGreaterThan(550);
  }, 60_000);
  test("with no pause a failing model is still left alone for longer after each failure", async () => {
    const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), sent: number[] = [];
    globalThis.fetch = (async (url: string) => {
      if (url.endsWith("/open")) return Response.json({ id: "x" });
      if (url.endsWith("/turn")) sent.push(sim.tick);
      return Response.json({ error: "down" }, { status: 502 });
    }) as unknown as typeof fetch;
    const d = new LlmDriver(sim, 0, { model: "m", effort: "low", style: "", gap: 0, wait: false });
    while (sent.length < 4 && sim.tick < 300) { d.tick(); sim.step(); await new Promise((ok) => setTimeout(ok, 1)); }
    d.close();
    const waits = sent.slice(1).map((t, i) => t - sent[i]!);
    expect(waits.length).toBe(3);
    waits.forEach((n, i) => { expect(n).toBeGreaterThanOrEqual(20 * (i + 1)); expect(n).toBeLessThanOrEqual(20 * (i + 1) + 5); });
  });
});

test("the menu names every model and offers no pause", () => {
  expect(MODELS.map(modelName)).toEqual(["Opus 5.6", "Sonnet 5.6", "Haiku 5.5", "Fable 5.2", "Opus 5.5", "Opus 5"]);
  expect(GAPS.map(([v]) => Number(v))).toEqual([0, 3, 5, 10, 20]);
});

test("a model is asked until it has had the turns that a map of its size has, and not once more", async () => {
  for (const size of Object.values(SIZES)) {
    const sim = new Sim(7, [{ name: "A" }, { name: "B" }], size.name), d = new LlmDriver(sim, 0, { model: "m", effort: "low", style: "", gap: 0, wait: false }); let asked = 0;
    globalThis.fetch = (async (url: string) => { if (url.endsWith("/turn")) asked++; return Response.json(url.endsWith("/open") ? { id: "x" } : { reply: { plan: "", orders: [] }, ms: 1, costUsd: null }); }) as unknown as typeof fetch;
    d.turns = size.turns - 2; expect([size.name, d.status]).toEqual([size.name, "next report in 1 s"]);
    for (let i = 0; i < 40; i++) { d.tick(); sim.step(); await new Promise((ok) => setImmediate(ok)); }
    expect([size.name, asked, d.turns, d.status]).toEqual([size.name, 2, size.turns, "turn limit reached"]);
    d.close();
  }
});
