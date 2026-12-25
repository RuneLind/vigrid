import { afterEach, expect, test } from "bun:test";
import { Trail } from "../src/record/bytes.ts";
import type { Recorder } from "../src/record/recorder.ts";
import { Shelf } from "../src/record/shelf.ts";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
const settle = () => new Promise((ok) => setTimeout(ok, 5));
const who = { seed: 7, size: "normal" as const, players: ["A", "B"] };
/** A match that is being recorded, with `drawing` bytes drawn so far. */
const match = (drawing = 0) => {
  const r = { log: new Trail(), drawing: new Trail(), ended: false, done: false };
  r.log.add(new TextEncoder().encode("log ")); r.drawing.add(new Uint8Array(drawing));
  return { rec: r as unknown as Recorder, end: () => { r.ended = r.done = true; } };
};
/** A server that keeps all it hears. `gone` and `slow`: it does not answer, or not any more. */
const server = () => {
  const s = { gone: false, slow: false, last: [] as { key: string; bytes: number }[] };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const q = new URL(url, "http://x").searchParams, bytes = (init.body as Uint8Array).length, length = Number(q.get("length"));
    if (init.keepalive) s.last.push({ key: q.get("key")!, bytes });
    if (s.gone) throw new Error("nobody there");
    if (s.slow) return new Promise(() => {});
    return Response.json({ has: [Number(q.get("log")) + length, Number(q.get("drawing")) + bytes - length], done: q.has("last") });
  }) as unknown as typeof fetch;
  return s;
};

test("a recording is offered from the end of the match until the server has all of it", async () => {
  const s = server(), seen: boolean[] = [], shelf: Shelf = new Shelf(() => seen.push(!!shelf.offer)), { rec, end } = match();
  shelf.begin(rec, who, true); await settle();
  expect(shelf.offer).toBeUndefined(); // it is still being played
  s.gone = true; end(); shelf.ended();
  expect(shelf.offer?.rec).toBe(rec); // at once, not when the server is given up
  await settle(); expect(shelf.offer?.rec).toBe(rec);
  s.gone = false; shelf.ended(); await settle();
  expect(shelf.offer).toBeUndefined();
  expect([seen.at(-1), seen.includes(true)]).toEqual([false, true]); // and the page was told each time
});

test("without a server it is offered until the next match begins", async () => {
  server();
  const shelf = new Shelf(() => {}), a = match(), b = match();
  shelf.begin(a.rec, who, false); a.end(); shelf.ended(); await settle();
  expect(shelf.offer?.rec).toBe(a.rec);
  shelf.begin(b.rec, who, false);
  expect(shelf.offer).toBeUndefined();
});

test("the server hearing the end of an old match says nothing of the last one", async () => {
  const s = server(), shelf = new Shelf(() => {}), a = match(), b = match();
  shelf.begin(a.rec, who, true); s.gone = true; a.end(); shelf.ended(); await settle();
  shelf.begin(b.rec, who, false); b.end(); shelf.ended();
  s.gone = false; for (const x of shelf["sending"]) await x.flush();
  expect([shelf.offer?.rec === b.rec, shelf["sending"].size]).toEqual([true, 0]);
});

test("a page that closes sends a last request for each match under way, all within 64 KB", async () => {
  const s = server(), shelf = new Shelf(() => {}), a = match(50_000), b = match(50_000), c = match();
  shelf.begin(c.rec, who, true); await settle(); c.end(); shelf.ended(); await settle(); // the server has this one
  s.slow = true;
  shelf.begin(a.rec, who, true); a.end(); shelf.ended();
  shelf.begin(b.rec, who, true); b.end();
  shelf.leave();
  expect(s.last.map((l) => l.bytes)).toEqual([50_004, 9_996]); // the newest first
  expect(new Set(s.last.map((l) => l.key)).size).toBe(2);
});
