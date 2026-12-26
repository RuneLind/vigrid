import { afterEach, beforeEach, expect, test } from "bun:test";
import { load, save } from "../src/ui/saved.ts";

const g = globalThis as { localStorage?: unknown }, was = Object.getOwnPropertyDescriptor(g, "localStorage");
let kept: Map<string, string>;
beforeEach(() => { kept = new Map(); Object.defineProperty(g, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } }); });
afterEach(() => { if (was) Object.defineProperty(g, "localStorage", was); else delete g.localStorage; });

test("what was set when the game was called Vigrid counts until it is set again", () => {
  const usual = { seed: 7, wait: false };
  expect(load("setup", usual)).toEqual(usual);
  kept.set("vigrid.setup", '{"seed":42}');
  expect(load("setup", usual)).toEqual({ seed: 42, wait: false });
  save("setup", { seed: 99, wait: true });
  expect(load("setup", usual)).toEqual({ seed: 99, wait: true });
  expect([...kept]).toEqual([["vigrid.setup", '{"seed":42}'], ["idavoll.setup", '{"seed":99,"wait":true}']]);
});
