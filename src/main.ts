import { version } from "../server/version.ts" with { type: "macro" };
import { SkirmishAI, levelIncome, type Level } from "./ai/skirmish.ts";
import { Sound, type SoundPrefs } from "./audio/audio.ts";
import { Controls } from "./input/controls.ts";
import type { WheelPrefs } from "./input/wheel.ts";
import { GAPS, modelName } from "./llm/choices.ts";
import { LlmDriver } from "./llm/driver.ts";
import { mapTag } from "./record/log.ts";
import { pack } from "./record/pack.ts";
import { Recorder } from "./record/recorder.ts";
import { Shelf } from "./record/shelf.ts";
import { Scene3D, TEAM, prepare } from "./render/scene.ts";
import { BARE, OUTSETS, SIZES, TICK, USUAL, isOutset, isSize, type OutsetName, type SizeName } from "./sim/defs.ts";
import { generateMap } from "./sim/map.ts";
import { Sim } from "./sim/sim.ts";
import { Shown, clock } from "./ui/clock.ts";
import { keepEsc, toggleFull } from "./ui/full.ts";
import { History } from "./ui/graphs.ts";
import { Matches } from "./ui/matches.ts";
import { load, save } from "./ui/saved.ts";
import { Tree, owned } from "./ui/tree.ts";
import { $, Hud, drawMap, el, mmss } from "./ui/hud.ts";

type Who = "you" | "script" | "llm";
interface Side { who: Who; level: Level; model: string; effort: string; style: string; gap: number }
interface Setup { sides: [Side, Side]; seed: number; size: SizeName; outset: OutsetName; wait: boolean }

/** The code this page was made from. Bun's development server changes a page piece by piece, and then nobody knows. */
const VERSION = import.meta.hot ? "unknown" : version();

const prefs = load<WheelPrefs & SoundPrefs>("prefs", { scroll: "pan", zoomSpeed: 1, volume: 0.7, muted: false });
const sound = new Sound(prefs);
const shown = new Shown(document);
const side = (who: Who): Side => ({ who, level: "normal", model: "claude-opus-5-6", effort: "low", style: "", gap: 5 });
const setup: Setup = load("setup", { sides: [side("you"), side("llm")], seed: 7, size: USUAL, outset: BARE, wait: false } as Setup);
if (!isSize(setup.size)) setup.size = USUAL; // of another version of the game
if (!isOutset(setup.outset)) setup.outset = BARE;
let llm: { provider: string | null; models: string[]; efforts: string[] } = { provider: null, models: [], efforts: [] };
let served = true; // false on a static host such as GitHub Pages, where nothing can run an LLM
let match: Match | null = null;
const shelf = new Shelf(() => { for (const id of ["end-save", "menu-save"]) $(id).hidden = !shelf.offer; });

const nameOf = (s: Side) => (s.who === "you" ? "You" : s.who === "llm" ? modelName(s.model) : `Script AI (${s.level})`);

// ---------------------------------------------------------------- start screen

