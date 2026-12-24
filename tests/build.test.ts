import { expect, test } from "bun:test";

test("the published page carries the licences of what is bundled into it", async () => {
  const cwd = import.meta.dir + "/..";
  expect(await Bun.spawn(["bun", "run", "build"], { cwd, stdout: "ignore", stderr: "ignore" }).exited).toBe(0);
  const out = Bun.file(cwd + "/dist/licenses.txt"), text = (await out.exists()) ? await out.text() : "";
  expect(text).toMatch(/Copyright .* three\.js authors/);
  expect(text).toContain("SIL OPEN FONT LICENSE");
  expect(text).toMatch(/Copyright .*Barlow/);
});
