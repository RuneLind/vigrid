import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { play } from "../scripts/check-recording.ts";
import { Recordings } from "../server/recordings.ts";
import { Trail } from "../src/record/bytes.ts";
import { Folder, ToFolder } from "../src/record/folder.ts";
import type { Recorder } from "../src/record/recorder.ts";
import { Sender } from "../src/record/sender.ts";

const under = mkdtempSync(join(tmpdir(), "vigrid-test-")), real = globalThis.fetch;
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
const serve = (to: Recordings, url: string, init: RequestInit) => (url.endsWith("/open") ? to.begin(JSON.parse(init.body as string)) : to.add(new URL(url, "http://x").searchParams, init.body as Uint8Array));

test("a trail gives any part of what was added to it", () => {
  const t = new Trail(), all = new Uint8Array(200_000).map((_, i) => (i * 7) % 251);
  for (let i = 0; i < all.length; ) { const k = Math.min(all.length - i, (i % 5) * 9000 + 1); t.add(all.subarray(i, i + k)); i += k; }
  expect(t.size).toBe(all.length);
  for (const [at, most] of [[0, Infinity], [65535, 2], [65536, 70_000], [199_999, 5], [200_000, 5], [3, 0]] as const) expect(t.from(at, most)).toEqual(all.slice(at, Math.min(all.length, at + most)));
});

test("a match of a script is in its folder while it is played, and gzipped at the end", () => {
  const dir = place(), { r, rec, add } = growing(), disk = new ToFolder(rec, new Folder(7, ["claude-opus-5-6", "hard"], dir, new Date(2026, 11, 5, 9, 8, 7)));
  expect(readdirSync(dir)).toEqual(["2026-12-05_09-08-07_map7_opus-5-6_vs_hard"]);
  add("one\n", "ab"); disk.save(); add("two\n", "cd"); disk.save(); disk.save();
  expect([readFileSync(join(only(dir), "log.jsonl"), "utf8"), readFileSync(join(only(dir), "drawing.bin"), "utf8")]).toEqual(["one\ntwo\n", "abcd"]);
  add("three\n"); r.done = true; disk.save();
  expect(readdirSync(only(dir)).sort()).toEqual(["drawing.bin.gz", "log.jsonl.gz"]);
  expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin")]).toEqual(["one\ntwo\nthree\n", "abcd"]);
});

describe("the server", () => {
  const start = async (to: Recordings, players: unknown = ["A", "B"], seed: unknown = 7) => ((await to.begin({ seed, players }).json()) as { id: string }).id;
  const q = (id: string, log: number, drawing: number, length: number, last = "") => new URLSearchParams({ id, log: String(log), drawing: String(drawing), length: String(length), last });

  test("no name can lead out of its folder", async () => {
    const dir = place(), to = new Recordings(dir);
    await start(to, ["../../../etc/passwd", "/tmp/x\0y"]); await start(to, ["..", ""]); await start(to, ["a".repeat(100), "æ/å\\"]); await start(to, ["..", ""]);
    const made = readdirSync(dir).map((f) => f.replace(/^[\d-]+_[\d-]+_/, "")).sort();
    expect(made).toEqual(["map7_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa_vs_nobody", "map7_etc-passwd_vs_tmp-x-y", "map7_nobody_vs_nobody", "map7_nobody_vs_nobody_2"].sort());
    for (const [players, seed] of [[["a", "b"], "../x"], [["a", "b"], 1.5], ["ab", 7], [[1, 2], 7], [["a", "b".repeat(101)], 7], [["a"], 7]] as const) expect(to.begin({ players, seed }).status).toBe(400);
    expect(readdirSync(dir).length).toBe(4);
    for (const id of ["../..", "", readdirSync(dir)[0]!]) expect(to.add(q(id, 0, 0, 1), bytes("x")).status).toBe(410);
  });

  test("a piece that comes twice is written once, and one that is missing is noticed", async () => {
    const dir = place(), to = new Recordings(dir), id = await start(to);
    expect(to.add(q(id, 0, 0, 3), bytes("abcXY")).status).toBe(200);
    expect(to.add(q(id, 0, 0, 3), bytes("abcXY")).status).toBe(200);
    expect(to.add(q(id, 0, 1, 5), bytes("abcdeYZ")).status).toBe(200); // begins with what is there
    expect(to.add(q(id, 9, 3, 1), bytes("j")).status).toBe(409);
    expect(to.add(q(id, 5, 3, 9), bytes("f")).status).toBe(400);
    expect(to.add(q(id, 5, 3, 0, "1"), bytes("")).status).toBe(200);
    expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin")]).toEqual(["abcde", "XYZ"]);
    expect(to.add(q(id, 5, 3, 1), bytes("f")).status).toBe(410); // it has ended
  });

  test("a match may take 50 MB, and what came before that is kept", async () => {
    const dir = place(), to = new Recordings(dir, 10), id = await start(to);
    expect(to.add(q(id, 0, 0, 6), bytes("abcdefXYZ")).status).toBe(200);
    expect(to.add(q(id, 6, 3, 2), bytes("gh")).status).toBe(413);
    expect(to.add(q(id, 6, 3, 1), bytes("g")).status).toBe(410);
    expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin")]).toEqual(["abcdef", "XYZ"]);
    expect(new Recordings(dir)["most"]).toBe(50 * 1024 * 1024);
  });
});

