import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { readDrawing } from "../src/record/drawing.ts";
import { Folder, ToFolder } from "../src/record/folder.ts";
import { readLog, type Line, type MatchInfo } from "../src/record/log.ts";
import { Recorder } from "../src/record/recorder.ts";
import { SIZES } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";

const kind = <E extends Line["e"]>(lines: Line[], e: E) => lines.filter((l): l is Extract<Line, { e: E }> => l.e === e);
const PLAYERS: MatchInfo["players"] = ["A", "B"].map((name) => ({ name, who: "script", incomeMul: 1 }));
const tmp = mkdtempSync(join(tmpdir(), "idavoll-script-")), script = join(import.meta.dir, "../scripts/llm-match.ts");
afterAll(() => rmSync(tmp, { recursive: true }));

// a stand-in for the claude command. What it does at its n-th turn, the first is 1, is in TURN
writeFileSync(join(tmp, "claude"), `#!${process.execPath}
const fs = require("fs"), model = process.argv[process.argv.indexOf("--model") + 1], asked = process.env.ASKED + model, turn = eval(process.env.TURN);
let buf = "";
process.stdin.on("data", async (b) => { buf += b; for (let i; (i = buf.indexOf("\\n")) >= 0; ) {
  buf = buf.slice(i + 1);
  fs.appendFileSync(asked, "x");
  const text = await turn(fs.readFileSync(asked, "utf8").length, process.env.RECORDINGS, fs, model);
  console.log(JSON.stringify({ type: "result", result: text ?? '{"plan":"","orders":[{"do":"stop","who":"commander"}]}', total_cost_usd: 0, usage: {} }));
} });
`);
chmodSync(join(tmp, "claude"), 0o755);

type Turn = (n: number, dir: string, fs: typeof import("node:fs"), model: string) => unknown;
let runs = 0;
/** Runs the script against the stand-in. `stop` is sent as soon as `when` holds. */
async function run(turn: Turn, args: string, stop?: { signal: NodeJS.Signals; when: (dir: string, asked: string) => boolean }) {
  const n = ++runs, dir = join(tmp, `rec${n}`), asked = join(tmp, `asked${n}-`);
  const p = Bun.spawn([process.execPath, script, ...args.split(" "), "--a", "claude-haiku-5-5", "--b", "easy"], { env: { ...process.env, PATH: `${tmp}:${process.env.PATH}`, LLM_PROVIDER: "cli", RECORDINGS: dir, ASKED: asked, TURN: `(${turn})` }, stdout: "pipe", stderr: "pipe" });
  const said = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if (stop) { while (!stop.when(dir, `${asked}claude-haiku-5-5`) && p.exitCode === null) await Bun.sleep(10); p.kill(stop.signal); }
  const late = setTimeout(() => p.kill("SIGKILL"), 15_000);
  const code = await p.exited, [out, err] = await said;
  clearTimeout(late);
  return { code, out, err, dir };
}
/** The only recording under `dir`. */
function kept(dir: string) {
  const [name, ...more] = readdirSync(dir), path = join(dir, name!), files = readdirSync(path).sort();
  expect(more).toEqual([]);
  const part = (p: string) => (files.includes(`${p}.gz`) ? gunzipSync(readFileSync(join(path, `${p}.gz`))) : readFileSync(join(path, p)));
  return { path, files, ...readLog(part("log.jsonl").toString()), drawing: part("drawing.bin") };
}
const GZIPPED = ["drawing.bin.gz", "log.jsonl.gz"];
/** All of it is there: from the first line to the end, with a sample of the last step, and no line is out of order. */
function whole(dir: string) {
  const k = kept(dir), end = kind(k.lines, "end")[0], seen = [...readDrawing(new Uint8Array(k.drawing))];
  expect(k.lines[0]).toMatchObject({ e: "match", tick: 0 });
  expect(k.whole).toBe(true);
  expect(k.files).toEqual(GZIPPED);
  expect(seen[0]!.k).toBe("land");
  expect(seen.findLast((d) => d.k === "sample")).toMatchObject({ tick: end!.tick });
  const ticks = k.lines.map((l) => l.tick);
  expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
  return { ...k, end: end! };
}
const fine: Turn = () => undefined;

test("a match on a large map is played on one, and its folder and its log say so. A size the game does not have is refused before anything is played", async () => {
  const r = await run(fine, "--size large --minutes 0.2"), k = whole(r.dir), land = readDrawing(new Uint8Array(k.drawing)).next().value;
  expect([r.code, kind(k.lines, "match")[0]!.size, land && land.k === "land" && land.head.world, /_map7-large_haiku-5-5_vs_easy$/.test(k.path)]).toEqual([0, "large", 3072, true]);
  const no = await run(fine, "--size none"); expect([no.code, no.err.includes("size: normal large"), existsSync(no.dir)]).toEqual([1, true, false]);
}, 20_000);

