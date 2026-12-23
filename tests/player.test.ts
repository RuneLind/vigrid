import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Sound } from "../src/audio/audio.ts";
import { Voices, type Ear, type SoundId } from "../src/audio/mix.ts";
import { Sim, type Fx, type Unit } from "../src/sim/sim.ts";

// A stand-in for the browser's sound: it remembers what was started, and is as strict about numbers as the real one.
class Param { constructor(public value: number) {} setTargetAtTime(v: number, t: number, k: number): void { if (![v, t, k].every(Number.isFinite)) throw new TypeError("not a finite number"); this.value = v; } }
class Knot {
  gain: Param; pan: Param; frequency: Param; to: unknown = null;
  constructor(readonly context: unknown, o: { gain?: number; pan?: number; frequency?: number } = {}) { this.gain = new Param(o.gain ?? 1); this.pan = new Param(o.pan ?? 0); this.frequency = new Param(o.frequency ?? 350); }
  connect<T>(n: T): T { this.to = n; return n; }
  disconnect(): void {}
}
class Clip { private y: Float32Array; constructor(readonly o: { length: number; sampleRate: number }) { this.y = new Float32Array(o.length); } get duration(): number { return this.o.length / this.o.sampleRate; } copyToChannel(): void {} getChannelData(): Float32Array { return this.y; } }
class Tape extends Knot {
  buffer: Clip; loop: boolean; stopped = false; onended: (() => void) | null = null;
  constructor(c: unknown, o: { buffer: Clip; loop?: boolean }) { super(c); this.buffer = o.buffer; this.loop = !!o.loop; }
  start(): void { started.push(this); }
  stop(): void { this.stopped = true; }
}
class Context {
  currentTime = 1; state = "suspended"; sampleRate = 48000; destination = {};
  constructor() { if (broken === "device") throw new Error("NotSupportedError"); now = this; }
  resume(): Promise<void> { if (broken === "asleep") return Promise.reject(new Error("not allowed")); this.state = "running"; return Promise.resolve(); }
  suspend(): Promise<void> { this.state = "suspended"; return Promise.resolve(); }
  close(): Promise<void> { return Promise.resolve(); }
  createBuffer(_: number, length: number, sampleRate: number): Clip { return new Clip({ length, sampleRate }); }
}
/** Fails when the sound is half set up. */
class Hall extends Knot { constructor(c: unknown) { super(c); if (broken === "halfway") throw new Error("NotSupportedError"); } }
let started: Tape[] = [], now: Context, broken = "", takes: Map<SoundId | "work", Clip[]>;
const fakes: Record<string, unknown> = { AudioContext: Context, AudioBuffer: Clip, AudioBufferSourceNode: Tape, GainNode: Knot, StereoPannerNode: Knot, BiquadFilterNode: Knot, ConvolverNode: Hall, DynamicsCompressorNode: Knot, document: { hidden: false, addEventListener() {} } };
const world = globalThis as unknown as Record<string, unknown>, before = Object.fromEntries(Object.keys(fakes).map((k) => [k, world[k]]));
type Inside = { takes: typeof takes; voices: Voices };
const inside = (s: Sound) => s as unknown as Inside;

beforeAll(async () => { Object.assign(world, fakes); const s = new Sound({ volume: 0.7, muted: false }); await s.prepare(); takes = inside(s).takes; });
afterAll(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete world[k]; else world[k] = v; });
beforeEach(() => { started = []; broken = ""; });

