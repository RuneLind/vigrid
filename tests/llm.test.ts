import { afterAll, describe, expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";
import { buildBrief } from "../src/llm/brief.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { parsePlace, sectorCenter, sectorOf } from "../src/llm/places.ts";
import { parseReply } from "../src/llm/schema.ts";
import { Sim } from "../src/sim/sim.ts";
import { apiProvider } from "../server/providers.ts";

const duel = () => new Sim(7, [{ name: "A" }, { name: "B" }]);

describe("places", () => {
  test("sectors, spots, ids and coordinates", () => {
    const s = duel();
    expect(sectorOf(0, 0)).toBe("A1"); expect(sectorOf(2047, 2047)).toBe("P16");
    for (const n of ["A1", "f7", "P16"]) { const c = sectorCenter(n)!; expect(sectorOf(c.x, c.z)).toBe(n.toUpperCase()); }
    expect(sectorCenter("Q3")).toBeNull(); expect(sectorCenter("A17")).toBeNull();
    expect(parsePlace(s, 0, "m3")).toEqual({ x: s.map.spots[2]!.x, z: s.map.spots[2]!.z });
    expect(parsePlace(s, 0, "840, 1200")).toEqual({ x: 840, z: 1200 });
    expect(parsePlace(s, 0, "nowhere")).toBeNull();
    expect(parsePlace(s, 0, `#${s.commander(0)!.id}`)).not.toBeNull();
    expect(parsePlace(s, 0, `#${s.commander(1)!.id}`)).toBeNull(); // hidden in the fog
  });
});

describe("report", () => {
  test("never mentions an enemy the side cannot see", () => {
    const s = duel(), c = new LlmCommander(s, 0), foe = s.commander(1)!;
    s.spawn("jotun", 1, foe.x + 40, foe.z, 1);
    for (let i = 0; i < 8; i++) s.step();
    const r = c.report();
    expect(r).toContain("ENEMY UNITS IN SIGHT none");
    expect(r).toContain("KNOWN ENEMY STRUCTURES none");
    expect(r).not.toContain("jotun"); expect(r).not.toContain(`#${foe.id}`);
    // an enemy extractor out of sight must not show through the list of free spots either
    const spot = s.map.spots.find((p) => Math.hypot(p.x - foe.x, p.z - foe.z) < 200)!;
    s.issue(1, { c: "order", units: [foe.id], order: { t: "build", def: "mex", x: spot.x, z: spot.z } });
    for (let i = 0; i < 300; i++) s.step();
    expect(s.spotOwner(spot.id)).toBe(1);
    expect(s.map.spots.filter((p) => s.spotOwner(p.id) === undefined).length).toBeLessThan(s.map.spots.length);
    expect(c.report()).toContain("ENEMY UNITS IN SIGHT none");
  });

  test("the brief stays the same through a match, so it can be cached", () => {
    const s = duel(), a = buildBrief(s, 0, "rush");
    for (let i = 0; i < 100; i++) s.step();
    expect(buildBrief(s, 0, "rush")).toBe(a);
    expect(a).toContain("rush");
  });
});

describe("orders", () => {
  test("a full turn: build, produce, squads, attack, and complaints about bad orders", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, near = (x: number, z: number) => s.findPlacement("solar", x, z)!;
    const f = s.spawn("land_factory", 0, ...(Object.values(s.findPlacement("land_factory", b.x + 90, b.z)!) as [number, number]), 1);
    const tanks = Array.from({ length: 4 }, (_, i) => s.spawn("tank", 0, near(b.x, b.z).x + i * 18, near(b.x, b.z).z, 1));
    s.step();
    const ok = c.execute({
      plan: "test", orders: [
        { do: "build", who: "idle", what: "Solar", where: "home", count: 2 },
        { do: "build", who: `#${b.id}`, what: "mex", where: "m1" },
        { do: "produce", who: `#${f.id}`, what: "engineers", count: 2 },
        { do: "repeat", who: `#${f.id}`, what: "on" },
        { do: "squad", who: "reserve", what: "Alpha", count: 3 },
        { do: "attack", who: "alpha", where: "H8" },
        { do: "attack", who: "ghosts", where: "H8" },
        { do: "build", who: `#${b.id}`, what: "death_star", where: "home" },
        { do: "focus", who: "alpha", what: `#${s.commander(1)!.id}` },
      ],
    });
    expect(ok.length).toBe(6);
    expect(b.orders.map((o) => (o.t === "build" ? o.def : o.t))).toEqual(["solar", "solar", "mex"]);
    expect(f.queue).toEqual([{ def: "engineer", n: 2 }]); expect(f.repeat).toBe(true);
    expect(tanks.filter((t) => t.orders[0]?.t === "attackMove").length).toBe(3);
    const r = c.report();
    expect(r).toContain("- alpha: 3 tank"); expect(r).toContain("- reserve: 1 tank");
    const failed = r.split("\n").find((l) => l.startsWith("ORDERS THAT FAILED"))!;
    expect(failed).toContain("ghosts"); expect(failed).toContain("death_star"); expect(failed).toContain("no such enemy in sight");
    expect(c.report()).not.toContain("ORDERS THAT FAILED"); // told once
  });

  test("orders to one squad in the same reply run in sequence, the next reply replaces them", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, t = s.spawn("tank", 0, b.x + 40, b.z + 40, 1);
    const go = (...where: string[]) => c.execute({ plan: "", orders: where.map((w) => ({ do: "attack" as const, who: "army", where: w })) });
    go("H8", "C14");
    expect(t.orders.length).toBe(2);
    go("F7");
    expect(t.orders.length).toBe(1);
  });

  test("replies are read out of loose text, and one bad order does not sink the rest", () => {
    const r = parseReply('Sure:\n```json\n{"plan":"go","say":null,"orders":[{"do":"attack","who":["#4","#5"],"where":"F7"},{"do":"dance"},{"do":"build","who":3,"what":"mex","where":"m1","count":null}]}\n```');
    expect(r.orders).toEqual([{ do: "attack", who: "#4,#5", where: "F7" }, { do: "build", who: "3", what: "mex", where: "m1" }]);
    expect(() => parseReply("I cannot do that")).toThrow();
  });
});

describe("Anthropic API provider", () => {
  const seen: any[] = [];
  const stub = Bun.serve({ port: 0, async fetch(req) {
    const b = await req.json(); seen.push(b);
    return Response.json({ id: "msg_1", type: "message", role: "assistant", model: b.model, stop_reason: "end_turn", stop_sequence: null, content: [{ type: "text", text: '{"plan":"hold","orders":[{"do":"stop","who":"army"}]}' }], usage: { input_tokens: 10, output_tokens: 7 } });
  } });
  afterAll(() => void stub.stop(true));
  test("sends the brief once as system, keeps the conversation append-only and returns typed orders", async () => {
    const p = apiProvider(new Anthropic({ apiKey: "test", baseURL: stub.url.href, maxRetries: 0 })), s = p.open({ model: "claude-opus-5-6", effort: "low", system: "BRIEF" });
    const r = await s.turn("one");
    await s.turn("two");
    expect(r.reply).toEqual({ plan: "hold", orders: [{ do: "stop", who: "army" }] });
    expect(seen[0].system).toBe("BRIEF"); expect(seen[0].output_config.effort).toBe("low"); expect(seen[0].output_config.format.type).toBe("json_schema");
    expect(seen[1].messages.length).toBe(3);
    expect(seen[1].messages[0]).toEqual(seen[0].messages[0]);
    expect(seen[1].messages[2].content).toBe("two");
  });
});
