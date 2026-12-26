/// <reference lib="dom" />
import * as THREE from "three";
import { FOV, type Vec } from "../src/render/camera.ts";
import { FIT, fill, pass, type Frame } from "../src/render/frame.ts";
import { Scene3D, type Overlay } from "../src/render/scene.ts";
import { ALL } from "../src/render/sight.ts";
import { TICK } from "../src/sim/defs.ts";
import { Rng } from "../src/sim/rng.ts";
import { Lens, sway } from "./lens.ts";
import { PICTURES } from "./pictures.ts";
import { SHOTS, rate } from "./shots.ts";
import { Sign } from "./sign.ts";
import { Take, framesIn } from "./take.ts";

/** What `film.ts` asks for. */
export interface Job {
  shot: string; w: number; h: number; fps: number;
  /** pictures laid over each other for one frame: what moves gets blurred by it, and edges get clean */
  parts: number;
  /** only so many frames, spread over the shot, or only those at these times, in seconds */
  only?: number | number[];
  /** without anything written on it */
  bare?: boolean;
}

const ws = new WebSocket(`ws://${location.host}/ws`), tell = (o: object) => ws.send(JSON.stringify(o)), say = (...log: unknown[]) => tell({ log });
await new Promise((r) => (ws.onopen = r));
const fail = (what: unknown) => tell({ error: what instanceof Error ? `${what.message}\n${what.stack}` : String(what) });
window.addEventListener("error", (e) => fail((e as ErrorEvent).error ?? (e as ErrorEvent).message));
window.addEventListener("unhandledrejection", (e) => fail((e as PromiseRejectionEvent).reason));
const complain = console.error; console.error = (...a: unknown[]) => { fail(a.map(String).join(" ")); complain(...a); };

const job = (await (await fetch("/job")).json()) as Job, shot = [...SHOTS, ...PICTURES].find((s) => s.name === job.shot)!;
const luck = new Rng(4242); Math.random = () => luck.next(); // smoke and sparks come out the same every time
const canvas = document.getElementById("world") as HTMLCanvasElement;
canvas.style.width = `${job.w}px`; canvas.style.height = `${job.h}px`;

/** How much of the height each black bar covers, for a picture that is 2.39 times as wide as high. */
const BARS = (1 - 16 / 9 / 2.39) / 2;

/** Lays the parts of a frame over each other, and develops the whole like a photograph. */
class Lab {
  private one: THREE.WebGLRenderTarget;
  private sum: THREE.WebGLRenderTarget;
  private add = pass({ tFrom: { value: null }, uShare: { value: 1 } }, "varying vec2 vUv; uniform sampler2D tFrom; uniform float uShare; void main(){ gl_FragColor = vec4(min(texture2D(tFrom, vUv).rgb, vec3(60.))*uShare, 1.); }", { transparent: true });
  readonly paper = document.createElement("canvas");
  readonly ink = this.paper.getContext("2d")!;
  private words = new THREE.CanvasTexture(this.paper);
  private print = pass({ tFrom: { value: null }, tWords: { value: this.words }, uFade: { value: 1 }, uFlash: { value: 0 }, uTime: { value: 0 }, uGain: { value: 1 }, uWarm: { value: 0 }, uBars: { value: 0 } }, /* glsl */ `varying vec2 vUv; uniform sampler2D tFrom, tWords; uniform float uFade, uFlash, uTime, uGain, uWarm, uBars;
    float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21) + uTime*7.13); p += dot(p, p + 45.32); return fract(p.x*p.y); }
    void main(){
      vec2 e = vUv - .5; vec3 c = texture2D(tFrom, vUv).rgb*uGain; c *= 1. - dot(e, e)*.32; c += uFlash*vec3(1.6, 1.35, 1.05);
      gl_FragColor = vec4(c, 1.);
      ${FIT}
      // a print, not a screen: deeper shadows with some blue in them, and warm light
      float l = dot(s, vec3(.3, .55, .15)); s = mix(s, s*s*(3. - 2.*s), .16); s += vec3(-.010, .000, .014)*(1. - l)*(1. - l); s *= mix(vec3(1.), vec3(1.035, 1.004, .955), smoothstep(.25, .9, l)); s = mix(s, s*vec3(1.08, 1., .88), uWarm);
      s += (hash(gl_FragCoord.xy) - .5)*.016*(1. - l*.6);
      s *= step(uBars, .5 - abs(vUv.y - .5));
      vec4 w = texture2D(tWords, vUv); s = s*uFade*(1. - w.a) + w.rgb;
      gl_FragColor = vec4(clamp(s, 0., 1.), 1.);
    }`);
  constructor(private gl: THREE.WebGLRenderer, readonly frame: Frame, w: number, h: number) {
    const soft = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false } as const;
    this.one = new THREE.WebGLRenderTarget(w, h, soft); this.sum = new THREE.WebGLRenderTarget(w, h, soft);
    frame.raw = this.one;
    // Smoothed edges are half of what is behind them, and there the smoke in between would be missing: a bright line. The parts, each a little beside the last, smooth them as well
    const world = (frame as unknown as { world: THREE.WebGLRenderTarget }).world; Object.defineProperty(world, "samples", { get: () => 0, set: () => {} }); world.dispose();
    this.paper.width = w; this.paper.height = h; this.words.colorSpace = THREE.NoColorSpace; this.words.premultiplyAlpha = true; this.words.generateMipmaps = false; this.words.minFilter = THREE.LinearFilter;
  }
  /** @param i which of the parts this is */
  lay(i: number, all: number): void {
    const { gl } = this, auto = gl.autoClear; gl.autoClear = false;
    this.add.blending = i ? THREE.AdditiveBlending : THREE.NoBlending; this.add.premultipliedAlpha = true; this.add.blendSrc = THREE.OneFactor;
    this.add.uniforms.tFrom!.value = this.one.texture; this.add.uniforms.uShare!.value = 1 / all; fill(gl, this.add, this.sum); gl.autoClear = auto;
  }
  develop(o: { fade: number; flash: number; time: number; gain: number; warm: number; bars: number; words: boolean }): void {
    const u = this.print.uniforms; u.tFrom!.value = this.sum.texture; u.uFade!.value = o.fade; u.uFlash!.value = o.flash; u.uTime!.value = o.time; u.uGain!.value = o.gain; u.uWarm!.value = o.warm; u.uBars!.value = o.bars;
    if (o.words) this.words.needsUpdate = true;
    fill(this.gl, this.print, null);
  }
}

