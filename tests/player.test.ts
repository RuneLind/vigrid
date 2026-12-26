import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Sound } from "../src/audio/audio.ts";
import { Voices, type Ear, type SoundId } from "../src/audio/mix.ts";
import { Sim, type Fx, type Unit } from "../src/sim/sim.ts";

// A stand-in for the browser's sound: it remembers what was started and where it leads. Like the real one, it takes only finite numbers.
const finite = (...v: number[]) => { if (!v.every(Number.isFinite)) throw new TypeError("not a finite number"); };
class Param { constructor(public value: number) { finite(value); } /** how long it takes to get there */ slow = 0; setTargetAtTime(v: number, t: number, k: number): void { finite(v, t, k); this.value = v; this.slow = k; } }
class Knot {
  gain: Param; pan: Param; frequency: Param; to: unknown[] = [];
  /** A place that sounds only pass through later, as an echo. */
  readonly late: boolean = false;
  constructor(readonly context: unknown, o: { gain?: number; pan?: number; frequency?: number } = {}) { this.gain = new Param(o.gain ?? 1); this.pan = new Param(o.pan ?? 0); this.frequency = new Param(o.frequency ?? 350); }
  connect<T>(n: T): T { this.to.push(n); return n; }
  /** Does it lead straight to the loudspeakers, not only by way of the echo? */
  out(): boolean { return this.to.some((n) => n === now.destination || (n instanceof Knot && !n.late && n.out())); }
  echoes(): boolean { return this.to.some((n) => n instanceof Knot && (n.late ? n.to.length > 0 : n.echoes())); }
  disconnect(): void {}
}
/** A volume. */
class Level extends Knot {}
class Clip { private y: Float32Array; constructor(readonly o: { length: number; sampleRate: number }) { this.y = new Float32Array(o.length); } get duration(): number { return this.o.length / this.o.sampleRate; } copyToChannel(): void {} getChannelData(): Float32Array { return this.y; } }
class Tape extends Knot {
  buffer: Clip; loop: boolean; stopped = false; onended: (() => void) | null = null;
  constructor(c: unknown, o: { buffer: Clip; loop?: boolean; playbackRate?: number }) { super(c); finite(o.playbackRate ?? 1); this.buffer = o.buffer; this.loop = !!o.loop; }
  start(t = 0): void { finite(t); started.push(this); }
  stop(t = 0): void { finite(t); this.stopped = true; }
}
class Context {
  currentTime = 1; state = "suspended"; sampleRate = 48000; destination = {};
  constructor() { if (broken === "device") throw new Error("NotSupportedError"); now = this; open++; }
  resume(): Promise<void> { if (broken === "asleep") return Promise.reject(new Error("not allowed")); this.state = "running"; return Promise.resolve(); }
  suspend(): Promise<void> { if (broken === "awake") return Promise.reject(new Error("not allowed")); this.state = "suspended"; return Promise.resolve(); }
  close(): Promise<void> { open--; return Promise.resolve(); }
  createBuffer(_: number, length: number, sampleRate: number): Clip { return new Clip({ length, sampleRate }); }
}
/** Fails when the sound is half set up. */
class Hall extends Knot { override readonly late = true; constructor(c: unknown) { super(c); if (broken === "halfway") throw new Error("NotSupportedError"); } }
let started: Tape[] = [], now: Context, open = 0, broken = "", takes: Map<SoundId | "work", Clip[]>;
const page = { hidden: false, turn: [] as (() => void)[], addEventListener(_: string, f: () => void) { this.turn.push(f); }, show(on: boolean) { this.hidden = !on; for (const f of this.turn) f(); } };
const fakes: Record<string, unknown> = { AudioContext: Context, AudioBuffer: Clip, AudioBufferSourceNode: Tape, GainNode: Level, StereoPannerNode: Knot, BiquadFilterNode: Knot, ConvolverNode: Hall, DynamicsCompressorNode: Knot, document: page };
const world = globalThis as unknown as Record<string, unknown>, before = Object.fromEntries(Object.keys(fakes).map((k) => [k, world[k]]));
type Inside = { takes: typeof takes; voices: Voices; playing: { size: number } };
const inside = (s: Sound) => s as unknown as Inside;

beforeAll(async () => { Object.assign(world, fakes); const s = new Sound({ volume: 0.7, muted: false }); await s.prepare(); takes = inside(s).takes; });
afterAll(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete world[k]; else world[k] = v; });
beforeEach(() => { started = []; broken = ""; page.turn = []; page.hidden = false; });