function sidesForm(): void {
  document.querySelectorAll<HTMLElement>(".side").forEach((box, i) => {
    const s = setup.sides[i as 0 | 1], other = setup.sides[(1 - i) as 0 | 1];
    const pick = (label: string, value: string, opts: [string, string][], set: (v: string) => void) => {
      const sel = el("select", {}, ...opts.map(([v, t]) => el("option", { value: v, textContent: t }))) as HTMLSelectElement;
      sel.value = value;
      sel.onchange = () => { set(sel.value); changed(); };
      return el("label", {}, label, sel);
    };
    const kids: Node[] = [
      el("h2", { textContent: i ? "Ember" : "Fjord" }),
      pick("Played by", s.who, [["you", "You"], ["llm", "An LLM"], ["script", "Script AI"]], (v) => { s.who = v as Who; if (v === "you" && other.who === "you") other.who = llm.provider ? "llm" : "script"; }),
    ];
    if (s.who === "script") kids.push(pick("Strength", s.level, [["easy", "Easy: slow, 75% income"], ["normal", "Normal: fair"], ["hard", "Hard: 135% income"]], (v) => (s.level = v as Level)));
    if (s.who === "llm") {
      kids.push(
        pick("Model", s.model, llm.models.map((m) => [m, modelName(m)]), (v) => (s.model = v)),
        pick("Reports to it", String(s.gap), GAPS, (v) => (s.gap = Number(v))),
      );
      const t = el("textarea", { value: s.style, maxLength: 500, placeholder: "Optional orders, such as: rush with raiders, or turtle and build a Jotun" }) as HTMLTextAreaElement;
      t.oninput = () => { s.style = t.value; save("setup", setup); };
      kids.push(el("label", {}, "How it should play", t));
    }
    const { mex, solar } = OUTSETS[setup.outset];
    if (s.who === "you") kids.push(el("p", { textContent: mex ? `You start with a commander, ${mex} extractors and ${solar} solar arrays. Build a land factory, then take more metal spots.` : "You start with a commander. Build extractors on the metal spots, solar arrays, then a land factory." }));
    box.replaceChildren(...kids);
  });
  const uses = setup.sides.some((s) => s.who === "llm");
  $("llm-note").replaceChildren(...(uses ? (llm.provider ? [el("label", {}, (() => { const c = el("input", { type: "checkbox", checked: setup.wait }) as HTMLInputElement; c.onchange = () => { setup.wait = c.checked; save("setup", setup); }; return c; })(), " Stop the clock while an LLM thinks"), ` (runs on: ${llm.provider})`] : [served ? "No LLM is available. Log in to Claude Code, or set ANTHROPIC_API_KEY, and restart the server." : "An LLM can only play when you run the game on your own machine. See github.com/RuneLind/idavoll."]) : []));
  ($("start") as HTMLButtonElement).disabled = uses && !llm.provider;
}
function changed(): void { save("setup", setup); sidesForm(); }

function preview(): void {
  const cv = $<HTMLCanvasElement>("preview"), c = cv.getContext("2d")!, m = generateMap(setup.seed, setup.size), k = 512 / m.size.world;
  drawMap(c, m, 512);
  c.fillStyle = "#e7d08c"; c.strokeStyle = "#0c1115"; c.lineWidth = 2;
  for (const s of m.spots) { c.beginPath(); c.arc(s.x * k, s.z * k, 4.5, 0, 7); c.fill(); c.stroke(); }
  m.starts.forEach((s, i) => { c.fillStyle = TEAM[i]!; c.beginPath(); for (let a = 0; a < 6; a++) c.lineTo(s.x * k + Math.sin(a * 1.047) * 13, s.z * k + Math.cos(a * 1.047) * 13); c.closePath(); c.fill(); c.stroke(); });
}

function showMenu(): void {
  if (match) { match.stop(); shelf.ended(); }
  match = null;
  $("menu").hidden = false;
  $("hud").hidden = true;
  sidesForm();
  preview();
}

/** Recorded matches, to read. Only from the menu, where no match goes on. */
const matches = new Matches($("matches"), () => served, () => shelf.offer?.rec, () => { $("menu").hidden = false; $("open-matches").focus(); });

// ----------------------------------------------------------------------- match

const SPEEDS = [0.5, 1, 2, 4];

class Match {
  readonly sim: Sim;
  readonly scene: Scene3D;
  readonly ctl: Controls;
  readonly hud: Hud;
  readonly drivers: LlmDriver[] = [];
  readonly history: History;
  readonly rec: Recorder;
  private scripts: SkirmishAI[] = [];
  paused = false;
  speed = 1;
  private acc = 0;
  private last = performance.now();
  /** seconds the last frame took, before the graphics card got it */
  private busy = 0;
  private raf = 0;
  private ended = false;