describe("the page", () => {
  test("sends all in order, although an answer was lost, and ends it", async () => {
    const dir = place(), to = new Recordings(dir), { r, rec, add } = growing(), long = "x".repeat(2_500_000);
    let calls = 0;
    globalThis.fetch = (async (url: string, init: RequestInit) => { const res = serve(to, url, init); if (++calls === 3) throw new Error("the answer was lost"); return res; }) as unknown as typeof fetch;
    let settled = 0;
    const s = new Sender(rec, { seed: 7, players: ["A", "B"] }, () => settled++);
    await settle(); // opened, with nothing to send
    add(long, "123"); await s.flush(); // fails on the way
    expect(s.state).toBe("sending");
    add("end", "456"); await s.flush();
    expect(existsSync(join(only(dir), "log.jsonl"))).toBe(true);
    r.done = true; await s.flush(); await s.flush();
    expect([s.state, settled]).toEqual(["kept", 1]);
    expect([kept(dir, "log.jsonl") === `${long}end`, kept(dir, "drawing.bin")]).toEqual([true, "123456"]);
  });

  test("gives up on a server that refuses, and after five tries on one that is gone", async () => {
    let calls = 0, settled = 0;
    globalThis.fetch = (async () => { calls++; return new Response("", { status: 413 }); }) as unknown as typeof fetch;
    const a = new Sender(growing().rec, { seed: 1, players: [] }, () => settled++);
    await settle(); await a.flush();
    expect([a.state, calls, settled]).toEqual(["refused", 1, 1]);
    calls = 0;
    globalThis.fetch = (async () => { calls++; throw new Error("gone"); }) as unknown as typeof fetch;
    const b = new Sender(growing().rec, { seed: 1, players: [] });
    await settle();
    for (let i = 0; i < 9; i++) { expect(b.state).toBe(i < 4 ? "sending" : "refused"); await b.flush(); }
    expect(calls).toBe(5);
  });

  test("a failure now and then is no reason to give up", async () => {
    const to = new Recordings(place()), { rec, add } = growing();
    let calls = 0;
    globalThis.fetch = (async (url: string, init: RequestInit) => { if (++calls % 2) throw new Error("busy"); return serve(to, url, init); }) as unknown as typeof fetch;
    const s = new Sender(rec, { seed: 1, players: ["A", "B"] });
    await settle();
    for (let i = 0; i < 20; i++) { add("x"); await s.flush(); }
    expect([s.state, calls > 10]).toEqual(["sending", true]);
    s.leave();
  });

  test("a page that closes sends one last request, of no more than 64 KB", async () => {
    const dir = place(), to = new Recordings(dir), { rec, add } = growing(), last: RequestInit[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => { if (init.keepalive) last.push(init); return serve(to, url, init); }) as unknown as typeof fetch;
    const s = new Sender(rec, { seed: 7, players: ["A", "B"] });
    await settle(); add("a", "b"); await s.flush();
    add("log", "d".repeat(100_000)); s.leave(); s.leave(); await settle();
    expect(last.map((i) => (i.body as Uint8Array).length)).toEqual([60_000]);
    expect([kept(dir, "log.jsonl"), kept(dir, "drawing.bin").length]).toEqual(["alog", 59_998]);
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
    const body = JSON.stringify({ seed: 7, players: ["A", "B"] }), open = (headers: Record<string, string>) => real(`${base}/api/recording/open`, { method: "POST", headers, body });
    for (const h of [{}, { Origin: "http://evil.test" }, { Host: "evil.test", Origin: "http://evil.test" }]) expect((await open(h as Record<string, string>)).status).toBe(403);
    expect((await real(`${base}/api/recording/add?id=x&log=0&drawing=0&length=0`, { method: "POST" })).status).toBe(403);
    expect(existsSync(dir)).toBe(false);
    const { rec } = play(20, 200, true), Origin = base;
    globalThis.fetch = ((url: string, init: RequestInit) => real(base + url, { ...init, headers: { Origin } })) as unknown as typeof fetch;
    const s = new Sender(rec!, { seed: 20, players: ["A", "B"] });
    for (let i = 0; i < 400 && s.state === "sending"; i++) await settle();
    expect(s.state).toBe("kept");
    for (const [part, t] of [["log.jsonl", rec!.log], ["drawing.bin", rec!.drawing]] as const) expect(new Uint8Array(gunzipSync(readFileSync(join(only(dir), `${part}.gz`))))).toEqual(t.from());
  });

  test("the page is told which version it plays", async () => {
    expect(((await (await real(`${base}/api/llm`)).json()) as { version: string }).version).toMatch(/^([0-9a-f]{10,}(-dirty)?|unknown)$/);
  });
});
