import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { play } from "../scripts/check-recording.ts";
import { Recordings } from "../server/recordings.ts";
import { Trail } from "../src/record/bytes.ts";
import { Folder, ToFolder } from "../src/record/folder.ts";
import type { Recorder } from "../src/record/recorder.ts";
import { Sender } from "../src/record/sender.ts";
import { Shelf } from "../src/record/shelf.ts";

const under = mkdtempSync(join(tmpdir(), "idavoll-test-")), real = globalThis.fetch;
afterAll(() => rmSync(under, { recursive: true }));
afterEach(() => { globalThis.fetch = real; });
let n = 0;
/** A folder for one test. */
const place = () => join(under, String(n++));
const only = (dir: string) => join(dir, readdirSync(dir)[0]!);
const bytes = (s: string) => new TextEncoder().encode(s);
/** A recording that grows by hand. */
const growing = () => { const r = { log: new Trail(), drawing: new Trail(), done: false }; return { r, rec: r as unknown as Recorder, add: (l: string, d = "") => { r.log.add(bytes(l)); r.drawing.add(bytes(d)); } }; };
const settle = () => new Promise((ok) => setTimeout(ok, 5));
const kept = (dir: string, part: string) => gunzipSync(readFileSync(join(only(dir), `${part}.gz`))).toString();
/** What the server does with a call from the page. */
const serve = (to: Recordings, url: string, init: RequestInit) => to.add(new URL(url, "http://x").searchParams, init.body as Uint8Array);

test("a trail gives any part of what was added to it", () => {
  const t = new Trail(), all = new Uint8Array(200_000).map((_, i) => (i * 7) % 251);
  for (let i = 0; i < all.length; ) { const k = Math.min(all.length - i, (i % 5) * 9000 + 1); t.add(all.subarray(i, i + k)); i += k; }
  expect(t.size).toBe(all.length);
  for (const [at, most] of [[0, Infinity], [65535, 2], [65536, 70_000], [199_999, 5], [200_000, 5], [3, 0]] as const) expect(t.from(at, most)).toEqual(all.slice(at, Math.min(all.length, at + most)));
});

test("a match of a script is in its folder while it is played, and gzipped at the end", () => {
  const dir = place(), { r, rec, add } = growing(), disk = new ToFolder(rec, Folder.make(7, ["claude-opus-5-6", "hard"], dir, new Date(2026, 11, 5, 9, 8, 7)));
  expect(readdirSync(dir)).toEqual(["2026-12-05_09-08-07_map7_opus-5-6_vs_hard"]);
  add("one\n", "ab"); disk.save(); add("two\n", "cd"); disk.save(); disk.save();
  expect([readFileSync(join(only(dir), "log.jsonl"), "utf8"), readFileSync(join(only(dir), "drawing.bin"), "utf8")]).toEqual(["one\ntwo\n", "abcd"]);
  add("three\n"); r.done = true; disk.save();
  expect(readdirSync(only(dir)).sort()).toEqual(["drawing.bin.gz", "log.jsonl.gz"]);
  expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin")]).toEqual(["one\ntwo\nthree\n", "abcd"]);
});

