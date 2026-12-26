import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { play } from "../scripts/check-recording.ts";
import { Library, mayRead, type Listed } from "../server/library.ts";
import { readLog } from "../src/record/log.ts";
import { pack, ungzip, unpack } from "../src/record/pack.ts";
import { tell } from "../src/record/story.ts";

const tmp = mkdtempSync(join(tmpdir(), "idavoll-library-")), { rec } = play(20, 3000, true), log = rec!.log.from(), drawing = rec!.drawing.from(), text = new TextDecoder().decode(log);
afterAll(() => rmSync(tmp, { recursive: true }));
let n = 0;
const place = () => { const dir = join(tmp, String(n++)); mkdirSync(dir); return dir; };
/** A folder with these files in it. */
const put = (dir: string, name: string, files: Record<string, string | Uint8Array>) => { mkdirSync(join(dir, name)); for (const [f, b] of Object.entries(files)) writeFileSync(join(dir, name, f), b); };
const WHOLE = "2026-12-05_10-00-00_map20_a_vs_b", PLAYING = "2026-12-05_11-00-00_map20_a_vs_b";
const old = (f: string) => utimesSync(f, new Date(2020, 1, 1), new Date(2020, 1, 1));
/** All that can lie there. */
function shelf(): string {
  const dir = place(), half = text.slice(0, text.length >> 1), zipped = gzipSync(log), hurt = new Uint8Array(zipped);
  hurt.fill(0, hurt.length >> 1, (hurt.length >> 1) + 40);
  put(dir, WHOLE, { "log.jsonl.gz": zipped, "drawing.bin.gz": gzipSync(drawing), ".key": "secret" });
  put(dir, PLAYING, { "log.jsonl": half, "drawing.bin": drawing });
  put(dir, "2026-12-04_cut", { "log.jsonl": half }); old(join(dir, "2026-12-04_cut", "log.jsonl"));
  put(dir, "2026-12-03_half-a-gz", { "log.jsonl.gz": zipped.subarray(0, zipped.length >> 1), "drawing.bin.gz.part": "x" });
  put(dir, "2026-12-03_damaged", { "log.jsonl.gz": hurt });
  put(dir, "2026-12-02_empty", {});
  put(dir, "2026-12-02_nothing-written", { "log.jsonl": "", "drawing.bin": "" });
  put(dir, "2026-12-02_something-else", { "log.jsonl.gz": gzipSync("hello") });
  put(dir, "2026-12-02_not-gzipped", { "log.jsonl.gz": "hello" });
  mkdirSync(join(dir, "2026-12-01_a-folder-for-a-file", "log.jsonl.gz"), { recursive: true });
  writeFileSync(join(dir, "a file"), "x");
  return dir;
}
const all = async (l: Library) => { let r: Listed; do r = await l.list(); while (r.left); return r.matches; };

describe("the list", () => {
  test("has a line for each folder, the newest first, whatever is in it", async () => {
    const dir = shelf(), before = JSON.stringify(readdirSync(dir, { recursive: true }).sort()), list = await all(new Library(dir)), by = Object.fromEntries(list.map((m) => [m.name.replace(/^2026-12-0\d_/, ""), m]));
    expect(list.map((m) => m.name)).toEqual(readdirSync(dir).filter((f) => f !== "a file").sort().reverse());
    const seen = Object.fromEntries(Object.entries(by).map(([k, m]) => [k, [m.state, m.playing, m.glance?.how, m.glance?.seed, m.glance?.length === undefined ? undefined : m.glance.length > 200]]));
    expect(seen).toEqual({
      "10-00-00_map20_a_vs_b": ["ready", false, "limit", 20, true], "11-00-00_map20_a_vs_b": ["ready", true, undefined, 20, true], cut: ["ready", false, undefined, 20, true],
      "half-a-gz": ["ready", false, undefined, 20, expect.any(Boolean)], damaged: ["ready", false, undefined, 20, expect.any(Boolean)],
      empty: ["unreadable", undefined, undefined, undefined, undefined], "nothing-written": ["unreadable", undefined, undefined, undefined, undefined], "something-else": ["unreadable", undefined, undefined, undefined, undefined],
      "not-gzipped": ["unreadable", undefined, undefined, undefined, undefined], "a-folder-for-a-file": ["unreadable", undefined, undefined, undefined, undefined],
    });
    expect(JSON.stringify(readdirSync(dir, { recursive: true }).sort())).toBe(before); // nothing is written here
    expect(await new Library(join(dir, "none")).list()).toEqual({ matches: [], left: 0 });
  });

  test("each is read once, and again when it has changed", async () => {
    const dir = place(), l = new Library(dir), file = join(dir, "m", "log.jsonl"), lines = text.split("\n");
    put(dir, "m", { "log.jsonl": `${lines.slice(0, 40).join("\n")}\n` });
    const [a] = await all(l), [b] = await all(l);
    expect(b!.glance).toBe(a!.glance!); // the same object: nothing was read
    appendFileSync(file, lines.slice(40).join("\n"));
    const [c] = await all(l);
    expect([a!.glance!.how, c!.glance!.how, c!.playing]).toEqual([undefined, "limit", false]);
    rmSync(join(dir, "m"), { recursive: true });
    expect(await all(l)).toEqual([]);
    expect(l["known"].size).toBe(0);
  });

  test("it does not wait for all of them to be read", async () => {
    const dir = place();
    for (let i = 0; i < 60; i++) put(dir, `m${i}`, { "log.jsonl.gz": gzipSync(log) });
    const l = new Library(dir, 0), first = await l.list();
    expect([first.matches.length, first.left > 0]).toEqual([60, true]);
    expect((await all(l)).every((m) => m.state === "ready")).toBe(true);
  });
});