/** A sound player with all its sounds ready, after the first click. */
const player = (prefs = { volume: 0.7, muted: false }) => { const s = new Sound(prefs); inside(s).takes = takes; s.unlock(); return s; };
const nameOf = (t: Tape) => [...takes].find(([, list]) => list.includes(t.buffer))![0];
/** What was started since the last time, and can be heard. */
const heard = () => started.splice(0).filter((t) => t.out()).map(nameOf);
const duel = () => { const s = new Sim(7, [{ name: "a" }, { name: "b" }]); s.step(); s.fx.length = 0; return s; };
/** The volume of a sound: the first one on its way out. */
const volume = (n: Knot): Param => (n instanceof Level ? n.gain : volume(n.to[0] as Knot));
const hurt = (s: Sim, u: Unit) => (s as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(u, 1, 1 - u.owner);
const above = (s: Sim, dist = 200): Ear => { const b = s.commander(0)!; return { x: b.x, z: b.z, dist, wide: dist * 0.7, turn: 0 }; };

describe("what the player is told", () => {
  test("is heard in the loudest battle, and no battle sound cuts it off", () => {
    const s = duel(), b = s.commander(0)!, p = player(), ear = above(s, 60);
    const roar = (k: number) => {
      const fx: Fx[] = [];
      for (const x of [-60, 0, 60]) { for (const kind of ["laser", "shell", "arty", "missile", "bomb"] as const) fx.push({ k: "muzzle", by: 0, kind, x: b.x + x, y: 0, z: b.z, big: 1.2 * k }); for (const big of [0.8, 1.2, 1.8]) fx.push({ k: "boom", x: b.x + x, y: 0, z: b.z, big: big * k }); fx.push({ k: "muzzle", by: 0, kind: "laser", x: b.x + x, y: 0, z: b.z, big: 2 * k }); }
      s.fx = fx; now.currentTime += 0.1; p.frame(s, 0, 0, ear, true);
    };
    for (let i = 0; i < 12; i++) roar(1);
    expect(inside(p).voices.count).toBe(32); // no room for more
    const first = started.splice(0);
    expect(first.filter((t) => !t.stopped).length).toBeGreaterThanOrEqual(32); // and all that have a voice are playing
    for (const id of ["select", "order", "refused", "place", "built", "alarm", "warning"] as const) p.play(id);
    const mine = started.slice();
    expect(heard()).toEqual(["select", "order", "refused", "place", "built", "alarm", "warning"]);
    // one that is louder takes the place of one other
    const cut = () => [...first, ...mine].filter((t) => t.stopped).length, sofar = cut();
    s.fx = [{ k: "boom", x: b.x, y: 0, z: b.z, big: 7 }]; p.frame(s, 0, 0, ear, true);
    const doom = started.slice();
    expect([heard(), cut() - sofar]).toEqual([["doom"], 1]);
    expect([doom[0]!.echoes(), mine.some((t) => t.echoes())]).toEqual([true, false]); // the field has an echo, the headset has none
    for (let i = 0; i < 12; i++) roar(1 + i / 4);
    const all = [...first, ...mine, ...doom, ...started];
    expect(mine.filter((t) => t.stopped).map(nameOf)).toEqual([]);
    expect(inside(p).voices.count).toBe(32);
    // what has ended is let go of
    for (const t of all) t.onended?.();
    expect(inside(p).playing.size).toBe(0);
  });

  test("the alarm goes on for as long as the commander is being hit", () => {
    const s = duel(), p = player(), b = s.commander(0)!, foe = s.commander(1)!, run = (seconds: number, hit?: () => void) => { for (let i = 0; i < seconds * 10; i++) { s.step(); s.fx.length = 0; if (i % 5 === 0) hit?.(); now.currentTime += 0.1; p.frame(s, 0, 0, above(s), true); } return heard().filter((id) => id === "alarm").length; };
    b.hp = foe.hp = 1e6;
    expect(run(99, () => hurt(s, b))).toBe(10); // at once, and then every ten seconds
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
    p.play("select"); p.play("won"); p.play("alarm");
    b.job = { kind: "reclaim", id: 1 };
    s.tick = 50; s.players[0]!.news = [{ tick: 40, kind: "lost", def: "engineer" } as never];
    s.fx = [{ k: "boom", x: b.x, y: 0, z: b.z, big: 7 }];
    p.frame(s, 0, 0, above(s), true);
    now.currentTime += 0.5;
    const old = started.slice(), names = old.map(nameOf);
    expect(names).toEqual(["select", "won", "alarm", "doom", "warning", "work"]);
    old[0]!.onended?.(); // the click is over, the others are not
    const loud = () => old.slice(1).map(volume);
    expect(loud().every((g) => g.value > 0)).toBe(true);
    p.reset();
    // the hum stays, without a sound. The others fade out before they stop.
    expect(old.map((t) => t.stopped)).toEqual([false, true, true, true, true, false]);
    expect(loud().map((g) => [g.value, g.slow > 0.005 && g.slow < 0.2])).toEqual(loud().map(() => [0, true]));
    expect(inside(p).voices.count).toBe(0);
    started = [];
    const next = duel(); next.tick = 5; next.players[0]!.news = [{ tick: 3, kind: "lost", def: "engineer" } as never];
    p.frame(next, 0, 0, above(next), true);
    expect(heard()).toEqual(["warning"]); // it begins at tick 0 again
    p.play("alarm");
    expect(heard()).toEqual(["alarm"]);
    expect(started.length).toBe(0);
  });
});

describe("a computer whose sound does not work", () => {
  test("can still start a match, and has sound from the click where it works again", async () => {
    broken = "device";
    const s = duel(), p = player();
    const before = open;
    for (broken of ["device", "halfway"]) { p.unlock(); p.play("order"); p.apply(); p.frame(s, 0, 0, above(s), true); p.reset(); }
    expect([heard(), open]).toEqual([[], before]); // a browser gives only so many of them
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
    player(prefs).play("order");
    expect([prefs.volume, heard()]).toEqual([0.7, ["order"]]);
  });

  test("sleeps while the page is hidden, and may fail to wake up", async () => {
    const p = player(), lost: unknown[] = [], note = (e: unknown) => { lost.push(e); };
    page.show(false);
    p.unlock();
    expect(now.state).toBe("suspended"); // a click from a script, say
    page.show(true);
    expect(now.state).toBe("running");
    process.on("unhandledRejection", note);
    broken = "awake"; page.show(false);
    broken = ""; page.show(false);
    broken = "asleep"; page.show(true);
    await new Promise((r) => setTimeout(r, 5));
    process.off("unhandledRejection", note);
    expect([lost, now.state]).toEqual([[], "suspended"]);
    broken = "";
    p.unlock();
    p.play("order");
    expect([now.state, heard()]).toEqual(["running", ["order"]]);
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