test("a match without --minutes ends when one on a map of its size does", async () => {
  await Promise.all(Object.values(SIZES).map(async ({ name, minutes }) => {
    const r = await run(fine, `--size ${name} --b claude-haiku-5-5 --gap 300`); expect([r.code, r.err, r.out.match(/no winner after .*/)?.[0]]).toEqual([0, "", `no winner after ${minutes.toFixed(1)} min`]);
  }));
}, 30_000);

describe("the script goes on when the recording cannot be saved", () => {
  test("the folder is deleted in the match", async () => {
    const r = await run((n, dir, fs) => { if (n === 3) fs.rmSync(dir, { recursive: true }); }, "--minutes 0.6");
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(whole(r.dir).end).toMatchObject({ how: "limit", tick: 360 });
  }, 20_000);

  test("only the files are deleted", async () => {
    const r = await run((n, dir, fs) => { if (n === 3) for (const f of ["log.jsonl", "drawing.bin"]) fs.rmSync(`${dir}/${fs.readdirSync(dir)[0]}/${f}`); }, "--minutes 0.6");
    expect(r.code).toBe(0);
    whole(r.dir);
  }, 20_000);

  test("there is no place for it during a few saves: said once, and whole in the end", async () => {
    const r = await run((n, dir, fs) => { if (n === 2) { fs.rmSync(dir, { recursive: true }); fs.writeFileSync(dir, ""); } if (n === 5) fs.rmSync(dir); }, "--minutes 0.6");
    expect(r.code).toBe(0);
    expect(r.out.match(/cannot save the recording/g)).toHaveLength(1);
    expect(r.out).toContain(`recorded in ${whole(r.dir).path}`);
  }, 20_000);

  test("there is no place for it to the end: it says that it is not whole", async () => {
    const r = await run((n, dir, fs) => { if (n === 2) { fs.rmSync(dir, { recursive: true }); fs.writeFileSync(dir, ""); } }, "--minutes 0.6");
    expect(r.code).toBe(0);
    expect(r.out).toContain("no winner after 0.6 min");
    expect(r.out.match(/cannot save the recording/g)).toHaveLength(1);
    expect(r.out).toContain("THE RECORDING IS NOT WHOLE");
    expect(r.out).not.toContain("recorded in");
  }, 20_000);
});

describe("a recording on disk", () => {
  const start = () => { const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "", seed: 7, wait: false, players: PLAYERS }), dir = join(tmp, `disk${++runs}`), disk = new ToFolder(rec, Folder.make(7, ["a", "b"], dir)); return { dir, rec, disk, step: (n: number) => { while (n--) { sim.step(); rec.note(); } } }; };

  test("a piece that was only half written is written over, and one that was cut is filled in", () => {
    const { dir, rec, disk, step } = start();
    step(10); disk.save();
    const each = (f: (path: string) => void) => { for (const p of ["log.jsonl", "drawing.bin"]) f(join(disk.folder.path, p)); };
    each((f) => truncateSync(f, 100));
    step(10); disk.save();
    each((f) => appendFileSync(f, "x".repeat(20_000)));
    step(10); disk.save(); rec.close(); disk.save();
    whole(dir);
  });

  test("when only the gzipping fails it is whole all the same, and gzipped by the next save that can", () => {
    const { dir, rec, disk, step } = start(), gz = join(disk.folder.path, "drawing.bin.gz");
    step(12); mkdirSync(gz); rec.close(); disk.save();
    expect(readdirSync(disk.folder.path).sort()).toEqual(["drawing.bin", "drawing.bin.gz", "log.jsonl.gz"]);
    expect(disk.verdict()).toStartWith(`recorded in ${disk.folder.path}, but not gzipped`);
    rmSync(gz, { recursive: true }); disk.save();
    whole(dir);
    expect(disk.verdict()).toBe(`recorded in ${disk.folder.path}`);
  });

  test("one part cannot be saved and the other can: a whole log with a cut drawing is not called whole, nor the other way round", () => {
    for (const [bad, good, size] of [["drawing.bin", "log.jsonl", "log"], ["log.jsonl", "drawing.bin", "drawing"]] as const) {
      const { dir, rec, disk, step } = start(), at = (p: string) => join(disk.folder.path, p);
      step(5); disk.save(); step(7);
      rmSync(at(bad)); mkdirSync(at(bad)); rec.close(); disk.save(); // nothing can be written there
      expect(statSync(at(good)).size).toBe(rec[size].size);
      expect(disk.verdict()).toStartWith(`THE RECORDING IS NOT WHOLE. What there is of it is in ${disk.folder.path}`);
      rmSync(at(bad), { recursive: true }); disk.save();
      whole(dir);
    }
  });

  test("one that was all written and then lost is not called whole", () => {
    const { dir, rec, disk, step } = start();
    step(12); mkdirSync(join(disk.folder.path, "log.jsonl.gz")); rec.close(); disk.save();
    rmSync(dir, { recursive: true }); writeFileSync(dir, ""); disk.save();
    expect(disk.verdict()).toStartWith("THE RECORDING IS NOT WHOLE. Nothing of it is on the disk");
  });
});

