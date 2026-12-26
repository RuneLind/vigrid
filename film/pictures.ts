import { add } from "./lens.ts";
import { SEED, from, over, type Shot } from "./shots.ts";
import { Stage } from "./stage.ts";
import { FALL, war } from "./war.ts";

/** Two giants in the open field, each with tanks at its feet, and a great blast far behind them. */
function versus(): Stage {
  const s = new Stage(SEED), giants = [0, 1].map((side) => s.draw(side, "jotun", 1, side ? 50 : -50, 0, 1)[0]!);
  for (const side of [0, 1]) {
    const k = side ? 1 : -1; s.base(side); giants[side]!.hp = 1e6;
    const tanks = [-50, 50].flatMap((across) => s.draw(side, "tank", 6, k * 100, across, 3, 26)); s.when(0.1, () => s.advance(tanks, 60));
  }
  s.when(0.6, () => giants.forEach((g, i) => s.order([g], { t: "attack", target: giants[1 - i]!.id })));
  s.when(1.2, () => s.burst(s.at(0, -170), 9, 9));
  return s;
}
/** The great battle, with blasts behind the blue giant. Not one at 5: it would light up a slope in front of all the others. */
function burning(): Stage {
  const s = war(SEED);
  for (const i of [0, 1, 2, 3, 4, 6, 7, 8]) s.when(10.4 + i * 0.12, () => s.burst(s.at(-330 - i * 14, 120 + i * 34), 4 + (i % 3)));
  return s;
}

/** The title is at the top: YouTube writes how long a film is in the lower right corner. */
const cover = (name: string, stage: Shot["stage"], at: number, cam: Shot["cam"], far: number, more: Partial<Shot> = {}): Shot =>
  ({ name: `cover-${name}`, stage, from: at, len: 1 / 60, still: true, hand: 0, shake: 0, cam, sign: { far, x: 0.5, y: 0.2, high: 0.24 }, ...more });

/** Pictures to show a film with. They are seen as small as a stamp, so each has one large thing in it and the name in large letters. */
export const PICTURES: Shot[] = [
  cover("commander", "fall", FALL - 0.19, (e) => ({ eye: from(e, "ember jarl", 34, -22, 2.5), to: add(e.place("ember jarl"), 0, 13, 0), fov: 40 }), 56),
  cover("giant", burning, 11.33, (e) => ({ eye: from(e, "fjord jotun 0", 70, 28, 4), to: from(e, "fjord jotun 0", 0, 0, 33), fov: 46 }), 140),
  cover("duel", versus, 1.58, (e) => ({ eye: over(e, 0, 104, 16), to: over(e, 0, 0, 33), fov: 56 }), 135, { room: 40, open: [[0, 60, 60], [-50, 60, 50], [50, 60, 50]] }),
  cover("wings", "war", 19.76, (e) => ({ eye: from(e, "fjord bomber 3", 40, 24, 1, 2), to: from(e, "fjord bomber 3", -16, 0, 2, 2), fov: 46 }), 120),
];
