import { afterEach, expect, test } from "bun:test";
import { toggleFull } from "../src/ui/full.ts";

const real = { document: globalThis.document, navigator: globalThis.navigator };
afterEach(() => { for (const [k, value] of Object.entries(real)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true }); }); // other test files share this process

/** A browser that writes down what it is asked for. */
function browser(says: { request?: (o?: object) => Promise<void>; lock?: () => Promise<void> } = {}) {
  const asked: unknown[] = [], page = { requestFullscreen: async (o?: object) => { asked.push(o ?? "plain"); await says.request?.(o); document.fullscreenElement = page; } };
  const document = { documentElement: page, fullscreenElement: null as object | null, exitFullscreen: async () => { asked.push("exit"); document.fullscreenElement = null; } };
  const navigator = says.lock ? { keyboard: { lock: async (keys: string[]) => { asked.push(keys); await says.lock!(); } } } : {};
  for (const [k, value] of Object.entries({ document, navigator })) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  return { asked, document };
}
const option = { keyboardLock: "browser" };

test("goes to full screen, keeps Esc for the match, and comes back", async () => {
  const { asked } = browser({ lock: async () => {} });
  await toggleFull();
  expect(asked.splice(0)).toEqual([option, ["Escape"]]);
  await toggleFull();
  expect(asked).toEqual(["exit"]);
});

test("does without what the browser does not have", async () => {
  const { asked, document } = browser({ request: async (o) => { if (o) throw new Error("NotSupportedError"); } });
  await toggleFull();
  expect([asked, document.fullscreenElement]).toEqual([[option, "plain"], document.documentElement]);
});

test("a no from the browser is not an error", async () => {
  const no = async () => { throw new Error("no"); };
  const a = browser({ request: no, lock: no });
  await toggleFull();
  expect([a.asked, a.document.fullscreenElement]).toEqual([[option, "plain"], null]);
  const b = browser({ lock: no });
  await toggleFull();
  expect(b.document.fullscreenElement).toBe(b.document.documentElement);
});