describe("the server", () => {
  const A = "a".repeat(32), B = "b".repeat(32);
  const q = (key: string, log: unknown, drawing: unknown, length: unknown, last = "", { seed = 7 as unknown, players = ["A", "B"] } = {}) => new URLSearchParams([...Object.entries({ key, seed, log, drawing, length, last }).map(([k, v]) => [k, String(v)]), ...players.map((p) => ["player", p])]);

  test("no name can lead out of its folder", () => {
    const dir = place(), to = new Recordings(dir), start = (n: number, players: string[]) => expect(to.add(q(String(n).repeat(32), 0, 0, 1, "", { players }), bytes("x")).status).toBe(200);
    start(1, ["../../../etc/passwd", "/tmp/x\0y"]); start(2, ["..", ""]); start(3, ["a".repeat(100), "æ/å\\"]); start(4, ["..", ""]);
    const made = readdirSync(dir).map((f) => f.replace(/^[\d-]+_[\d-]+_/, "")).sort();
    expect(made).toEqual(["map7_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa_vs_nobody", "map7_etc-passwd_vs_tmp-x-y", "map7_nobody_vs_nobody", "map7_nobody_vs_nobody_2"].sort());
    for (const o of [{ seed: "../x" }, { seed: 1.5 }, { players: ["a", "b".repeat(101)] }, { players: ["a"] }, { players: ["a", "b", "c"] }]) expect(to.add(q(A, 0, 0, 0, "", o), bytes("")).status).toBe(400);
    for (const key of ["../..", "", "/etc/passwd", readdirSync(dir)[0]!, "A".repeat(32), `${A}\n`, `${A}/..`]) expect(to.add(q(key, 0, 0, 1), bytes("x")).status).toBe(400);
    for (const [l, d, n] of [[-1, 0, 0], [0, 1.5, 0], [0, 0, "x"], ["", 0, 0]]) expect(to.add(q(A, l, d, n), bytes("x")).status).toBe(400);
    expect(readdirSync(dir).length).toBe(4);
  });

  test("a folder says the size of a map that is not a normal one. A page that sends none is an old one, and its map is normal", () => {
    const dir = place(), to = new Recordings(dir), send = (key: string, more: [string, string][]) => { const p = q(key, 0, 0, 1); for (const m of more) p.append(...m); return to.add(p, bytes("x")).status; };
    expect([send("1".repeat(32), []), send("2".repeat(32), [["size", "normal"]]), send("3".repeat(32), [["size", "large"]])]).toEqual([200, 200, 200]);
    for (const bad of ["no such size", "", "Large", "constructor", "__proto__", "../large"]) expect([bad, send(A, [["size", bad]])]).toEqual([bad, 400]);
    expect(readdirSync(dir).map((f) => f.replace(/^[\d-]+_[\d-]+_/, "")).sort()).toEqual(["map7-large_a_vs_b", "map7_a_vs_b", "map7_a_vs_b_2"]);
  });

  test("a piece that comes twice is written once, and one that is missing is noticed", async () => {
    const dir = place(), to = new Recordings(dir), add = async (...a: [log: number, drawing: number, length: number, body: string, last?: string]) => { const r = to.add(q(A, a[0], a[1], a[2], a[4]), bytes(a[3])); return [r.status, await r.json()]; };
    expect(await add(9, 9, 1, "j")).toEqual([409, { has: [0, 0], done: false }]); // nothing is known of this one
    expect(existsSync(dir)).toBe(false);
    for (let i = 0; i < 2; i++) expect(await add(0, 0, 3, "abcXY")).toEqual([200, { has: [3, 2], done: false }]);
    expect(await add(0, 1, 5, "abcdeYZ")).toEqual([200, { has: [5, 3], done: false }]); // begins with what is there
    expect(await add(9, 3, 1, "j")).toEqual([409, { has: [5, 3], done: false }]);
    expect((await add(5, 3, 9, "f"))[0]).toBe(400);
    for (let i = 0; i < 2; i++) expect(await add(5, 3, 0, "", "1")).toEqual([200, { has: [5, 3], done: true }]);
    expect(await add(5, 3, 1, "f")).toEqual([200, { has: [5, 3], done: true }]); // it has ended
    expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin"), readdirSync(dir).length]).toEqual(["abcde", "XYZ", 1]);
  });

  test("a last request with nothing in it makes no folder, and finishes a match that is known", async () => {
    const dir = place(), to = new Recordings(dir), empty = (key: string, at: number) => to.add(q(key, at, 0, 0, "1"), bytes("")), r = empty(A, 0);
    expect([r.status, await r.json(), existsSync(dir)]).toEqual([409, { has: [0, 0], done: false }, false]);
    for (const [key, at] of [[A, 3], [B, 0]] as const) { // the page of B never got its answer
      to.add(q(key, 0, 0, 3), bytes("abc"));
      expect(await empty(key, at).json()).toEqual({ has: [3, 0], done: true });
    }
    expect(readdirSync(dir).map((f) => readdirSync(join(dir, f)).sort())).toEqual(Array(2).fill([".key", "drawing.bin.gz", "log.jsonl.gz"]));
  });

  test("a folder without a key does not hide the ones before it", () => {
    const dir = place(), made = Folder.make(7, ["a", "b"], dir, new Date(2026, 0, 1), A);
    Folder.make(7, ["a", "b"], dir, new Date(2026, 0, 2)); // from the script
    writeFileSync(join(dir, "2026-notes.txt"), "");
    expect(Folder.find(A, dir)?.path).toBe(made.path);
    expect(Folder.find(B, dir)).toBeUndefined();
  });

  test("a folder that was deleted is made again by the next request that begins at the start", async () => {
    const dir = place(), to = new Recordings(dir);
    to.add(q(A, 0, 0, 3), bytes("abc")); rmSync(only(dir), { recursive: true });
    expect(await to.add(q(A, 3, 0, 1), bytes("d")).json()).toEqual({ has: [0, 0], done: false });
    expect(existsSync(dir) && readdirSync(dir)).toEqual([]);
    to.add(q(A, 0, 0, 3), bytes("abc")); rmSync(only(dir), { recursive: true });
    expect(await to.add(q(A, 0, 0, 4), bytes("abcd")).json()).toEqual({ has: [4, 0], done: false });
    expect(existsSync(join(only(dir), ".key"))).toBe(true);
  });

  test("two matches never get into each other's folder", () => {
    const dir = place();
    for (const [key, text] of [[A, "aa"], [B, "bb"]] as const) new Recordings(dir).add(q(key, 0, 0, 2), bytes(text));
    for (const [key, text] of [[A, "AA"], [B, "BB"]] as const) new Recordings(dir).add(q(key, 2, 0, 2, "1"), bytes(text));
    expect(readdirSync(dir).map((f) => gunzipSync(readFileSync(join(dir, f, "log.jsonl.gz"))).toString()).sort()).toEqual(["aaAA", "bbBB"]);
  });

  test("a server that stopped while it gzipped finishes that first", async () => {
    const dir = place();
    new Recordings(dir).add(q(A, 0, 0, 3), bytes("abcXY"));
    writeFileSync(join(only(dir), "log.jsonl.gz"), gzipSync("abc")); rmSync(join(only(dir), "log.jsonl"));
    expect(await new Recordings(dir).add(q(A, 0, 0, 3, "1"), bytes("abcXY")).json()).toEqual({ has: [3, 2], done: true });
    expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin"), readdirSync(only(dir)).length]).toEqual(["abc", "XY", 3]);
  });

  test("a folder that could not be made whole is not left behind", () => {
    const dir = place(), bad = Symbol("cannot be written") as unknown as string;
    expect(() => Folder.make(7, ["a", "b"], dir, new Date(), bad)).toThrow();
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a match may take 50 MB, and what came before that is kept", () => {
    const dir = place(), to = new Recordings(dir, 10);
    expect(to.add(q(A, 0, 0, 6), bytes("abcdefXYZ")).status).toBe(200);
    expect(to.add(q(A, 6, 3, 2), bytes("gh")).status).toBe(413);
    expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin")]).toEqual(["abcdef", "XYZ"]);
    expect(new Recordings(dir)["most"]).toBe(50 * 1024 * 1024);
  });
});