test("a file that was cut off or damaged is read as far as it goes", async () => {
  const zipped = new Uint8Array(gzipSync(log)), whole = Buffer.from(log), start = async (b: Uint8Array<ArrayBuffer>) => { const got = await ungzip(b); expect(Buffer.compare(whole.subarray(0, got.length), got)).toBe(0); return got.length; };
  expect(await start(zipped)).toBe(log.length);
  expect(await ungzip(log)).toBe(log); // not gzipped
  const cut = await start(zipped.slice(0, zipped.length >> 1));
  expect(cut).toBeGreaterThan(log.length / 5);
  expect(cut).toBeLessThan(log.length);
  // the same for one that was saved by hand
  const file = await pack(rec!), part = await unpack(file.slice(0, 6000)), s = tell(readLog(part.log));
  expect([text.startsWith(part.log), s.how, s.length > 0]).toEqual([true, undefined, true]);
  // and for one from when the game was called Vigrid
  const old = await ungzip(file), end = old.indexOf(10), head = new TextDecoder().decode(old.subarray(0, end));
  expect(head).toStartWith('{"idavoll":1,');
  const was = await unpack(new Uint8Array(gzipSync(Buffer.concat([Buffer.from(head.replace("idavoll", "vigrid")), old.subarray(end)]))));
  expect([was.log === text, Buffer.from(was.drawing).equals(Buffer.from(drawing)), was.whole]).toEqual([true, true, true]);
  for (const bad of ["hello", "", '{"vigrid":2}\n', '{"idavoll":2}\n', "null\n"]) { const b = new TextEncoder().encode(bad); for (const f of [b, new Uint8Array(gzipSync(b))]) expect(unpack(f)).rejects.toThrow("this is not a recording of Idavoll"); }
});

