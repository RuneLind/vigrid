import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { apiProvider, cliProvider, type Session } from "../server/providers.ts";
import { LlmDriver } from "../src/llm/driver.ts";
import { ReplySchema, parseReply, type TurnInfo, type Unread } from "../src/llm/schema.ts";
import { readLog, type Line, type MatchInfo } from "../src/record/log.ts";
import { Recorder } from "../src/record/recorder.ts";
import { Sim } from "../src/sim/sim.ts";

const real = globalThis.fetch, kind = <E extends Line["e"]>(lines: Line[], e: E) => lines.filter((l): l is Extract<Line, { e: E }> => l.e === e);
afterEach(() => { globalThis.fetch = real; });
const PLAYERS: MatchInfo["players"] = ["A", "B"].map((name) => ({ name, who: "script", incomeMul: 1 }));
const read = (r: Recorder) => readLog(new TextDecoder().decode(r.log.from())).lines;

// a stand-in for the claude command that gives the answers in a folder, one after the other. "!text" is an error it reports, and "!!text" one that it knows nothing more of
const dir = mkdtempSync(join(tmpdir(), "idavoll-test-")), was = process.env.PATH;
beforeAll(() => {
  writeFileSync(join(dir, "claude"), `#!${process.execPath}
const fs = require("fs"), d = ${JSON.stringify(dir)};
let buf = "", turns = 0;
process.stdin.on("data", (b) => { buf += b; for (let i; (i = buf.indexOf("\\n")) >= 0; buf = buf.slice(i + 1)) {
  const n = fs.readdirSync(d).filter((f) => f.startsWith("asked")).length;
  fs.writeFileSync(d + "/asked" + n, JSON.parse(buf.slice(0, i)).message.content);
  let text = '{"plan":"","orders":[]}'; try { text = fs.readFileSync(d + "/answer" + n, "utf8"); } catch {}
  if (text.startsWith("!!")) return console.log(JSON.stringify({ type: "result", is_error: true, result: text.slice(2) }));
  console.log(JSON.stringify({ type: "result", is_error: text[0] === "!", result: text.replace(/^!/, ""), total_cost_usd: ++turns / 100, usage: { input_tokens: 2, cache_read_input_tokens: 300, cache_creation_input_tokens: 10, output_tokens: 40 } }));
} });
`);
  chmodSync(join(dir, "claude"), 0o755);
  process.env.PATH = `${dir}:${was}`;
});
afterAll(() => { process.env.PATH = was; rmSync(dir, { recursive: true }); });

/** Plays until so many reports have been answered, with the page and the server joined together. Gives what was sent to the model. */
async function match(answers: string[], record = true, turns = answers.length) {
  for (const f of readdir()) rmSync(join(dir, f));
  answers.forEach((a, i) => writeFileSync(join(dir, `answer${i}`), a));
  const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = record ? new Recorder(sim, { version: "test", seed: 7, wait: false, players: PLAYERS }) : null, sent: string[] = [];
  let session: Session | undefined;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body));
    if (url.endsWith("/open")) { sent.push(b.system); session = cliProvider.open({ model: "claude-haiku-5-5", effort: "low", system: b.system }); return Response.json({ id: "x" }); }
    if (url.endsWith("/close")) return Response.json({});
    sent.push(b.report);
    try { return Response.json(await session!.turn(b.report)); } catch (e) { return Response.json({ error: (e as Error).message, turn: (e as { turn?: unknown }).turn }, { status: 502 }); } // as in server/index.ts
  }) as unknown as typeof fetch;
  const d = new LlmDriver(sim, 0, { model: "claude-haiku-5-5", effort: "low", style: "rush", gap: 1, wait: true }, rec);
  let left = turns;
  while (left > 0 || d["ready"]) {
    const busy = d.busy;
    d.tick();
    if (!busy && d.busy) { while (d.busy) await new Promise((ok) => setTimeout(ok, 1)); left--; }
    sim.step(); rec?.note(); sim.fx.length = 0;
  }
  d.close(); session?.close();
  return { sim, d, rec, sent };
}
const readdir = () => ["answer", "asked"].flatMap((p) => Array.from({ length: 40 }, (_, i) => `${p}${i}`)).filter((f) => { try { readFileSync(join(dir, f)); return true; } catch { return false; } });
const orders = (n: number) => JSON.stringify({ plan: "stand", orders: [{ do: "dance", who: "#1" }, ...Array.from({ length: n }, () => ({ do: "stop", who: "commander" }))] });