describe("the page", () => {
  test("sends all in order, although an answer was lost, and ends it", async () => {
    const dir = place(), to = new Recordings(dir), { r, rec, add } = growing(), long = "x".repeat(2_500_000);
    let calls = 0;
    globalThis.fetch = (async (url: string, init: RequestInit) => { const res = serve(to, url, init); if (++calls === 2) throw new Error("the answer was lost"); return res; }) as unknown as typeof fetch;
    let settled = 0;
    const s = new Sender(rec, { seed: 7, size: "normal", players: ["A", "B"] }, () => settled++);
    await settle(); // nothing to send yet
    add(long, "123"); await s.flush(); // fails on the way
    expect(s.state).toBe("sending");
    add("end", "456"); await s.flush();
    expect(existsSync(join(only(dir), "log.jsonl"))).toBe(true);
    r.done = true; await s.flush(); await s.flush();
    expect([s.state, settled]).toEqual(["kept", 1]);
    expect([kept(dir, "log.jsonl") === `${long}end`, kept(dir, "drawing.bin")]).toEqual([true, "123456"]);
  });

  test("says that a piece is the last one only when it is, also with more than one waiting when the match ends", async () => {
    const dir = place(), to = new Recordings(dir), { r, rec, add } = growing(), last: boolean[] = [], long = "x".repeat(1_500_000);
    globalThis.fetch = (async (url: string, init: RequestInit) => { last.push(url.includes("last=1")); return serve(to, url, init); }) as unknown as typeof fetch;
    add(long, long); r.done = true;
    const s = new Sender(rec, { seed: 7, size: "normal", players: ["A", "B"] });
    await settle(); await s.flush();
    expect([s.state, last]).toEqual(["kept", [false, false, true]]);
    expect([kept(dir, "log.jsonl") === long, kept(dir, "drawing.bin") === long]).toEqual([true, true]);
  });

  test("gives up on a server that has more than there is", async () => {
    const dir = place(), to = new Recordings(dir), { r, rec, add } = growing();
    globalThis.fetch = (async (url: string, init: RequestInit) => serve(to, url, init)) as unknown as typeof fetch;
    add("one ", "ab"); const s = new Sender(rec, { seed: 7, size: "normal", players: ["A", "B"] });
    await settle(); appendFileSync(join(only(dir), "log.jsonl"), "somebody wrote this");
    add("two ", "cd"); await s.flush(); r.done = true; await s.flush();
    expect(s.state).toBe("refused"); // or it would wait for good
  });

  test("gives up on a server that refuses at once, and in the end on one that is gone or gets no further", async () => {
    let calls = 0, settled = 0;
    const some = () => { const g = growing(); g.add("x"); return g.rec; };
    globalThis.fetch = (async () => { calls++; return new Response("", { status: 413 }); }) as unknown as typeof fetch;
    const a = new Sender(some(), { seed: 1, size: "normal", players: [] }, () => settled++);
    await settle(); await a.flush();
    expect([a.state, calls, settled]).toEqual(["refused", 1, 1]);
    const no = (status: number) => () => Response.json({ has: [0, 0], done: false }, { status });
    for (const answer of [() => { throw new Error("gone"); }, no(409), no(502), no(200), () => new Response("<html>")]) {
      calls = 0;
      globalThis.fetch = (async () => { calls++; return answer(); }) as unknown as typeof fetch;
      const b = new Sender(some(), { seed: 1, size: "normal", players: [] });
      await settle();
      for (let i = 0; i < 130; i++) { expect(b.state).toBe(i < 119 ? "sending" : "refused"); await b.flush(); }
      expect(calls).toBe(120); // ten minutes, one every 5 s
    }
  });

  test("a failure now and then is no reason to give up", async () => {
    const to = new Recordings(place()), { rec, add } = growing();
    let calls = 0;
    globalThis.fetch = (async (url: string, init: RequestInit) => { if (++calls % 2) throw new Error("busy"); return serve(to, url, init); }) as unknown as typeof fetch;
    const s = new Sender(rec, { seed: 1, size: "normal", players: ["A", "B"] });
    await settle();
    for (let i = 0; i < 300; i++) { add("x"); await s.flush(); } // 150 failures, each after a success
    expect([s.state, calls > 290]).toEqual(["sending", true]);
    s.leave();
  });

  test("a page that closes sends one last request, of no more than 64 KB", async () => {
    const dir = place(), to = new Recordings(dir), { rec, add } = growing(), last: RequestInit[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => { if (init.keepalive) last.push(init); return serve(to, url, init); }) as unknown as typeof fetch;
    const s = new Sender(rec, { seed: 7, size: "normal", players: ["A", "B"] });
    await settle(); add("a", "b"); await s.flush();
    add("log", "d".repeat(100_000)); s.leave(); s.leave(); await settle();
    expect(last.map((i) => (i.body as Uint8Array).length)).toEqual([60_000]);
    expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin").length]).toEqual(["alog", 59_998]);
  });
});

