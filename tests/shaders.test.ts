import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

const DIR = `${import.meta.dir}/../src/render/`;
/** Has the same value in all pixels of a unit, of a particle or of the whole picture. */
const SAME = /^(vInst|vShape|u[A-Z]\w*)$/;

/** The conditions that a place in a shader lies under. */
function under(code: string, at: number): string[] {
  const start = Math.max(code.lastIndexOf("`", at), code.lastIndexOf('"', at)), out: string[] = [];
  /** what stands between the last statement and here */
  const head = (i: number) => {
    const s = code.slice(Math.max(start, ...[";", "{", "}"].map((c) => code.lastIndexOf(c, i - 1))) + 1, i), k = s.search(/\bif ?\(/);
    if (/\belse\s*$/.test(s)) out.push("else");
    for (let j = s.indexOf("(", k), deep = 0; k >= 0 && j < s.length; j++) { if (s[j] === "(") deep++; else if (s[j] === ")" && !--deep) return void out.push(s.slice(k, j + 1)); }
  };
  head(at);
  for (let i = at, deep = 0; i > start; i--) if (code[i] === "}") deep++; else if (code[i] === "{") { if (deep) deep--; else head(i); }
  return out;
}

test("a shader asks how something changes from pixel to pixel only where the pixels beside it ask too", () => {
  let asked = 0; const alone: string[] = []; // the answer there can be anything
  for (const file of readdirSync(DIR)) {
    const code = readFileSync(DIR + file, "utf8");
    for (const m of code.matchAll(/\b(dFdx|dFdy|fwidth)\(/g)) {
      asked++;
      const names = under(code, m.index).flatMap((c) => [...c.matchAll(/(?<![\w.])[a-z]\w*\b(?! ?\()/gi)].map(([w]) => w!)).filter((w) => w !== "if" && !SAME.test(w));
      if (names.length) alone.push(`${file}:${code.slice(0, m.index).split("\n").length} ${names.join(" ")}`);
    }
  }
  expect([asked > 20, alone]).toEqual([true, []]);
});