/** A sound player with all its sounds ready, after the first click. */
const player = (prefs = { volume: 0.7, muted: false }) => { const s = new Sound(prefs); inside(s).takes = takes; s.unlock(); return s; };
const nameOf = (t: Tape) => [...takes].find(([, list]) => list.includes(t.buffer))![0];
/** What was started since the last time. */
const heard = () => started.splice(0).map(nameOf);
const duel = () => { const s = new Sim(7, [{ name: "a" }, { name: "b" }]); s.step(); s.fx.length = 0; return s; };
const hurt = (s: Sim, u: Unit) => (s as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(u, 1, 1 - u.owner);
const above = (s: Sim, dist = 200): Ear => { const b = s.commander(0)!; return { x: b.x, z: b.z, dist, wide: dist * 0.7 }; };

describe("what the player is told", () => {
  test("is heard in the loudest battle, and no battle sound cuts it off", () => {
    const s = duel(), b = s.commander(0)!, p = player(), ear = above(s, 60);
    const roar = (k: number) => {
      const fx: Fx[] = [];
      for (const x of [-60, 0, 60]) { for (const kind of ["laser", "shell", "arty", "missile", "bomb"] as const) fx.push({ k: "muzzle", kind, x: b.x + x, y: 0, z: b.z, big: 1.2 * k }); for (const big of [0.8, 1.2, 1.8]) fx.push({ k: "boom", x: b.x + x, y: 0, z: b.z, big: big * k }); fx.push({ k: "muzzle", kind: "laser", x: b.x + x, y: 0, z: b.z, big: 2 * k }); }
      s.fx = fx; now.currentTime += 0.1; p.frame(s, 0, 0, ear, true);
    };
    for (let i = 0; i < 12; i++) roar(1);
    expect(inside(p).voices.count).toBe(32); // no room for more
    heard();
    for (const id of ["select", "order", "refused", "place", "built", "alarm", "warning"] as const) p.play(id);
    const mine = started.slice();
    expect(heard()).toEqual(["select", "order", "refused", "place", "built", "alarm", "warning"]);
    for (let i = 0; i < 12; i++) roar(1 + i / 4);
    expect(mine.filter((t) => t.stopped).map(nameOf)).toEqual([]);
    expect(inside(p).voices.count).toBe(32);
  });

  test("the alarm goes on for as long as the commander is being hit", () => {
    const s = duel(), p = player(), b = s.commander(0)!, foe = s.commander(1)!, run = (seconds: number, hit?: () => void) => { for (let i = 0; i < seconds * 10; i++) { s.step(); s.fx.length = 0; if (i % 5 === 0) hit?.(); now.currentTime += 0.1; p.frame(s, 0, 0, above(s), true); } return heard().filter((id) => id === "alarm").length; };
    b.hp = foe.hp = 1e6;
    expect(run(41, () => hurt(s, b))).toBe(5); // at once, and then every ten seconds
    expect(run(15)).toBe(0);
    expect(run(15, () => hurt(s, foe))).toBe(0); // not for the other side's
    expect(run(1, () => hurt(s, b))).toBe(1);
  });

  test("an alert that comes before its sound is ready does not hold back the next one", () => {
    const p = player();
    inside(p).takes = new Map();
    p.play("alarm");
    inside(p).takes = takes;
    p.play("alarm");
    p.play("alarm");
    expect(heard()).toEqual(["alarm"]);
  });
});

describe("between two matches", () => {
  test("nothing goes on from the old one, and its last alarm does not hold back the first of the new one", () => {
    const s = duel(), b = s.commander(0)!, p = player();
    p.play("won"); p.play("alarm");
    s.fx = [{ k: "boom", x: b.x, y: 0, z: b.z, big: 7 }];
    p.frame(s, 0, 0, above(s), true);
    now.currentTime += 0.5;
    const old = started.slice();
    expect(heard()).toEqual(["won", "alarm", "doom"]);
    p.reset();
    expect(old.map((t) => t.stopped)).toEqual([true, true, true]);
    expect(inside(p).voices.count).toBe(0);
    p.play("alarm");
    expect(heard()).toEqual(["alarm"]);
    expect(started.length).toBe(0);
  });
});

describe("a computer whose sound does not work", () => {
  test("can still start a match, and has sound from the click where it works again", async () => {
    broken = "device";
    const s = duel(), p = player();
    for (broken of ["device", "halfway"]) { p.unlock(); p.play("order"); p.apply(); p.frame(s, 0, 0, above(s), true); p.reset(); }
    expect(heard()).toEqual([]);
    broken = "asleep"; // the browser does not allow it yet
    p.unlock();
    await new Promise((r) => setTimeout(r));
    broken = "";
    p.unlock();
    p.play("order");
    expect([now.state, heard()]).toEqual(["running", ["order"]]);
  });

  test("a saved volume that is no number gives the usual volume", () => {
    const prefs = { volume: null as unknown as number, muted: false }, p = player(prefs);
    p.play("order");
    expect([prefs.volume, heard()]).toEqual([0.7, ["order"]]);
    prefs.volume = "loud" as unknown as number;
    expect(() => new Sound(prefs).unlock()).not.toThrow();
  });

  test("a browser without Web Audio gets no error either", async () => {
    try {
      delete world.AudioContext; delete world.AudioBuffer;
      const p = new Sound({ volume: 0.7, muted: false });
      await p.prepare();
      p.unlock(); p.play("order");
    } finally { Object.assign(world, fakes); }
  });
});