describe("whatever goes wrong, the server ends up with all of it, once", () => {
  /** A page and its server, which can be `down` or start `anew`. `lose` says which answers never arrive. */
  const pair = async (lose: (url: string, call: number) => boolean = () => false) => {
    const dir = place(), g = growing(), w = { dir, ...g, calls: 0, down: false, to: new Recordings(dir), anew: () => { w.to = new Recordings(dir); }, s: undefined as unknown as Sender };
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      w.calls++;
      if (w.down) throw new Error("nobody there");
      const call = w.calls;
      let res: Response;
      try { res = serve(w.to, url, init); } catch { res = new Response("", { status: 502 }); }
      if (lose(url, call)) throw new Error("the answer was lost");
      return res;
    }) as unknown as typeof fetch;
    w.s = new Sender(g.rec, { seed: 7, size: "normal", players: ["A", "B"] });
    await settle();
    return w;
  };
  const part = (dir: string, p: string) => { try { return kept(dir, p); } catch { return "not gzipped"; } };
  const whole = ({ dir, s }: { dir: string; s: Sender }) => [s.state, existsSync(dir) ? readdirSync(dir).length : 0, part(dir, "log.jsonl"), part(dir, "drawing.bin")];

  test("a server that starts anew goes on in the same folder", async () => {
    const w = await pair();
    w.add("one ", "ab"); await w.s.flush(); w.anew();
    w.add("two ", "cd"); await w.s.flush(); await w.s.flush(); w.anew();
    w.r.done = true; for (let i = 0; i < 3; i++) await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, "one two ", "abcd"]);
  });

  test("a server that starts anew after an answer was lost writes nothing twice", async () => {
    const w = await pair((url) => url.includes("log=4&"));
    w.add("one ", "ab"); await w.s.flush(); w.add("two ", "cd"); await w.s.flush(); w.anew();
    w.add("three ", "ef"); w.r.done = true;
    globalThis.fetch = (async (url: string, init: RequestInit) => serve(w.to, url, init)) as unknown as typeof fetch;
    for (let i = 0; i < 3; i++) await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, "one two three ", "abcdef"]);
  });

  test("a server that is gone for a minute is waited for", async () => {
    const w = await pair();
    w.add("one ", "ab"); await w.s.flush(); w.down = true; w.add("two ", "cd");
    for (let i = 0; i < 12; i++) await w.s.flush();
    w.down = false; w.anew(); w.r.done = true; for (let i = 0; i < 3; i++) await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, "one two ", "abcd"]);
  });

  test("a folder that somebody deleted is written again from the start", async () => {
    const w = await pair();
    w.add("one ", "ab"); await w.s.flush(); rmSync(w.dir, { recursive: true });
    w.add("two ", "cd"); w.r.done = true; for (let i = 0; i < 4; i++) await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, "one two ", "abcd"]);
  });

  const PARTS = ["log.jsonl", "drawing.bin"], cut = (f: string) => truncateSync(f, 1);
  for (const [what, spoil, parts] of [["the log is deleted", rmSync, [0]], ["the drawing is deleted", rmSync, [1]], ["both files are deleted", rmSync, [0, 1]], ["the log is cut", cut, [0]], ["the drawing is cut", cut, [1]]] as const) for (const when of ["in the match", "before the last piece", "when all is sent"]) test(`${what} ${when}, and the server runs on`, async () => {
    const w = await pair(), hit = () => { for (const p of parts) (spoil as (f: string) => void)(join(only(w.dir), PARTS[p]!)); };
    w.add("one ", "ab"); await w.s.flush(); w.add("two ", "cd"); await w.s.flush();
    if (when === "in the match") { hit(); w.add("three ", "ef"); await w.s.flush(); }
    if (when !== "when all is sent") w.add("four ", "gh");
    if (when !== "in the match") hit();
    w.r.done = true;
    for (let i = 0; i < 3; i++) await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, when === "in the match" ? "one two three four " : when === "when all is sent" ? "one two " : "one two four ", when === "in the match" ? "abcdefgh" : when === "when all is sent" ? "abcd" : "abcdgh"]);
  });

  test("one part is gone after the other was gzipped", async () => {
    for (const p of [0, 1] as const) for (const anew of [false, true]) {
      const w = await pair(), long = "x".repeat(1_500_000), [log, drawing] = p ? ["one ", long] : [long, "ab"];
      w.add(log, drawing); await w.s.flush();
      writeFileSync(join(only(w.dir), `${PARTS[1 - p]}.gz`), gzipSync("old")); for (const f of PARTS) rmSync(join(only(w.dir), f));
      if (anew) w.anew();
      w.r.done = true; for (let i = 0; i < 4; i++) await w.s.flush();
      expect(whole(w)).toEqual(["kept", 1, log, drawing]);
    }
  });

  test("a match that had to make room for others goes on", async () => {
    const w = await pair();
    w.add("one ", "ab"); await w.s.flush(); w.to["open"].clear();
    w.add("two ", "cd"); w.r.done = true; for (let i = 0; i < 3; i++) await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, "one two ", "abcd"]);
  });

  test("a disk that takes half a piece does not get it twice", async () => {
    const w = await pair(), { add } = Folder.prototype;
    w.add("one ", "ab"); await w.s.flush(); w.add("two ", "cd");
    Folder.prototype.add = function (part, b) { appendFileSync(join(this.path, "log.jsonl"), b.subarray(0, 2)); throw new Error("the disk is full"); };
    try { await w.s.flush(); } finally { Folder.prototype.add = add; }
    w.r.done = true; for (let i = 0; i < 3; i++) await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, "one two ", "abcd"]);
  });

  test("the answer to the last piece may be lost, also when the server then starts anew", async () => {
    for (const anew of [false, true]) {
      let lost = false;
      const w = await pair((url) => url.includes("last=1") && !lost && (lost = true));
      w.add("one ", "ab"); w.r.done = true; await w.s.flush(); expect(lost).toBe(true);
      if (anew) w.anew();
      for (let i = 0; i < 3; i++) await w.s.flush();
      expect(whole(w)).toEqual(["kept", 1, "one ", "ab"]);
    }
  });

  test("the first answers may be lost, and there is one folder all the same", async () => {
    const w = await pair((_, call) => call <= 3);
    w.add("one ", "ab"); for (let i = 0; i < 4; i++) await w.s.flush();
    w.r.done = true; await w.s.flush();
    expect(whole(w)).toEqual(["kept", 1, "one ", "ab"]);
  });

  test("a recording the server cut short is not called kept, although that answer was lost", async () => {
    let lost = false;
    const w = await pair((url) => url.includes("log=4&") && !lost && (lost = true));
    w.add("one ", "ab"); await w.s.flush(); w.to["most"] = 8;
    w.add("two ", "cd"); w.r.done = true; for (let i = 0; i < 4; i++) await w.s.flush();
    expect(whole(w)).toEqual(["refused", 1, "one ", "ab"]);
  });

  test("a page that closes before it has heard anything still sends its last request", async () => {
    const dir = place(), to = new Recordings(dir), { rec, add } = growing();
    add("one ", "ab");
    globalThis.fetch = ((url: string, init: RequestInit) => (init.keepalive ? Promise.resolve(serve(to, url, init)) : new Promise(() => {}))) as unknown as typeof fetch;
    const s = new Sender(rec, { seed: 7, size: "normal", players: ["A", "B"] });
    s.leave(); await settle();
    expect(whole({ dir, s }).slice(1)).toEqual([1, "one ", "ab"]);
  });
});