const t0 = performance.now(), WARM = 9, S = 1 / job.fps, frames = framesIn(shot, job.fps), shutter = shot.still || job.parts < 2 ? 0 : 0.5 * Math.min(1, job.fps / 60); // as long as at 60 frames a second
const take = new Take(shot), { stage, eye } = take, { sim } = stage, lens = new Lens(eye.land, sim.map.size), way: Vec[] = [];
take.through(20, (f) => { if (!f.game && f.eye.y - eye.land(f.eye.x, f.eye.z) < 24) way.push(f.eye); });
const scene = new Scene3D(canvas, sim, lens, { budget: 1e9, shadow: 8192, cast: 4, sharp: 2.4 }), inner = scene as unknown as { frame: Frame; signs: THREE.Scene; bars: { mesh: THREE.Object3D }; camera: THREE.PerspectiveCamera; terrain: { woods: { stands: { kind: string; at: { m: THREE.Matrix4 }[]; stale: boolean }[]; trees: Map<number, unknown> } } };
scene.resize();
const gl = scene.gl.getContext() as WebGL2RenderingContext, card = String(gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")!.UNMASKED_RENDERER_WEBGL));
if (!card.includes("Metal")) say(`This is not drawn on the graphics card, but by ${card}`);
const lab = new Lab(scene.gl, inner.frame, job.w, job.h), ov: Overlay = { viewer: ALL, selected: new Set(), hover: 0, place: null, line: null, showOrders: false, plans: false, next: [] };
inner.bars.mesh.visible = false;
// The game shakes the picture from one frame to the next. Here it is a hand that is shaken, see `shaken`.
let blow = 0; Object.defineProperty(scene, "shake", { get: () => 0, set: (v: number) => { blow = Math.min(9, blow + Math.max(0, v)); } });
const sign = shot.sign && !job.bare ? new Sign((scene as unknown as { scene: THREE.Scene }).scene, shot.sign) : null;
const draw = (dt: number) => scene.render(take.alpha, dt, ov, { all: dt, page: 0, seen: false });

/** A blast shakes whoever holds the camera. */
function shaken(t: number): void {
  const { now: f } = lens; if (f.game) return;
  const k = Math.min(1, blow / 7) ** 1.3 * (shot.shake ?? 1), L = Math.hypot(f.to.x - f.eye.x, f.to.y - f.eye.y, f.to.z - f.eye.z), hand = shot.hand ?? 0.0016;
  const a = sway(t * 13, 1) * 0.018 * k + sway(t * 0.7, 4) * hand, b = sway(t * 15, 2) * 0.018 * k + sway(t * 0.8, 5) * hand, r = { x: -(f.to.z - f.eye.z) / L, z: (f.to.x - f.eye.x) / L };
  lens.now = { ...f, to: { x: f.to.x + r.x * a * L, y: f.to.y + b * L, z: f.to.z + r.z * a * L }, roll: (f.roll ?? 0) + sway(t * 11, 3) * 0.012 * k };
}

// what has happened before: tracks, wrecks and burnt ground, and at last also the smoke that hangs there when it begins
lens.sleep();
const first = Math.max(0, shot.from - WARM), room = shot.room ?? 8;
for (let t = 0; t < first; t += TICK) { take.go(t); draw(TICK); }
draw(TICK);
// no branches in the lens. They are taken away, and not pushed over, because one that lies there is still in front of a camera near the ground
const { woods } = inner.terrain, bare = [...way.map((p) => ({ x: p.x, z: p.z, r: room })), ...(shot.open ?? []).map(([along, across, r]) => ({ ...stage.at(along, across), r }))];
if (bare.length) for (const s of woods.stands) if (s.kind !== "ore") { s.at = s.at.filter((o) => { const e = o.m.elements; return bare.every((b) => Math.hypot(e[12]! - b.x, e[14]! - b.z) > b.r); }); s.stale = true; }
for (let t = first; t < shot.from; t += TICK / 2) { take.go(t); lens.look(take.at(0, shot.from), eye.land); draw(TICK / 2); }
blow = 0; take.go(shot.from);
const t1 = performance.now(), { only } = job, want = !only ? null : new Set(typeof only === "number" ? Array.from({ length: only }, (_, i) => Math.floor(((i + 0.5) / only) * frames)) : only.map((t) => Math.min(frames - 1, Math.round(t * job.fps)))), px = new Uint8Array(8 + job.w * job.h * 4), head = new DataView(px.buffer);
if (shot.words) await Promise.all([500, 600].map((w) => document.fonts.load(`${w} 40px "Barlow Condensed"`)));
let last = 0;
for (let f = 0; f < frames; f++) {
  const send = !want || want.has(f), parts = send ? job.parts * (shot.parts ?? 1) : 1;
  for (let i = 0; i < parts; i++) {
    const t = (f + ((i + 0.5) / parts) * shutter) * S, dt = Math.max(1e-5, t - last), speed = rate(shot, t);
    last = t; take.go(take.now + dt * speed); blow *= Math.exp(-dt * 3.2);
    const at = take.at(t, take.now), turn = i * 2.39996 + f * 1.7, r = Math.sqrt((i + 0.5) / parts) * (at.hole ?? 0);
    lens.look(at, eye.land); shaken(t); inner.camera.fov = at.fov ?? FOV; sign?.hang(lens, job.w / job.h);
    lens.off = parts > 1 && at.hole ? [Math.cos(turn) * r, Math.sin(turn) * r] : [0, 0];
    // each part a fraction of a dot beside the last one, so that edges come out clean
    if (parts > 1) inner.camera.setViewOffset(job.w, job.h, ((i * 0.7548776662) % 1) - 0.5, ((i * 0.569840291) % 1) - 0.5, job.w, job.h);
    draw(dt * speed);
    if (send) lab.lay(i, parts);
  }
  if (!send) continue;
  const t = f * S, left = shot.len - t, words = !!shot.words && !job.bare, bars = typeof shot.bars === "function" ? shot.bars(t) : shot.bars ?? 0;
  if (words) { lab.ink.clearRect(0, 0, job.w, job.h); lab.ink.save(); shot.words!(lab.ink, t, job.w, job.h); lab.ink.restore(); }
  lab.develop({ fade: Math.min(1, shot.fadeIn ? t / shot.fadeIn : 1, shot.fadeOut ? Math.max(0, left - S) / shot.fadeOut : 1), flash: shot.flash ? Math.max(0, 1 - t / 0.22) ** 2 * shot.flash : 0, time: f / 97, gain: shot.gain ?? 1, warm: shot.warm ?? 0, bars: bars * BARS, words });
  if (shot.icons) { inner.camera.clearViewOffset(); scene.gl.autoClear = false; scene.gl.setRenderTarget(null); scene.gl.render(inner.signs, inner.camera); scene.gl.autoClear = true; }
  gl.readPixels(0, 0, job.w, job.h, gl.RGBA, gl.UNSIGNED_BYTE, px, 8);
  head.setUint32(0, f, true); head.setUint32(4, frames, true);
  const next = new Promise((r) => (ws.onmessage = r)); ws.send(px); await next;
}
tell({ done: `${frames} frames, ${sim.units.length} units, ${(scene.info.tris / 1e6).toFixed(1)}M triangles. ${((t1 - t0) / 1000).toFixed(1)} s to begin, then ${((performance.now() - t1) / (want?.size ?? frames)).toFixed(0)} ms for each frame` });