describe("who may read", () => {
  const dir = shelf(), outside = join(tmp, "outside");
  let p: Bun.Subprocess<"ignore", "pipe", "inherit">, base = "", host = "";
  beforeAll(async () => {
    put(tmp, "outside", { "log.jsonl": text });
    symlinkSync(outside, join(dir, "2027-link"));
    mkdirSync(join(dir, "2027-inner")); symlinkSync(join(outside, "log.jsonl"), join(dir, "2027-inner", "log.jsonl"));
    p = Bun.spawn(["bun", "server/index.ts"], { cwd: import.meta.dir + "/..", env: { ...process.env, PORT: "0", LLM_PROVIDER: "cli", RECORDINGS: dir }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
    const { value } = await p.stdout.getReader().read();
    base = /http:\/\/[^ ]+/.exec(new TextDecoder().decode(value))![0]; host = new URL(base).host;
  });
  afterAll(() => p.kill());
  const OWN = { "Sec-Fetch-Site": "same-origin" }, get = (path: string, headers: Record<string, string> = OWN) => fetch(`${base}/api/recordings${path}`, { headers });
  /** As it stands, without what `fetch` tidies in an address. The answer can come in pieces, the first as short as "HTTP/1.1 ". */
  const raw = (path: string) => new Promise<number>((ok, no) => { const c = connect(Number(new URL(base).port), "127.0.0.1", () => c.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nSec-Fetch-Site: same-origin\r\nConnection: close\r\n\r\n`)); let got = ""; c.on("data", (b) => { const s = /^HTTP\/1.1 (\d{3})/.exec((got += b)); if (s) { c.destroy(); ok(Number(s[1])); } }); c.on("close", () => ok(NaN)); c.on("error", no); });

  test("the game's own page reads the list and both files of a recording", async () => {
    const r = await get(""), { matches } = (await r.json()) as Listed;
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
    expect(matches.map((m) => m.name)).toContain(WHOLE);
    expect(matches.map((m) => m.name)).not.toContain("2027-link");
    expect(matches.find((m) => m.name === "2027-inner")).toEqual({ name: "2027-inner", state: "unreadable" });
    const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex"), file = async (path: string) => { const f = await get(path); expect([f.status, f.headers.get("x-content-type-options"), f.headers.get("access-control-allow-origin")]).toEqual([200, "nosniff", null]); return sha(await ungzip(new Uint8Array(await f.arrayBuffer()))); };
    expect(await file(`/${WHOLE}/log`)).toBe(sha(log));
    expect(await file(`/${WHOLE}/drawing`)).toBe(sha(drawing));
    expect(await file(`/${PLAYING}/drawing`)).toBe(sha(drawing));
  });

  test("another website, another name for this machine, and no website at all, are refused", async () => {
    for (const path of ["", `/${WHOLE}/log`]) for (const [headers, status] of [
      [{ "Sec-Fetch-Site": "cross-site" }, 403], [{ "Sec-Fetch-Site": "same-site" }, 403], [{ "Sec-Fetch-Site": "none" }, 403], [{ "Sec-Fetch-Site": "cross-site", "x-idavoll": "1" }, 403],
      [{ ...OWN, Host: "evil.test" }, 403], [{ "x-idavoll": "1", Host: `evil.test:${new URL(base).port}` }, 403], [{ ...OWN, Origin: "http://evil.test" }, 403], [{ ...OWN, Origin: "null" }, 403],
      [{}, 403], [{ "x-idavoll": "1" }, 200], [{ ...OWN, Origin: `http://${host}` }, 200],
    ] as [Record<string, string>, number][]) expect([headers, (await get(path, headers)).status]).toEqual([headers, status]);
    // a page of another website must ask first to send that header, and is never told yes
    const ask = await fetch(`${base}/api/recordings`, { method: "OPTIONS", headers: { Origin: "http://evil.test", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "x-idavoll" } });
    expect([ask.ok, ask.headers.get("access-control-allow-headers"), ask.headers.get("access-control-allow-origin")]).toEqual([false, null, null]);
    expect(mayRead(new Request("http://x/", { headers: { Host: "localhost:1", ...OWN } }), new Set(["localhost"]))).toBe(true);
  });

  test("nothing but the two files of a folder in the list can be had", async () => {
    const no = ["2027-link/log", "2027-inner/log", "missing/log", `${WHOLE}/.key`, `${WHOLE}/log.jsonl.gz`, `${WHOLE}/constructor`, `${WHOLE}/..%2f${WHOLE}%2flog`, "..%2foutside/log", "%2e%2e%2foutside/log", `${encodeURIComponent(outside)}/log`, "..%5coutside/log", "%2e%2e/log", "%2e/log", `${WHOLE}%00/log`, `${WHOLE}%2f/log`, `%2f${WHOLE}/log`, "%zz/log", "a file/log", "2026-12-02_empty/log", "2026-12-01_a-folder-for-a-file/log", WHOLE];
    for (const path of no) expect([path, (await get(`/${path}`)).status]).toEqual([path, 404]);
    for (const path of ["../outside/log", "/../../outside/log", "/..%2f..%2foutside/log", `${WHOLE}/../../outside/log`]) { const got = await raw(`/api/recordings/${path}`); expect([path, got === 404 || got === 400]).toEqual([path, true]); }
    expect(await raw(`/api/recordings/${WHOLE}/log`)).toBe(200);
  });
});