  constructor(readonly s: Setup) {
    // a WebGL context cannot be handed to a new renderer, so every match gets a fresh canvas
    const old = $("world"), canvas = old.cloneNode() as HTMLCanvasElement;
    old.replaceWith(canvas);
    const names = s.sides.map(nameOf);
    this.sim = new Sim(s.seed, s.sides.map((p, i) => ({ name: names[i]!, incomeMul: p.who === "script" ? levelIncome(p.level) : 1 })), s.size, s.outset);
    this.history = new History(this.sim);
    this.rec = new Recorder(this.sim, {
      version: VERSION, seed: s.seed, wait: s.wait,
      players: s.sides.map((p, i) => ({ name: names[i]!, incomeMul: this.sim.players[i]!.incomeMul, ...(p.who === "you" ? { who: "person" } : p.who === "script" ? { who: "script", level: p.level } : { who: "model", model: p.model, effort: p.effort, gap: p.gap, style: p.style }) })),
    });
    shelf.begin(this.rec, { seed: s.seed, size: this.sim.map.size.name, players: s.sides.map((p) => (p.who === "script" ? `script-${p.level}` : p.who === "llm" ? p.model : "you")) }, served);
    const me = s.sides.findIndex((p) => p.who === "you");
    s.sides.forEach((p, i) => {
      if (p.who === "script") this.scripts.push(new SkirmishAI(this.sim, i, p.level));
      if (p.who === "llm") this.drivers.push(new LlmDriver(this.sim, i, { ...p, wait: s.wait }, this.rec));
    });
    this.scene = new Scene3D(canvas, this.sim);
    this.ctl = new Controls(this.sim, this.scene, canvas, me, prefs, {
      speed: (d) => this.setSpeed(d), pause: () => this.togglePause(), help: () => openHelp(), tree: () => toggleTree(), full: toggleFull, changed: () => {}, sound: (id) => sound.play(id),
    });
    this.hud = new Hud(this.sim, this.scene, this.ctl, this.drivers, names, this.history);
    this.hud.resize();
    const at = this.sim.map.starts[Math.max(0, me)]!;
    if (me >= 0) { this.scene.cam.jump(at.x, at.z, this.sim.map.size.opening); this.scene.cam.flyTo(at.x, at.z, 360); this.ctl.select([this.sim.commander(me)!.id]); }
    canvas.focus();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  setSpeed(step: number): void { this.speed = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, SPEEDS.indexOf(this.speed) + step))]!; }
  togglePause(): void { this.paused = !this.paused; }

  private frame(now: number): void {
    const t0 = performance.now();
    this.raf = requestAnimationFrame((t) => this.frame(t));
    const all = Math.max(0, (now - this.last) / 1000), dt = Math.min(0.1, all);
    this.last = now;
    const waiting = this.s.wait && this.drivers.some((d) => d.busy) && !this.sim.over;
    const { run, paused } = clock({ paused: this.paused, help: ["controls", "tree"].some((id) => $<HTMLDialogElement>(id).open), waiting });
    if (run) {
      this.acc += dt * this.speed;
      let n = 0;
      while (this.acc >= TICK && n++ < 10) { this.step(); this.acc -= TICK; }
      if (this.acc >= TICK) this.acc = 0; // too slow to keep up: let the match lag, not the page
    }
    this.ctl.update(dt);
    const { cam } = this.scene;
    sound.frame(this.sim, this.ctl.overlay.viewer, this.ctl.eyes, { x: cam.x, z: cam.z, dist: cam.dist, wide: (cam.unitsPerPixel * cam.w) / 2, turn: cam.turn }, run && !this.sim.over);
    this.scene.render(Math.min(1, this.acc / TICK), dt, this.ctl.overlay, { all, page: this.busy, seen: shown.ask() });
    this.rec.look({ selected: this.ctl.overlay.selected, cam, viewer: this.ctl.overlay.viewer, paused, speed: this.speed });
    this.hud.update(dt, { paused: this.paused, speed: this.speed, waiting });
    if (this.sim.over && !this.ended) { this.ended = true; setTimeout(() => this === match && this.finish(), 2600); }
    this.busy = (performance.now() - t0) / 1000;
  }

  private step(): void {
    for (const d of this.drivers) d.tick();
    for (const a of this.scripts) a.tick();
    this.sim.step();
    this.rec.note();
    this.history.note();
  }

  private finish(): void {
    const { sim } = this, w = sim.over!.winner, me = this.ctl.side;
    this.ctl.setFog(false); this.ctl.look(-1); // lift the fog for a look around
    $("end-title").textContent = me < 0 ? `${sim.players[w]?.name ?? "Nobody"} wins` : w === me ? "Victory" : "Defeat";
    $("end-text").textContent = `${sim.players[1 - w]?.name === "You" ? "Your" : `${sim.players[1 - w]?.name}'s`} commander fell after ${mmss(sim.time)}.`;
    const row = (t: string, f: (p: Sim["players"][number]) => number) => el("tr", {}, el("td", { textContent: t }), ...sim.players.map((p) => el("td", { textContent: Math.round(f(p)).toLocaleString("en") })));
    $("end-stats").replaceChildren(el("tr", {}, el("th"), ...sim.players.map((p) => el("th", { textContent: p.name }))), row("Units and structures built", (p) => p.stats.built), row("Lost", (p) => p.stats.lost), row("Destroyed", (p) => p.stats.killed), row("Metal gathered", (p) => p.stats.metalMade), row("Enemy metal destroyed", (p) => p.stats.metalKilled));
    this.rec.end("over");
    shelf.ended();
    sound.play(me < 0 || w === me ? "won" : "lost");
    for (const id of ["controls", "tree"]) $<HTMLDialogElement>(id).close(); // or it would lie under this one, and Esc would close it first
    $<HTMLDialogElement>("end").showModal();
  }

  resize(): void { this.scene.resize(); this.hud.resize(); }
  stop(): void { this.rec.close(); cancelAnimationFrame(this.raf); sound.reset(); this.ctl.dispose(); for (const d of this.drivers) d.close(); this.scene.dispose(); }
}

