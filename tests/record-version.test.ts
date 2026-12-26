import { afterAll, afterEach, expect, test } from "bun:test";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const under = mkdtempSync(join(tmpdir(), "idavoll-version-")), home = join(import.meta.dir, "..");
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") && k !== "NODE_ENV")), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const running: Bun.Subprocess[] = [];
afterEach(async () => { for (const p of running.splice(0)) { p.kill(); await p.exited; } });
afterAll(() => rmSync(under, { recursive: true, force: true }));

function sh(cwd: string, ...cmd: string[]): string {
  const p = Bun.spawnSync(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode) throw new Error(`${cmd.join(" ")}: ${p.stderr}`);
  return p.stdout.toString().trim();
}
const commit = (dir: string) => { sh(dir, "git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "x"); return sh(dir, "git", "rev-parse", "--short=10", "HEAD"); };
/** The game as it is here, in a folder of its own. */
function copy(name: string): string {
  const dir = join(under, name);
  mkdirSync(dir, { recursive: true });
  for (const f of ["src", "server", "index.html", "package.json", ".gitignore"]) cpSync(join(home, f), join(dir, f), { recursive: true });
  symlinkSync(join(home, "node_modules"), join(dir, "node_modules"));
  return dir;
}
/** The same in a repository of its own, all committed. */
function repo(name: string): { dir: string; head: string } {
  const dir = copy(name);
  sh(dir, "git", "init", "-q"); sh(dir, "git", "add", "src", "server", "index.html", "package.json", ".gitignore");
  return { dir, head: commit(dir) };
}
async function serve(dir: string, how: string[] = [], more: Record<string, string> = {}): Promise<string> {
  const p = Bun.spawn(["bun", ...how, "server/index.ts"], { cwd: dir, env: { ...env, PORT: "0", LLM_PROVIDER: "cli", RECORDINGS: join(under, "rec"), ...more }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  running.push(p);
  const { value } = await p.stdout.getReader().read();
  return /http:\/\/[^ ]+/.exec(new TextDecoder().decode(value))![0];
}
const baked = (js: string) => (/\bVERSION = "([^"]*)"/.exec(js) ?? /"([0-9a-f]{10}(?:-dirty)?)"/.exec(js))?.[1]; // Bun's development server leaves the name
/** The code a browser gets now, and the version it puts in a recording. */
async function open(base: string): Promise<{ marks: string; version: string | undefined }> {
  const src = /src="([^"]+)"/.exec(await (await fetch(base)).text())![1]!, code = await fetch(base + src), js = await code.text();
  if (!code.ok) return { marks: "gone", version: undefined }; // it was replaced just now
  return { marks: (js.match(/MARK-\w+/g) ?? []).map((m) => m.slice(5)).sort().join(), version: baked(js) };
}
const mark = (dir: string, m: string) => appendFileSync(join(dir, "src/audio/audio.ts"), `\nconsole.log("MARK-${m}");\n`);

test("bun start: the page is made when it is first opened, and has the version of that moment for good", async () => {
  const { dir, head } = repo("start"), late = await serve(dir);
  mark(dir, "one"); // the server runs, and nobody has opened the page yet
  expect(await open(late)).toEqual({ marks: "one", version: `${head}-dirty` });
  const next = commit(dir);
  expect(await open(late)).toEqual({ marks: "one", version: `${head}-dirty` });
  const base = await serve(dir);
  expect(await open(base)).toEqual({ marks: "one", version: next });
  sh(dir, "git", "checkout", "-q", head); // a server that runs on goes on with the page it has
  expect(await open(base)).toEqual({ marks: "one", version: next });
}, 60_000);

test("bun run dev: a new page has a new version", async () => {
  const { dir, head } = repo("dev"), base = await serve(dir, ["--hot"]);
  const until = async (marks: string) => { for (let i = 0; i < 100; i++) { const p = await open(base); if (p.marks === marks) return p.version; await Bun.sleep(50); } throw new Error(`no page with ${marks}`); };
  mark(dir, "one"); // before anybody has opened the page
  expect(await open(base)).toEqual({ marks: "one", version: `${head}-dirty` });
  mark(dir, "two"); await Bun.sleep(300);
  expect((await open(base)).marks).toBe("one"); // the server does not use that file, so Bun does not start it anew
  appendFileSync(join(dir, "src/llm/schema.ts"), "\n"); // this one it does
  expect(await until("one,two")).toBe(`${head}-dirty`);
  const next = commit(dir); appendFileSync(join(dir, "src/llm/schema.ts"), "\n"); sh(dir, "git", "checkout", "-q", ".");
  for (let i = 0; i < 100 && (await open(base)).version !== next; i++) await Bun.sleep(50);
  expect(await open(base)).toEqual({ marks: "one,two", version: next });
  sh(dir, "git", "checkout", "-q", head); await Bun.sleep(300);
  expect(await until("")).toBe(head);
}, 60_000);

test("with Bun's development server, which changes the page piece by piece, the version is unknown", async () => {
  const { dir } = repo("pieces"), base = await serve(dir, [], { NODE_ENV: "development" }), page = await open(base);
  mark(dir, "one");
  for (let i = 0; i < 100 && (await open(base)).marks !== "one"; i++) await Bun.sleep(50);
  expect(await open(base)).toEqual({ marks: "one", version: "unknown" });
  expect(page.version).toBe("unknown");
}, 60_000);

test("the public page's build has the version, also in a shallow clone", () => {
  const { dir } = repo("whole"), shallow = join(under, "shallow");
  mark(dir, "one"); const head = commit(dir);
  sh(under, "git", "clone", "-q", "--depth", "1", `file://${dir}`, shallow); symlinkSync(join(home, "node_modules"), join(shallow, "node_modules"));
  const built = () => { rmSync(join(shallow, "dist"), { recursive: true, force: true }); sh(shallow, "bun", "run", "build"); return baked(readFileSync(join(shallow, "dist", readdirSync(join(shallow, "dist")).find((f) => f.endsWith(".js"))!), "utf8")); };
  expect(sh(shallow, "git", "rev-list", "--count", "HEAD")).toBe("1");
  expect(built()).toBe(head);
  mark(shallow, "two");
  expect(built()).toBe(`${head}-dirty`);
}, 60_000);

test("a file that git does not know, in what the game is made from, is a change", () => {
  const { dir, head } = repo("unknown-file"), ask = () => sh(dir, "bun", "-e", 'console.log((await import("./server/version.ts")).version())');
  const add = (f: string) => { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), ""); };
  for (const f of ["note.txt", "recordings/a/log.jsonl", "dist/index.html", "docs/a.md", "tests/a.test.ts", "src/.DS_Store", "src/sim/.DS_Store", "server/.a.ts.swp", "src/a.ts~", "src/Thumbs.db", "src/.idea/a.xml"]) add(f);
  expect(ask()).toBe(head);
  for (const f of ["src/new.ts", "src/new/a.glsl", "src/ignored.log", "server/new.ts", "scripts/new.ts", "bun.lock", "tsconfig.json", "bunfig.toml"]) {
    add(f); expect([f, ask()]).toEqual([f, `${head}-dirty`]);
    rmSync(join(dir, f)); expect([f, ask()]).toEqual([f, head]);
  }
  // the commit imports a file that was never added, so it cannot even be built
  add("src/audio/extra.ts"); appendFileSync(join(dir, "src/audio/audio.ts"), '\nimport "./extra.ts";\n');
  const broken = commit(dir);
  sh(dir, "bun", "run", "build");
  expect(baked(readFileSync(join(dir, "dist", readdirSync(join(dir, "dist")).find((f) => f.endsWith(".js"))!), "utf8"))).toBe(`${broken}-dirty`);
}, 60_000);

test("a game that is not in git does not take the version of a repository around it", () => {
  const outer = join(under, "outer"), dir = copy("outer/game"), ask = () => sh(dir, "bun", "-e", 'console.log((await import("./server/version.ts")).version())');
  expect(ask()).toBe("unknown");
  writeFileSync(join(outer, "a"), ""); sh(outer, "git", "init", "-q"); sh(outer, "git", "add", "a"); commit(outer);
  expect(ask()).toBe("unknown");
}, 60_000);
