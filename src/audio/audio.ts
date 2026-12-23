import type { Sim } from "../sim/sim.ts";
import { AGAIN, Voices, alertFor, fresh, listen, underFire, workshop, type Ear, type SoundId } from "./mix.ts";
import { RATE, RECIPES, render } from "./synth.ts";

export interface SoundPrefs { volume: number; muted: boolean }

/** How loud the sounds are that belong to the player and not to a place on the map. */
const PLAIN: Partial<Record<SoundId, number>> = { select: 0.22, order: 0.2, refused: 0.4, place: 0.4, built: 0.35, alarm: 0.42, warning: 0.38, won: 0.55, lost: 0.55 };

/** Plays what `mix.ts` decides. A browser allows sound only after a click, so nothing is heard before `unlock`. */
export class Sound {
  private ctx: AudioContext | null = null;
  private takes = new Map<SoundId | "work", AudioBuffer[]>();
  private voices = new Voices();
  /** `key` is the voice; a message has none */
  private playing = new Set<{ key: number; src: AudioBufferSourceNode; gain: GainNode }>();
  private last = new Map<string, number>();
  private newsAt = 0;
  private hum: { gain: GainNode; pan: StereoPannerNode; tone: BiquadFilterNode } | null = null;
  private humAt = 0;
  private humming = 0;
  private field!: GainNode; private echo!: GainNode; private plain!: GainNode; private master!: GainNode;

  constructor(private prefs: SoundPrefs) {
    if (!Number.isFinite(prefs.volume)) prefs.volume = 0.7;
    // no frames run in a hidden tab, so nothing would stop a sound that repeats
    document.addEventListener("visibilitychange", () => { (document.hidden ? this.ctx?.suspend() : this.ctx?.resume())?.catch(() => {}); });
  }

  /** Computes the sounds, one at a time so the page stays quick, and the short ones first: clicks and alerts are needed at once. */
  async prepare(): Promise<void> {
    if (typeof AudioBuffer === "undefined") return;
    for (const id of (Object.keys(RECIPES) as (keyof typeof RECIPES)[]).sort((a, b) => RECIPES[a].len - RECIPES[b].len)) {
      const list: AudioBuffer[] = [];
      this.takes.set(id, list);
      for (let i = 0; i < RECIPES[id].takes; i++) {
        await new Promise((r) => setTimeout(r));
        const y = render(id, i), b = new AudioBuffer({ length: y.length, sampleRate: RATE, numberOfChannels: 1 });
        b.copyToChannel(y, 0);
        list.push(b);
      }
    }
  }

  /** Call from a click. A computer without working sound gets a silent game, and another try at the next click. */
  unlock(): void {
    try { if (!this.ctx) this.open(); } catch { this.ctx?.close().catch(() => {}); this.ctx = null; return; }
    if (this.ctx!.state !== "running" && !document.hidden) this.ctx!.resume().catch(() => {}); // not allowed yet
  }

  private open(): void {
    const c = (this.ctx = new AudioContext({ latencyHint: "interactive" }));
    this.master = new GainNode(c, { gain: 0 });
    const safety = new DynamicsCompressorNode(c, { threshold: -4, knee: 3, ratio: 20, attack: 0.002, release: 0.12 });
    // a battle is held together by this one; messages to the player go past it, so they stay clear
    const battle = new DynamicsCompressorNode(c, { threshold: -20, knee: 12, ratio: 4, attack: 0.004, release: 0.22 });
    this.field = new GainNode(c); this.echo = new GainNode(c); this.plain = new GainNode(c);
    const hall = new ConvolverNode(c, { buffer: this.valley(c) });
    this.field.connect(battle);
    this.echo.connect(hall).connect(battle);
    battle.connect(safety);
    this.plain.connect(safety);
    safety.connect(this.master).connect(c.destination);
    this.apply();
  }

