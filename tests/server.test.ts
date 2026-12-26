import { afterAll, beforeAll, expect, test } from "bun:test";

let p: Bun.Subprocess<"ignore", "pipe", "inherit">, base = "";
beforeAll(async () => {
  p = Bun.spawn(["bun", "server/index.ts"], { cwd: import.meta.dir + "/..", env: { ...process.env, PORT: "0", LLM_PROVIDER: "cli" }, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const { value } = await p.stdout.getReader().read();
  base = /http:\/\/[^ ]+/.exec(new TextDecoder().decode(value))![0];
});
afterAll(() => p.kill());

const post = (path: string, headers: Record<string, string>, body: unknown = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("serves the game", async () => {
  const html = await (await fetch(base)).text();
  expect(html).toContain("<title>Idavoll</title>");
  const js = /src="(\/[^"]+\.js)"/.exec(html)![1]!;
  expect((await fetch(base + js)).status).toBe(200);
});

test("other websites cannot spend LLM turns", async () => {
  const host = new URL(base).host;
  expect((await post("/api/llm/open", {})).status).toBe(403);
  expect((await post("/api/llm/open", { Origin: "http://evil.test" })).status).toBe(403);
  expect((await post("/api/llm/open", { Host: "evil.test", Origin: "http://evil.test" })).status).toBe(403); // DNS rebinding
  expect((await post("/api/llm/open", { Origin: `http://${host}` }, { model: "gpt", effort: "low", system: "x" })).status).toBe(400);
  expect((await post("/api/llm/turn", { Origin: `http://${host}` }, { id: "nope", report: "x" })).status).toBe(410);
});