describe("a model's side of the log", () => {
  test("answers word for word, also one that cannot be read and one with 30 orders", async () => {
    const answers = [`Sure!\n${orders(29)} and "that" is all\tæøå`, "I would rather\nnot say.", '{"plan": "cut off', orders(1)];
    const { d, rec, sent } = await match(answers), lines = read(rec!);
    expect(kind(lines, "brief").map((l) => l.text)).toEqual([sent[0]!]);
    expect(kind(lines, "report").map((l) => [l.turn, l.text])).toEqual(sent.slice(1).map((t, i) => [i + 1, t]));
    const got = kind(lines, "answer"), failed = kind(lines, "failed");
    expect(got.map((l) => [l.turn, l.text])).toEqual([[1, answers[0]!], [4, answers[3]!]]);
    expect(got.length).toBe(d.turns);
    expect(got[0]).toMatchObject({ inTokens: 312, outTokens: 40, costUsd: 0.01 });
    expect(failed.map((l) => [l.turn, l.why, l.text, l.outTokens])).toEqual([[2, "the reply holds no JSON object", answers[1]!, 40], [3, expect.any(String), answers[2]!, 40]]);
    const [first] = kind(lines, "orders");
    expect(first!.orders.map((o) => o.got)).toEqual(["unreadable", ...Array(24).fill("taken"), ...Array(5).fill("too many")]);
    expect(first!.orders[0]!.order).toEqual({ do: "dance", who: "#1" });
    expect(kind(lines, "command").filter((l) => l.from!.turn === 1).map((l) => l.from!.order)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1)); // the first is the one it could not read
  }, 30_000);

  test("a turn that claude reports as an error has its tokens and its price, as far as they are known", async () => {
    const { rec } = await match([orders(1), "!Overloaded", orders(1), "!!Not logged in"]), lines = read(rec!), [paid, bare] = kind(lines, "failed");
    expect(paid).toEqual({ tick: expect.any(Number), e: "failed", side: 0, turn: 2, why: "Overloaded", inTokens: 312, outTokens: 40, costUsd: 0.01, ms: expect.any(Number) });
    expect(bare).toEqual({ tick: expect.any(Number), e: "failed", side: 0, turn: 4, why: "Not logged in", ms: expect.any(Number) });
    expect(kind(lines, "answer").map((l) => [l.turn, l.costUsd])).toEqual([[1, 0.01], [3, 0.01]]);
  }, 30_000);

  test("each new conversation, with the reason", async () => {
    const { rec } = await match([...Array(3).fill(orders(1)), "no", ...Array(16).fill(orders(1))]);
    expect(kind(read(rec!), "conversation").map((l) => [l.turn, l.why])).toEqual([[5, "the turn before failed"], [19, "the last one had 14 turns"]]);
  }, 30_000);

  test("what the model reads is the same with the recorder as without it", async () => {
    const answers = [orders(3), JSON.stringify({ plan: "", notes: "n", orders: [{ do: "build", who: "#1", what: "castle", where: "m3" }, { do: "build", who: "#1,#99", what: "mex", where: "home" }, { do: "produce", who: "#5", what: "tank" }] }), "no", orders(2), orders(0)];
    const a = await match(answers, true), b = await match(answers, false);
    expect(a.sent.length).toBe(6);
    expect(a.sent).toEqual(b.sent);
    expect(a.sent.join()).toContain('ORDERS THAT FAILED build castle by #1 at m3: no structure called "castle"; produce tank by #5: refused by #5: not your factory');
    expect(a.sent.join()).toContain("ORDERS THAT FAILED your last answer was not usable (the reply holds no JSON object)");
    expect(a.sent.join()).not.toContain("dance"); // that it is not told of an order it wrote wrong is for another day
    expect(a.sim.hash()).toBe(b.sim.hash());
  }, 30_000);

  test("an answer that comes after the end is noted, and not carried out", async () => {
    const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "", seed: 7, wait: false, players: PLAYERS });
    let answer!: () => void;
    globalThis.fetch = (async (url: string) => {
      if (url.endsWith("/open")) return Response.json({ id: "x" });
      await new Promise<void>((ok) => { answer = ok; });
      return Response.json({ reply: { plan: "late", orders: [] }, unread: [], text: "late", ms: 5, inTokens: 1, outTokens: 1, costUsd: null });
    }) as unknown as typeof fetch;
    const d = new LlmDriver(sim, 0, { model: "m", effort: "low", style: "", gap: 1, wait: false }, rec), settle = () => new Promise((ok) => setTimeout(ok, 1));
    while (!answer) { d.tick(); sim.step(); rec.note(); await settle(); }
    sim["hurt"](sim.commander(1)!, 1e9, 0); sim.step(); rec.note();
    rec.end("over");
    expect(rec.done).toBe(false);
    answer(); await settle(); d.tick();
    expect(rec.done).toBe(true);
    expect(d.turns).toBe(1);
    expect(read(rec).slice(-3)).toMatchObject([{ e: "end", how: "over" }, { e: "answer", turn: 1, text: "late" }, { e: "unused", turn: 1 }]);
    d.close();
  });

  for (const [when, stop] of [
    ["is decided", () => {}],
    ["has its last line", (_, rec) => rec.end("over")],
    ["is left", (d, rec) => { rec.close(); d.close(); }],
  ] as [string, (d: LlmDriver, rec: Recorder) => void][]) test(`no report is made when the conversation opens after the match ${when}, and it is closed`, async () => {
    const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "", seed: 7, wait: false, players: PLAYERS }), asked: string[] = [];
    let open!: () => void;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      const what = url.split("/").at(-1)!;
      asked.push(what === "open" ? what : `${what} ${JSON.parse(String(init.body)).id}`);
      if (what === "open") await new Promise<void>((ok) => { open = ok; });
      return Response.json(what === "open" ? { id: "x" } : { reply: { plan: "", orders: [] }, unread: [], text: "", ms: 1, inTokens: 0, outTokens: 0, costUsd: null });
    }) as unknown as typeof fetch;
    const d = new LlmDriver(sim, 0, { model: "m", effort: "low", style: "", gap: 1, wait: false }, rec), settle = () => new Promise((ok) => setTimeout(ok, 1));
    while (!open) { d.tick(); sim.step(); rec.note(); await settle(); }
    if (when !== "is left") { sim["hurt"](sim.commander(1)!, 1e9, 0); sim.step(); rec.note(); }
    stop(d, rec);
    const before = read(rec);
    open(); await settle();
    for (let i = 0; i < 26; i++) { d.tick(); sim.step(); rec.note(); await settle(); }
    rec.end("over"); if (when !== "is left") d.close(); await settle();
    expect(asked).toEqual(["open", "close x"]);
    expect(kind(read(rec), "report")).toEqual([]);
    expect(read(rec).slice(before.length).filter((l) => l.e !== "economy" && l.e !== "end")).toEqual([]);
    expect([d.report, d.busy, rec.done]).toEqual(["", false, true]);
  });

  test("one that comes between the last step and the end is noted too, and one that never comes", () => {
    const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "", seed: 7, wait: false, players: PLAYERS }), info: TurnInfo = { text: "x", ms: 1, inTokens: 1, outTokens: 1, costUsd: 0 };
    rec.report(0, 1, "r"); rec.report(1, 1, "r"); rec.answer(0, 1, info);
    rec.close();
    rec.answer(1, 1, info); // too late for that
    expect(read(rec).slice(-3)).toMatchObject([{ e: "unused", side: 0, turn: 1 }, { e: "end", how: "left" }, { e: "failed", side: 1, turn: 1 }]);
    expect(rec.done).toBe(true);
  });

  test("answers known ahead of their tick are written in the order they come, also those the match never gets to", () => {
    const info: TurnInfo = { text: "x", ms: 1, inTokens: 1, outTokens: 1, costUsd: 0 };
    for (const ended of [false, true]) {
      const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "", seed: 7, wait: false, players: PLAYERS }), step = () => { sim.step(); rec.note(); };
      const mine = (): unknown[][] => read(rec).flatMap((l) => (["answer", "failed", "unused", "end"].includes(l.e) ? [[l.tick, l.e, (l as { side?: number }).side]] : []));
      rec.report(0, 1, "r"); rec.report(1, 1, "r");
      rec.failed(0, 1, "no", {}, 3); rec.answer(1, 1, info, 2);
      step(); expect(mine()).toEqual([]);
      step(); step(); expect(mine()).toEqual([[2, "answer", 1], [3, "failed", 0]]);
      rec.orders(1, 1, [], []);
      rec.report(0, 2, "r"); rec.report(1, 2, "r"); rec.answer(1, 2, info, 9);
      if (ended) { rec.end("limit"); expect(mine().slice(2)).toEqual([[3, "end", undefined], [9, "answer", 1], [9, "unused", 1]]); expect(rec.done).toBe(false); }
      rec.close();
      const none = [3, "failed", 0], late = [[9, "answer", 1], [9, "unused", 1]];
      expect(mine().slice(2)).toEqual([[3, "end", undefined], ...(ended ? [...late, none] : [none, ...late])]);
      expect(rec.done).toBe(true);
    }
  });

  test("a session that the server had closed, and what is said to a model", async () => {
    const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "", seed: 7, wait: false, players: PLAYERS });
    let n = 0;
    globalThis.fetch = (async (url: string) => (url.endsWith("/open") ? Response.json({ id: "x" }) : ++n === 1 ? Response.json({ error: "gone" }, { status: 410 }) : Response.json({ reply: { plan: "", orders: [] }, unread: [], text: "", ms: 1, inTokens: 0, outTokens: 0, costUsd: null }))) as unknown as typeof fetch;
    const d = new LlmDriver(sim, 0, { model: "m", effort: "low", style: "", gap: 0, wait: false }, rec);
    d.hear("give up");
    while (d.turns < 2) { d.tick(); sim.step(); rec.note(); await new Promise((ok) => setTimeout(ok, 1)); }
    d.close();
    const lines = read(rec);
    expect(kind(lines, "brief").length).toBe(1);
    expect(kind(lines, "failed")).toMatchObject([{ turn: 1, why: "gone" }]);
    expect(kind(lines, "conversation")).toMatchObject([{ turn: 2, why: "the server had closed the last one" }]);
    expect(kind(lines, "said")).toMatchObject([{ to: 0, text: "give up" }]);
  });
});