test("a page that closes leaves no empty folder of an older match that the server never heard of", async () => {
  const dir = place(), to = new Recordings(dir), shelf = new Shelf(() => {}), a = growing(), b = growing(), late: number[] = [];
  let down = true;
  globalThis.fetch = (async (url: string, init: RequestInit) => { if (down) throw new Error("nobody there"); if (init.keepalive) late.push((init.body as Uint8Array).length); return serve(to, url, init); }) as unknown as typeof fetch;
  a.add("one ", "ab"); shelf.begin(a.rec, { seed: 1, size: "normal", players: ["A", "B"] }, true); a.r.done = true; shelf.ended(); await settle();
  b.add("two ", "d".repeat(100_000)); shelf.begin(b.rec, { seed: 2, size: "large", players: ["A", "B"] }, true); await settle();
  down = false; shelf.leave(); await settle();
  expect(late).toEqual([60_000, 0]);
  expect(readdirSync(dir).map((f) => f.replace(/^.*_map/, "map"))).toEqual(["map2-large_a_vs_b"]);
});

describe("a folder is finished", () => {
  const start = () => { const f = Folder.make(7, ["a", "b"], place()); f.add(0, bytes("log")); f.add(1, bytes("drawing")); return f; };

  test("only when both parts are there, and as long as they were", () => {
    for (const p of ["log.jsonl", "drawing.bin"]) for (const spoil of [rmSync, (f: string) => truncateSync(f, 2)]) {
      const f = start();
      spoil(join(f.path, p));
      expect(() => f.finish()).toThrow();
      expect([f.done, existsSync(join(f.path, `${p}.gz`))]).toEqual([false, false]);
    }
  });

  test("and one that stops while it gzips leaves no .gz that looks whole", () => {
    const dir = place(), key = "a".repeat(32), f = Folder.make(7, ["a", "b"], dir, new Date(), key), noise = crypto.getRandomValues(new Uint8Array(60_000));
    f.add(0, noise); f.add(1, bytes("drawing"));
    // a process that may write no file longer than 8 KB
    const code = `import { Folder } from ${JSON.stringify(join(import.meta.dir, "../src/record/folder.ts"))}; Folder.find("${key}", ${JSON.stringify(dir)}).finish();`;
    const p = Bun.spawnSync(["sh", "-c", 'ulimit -f 16; exec "$0" -e "$1"', process.execPath, code], { stdout: "pipe", stderr: "pipe" });
    expect(p.success).toBe(false);
    expect(readdirSync(f.path)).toContain("log.jsonl");
    expect(readdirSync(f.path)).not.toContain("log.jsonl.gz");
    Folder.find(key, dir)!.finish();
    expect(new Uint8Array(gunzipSync(readFileSync(join(f.path, "log.jsonl.gz"))))).toEqual(noise);
  });
});