describe("a match in the script that stops before its end", () => {
  test("13 failed turns", async () => {
    const r = await run(() => "no", "--minutes 5"), { lines, end } = whole(r.dir), failed = kind(lines, "failed");
    expect(r.code).toBe(1);
    expect(r.err).toContain("the reply holds no JSON object");
    expect(failed.map((l) => [l.turn, l.text])).toEqual(Array.from({ length: 13 }, (_, i) => [i + 1, "no"]));
    expect(end).toMatchObject({ how: "left", tick: failed[12]!.tick });
    expect(r.out).toContain("recorded in");
  }, 20_000);

  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) test(`${signal} while a model thinks`, async () => {
    const r = await run((n) => (n === 3 ? new Promise(() => {}) : undefined), "--minutes 5", { signal, when: (_, asked) => existsSync(asked) && readFileSync(asked).length === 3 }), { lines, end } = whole(r.dir);
    expect(r.code).toBe(code);
    expect(end.how).toBe("left");
    expect(kind(lines, "answer").map((l) => l.turn)).toEqual([1, 2]);
    expect(lines.at(-1)).toMatchObject({ e: "failed", turn: 3, why: "the match was closed before it answered" });
  }, 20_000);

  test("SIGINT when no model plays, so that the match never waits", async () => {
    const r = await run(fine, "--a normal --minutes 600", { signal: "SIGINT", when: (dir) => existsSync(dir) && readdirSync(dir).some((f) => existsSync(join(dir, f, "log.jsonl")) && statSync(join(dir, f, "log.jsonl")).size > 0) });
    expect(r.code).toBe(130);
    expect(whole(r.dir).end.how).toBe("left");
  }, 20_000);
});

/** Of each turn: the tick of the report, of the answer or failure, of what became of the orders, and how many ticks it took to think. */
const turns = (lines: Line[], side: number) => kind(lines, "report").filter((l) => l.side === side).map(({ turn, tick }) => {
  const of = (e: "answer" | "orders" | "failed" | "unused") => kind(lines, e).find((l) => l.side === side && l.turn === turn);
  return { turn, report: tick, answer: of("answer")?.tick, orders: of("orders")?.tick, failed: of("failed")?.tick, unused: of("unused")?.tick, took: Math.round((kind(lines, "answer").find((l) => l.side === side && l.turn === turn)?.ms ?? NaN) / 100) };
});

describe("the tick of an answer in the script", () => {
  test("is when it came, with two models that are not equally fast, and the match is played as before", async () => {
    const r = await run((n, _, fs, model) => new Promise((ok) => setTimeout(() => ok(n === 3 ? "no" : undefined), model.includes("haiku") ? 100 : 300)), "--b claude-sonnet-5-6 --minutes 0.4 --gap 2"), { lines } = whole(r.dir);
    for (const side of [0, 1]) {
      const all = turns(lines, side), done = all.filter((t) => t.orders !== undefined);
      expect(done.length).toBeGreaterThan(3);
      for (const t of done) expect(t).toMatchObject({ answer: t.report + t.took, orders: t.report + Math.max(1, t.took) });
      expect(all[2]!.failed).toBe(all[2]!.report + 30);
      // the next report: 20 ticks after the last one, or a step after the orders when they came later. After a failure it is 30
      all.slice(1).forEach((t, i) => { const was = all[i]!; expect(t.report).toBe(was.failed === undefined ? Math.max(was.report + 20, was.orders! + 1) : was.report + 30); });
    }
  }, 20_000);

  test("one that comes after the time limit is in the log, and unused", async () => {
    const r = await run((n) => new Promise((ok) => setTimeout(ok, n === 2 ? 700 : 0)), "--minutes 0.09"), { lines, end } = whole(r.dir), last = turns(lines, 0)[1]!; // 54 ticks, and the second report is at 50
    expect(end).toMatchObject({ tick: 54, how: "limit" });
    expect(last).toMatchObject({ report: 50, answer: 50 + last.took, unused: 50 + last.took });
    expect(lines.slice(-3).map((l) => l.e)).toEqual(["end", "answer", "unused"]);
  }, 20_000);
});