test("unreadable orders keep their place", () => {
  const unread: Unread[] = [];
  expect(parseReply('{"plan":"","orders":[null,{"do":"stop"},{"do":"dance"}]}', unread).orders).toEqual([{ do: "stop" }]);
  expect(unread.map((u) => [u.at, u.order])).toEqual([[0, null], [2, { do: "dance" }]]);
  expect(unread[1]!.why).toContain("do: ");
});

test("orders that are not a list are one unreadable order, and no orders at all are none", () => {
  const read = (orders: unknown) => { const unread: Unread[] = []; return [parseReply(JSON.stringify({ plan: "p", orders }), unread), unread]; }, none = { plan: "p", orders: [] };
  for (const orders of [{ do: "stop" }, "stop all", false]) expect(read(orders)).toEqual([none, [{ at: 0, order: orders, why: "orders is not a list" }]]);
  for (const orders of [undefined, null, []]) expect(read(orders)).toEqual([none, []]);
});

test("with an API key: the text of an answer that cannot be read, and the same words to the model as from the SDK", async () => {
  let text = "", stop_reason = "end_turn";
  const stub = Bun.serve({ port: 0, fetch: () => Response.json({ id: "m", type: "message", role: "assistant", model: "x", stop_reason, stop_sequence: null, content: [{ type: "text", text }], usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 } }) });
  const client = new Anthropic({ apiKey: "test", baseURL: stub.url.href, maxRetries: 0 }), s = apiProvider(client).open({ model: "claude-haiku-5-5", effort: "low", system: "" });
  const turn = () => s.turn("r").then((r) => r, (e) => e as Error & { turn: TurnInfo });
  try {
    text = '{"plan":"cut';
    const e = (await turn()) as Error & { turn: TurnInfo };
    const sdk = await client.messages.parse({ model: "claude-haiku-5-5", max_tokens: 9, messages: [], output_config: { format: zodOutputFormat(ReplySchema) } }).catch(String);
    expect(sdk).toContain("Failed to parse structured output");
    expect(String(e)).toBe(sdk as string);
    expect(e.turn).toMatchObject({ text, inTokens: 15, outTokens: 7, costUsd: null });
    text = orders(0).replace(/"orders.*/, '"orders":[]}'); stop_reason = "max_tokens";
    expect(await turn()).toMatchObject({ message: "no usable answer (max_tokens)", turn: { text } });
    stop_reason = "end_turn";
    expect(await turn()).toMatchObject({ reply: { plan: "stand", orders: [] }, unread: [], text, inTokens: 15 });
  } finally { s.close(); void stub.stop(true); }
});