describe("over the wire", () => {
  let p: Bun.Subprocess<"ignore", "pipe", "inherit">, base = "";
  const dir = join(under, "wire");
  beforeAll(async () => {
    p = Bun.spawn(["bun", "server/index.ts"], { cwd: import.meta.dir + "/..", env: { ...process.env, PORT: "0", LLM_PROVIDER: "cli", RECORDINGS: dir }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
    const { value } = await p.stdout.getReader().read();
    base = /http:\/\/[^ ]+/.exec(new TextDecoder().decode(value))![0];
  });
  afterAll(() => p.kill());

  test("only its own page may record, and what it sends arrives as it was", async () => {
    const url = `${base}/api/recording?key=${"a".repeat(32)}&seed=7&player=A&player=B&log=0&drawing=0&length=0`, open = (headers: Record<string, string>) => real(url, { method: "POST", headers });
    for (const h of [{}, { Origin: "http://evil.test" }, { Host: "evil.test", Origin: "http://evil.test" }]) expect((await open(h as Record<string, string>)).status).toBe(403);
    expect(existsSync(dir)).toBe(false);
    const { rec } = play(20, 200, true), Origin = base;
    globalThis.fetch = ((url: string, init: RequestInit) => real(base + url, { ...init, headers: { Origin } })) as unknown as typeof fetch;
    const s = new Sender(rec!, { seed: 20, size: "normal", players: ["A", "B"] });
    for (let i = 0; i < 400 && s.state === "sending"; i++) await settle();
    expect(s.state).toBe("kept");
    for (const [part, t] of [["log.jsonl", rec!.log], ["drawing.bin", rec!.drawing]] as const) expect(new Uint8Array(gunzipSync(readFileSync(join(only(dir), `${part}.gz`))))).toEqual(t.from());
  });
});
