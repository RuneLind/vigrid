import { expect, test } from "bun:test";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { version } from "../server/version.ts";

test("the build publishes the licences of three.js and the font, and puts in the version", async () => {
  const cwd = import.meta.dir + "/..";
  rmSync(cwd + "/dist", { recursive: true, force: true }); // an earlier build must not answer for this one
  expect(await Bun.spawn(["bun", "run", "build"], { cwd, stdout: "ignore", stderr: "ignore" }).exited).toBe(0);
  const out = Bun.file(cwd + "/dist/licenses.txt"), text = (await out.exists()) ? await out.text() : "";
  expect(text).toMatch(/Copyright .* three\.js authors/);
  expect(text).toContain("SIL OPEN FONT LICENSE");
  expect(text).toMatch(/Copyright .*Barlow/);
  const js = readdirSync(cwd + "/dist").find((f) => f.endsWith(".js"))!;
  expect(readFileSync(`${cwd}/dist/${js}`, "utf8")).toContain(`"${version()}"`); // for the recordings: the public page has no server to ask
});