describe("with an API key, a line at each turn that starts with nothing, and only there", () => {
  /** Of each turn: how many messages the model was sent, and why it began a new conversation. */
  const play = async (turns: ("ok" | "down" | "unreadable")[]) => {
    const sent: number[] = [], sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "", seed: 7, wait: false, players: PLAYERS });
    const stub = Bun.serve({ port: 0, async fetch(req) {
      sent.push(((await req.json()) as { messages: unknown[] }).messages.length);
      const how = turns[sent.length - 1];
      return how === "down" ? Response.json({ type: "error", error: { type: "api_error", message: "down" } }, { status: 500 })
        : Response.json({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", stop_sequence: null, content: [{ type: "text", text: how === "ok" ? '{"plan":"","orders":[]}' : "no" }], usage: { input_tokens: 1, output_tokens: 1 } });
    } });
    const s = apiProvider(new Anthropic({ apiKey: "test", baseURL: stub.url.href, maxRetries: 0 })).open({ model: "claude-haiku-5-5", effort: "low", system: "" });
    try {
      for (let turn = 1; turn <= turns.length; turn++) {
        rec.report(0, turn, "");
        await s.turn("r").then((r) => rec.answer(0, turn, r), (e) => rec.failed(0, turn, String(e), e.turn));
      }
    } finally { s.close(); void stub.stop(true); }
    return { sent, fresh: kind(read(rec), "conversation").map((l) => [l.turn, l.why]) };
  };
  const ok = (n: number) => Array(n).fill("ok"), failed = "the turn before failed", odd = (n: number) => Array.from({ length: n }, (_, i) => 2 * i + 1);

  test("when the first turn of the new one fails", async () => {
    expect(await play([...ok(14), "down", "unreadable", ...ok(2)])).toEqual({ sent: [...odd(14), 1, 1, 1, 3], fresh: [[15, "the last one had 14 turns"], [16, failed], [17, failed]] });
  });
  test("when turns have failed, which the conversation never held", async () => {
    expect(await play(["down", ...ok(3), "unreadable", ...ok(10)])).toEqual({ sent: [1, 1, 3, 5, 7, ...odd(13).slice(3, 12), 1], fresh: [[2, failed], [15, "the last one had 12 turns, and 2 failed"]] });
  });
  test("when none of the first 14 went well", async () => {
    expect(await play([...Array(14).fill("down"), ...ok(2)])).toEqual({ sent: [...Array(15).fill(1), 3], fresh: Array.from({ length: 14 }, (_, i) => [i + 2, failed]) });
  });
});