function start(): void {
  sound.unlock();
  $("menu").hidden = true;
  $("hud").hidden = false;
  match?.stop();
  match = new Match(structuredClone(setup));
  (window as unknown as { idavoll: Match }).idavoll = match; // for the console and the browser test
}
/** Hands over the last recording as a file. */
async function saveRecording(): Promise<void> {
  const kept = shelf.offer;
  if (!kept) return;
  const a = el("a", { href: URL.createObjectURL(new Blob([await pack(kept.rec)])), download: `idavoll-${mapTag(kept.who.seed, kept.who.size)}-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-")}.idavoll` }) as HTMLAnchorElement;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
function openHelp(): void { $<HTMLSelectElement>("pref-scroll").value = prefs.scroll; $<HTMLInputElement>("pref-zoom").value = String(prefs.zoomSpeed); $<HTMLInputElement>("pref-volume").value = String(prefs.volume); $<HTMLInputElement>("pref-mute").checked = prefs.muted; $<HTMLDialogElement>("controls").showModal(); }

const tree = new Tree($<HTMLDialogElement>("tree"));
/** Opens the tech tree, or closes it. In a match it is about the side whose eyes one sees through. With both sides on show it is about one's own, or about nobody when one only watches. It begins with the type that is selected, but not with one of another side than it is about: what is remembered of a building may have become something else. */
function toggleTree(): void {
  const side = match?.ctl.eyes ?? -1, types = new Set(match?.ctl.selection.filter((u) => side < 0 || u.owner === side).map((u) => u.def.id));
  tree.toggle(TEAM[Math.max(0, side)]!, side < 0 ? null : { name: match!.sim.players[side]!.name, have: owned(match!.sim, side) }, types.size === 1 ? [...types][0] : undefined);
}

$("start").onclick = start;
$("open-tree").onclick = toggleTree;
$("show-tree").onclick = () => match?.ctl.tree();
$("open-matches").onclick = () => { $("menu").hidden = true; matches.show(); };
$("reroll").onclick = () => { setup.seed = 1 + Math.floor(Math.random() * 99999); $<HTMLInputElement>("seed").value = String(setup.seed); changed(); preview(); };
$<HTMLInputElement>("seed").value = String(setup.seed);
$("seed").onchange = () => { setup.seed = Math.min(99999, Math.max(1, Math.round(Number($<HTMLInputElement>("seed").value) || 7))); $<HTMLInputElement>("seed").value = String(setup.seed); changed(); preview(); };
const sizes = $<HTMLSelectElement>("size");
sizes.replaceChildren(...Object.values(SIZES).map((s) => el("option", { value: s.name, textContent: s.called })));
sizes.value = setup.size;
sizes.onchange = () => { setup.size = sizes.value as SizeName; changed(); preview(); };
const outsets = $<HTMLSelectElement>("outset");
outsets.replaceChildren(...Object.entries(OUTSETS).map(([value, o]) => el("option", { value, textContent: o.called })));
outsets.value = setup.outset;
outsets.onchange = () => { setup.outset = outsets.value as OutsetName; changed(); };
$("pause").onclick = () => match?.togglePause();
$("slower").onclick = () => match?.setSpeed(-1);
$("faster").onclick = () => match?.setSpeed(1);
$("help").onclick = () => match?.ctl.help();
$("quit").onclick = showMenu;
$("end-look").onclick = () => $<HTMLDialogElement>("end").close();
$("end-save").onclick = $("menu-save").onclick = () => void saveRecording();
$("end-menu").onclick = () => { $<HTMLDialogElement>("end").close(); showMenu(); };
$<HTMLSelectElement>("pref-scroll").onchange = (e) => { prefs.scroll = (e.target as HTMLSelectElement).value as WheelPrefs["scroll"]; save("prefs", prefs); };
$<HTMLInputElement>("pref-zoom").oninput = (e) => { prefs.zoomSpeed = Number((e.target as HTMLInputElement).value); save("prefs", prefs); };
const soundPref = () => { save("prefs", prefs); sound.unlock(); sound.apply(); sound.play("order"); };
$<HTMLInputElement>("pref-volume").oninput = (e) => { prefs.volume = Number((e.target as HTMLInputElement).value); soundPref(); };
$<HTMLInputElement>("pref-mute").onchange = (e) => { prefs.muted = (e.target as HTMLInputElement).checked; soundPref(); };
for (const t of ["pointerdown", "pointerup"]) addEventListener(t, () => match && sound.unlock()); // with a finger only the second counts as a click. some browsers put sound to sleep by themselves
// a focused button or checkbox would swallow Space and letters meant for the match
$("hud").addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("button, input[type=checkbox]") && $("hud").contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); }); // not what has the focus in a dialog that it opened
addEventListener("resize", () => match?.resize());
document.addEventListener("keydown", keepEsc);
// in a match the controls listen for this key
document.addEventListener("keydown", (e) => { if (!match && e.key.toLowerCase() === "f" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target as HTMLElement).closest?.("input:not([type=checkbox]), textarea, select")) void toggleFull(); });
addEventListener("pagehide", () => { match?.stop(); shelf.leave(); });

try { llm = await (await fetch("/api/llm")).json(); } catch { served = false; /* opened without the server: script AI still works */ }
void sound.prepare();
prepare();
for (const s of setup.sides) { if (!llm.models.includes(s.model)) s.model = llm.models[0] ?? s.model; if (s.who === "llm" && !llm.provider) s.who = "script"; }
showMenu();
