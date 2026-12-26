import { expect, test } from "bun:test";
import { Shown } from "../src/ui/clock.ts";

/** A page that somebody hides and shows again. */
const page = (hidden = false) => {
  const told: (() => void)[] = [];
  return { hidden, addEventListener: (what: string, f: () => void) => { if (what === "visibilitychange") told.push(f); }, turn(hidden: boolean) { this.hidden = hidden; for (const f of told) f(); } };
};
const asks = (p: ReturnType<typeof page>) => new Shown(p as unknown as Document);

test("the first picture after a page was hidden knows it, also when nothing was drawn meanwhile", () => {
  const p = page(), shown = asks(p);
  expect([shown.ask(), shown.ask()]).toEqual([true, true]);
  p.turn(true); p.turn(false);
  expect([shown.ask(), shown.ask()]).toEqual([false, true]);
});

test("no picture of a hidden page counts, nor the one after it", () => {
  const p = page(), shown = asks(p);
  p.turn(true);
  expect([shown.ask(), shown.ask(), shown.ask()]).toEqual([false, false, false]);
  p.turn(false);
  expect([shown.ask(), shown.ask()]).toEqual([false, true]);
  // and one that was opened behind another
  const behind = page(true), late = asks(behind);
  expect([late.ask(), late.ask()]).toEqual([false, false]);
});