  /** The echo of open ground: two seconds of noise that fades and gets duller. */
  private valley(c: AudioContext): AudioBuffer {
    const n = Math.round(c.sampleRate * 2), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let low = 0;
      for (let i = Math.round(0.025 * c.sampleRate); i < n; i++) { const t = i / c.sampleRate; low += (Math.random() * 2 - 1 - low) * (0.05 + 0.5 * Math.exp(-t * 3)); d[i] = low * Math.exp(-t * 2.6); }
    }
    return b;
  }

  /** After a change of volume or mute. */
  apply(): void {
    if (this.ctx) this.master.gain.setTargetAtTime(this.prefs.muted ? 0 : this.prefs.volume ** 1.7 * 1.25, this.ctx.currentTime, 0.02);
  }

  /** A sound for the player: a click, an order, an alert. */
  play(id: SoundId): void {
    const c = this.ctx;
    if (!c || this.prefs.muted || !this.takes.get(id)?.length) return;
    const now = c.currentTime;
    if (now - (this.last.get(id) ?? -99) < (AGAIN[id] ?? 0)) return;
    this.last.set(id, now);
    this.start(id, PLAIN[id] ?? 0.35, 0, id === "select" || id === "order" ? 0.98 + Math.random() * 0.04 : 1, 0, 0, this.plain);
  }

  /** Once per frame, before the renderer empties `sim.fx`. */
  frame(sim: Sim, viewer: number, me: number, ear: Ear, running: boolean): void {
    const news = me < 0 ? [] : sim.players[me]!.news.filter((n) => n.tick > this.newsAt), hit = underFire(sim, me, this.newsAt);
    this.newsAt = sim.tick;
    const c = this.ctx;
    if (!c || c.state !== "running" || this.prefs.muted) return;
    for (const q of fresh(listen(sim, viewer, ear, Math.random), this.last, c.currentTime)) this.start(q.id, q.gain, q.pan, q.rate, q.far, q.delay, this.field);
    if (hit) this.play("alarm");
    for (const n of news) { const id = alertFor(n); if (id) this.play(id); }
    if (c.currentTime - this.humAt > 0.15 || !running) { this.humAt = c.currentTime; this.work(running ? workshop(sim, viewer, ear) : { gain: 0, pan: 0, far: 0 }); }
  }

  /** Between two matches: nothing goes on from the old one but its echo, and the new one starts at tick 0. */
  reset(): void {
    for (const p of this.playing) this.fade(p);
    this.playing.clear(); this.last.clear();
    this.voices = new Voices();
    this.newsAt = 0;
    this.work({ gain: 0, pan: 0, far: 0 });
  }

  /** Stops a sound without a click in the ears. */
  private fade(v: { src: AudioBufferSourceNode; gain: GainNode }): void { const t = this.ctx!.currentTime; v.gain.gain.setTargetAtTime(0, t, 0.012); v.src.stop(t + 0.08); }

  private work(w: { gain: number; pan: number; far: number }): void {
    const c = this.ctx, b = this.takes.get("work")?.[0];
    if (!c || !b || (!w.gain && !this.humming)) return;
    this.humming = w.gain;
    if (!this.hum) {
      const src = new AudioBufferSourceNode(c, { buffer: b, loop: true }), tone = new BiquadFilterNode(c, { type: "lowpass" }), gain = new GainNode(c, { gain: 0 }), pan = new StereoPannerNode(c);
      src.connect(tone).connect(gain).connect(pan).connect(this.field);
      src.start();
      this.hum = { gain, pan, tone };
    }
    this.hum.gain.gain.setTargetAtTime(w.gain, c.currentTime, 0.12);
    if (!w.gain) return;
    this.hum.pan.pan.setTargetAtTime(w.pan, c.currentTime, 0.12);
    this.hum.tone.frequency.setTargetAtTime(dull(w.far), c.currentTime, 0.12);
  }

  private start(id: SoundId, gain: number, pan: number, rate: number, far: number, delay: number, to: GainNode): void {
    const c = this.ctx!, list = this.takes.get(id);
    if (!list?.length) return; // still being computed
    const b = list[Math.floor(Math.random() * list.length)]!, at = c.currentTime + delay;
    let key = -1; // what the player is told takes no voice from the battle, so nothing can crowd it out
    if (to === this.field) {
      const v = this.voices.take(id, gain, c.currentTime, delay + b.duration / rate);
      if (!v) return;
      for (const p of this.playing) if (p.key === v.drop) this.fade(p);
      key = v.key;
    }
    const src = new AudioBufferSourceNode(c, { buffer: b, playbackRate: rate }), g = new GainNode(c, { gain });
    let end: AudioNode = src;
    if (far > 0.04) end = end.connect(new BiquadFilterNode(c, { type: "lowpass", frequency: dull(far), Q: 0.4 }));
    end = end.connect(g);
    if (pan) end = end.connect(new StereoPannerNode(c, { pan }));
    end.connect(to);
    if (to === this.field) end.connect(new GainNode(c, { gain: 0.06 + far * 0.5 })).connect(this.echo);
    const me = { key, src, gain: g };
    src.onended = () => { this.playing.delete(me); src.disconnect(); };
    src.start(at);
    this.playing.add(me);
  }
}
/** Air takes the high notes first. */
const dull = (far: number): number => 17000 * 0.055 ** far;
