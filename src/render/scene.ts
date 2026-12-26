import * as THREE from "three";
import { CELL, DEFS, TICK, wasOnce, type DefId, type UnitDef } from "../sim/defs.ts";
import { angleDiff, type Order, type Sim, type Unit, type Wreck } from "../sim/sim.ts";
import { Bands } from "./bands.ts";
import { Beyond, FARTHEST } from "./beyond.ts";
import { DRAWN, FOV, StrategicCamera } from "./camera.ts";
import { Cover } from "./cover.ts";
import { Detail } from "./detail.ts";
import { Beams, Particles, Shade } from "./fx.ts";
import { showFight } from "./fight.ts";
import { Frame } from "./frame.ts";
import { grain } from "./grain.ts";
import { Guns } from "./guns.ts";
import { ICON_BLIP, ICON_SPOT, ICON_WRECK, Sprites, iconIndex, iconSize } from "./icons.ts";
import type { Level } from "./kit.ts";
import type { Part } from "./legs.ts";
import { WRECKED, unitMaterial } from "./material.ts";
import { berth, model, seam, seat, shape, solid, type PartName } from "./models.ts";
import { KINDS, growth } from "./plants.ts";
import { Routes, type Plan } from "./routes.ts";
import { building, explored, inSight, lookers, partInSight } from "./sight.ts";
import { Lines, Rings } from "./signs.ts";
import { skins } from "./skins.ts";
import { SKY, SUN } from "./sky.ts";
import { Terrain, shared } from "./terrain.ts";
import { Traces } from "./traces.ts";

export const TEAM = ["#3fa9dc", "#ee6234"];
const teamColor = TEAM.map((c) => new THREE.Color(c));
const NANO = new THREE.Color("#7dffb0"), TRACER = new THREE.Color("#ffc46b"), MISSILE = new THREE.Color("#ffe2b0");
const GREY = new THREE.Color("#8a949b"), SPOT = new THREE.Color("#e7d08c"), WRECK = new THREE.Color("#98a2a8");
const HP = [new THREE.Color("#e2483a"), new THREE.Color("#e6b13c"), new THREE.Color("#62c466")], PROG = new THREE.Color("#7dffb0");

/** Models are drawn in full when the camera is nearer than the first of these, and further out in the simpler versions, see `Level` in `kit.ts`. The same for their shadows. Buildings are large, and show their walls as far out as `WALLS`. */
const SEEN = [170, 400, 560], CAST = [0, 150, 400], WALLS = 740;
/** From a low angle one sees all the way across the map. What is further away than this shows its hit points only if it is selected or pointed at. */
const BARS = 800;
/** How good the picture is. A film has time for more than a match, see `film/`. */
export interface Quality {
  /** how many triangles all models together may have. A larger battle is drawn with simpler versions */
  budget: number;
  /** dots along an edge of the picture that the shadows are made from, and how much more land than usual it covers */
  shadow: number; cast: number;
  /** from a free angle: how much further away than usual things still have their detail */
  sharp: number;
}
const USUAL: Quality = { budget: 1e6, shadow: 2048, cast: 1, sharp: 1 };
// Shadows fade out where they end, or one would see the line from a low angle.
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replaceAll("return mix( 1.0, shadow, shadowIntensity );", "vec2 rim = abs(shadowCoord.xy*2. - 1.); return mix(1., shadow, shadowIntensity*(1. - smoothstep(.84, 1., max(rim.x, rim.y))));");
/** How many seconds a turret flies that a blast has thrown off. */
const TOSS = 1.15;
const UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1);

/** What the player interface wants drawn on top of the world this frame. */
export interface Overlay {
  /** a side, or `ALL` or `BOTH` in `sight.ts` */
  viewer: number;
  selected: Set<number>;
  hover: number;
  place: { def: DefId; at: { x: number; z: number }[]; ok: boolean[] } | null;
  line: { x: number; z: number }[] | null;
  /** Shift is held: show every queued order, not only the current one */
  showOrders: boolean;
  /** somebody else plays the viewer's side: show all it has on order, or that of the selected units */
  plans: boolean;
  /** what the next click would add to the queue */
  next: Order[];
}

/** Every instance of one model part, drawn in a single call. */
export class Batch {
  mesh: THREE.InstancedMesh;
  private team!: THREE.InstancedBufferAttribute;
  private info!: THREE.InstancedBufferAttribute;
  n = 0;
  building = false;
  /** how many versions simpler than the nearest ones it is drawn, because it is further away */
  step = 0;
  private lod: Level = 3;
  private far: Level = 1;
  /** The lowest and the highest point of the model. */
  private low: number; private top: number;
  /** @param depth what its shadow is drawn with. None: it has no shadow */
  constructor(private geo: THREE.BufferGeometry, private mat: THREE.Material, private scene: THREE.Scene, private depth: THREE.Material | null, private cap = 32) {
    geo.computeBoundingBox();
    this.low = geo.boundingBox!.min.y; this.top = geo.boundingBox!.max.y;
    this.mesh = this.alloc();
  }
  private alloc(): THREE.InstancedMesh {
    const g = this.geo.clone();
    this.team = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
    for (const a of [this.team, this.info]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("iTeam", this.team);
    g.setAttribute("iInfo", this.info);
    const m = new THREE.InstancedMesh(g, this.mat, this.cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.castShadow = m.receiveShadow = !!this.depth;
    if (this.depth) m.customDepthMaterial = this.depth;
    // the shadow of an aerial or a bolt shows only close up
    const pick = (lod: Level) => { const r = (g.userData.lod as { start: number; count: number }[])[lod]!; g.setDrawRange(r.start, r.count); };
    m.onBeforeShadow = () => pick(this.far);
    m.onAfterShadow = () => pick(this.lod);
    m.frustumCulled = false;
    this.scene.add(m);
    return m;
  }
  /** @param ground how high the land under it lies: mud sticks to what is near it. The rest: see `COPY` in `material.ts` */
  put(mat: THREE.Matrix4, team: THREE.Color, progress: number, flash: number, state: number, share = progress, ground = mat.elements[13]!): void {
    if (this.n >= this.cap) {
      const old = this.mesh, t = this.team.array, i = this.info.array;
      this.cap *= 2;
      this.mesh = this.alloc();
      this.mesh.instanceMatrix.array.set(old.instanceMatrix.array); this.team.array.set(t); this.info.array.set(i);
      this.scene.remove(old);
      old.geometry.dispose();
      old.dispose();
    }
    mat.toArray(this.mesh.instanceMatrix.array, this.n * 16);
    this.team.setXYZW(this.n, team.r, team.g, team.b, ground);
    this.info.setXYZW(this.n, progress, flash, this.low + (this.top - this.low) * share, state);
    this.n++;
  }
  /** How many triangles its copies would have. */
  weight(lod: Level): number { return (this.n * this.geo.userData.lod[lod].count) / 3; }
  /** @param lod which version of the model to draw. far: which one its shadow is made from */
  end(lod: Level, far: Level): void {
    this.lod = lod; this.far = far;
    const r = (this.mesh.geometry.userData.lod as { start: number; count: number }[])[lod]!;
    this.mesh.geometry.setDrawRange(r.start, r.count);
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) this.mesh.instanceMatrix.needsUpdate = this.team.needsUpdate = this.info.needsUpdate = true;
    this.n = 0;
  }
}

/** Makes pictures, plants and models ahead of time, one after the other, while the player is still in the menu. Otherwise the match starts late, and stops for a moment when a model is first seen. */
export function prepare(): void {
  const jobs = [grain, skins, ...KINDS.map((k) => () => growth(k)), ...(Object.keys(DEFS) as DefId[]).map((id) => () => model(id))], next = () => { const job = jobs.shift(); if (job) { job(); setTimeout(next, 15); } };
  setTimeout(next, 200);
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const lerpA = (a: number, b: number, k: number) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; };
export const ORDER_COLOR: Record<Order["t"], number> = { move: 0x7fd6ff, attackMove: 0xff8a5c, patrol: 0xb3a1ff, attack: 0xff4a3a, overcharge: 0xffd23a, guard: 0x8fe0a8, repair: 0x7dffb0, reclaim: 0xd6e07a, build: 0x7dffb0 };

export class Scene3D {
  readonly cam: StrategicCamera;
  readonly gl: THREE.WebGLRenderer;
  /** milliseconds spent per frame, smoothed */
  frameMs = 16;
  private scene = new THREE.Scene();
  /** fire and smoke, and what is drawn for the player: see `Frame` */
  private air = new THREE.Scene();
  private signs = new THREE.Scene();
  private frame = new Frame();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 5, 8000);
  private sun = new THREE.DirectionalLight(0xffefd8, 4.9);
  private terrain: Terrain;
  private routes: Routes;
  private bands: Bands;
  /** the routes on screen, for the stop badges */
  plan: Plan = { legs: [], stops: [] };
  private parts = new Map<string, Batch>();
  private skin = unitMaterial();
  private fx = new Particles();
  private beams = new Beams();
  private shade = new Shade();
  private traces: Traces;
  private guns: Guns;
  private cover: Cover;
  /** what lies outside the map. Made when somebody first looks that way */
  private beyond: Beyond | null = null;
  /** see `draw` in `Frame` */
  private haze = new THREE.Vector2();
  private icons = new Sprites("icons", 2600);
  private bars = new Sprites("bars", 900);
  private rings: Rings;
  private lines = new Lines(30000);
  private fogVersion = -1;
  /** whose fog lies there. Null before the first frame */
  private fogViewer: number | null = null;
  private time = 0;
  /** the time of the match, and how much of it has passed since the last frame */
  private now = 0;
  private passed = 0;
  /** how long the machines of a building have worked */
  private clocks = new WeakMap<Unit, number>();
  /** where the arm of the builder ends that was drawn last */
  private tool: THREE.Vector3 | null = null;
  /** which version of the models was drawn last */
  private level: Level = 3;
  /** see `step` in `Batch`: for what is drawn next */
  private step = 0;
  /** dots of the canvas for each CSS pixel, 2 at most */
  private ratio = Math.min(window.devicePixelRatio || 1, 2);
  private detail = new Detail(this.ratio);
  private shake = 0;
  private o = new THREE.Object3D();
  private m2 = new THREE.Matrix4();
  private m3 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private up = new THREE.Vector3();
  private v = new THREE.Vector3();
  private tip = new THREE.Vector3();
  private e = new THREE.Euler();
  private c = new THREE.Color();

  constructor(private canvas: HTMLCanvasElement, private sim: Sim, cam?: StrategicCamera, private quality = USUAL) {
    this.cam = cam ?? new StrategicCamera((x, z) => sim.height(x, z), sim.map.size);
    this.rings = new Rings(700, this.cam);
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: "high-performance" }); // `Frame` has both of its own
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.12;
    this.gl.info.autoReset = false; // a frame is drawn in several steps
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.scene.background = new THREE.Color("#1d2327"); // comes out as #0c1115 once the frame has fitted it to the screen
    this.skin.paint.envMap = sky(this.gl);
    canvas.addEventListener("webglcontextrestored", this.repaint);
    this.skin.paint.envMapIntensity = 0.75;
    this.scene.add(new THREE.HemisphereLight(0xaec5e7, 0x7d7560, 2.1), this.sun, this.sun.target);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(quality.shadow);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = (1.2 * 2048) / quality.shadow;
    this.terrain = new Terrain(sim.map);
    this.routes = new Routes(sim);
    this.bands = new Bands((x, z) => sim.height(x, z));
    this.cover = new Cover(sim.map);
    this.traces = new Traces(sim, this.fx, this.terrain.woods, this.gl.capabilities.maxTextureSize);
    this.guns = new Guns(sim);
    this.scene.add(this.terrain.group, this.cover.group, this.shade.mesh, this.beams.mesh);
    this.air.add(this.fx.mesh);
    this.signs.add(this.bands.group, this.rings.mesh, this.lines.mesh, this.icons.mesh, this.bars.mesh);
    this.frame.look(this.detail.look);
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.gl.setPixelRatio(this.ratio);
    this.gl.setSize(w, h, false);
    this.frame.resize(w, h, this.ratio);
    this.cam.w = w; this.cam.h = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const s of [this.icons, this.bars, this.lines]) s.uView.value.set(w, h);
  }

  /** The browser took the graphics card away for a while, and with it the sky and the land that were painted there. three.js brings back the rest, but for the marks on the ground: they start afresh. */
  private repaint = (): void => { this.skin.paint.envMap = sky(this.gl); this.terrain.lost(); this.beyond?.lost(); };
  dispose(): void { this.canvas.removeEventListener("webglcontextrestored", this.repaint); this.traces.dispose(); this.terrain.dispose(); this.beyond?.dispose(); this.frame.dispose(); this.gl.dispose(); }

  /** @param sketch a see-through model, which throws no shadow */
  private part(id: DefId, which: PartName, sketch = false): Batch | null {
    const key = id + which + sketch + this.step;
    let b = this.parts.get(key);
    if (!b) {
      const g = shape(id, which);
      if (!g) return null;
      this.parts.set(key, (b = new Batch(g, this.skin.paint, this.scene, sketch ? null : this.skin.depth)));
      b.building = DEFS[id].cls === "building"; b.step = this.step;
    }
    return b;
  }

  private circle(x: number, z: number, r: number, color: number): void {
    const n = Math.max(24, Math.min(96, Math.round(r / 3))), h = (a: number) => { const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r; return [px, this.sim.height(px, pz) + 1.5, pz] as const; };
    let p = h(0);
    for (let i = 1; i <= n; i++) { const q = h((i / n) * Math.PI * 2); this.lines.put(...p, ...q, color); p = q; }
  }

  /** alpha: how far we are between the last two sim ticks. dt: real seconds, which go on while the match is paused. spent: seconds from the last frame to this one, however many, how many of them the page worked, and whether it was shown. */
  render(alpha: number, dt: number, ov: Overlay, spent = { all: dt, page: 0, seen: true }): void {
    const { sim, cam } = this, t0 = performance.now(), look = this.detail.frame(spent.all, spent.page, spent.seen);
    if (look) this.frame.look(look);
    this.time += dt;
    shared.uTime.value = this.time;
    cam.update(dt);
    const now = (sim.tick + alpha) * TICK;
    this.passed = Math.max(0, Math.min(0.5, now - this.now)); this.now = now;
    const strat = cam.strategic, near = cam.dist < DRAWN;
    shared.uStrat.value = strat;

    if (ov.viewer !== this.fogViewer && ov.viewer >= 0 && this.fogViewer !== null) { this.terrain.forget(); this.traces.forget(); this.fx.forget(); this.beams.forget(); this.shake = 0; }
    if (sim.fogVersion !== this.fogVersion || ov.viewer !== this.fogViewer) {
      this.fogVersion = sim.fogVersion; this.fogViewer = ov.viewer;
      this.terrain.setFog(lookers(sim, ov.viewer));
    }
    const view = cam.bounds(60, this.quality.sharp), pxScale = 1 / cam.unitsPerPixel;
    const ground = ov.viewer < 0 ? sim.nav : this.routes.known(ov.viewer);
    this.terrain.update(dt, ground, cam.dist, view, this.passed);
    this.cover.update(cam.x, cam.z, cam.dist, view);
    this.traces.frame(alpha, dt, ov.viewer);

    for (const l of [this.beams, this.icons, this.bars, this.rings, this.lines]) l.begin();
    this.guns.begin(now);
    const { free } = view, inView = (x: number, z: number) => x > view.x0 && x < view.x1 && z > view.z0 && z < view.z1 && (!free || free.sees(x, sim.height(x, z) + 20, z, 80));
    const stepAt = (x: number, y: number, z: number) => { if (!free) return 0; const d = free.far(x, y, z) * 0.87; return SEEN.filter((far) => d > far).length; };
    if (strat > 0.02) {
      for (const s of sim.map.spots) if (ov.viewer < 0 ? sim.spotOwner(s.id) === undefined : sim.spotLooksFree(ov.viewer, s))
        this.icons.put(s.x, sim.height(s.x, s.z), s.z, SPOT, ICON_SPOT, 7, strat * 0.9);
    }
    for (const w of sim.wrecks.values()) {
      if (!inView(w.x, w.z) || !explored(sim, ov.viewer, w.x, w.z)) continue;
      if (near) {
        const y = sim.height(w.x, w.z);
        this.step = stepAt(w.x, y, w.z);
        // what an upgrade added would stick out through a building on top, so the wreck then lies as low as before the upgrade
        this.drawWreck(w, y, w.def.from && ground.occupied[ground.cell(w.x, w.z)] ? DEFS[w.def.from] : w.def);
        // on the ground, although the wreck itself has sunk into it askew
        this.contact(w.def, this.m3.compose(this.v.set(w.x, y, w.z), this.lie(w.x, w.z, w.def.radius, w.heading), ONE));
        if (cam.dist < 900) this.traces.fire(w, y);
      } else if (w.full > 80) this.icons.put(w.x, sim.height(w.x, w.z), w.z, WRECK, ICON_WRECK, 5, strat * 0.55);
    }

    for (const u of sim.units) {
      if (u.dead) continue;
      const seen = ov.viewer < 0 || sim.sees(ov.viewer, u);
      const x = lerp(u.px, u.x, alpha), z = lerp(u.pz, u.z, alpha), y = lerp(u.py, u.y, alpha);
      if (!inView(x, z)) continue;
      const col = teamColor[u.owner]!;
      if (!seen) {
        if (!sim.players[ov.viewer]!.ghosts.has(u.id) && sim.detects(ov.viewer, u)) this.icons.put(x, y + 4, z, this.c.copy(col).lerp(GREY, 0.35), ICON_BLIP, 9, 0.85);
        continue;
      }
      if (u.def.cls === "building") this.terrain.wear(u.id, u.x, u.z, u.def.size * CELL / 2);
      const sel = ov.selected.has(u.id);
      this.step = stepAt(x, y, z);
      if (near) this.drawUnit(u, x, y, z, alpha, col);
      if (strat > 0.02) this.icons.put(x, y + u.def.height * 0.5, z, col, iconIndex(u.def.id), iconSize(u.def.id), strat, sel ? 1 : 0);
      if (sel || ov.hover === u.id) {
        if (strat < 0.7) this.rings.put(x, y, z, u.def.radius * (u.def.cls === "building" ? 1.25 : 1.35) + 1, sel ? (u.owner === ov.viewer || ov.viewer < 0 ? HP[2]! : HP[0]!) : GREY);
      }
      const hurt = u.hp < u.def.hp * 0.995, asked = sel || ov.hover === u.id, far = free?.far(x, y, z) ?? 0;
      if (strat < 0.6 && (asked || (far < BARS && ((hurt && u.progress >= 1) || u.progress < 1 || u.making)))) {
        const px = free ? (pxScale * cam.dist) / far : pxScale, w = Math.max(11, u.def.radius * px * 1.05), k = u.hp / u.def.hp;
        const up = u.def.radius * px * (u.def.cls === "building" ? 0.75 : 1) * lerp(1, Math.sin(cam.tilt), cam.free) + 7;
        if (u.progress < 1) this.bars.put(x, y + u.def.height, z, PROG, u.progress, w, up);
        else {
          if (hurt || asked) this.bars.put(x, y + u.def.height, z, HP[k > 0.6 ? 2 : k > 0.3 ? 1 : 0]!, k, w, up);
          if (u.making && (u.owner === ov.viewer || ov.viewer < 0)) this.bars.put(x, y + u.def.height, z, PROG, Math.min(1, u.making.progress), w, up - 6);
        }
      }
      if (u.job && near) this.nano(u, x, y, z, ov.viewer);
    }

    if (ov.viewer >= 0) for (const g of sim.players[ov.viewer]!.ghosts.values()) {
      if (!inView(g.x, g.z)) continue;
      const u = sim.get(g.id);
      if (u && sim.sees(ov.viewer, u)) continue;
      const y = sim.height(g.x, g.z);
      this.terrain.wear(g.id, g.x, g.z, g.def.size * CELL / 2);
      this.step = stepAt(g.x, y, g.z);
      if (near) { this.o.position.set(g.x, y, g.z); this.o.rotation.set(0, 0, 0); this.o.scale.setScalar(1); this.o.updateMatrix(); this.part(g.def.id, "body")!.put(this.o.matrix, teamColor[g.owner]!, 1, 0, 1); }
      if (strat > 0.02) this.icons.put(g.x, y, g.z, this.c.copy(teamColor[g.owner]!).multiplyScalar(0.6), iconIndex(g.def.id), iconSize(g.def.id), strat * 0.8);
    }

    this.step = 0;
    this.shake = Math.min(9, this.shake + showFight(sim, ov.viewer, this.time, cam, { guns: this.guns, beams: this.beams, fx: this.fx, traces: this.traces }));
    this.drawProjectiles(alpha, ov.viewer, inView);
    this.drawRoutes(ov, near);
    if (ov.place) this.drawPlacement(ov.place, ov.viewer);
    if (ov.line && ov.line.length > 1) for (let i = 1; i < ov.line.length; i++) { const a = ov.line[i - 1]!, b = ov.line[i]!; this.lines.put(a.x, sim.height(a.x, a.z) + 2, a.z, b.x, sim.height(b.x, b.z) + 2, b.z, 0x9fe8ff); }
    if (ov.selected.size <= 12) for (const id of ov.selected) { const u = sim.get(id); if (u?.def.weapon && (u.def.cls === "building" || ov.selected.size === 1)) this.circle(u.x, u.z, u.def.weapon.range, 0x8a3b2c); }

    this.level = this.pick(free ? 0 : cam.dist);
    const cast = free ? 3 : CAST.filter((d) => cam.dist < d).length;
    for (const b of this.parts.values()) { const q = Math.max(this.level - b.step, +(b.building && (!!free || cam.dist < WALLS))); b.end(q as Level, Math.min(cast, Math.max(0, q - 1)) as Level); }
    this.beams.end(this.time);
    for (const l of [this.shade, this.icons, this.bars, this.rings, this.lines]) l.end();
    this.fx.update(this.time);

    this.placeCamera(dt);
    this.traces.paint(this.gl);
    this.terrain.paint(this.gl);
    if (cam.free) this.beyond!.update(this.gl, cam.pose.at, this.time, this.quality.sharp);
    this.fx.light(this.camera);
    this.frame.draw(this.gl, this.scene, this.air, this.signs, this.camera, cam.dist, strat, this.haze);
    this.frameMs += (performance.now() - t0 - this.frameMs) * 0.05;
  }

  /** The best version of the models that this distance deserves and the graphics card can take. */
  private pick(dist: number): Level {
    const { budget } = this.quality;
    for (let q = SEEN.filter((d) => dist < d).length; q > 0; q--) {
      let all = 0;
      for (const b of this.parts.values()) all += b.weight(Math.max(0, q - b.step) as Level);
      if (all < (q <= this.level ? budget : budget * 0.8)) return q as Level; // not back and forth between two of them
    }
    return 0;
  }

  private drawUnit(u: Unit, x: number, y: number, z: number, alpha: number, col: THREE.Color): void {
    const h = lerpA(u.pheading, u.heading, alpha), o = this.o, sim = this.sim, d = u.def, md0 = model(d.id), { legs } = md0;
    o.scale.setScalar(1); o.position.set(x, y, z);
    this.tool = null;
    if (legs) {
      const s = this.traces.gait.sway(u, legs, alpha);
      o.rotation.set(s.tip * 0.07, h, 0, "YXZ"); o.position.set(x + Math.cos(h) * s.side, y + s.up, z - Math.sin(h) * s.side);
    } else if (d.cls === "ground" && this.cam.dist < 700) {
      o.quaternion.copy(this.lie(x, z, d.radius, h));
    } else if (d.cls === "air") o.rotation.set(0, h, -Math.max(-0.7, Math.min(0.7, lerpA(0, u.heading - u.pheading, 1) * 3.2)), "YXZ");
    else o.rotation.set(0, d.cls === "building" ? 0 : h, 0);
    o.updateMatrix();
    const flash = Math.max(0, 1 - (sim.tick + alpha - u.lastHit) / 1.6), p = u.progress >= 1 ? 1 : u.progress, up = u.making && DEFS[u.making.def].from ? u.making.progress : 0;
    this.part(d.id, "body")!.put(o.matrix, col, p + up, flash, d.cls === "ground" ? -this.traces.roll(u, x, z, h) : -this.clock(u), solid(d.id, "body", p), y);
    if (legs) this.drawLegs(u, d, o.matrix, alpha, y, col, p, flash);
    else if (d.cls !== "air") this.contact(d, o.matrix);
    if (d.cls === "ground" && this.cam.dist < 620) this.traces.dust(u, x, y, z, h);
    const t = this.part(d.id, "turret");
    if (t) {
      const spin = d.id === "radar" ? this.time * 0.9 : lerpA(u.pturret, u.turret, alpha) - (d.cls === "building" ? 0 : h);
      seat(this.m2, md0, spin).premultiply(o.matrix);
      t.put(this.m2, col, p, flash, this.guns.kick(u), solid(d.id, "turret", p), y);
      this.guns.aim(u, o.matrix, d.cls === "building" ? 0 : h);
      const tool = md0.turret!.userData.tool as [number, number, number] | null;
      if (tool && u.job) this.tool = this.tip.set(...tool).applyMatrix4(this.m2);
    }
    if (u.making && d.cls === "building") {
      const md = DEFS[u.making.def], pr = Math.min(0.999, u.making.progress), floor = berth(md.id);
      // what an upgrade adds rises on the factory itself. Anything else stands on its floor
      if (md.from) this.part(md.id, "extra")!.put(o.matrix, col, pr, flash, 0, solid(md.id, "extra", pr), y);
      else { o.position.set(x, y + floor, z + 6); o.rotation.set(0, 0, 0); o.updateMatrix(); this.part(md.id, "body")!.put(o.matrix, col, pr, 0, 0, solid(md.id, "body", pr)); }
      if (model(md.id).legs) this.drawLegs(null, md, o.matrix, alpha, y + floor, col, pr, 0);
      const mt = this.part(md.id, "turret");
      if (mt) { seat(this.m2, model(md.id)).premultiply(o.matrix); mt.put(this.m2, col, pr, 0, 0, solid(md.id, "turret", pr)); }
      if (building(this.sim, u) && this.cam.dist < 700) for (const s of [-1, 1]) {
        const a = this.time * 3 + s;
        const [tx, ty, tz] = md.from ? seam(md.id, pr, s * (18 + Math.sin(a * 0.7) * 14), Math.sin(a * 0.4) * 34) : [Math.sin(a * 1.7) * md.radius * 0.6, 6 + pr * md.height, 6 + Math.cos(a * 1.3) * md.radius * 0.6];
        // under the cranes of a factory, or from the two lamps behind an extractor
        this.beams.put(x + s * d.radius * 0.6, y + (d.build ? 20 : 7), z + (d.build ? Math.sin(a) * 16 : -9.6), x + tx, y + ty, z + tz, 0.5, NANO, 0.55);
      }
    }
    if (u.hp < d.hp * 0.45 && p >= 1 && Math.random() < 0.09 && this.cam.dist < 900) this.fx.add(x, y + d.height * 0.7, z, (Math.random() - 0.5) * 4, 9, (Math.random() - 0.5) * 4, 1.4, d.radius * 0.3, d.radius * 0.9, -1, 0.04, 0.04, 0.045, 0);
  }

  /** @param u the unit, or nothing for one that is still being made. ground: where its feet are, or how high the floor is that it is made on */
  private drawLegs(u: Unit | null, d: UnitDef, body: THREE.Matrix4, alpha: number, ground: number, col: THREE.Color, p: number, flash: number, state = 0): void {
    const l = model(d.id).legs!, big = l.shade;
    this.traces.gait.pose(u, l, body, alpha, ground, (part: Part, at) => {
      this.part(d.id, part)!.put(at, col, p, flash, state, solid(d.id, part, p), ground);
      if (part === "foot") this.shade.put(this.m3.makeScale(big, 1, big).setPosition(at.elements[12]!, (u ? this.sim.height(at.elements[12]!, at.elements[14]!) : ground) + 0.3, at.elements[14]!));
    });
  }

  /** How long the machines of a building have worked. They stand still while it has nothing to do. */
  private clock(u: Unit): number {
    if (u.def.cls !== "building" || u.progress < 1) return 0;
    let c = this.clocks.get(u) ?? (u.id * 1.7) % 9;
    if (wasOnce(u.def, "mex") || building(this.sim, u)) c += this.passed;
    this.clocks.set(u, c);
    return c;
  }

  /** What is left of something: burnt out and askew. The blast may have thrown its turret off. */
  private drawWreck(w: Wreck, y: number, d: UnitDef): void {
    const { o } = this, m = model(d.id), luck = (k: number) => (((Math.sin(w.id * 12.9898 + k * 78.233) * 43758.5453) % 1) + 1) % 1, state = WRECKED + this.traces.heat(w), r = d.radius;
    o.scale.setScalar(1);
    if (d.cls === "building") {
      o.position.set(w.x, y, w.z); o.rotation.set(0, 0, 0); o.updateMatrix();
      this.part(d.id, "body")!.put(o.matrix, GREY, 1, -0.55, state);
    } else {
      const low = m.legs ? m.legs.hips[0]![1] * 0.72 : d.height * 0.1;
      o.quaternion.copy(this.lie(w.x, w.z, r, w.heading)).multiply(this.q.setFromEuler(this.e.set((luck(1) - 0.4) * 0.22, 0, (luck(2) - 0.5) * 0.34, "YXZ"))); o.position.set(w.x, y - low, w.z); o.updateMatrix();
      this.part(d.id, "body")!.put(o.matrix, GREY, 1, 0, state, 1, y);
      if (m.legs) this.drawLegs(null, d, o.matrix, 1, y, GREY, 1, 0, state);
    }
    const t = this.part(d.id, "turret");
    if (!t) return;
    this.m2.makeRotationFromEuler(this.e.set(0.09 + luck(3) * 0.1, luck(4) * 6.28, (luck(5) - 0.5) * 0.24, "YXZ")).setPosition(0, (m.ty ?? 0) * (d.cls === "building" ? 0.5 : 0.94), m.tz ?? 0).premultiply(o.matrix);
    if (luck(6) < 0.55 || d.cls === "building" || m.legs) { t.put(this.m2, GREY, 1, 0, state, 1, y); return; }
    // thrown up, turning over, and down beside the hull
    const k = Math.min(1, this.traces.age(w) / TOSS), way = luck(7) * 6.28, far = r * (1.5 + luck(8)), x = w.x + Math.sin(way) * far, z = w.z + Math.cos(way) * far, end = this.sim.height(x, z) + r * 0.22, from = this.m2.elements;
    const roll = (Math.PI * (luck(9) < 0.5 ? 0.62 : 1.05) + (1 - k) * -7) * (k < 1 ? k : 1);
    this.m3.makeRotationFromEuler(this.e.set(roll, luck(4) * 6.28 + k * 2.4, luck(5) - 0.5, "YXZ")).setPosition(from[12]! + (x - from[12]!) * k, from[13]! + (end - from[13]!) * k + 4 * k * (1 - k) * r * 3.4, from[14]! + (z - from[14]!) * k);
    t.put(this.m3, GREY, 1, 0, state, 1, y);
  }

  /** How a thing of this size lies on the slope, heading that way. */
  private lie(x: number, z: number, r: number, h: number): THREE.Quaternion {
    const { sim, up } = this;
    up.set(sim.height(x - r, z) - sim.height(x + r, z), r * 2, sim.height(x, z - r) - sim.height(x, z + r)).normalize();
    return this.q2.setFromUnitVectors(UP, up).multiply(this.q.setFromAxisAngle(UP, h));
  }
  /** Shade under a thing. `at` is where it stands. */
  private contact(d: UnitDef, at: THREE.Matrix4): void {
    const s = d.cls === "building" ? d.size * CELL * 0.72 : d.radius * 1.25;
    this.shade.put(this.m2.makeScale(s, 1, s * (d.cls === "building" ? 1 : 1.2)).setPosition(0, 0.25, 0).premultiply(at));
  }

  private nano(u: Unit, x: number, y: number, z: number, viewer: number): void {
    const j = u.job!, t = this.time * 9 + u.id;
    const w = j.kind === "reclaim" ? this.sim.wrecks.get(j.id) : undefined, v = w ?? this.sim.get(j.id);
    if (!v) return;
    const way = Math.atan2(v.x - x, v.z - z), away = Math.abs(angleDiff(u.turret, way)) > 0.9;
    if (away && !u.target) return; // still turning round to its work
    // while it shoots at something behind it, the beams start at its near side: they must not go through its own body
    const side = u.def.radius * 0.8, from: [number, number, number] = this.tool && !away ? [this.tool.x, this.tool.y, this.tool.z] : [x + Math.sin(way) * side, y + u.def.height * 0.6, z + Math.cos(way) * side];
    const r = v.def.radius * 0.6, h = ("progress" in v ? Math.max(0.1, v.progress) : 0.4) * v.def.height, ty = this.sim.height(v.x, v.z);
    for (let k = 0; k < 2; k++) {
      const a = t * (0.7 + k * 0.5) + k * 2, p = [v.x + Math.sin(a) * r, ty + h * (0.5 + 0.5 * Math.sin(a * 1.3)), v.z + Math.cos(a * 0.8) * r] as const;
      const line = partInSight(this.sim, viewer, from, p, u.owner);
      if (line) this.beams.put(...line[0], ...line[1], 0.55, j.kind === "reclaim" ? SPOT : NANO, 0.5);
      if (Math.random() < 0.25 && inSight(this.sim, viewer, p[0], p[2], u.owner)) this.fx.add(...p, (Math.random() - 0.5) * 8, 6, (Math.random() - 0.5) * 8, 0.4, 1, 0.2, 0, 0.5, 1.4, 0.8, 1);
    }
  }

  private drawProjectiles(alpha: number, viewer: number, inView: (x: number, z: number) => boolean): void {
    for (const p of this.sim.projectiles) {
      const [x, y, z] = this.guns.shell(p, alpha);
      if (!inView(x, z) || (viewer >= 0 && !this.sim.sees(viewer, { owner: p.owner, x, z }))) continue;
      const dx = p.x - p.px, dy = p.y - p.py, dz = p.z - p.pz, L = Math.hypot(dx, dy, dz) || 1, len = p.kind === "bomb" ? 3 : p.kind === "missile" ? 5 : 11;
      this.beams.put(x - (dx / L) * len, y - (dy / L) * len, z - (dz / L) * len, x, y, z, p.kind === "arty" || p.damage > 200 ? 0.62 : p.kind === "bomb" ? 0.8 : 0.4, p.kind === "missile" ? MISSILE : TRACER, 1);
      if (p.kind === "missile" && Math.random() < 0.6 && this.cam.dist < 1100) this.fx.add(x, y, z, 0, 2, 0, 0.6, 1, 3.2, 0, 0.16, 0.16, 0.17, 0);
    }
  }

  /** The way ahead of the selected units: all of it with Shift held, else a faint line to the current order. For a side that somebody else plays always all of it, and of every unit when none is selected. */
  private drawRoutes(ov: Overlay, near: boolean): void {
    let mine: Unit[] = [];
    const full = ov.showOrders || ov.plans;
    for (const id of ov.selected) { const u = this.sim.get(id); if (u && u.owner === ov.viewer) mine.push(u); }
    if (ov.plans && !mine.length) mine = this.sim.units.filter((u) => u.owner === ov.viewer && !u.dead);
    this.plan = this.routes.plan(ov.viewer, mine, full ? ov.next : [], full);
    const px = this.cam.unitsPerPixel;
    this.bands.begin(this.time, Math.max(full ? 4.2 : 1.3, px * (full ? 7 : 2)), px, full);
    for (const l of this.plan.legs) this.bands.put(l, ORDER_COLOR[l.t]);
    if (full) for (const s of this.plan.stops) for (const p of s.stands) this.bands.link(p, s, ORDER_COLOR[s.t]);
    this.bands.end();
    if (full) for (const s of this.plan.stops) if (s.def && !s.next && !s.begun) this.sketch(s.def, s, teamColor[ov.viewer]!, ORDER_COLOR.build, near);
  }

  /** See-through model on its footprint, for a building that is only planned. */
  private sketch(id: DefId, at: { x: number; z: number }, team: THREE.Color, outline: number, near = true): void {
    const d = DEFS[id], s = d.size * 8, y = this.sim.height(at.x, at.z);
    if (near) {
      this.o.position.set(at.x, y + 0.5, at.z); this.o.rotation.set(0, 0, 0); this.o.scale.setScalar(1); this.o.updateMatrix();
      this.part(id, "body", true)!.put(this.o.matrix, team, 0.0001, 0, 0);
      const t = this.part(id, "turret", true);
      if (t) { seat(this.m2, model(id)).premultiply(this.o.matrix); t.put(this.m2, team, 0.0001, 0, 0, 0); }
    }
    for (const [a, b, c, e] of [[-s, -s, s, -s], [s, -s, s, s], [s, s, -s, s], [-s, s, -s, -s]] as const) this.lines.put(at.x + a, y + 2, at.z + b, at.x + c, y + 2, at.z + e, outline);
  }

  private drawPlacement(p: NonNullable<Overlay["place"]>, viewer: number): void {
    const d = DEFS[p.def];
    p.at.forEach((a, i) => {
      this.sketch(p.def, a, p.ok[i] ? teamColor[Math.max(0, viewer)]! : HP[0]!, p.ok[i] ? 0x7dffb0 : 0xff4a3a);
      if (i === 0 && d.weapon) this.circle(a.x, a.z, d.weapon.range, 0xff8a5c);
      if (i === 0 && d.radar) this.circle(a.x, a.z, d.radar, 0x57c4ff);
    });
  }

  private placeCamera(dt: number): void {
    const c = this.cam, { at: p, f, r: right, u } = c.pose;
    this.shake *= Math.exp(-dt * 6);
    const sx = this.shake > 0.05 ? (Math.random() - 0.5) * this.shake : 0, sz = this.shake > 0.05 ? (Math.random() - 0.5) * this.shake : 0;
    const { free } = c;
    if (free) this.beyond ??= new Beyond(this.sim.map, this.scene);
    if (this.beyond) this.beyond.group.visible = free > 0;
    this.terrain.surrounded(free > 0);
    shared.uFree.value = this.beyond ? free : 0;
    this.haze.set(free * 0.00016, c.dist * 1.3);
    this.camera.near = Math.max(2, c.dist * (0.08 - 0.07 * free));
    this.camera.far = c.dist * 3 + 1200 + (free && FARTHEST(this.sim.map.size));
    this.camera.updateProjectionMatrix();
    this.camera.position.set(p.x + sx, p.y, p.z + sz);
    this.camera.quaternion.setFromRotationMatrix(this.m3.set(right.x, u.x, -f.x, 0, right.y, u.y, -f.y, 0, right.z, u.z, -f.z, 0, 0, 0, 0, 1));
    this.camera.updateMatrixWorld();
    // the shadow map follows the view and is skipped on the strategic map
    const on = c.dist < 1100;
    this.sun.castShadow = on;
    this.sun.shadow.intensity = Math.min(1, (1100 - c.dist) / 250);
    // from a low angle more land is in the picture, most of it beyond the middle
    const r = Math.min(760, Math.max(150, c.dist * (0.95 + 0.65 * free))) * this.quality.cast, snap = (r * 2) / this.quality.shadow * 8, on1 = free * r * 0.35;
    const fx = Math.round((c.x + Math.sin(c.turn) * on1) / snap) * snap, fz = Math.round((c.z - Math.cos(c.turn) * on1 - r * 0.15 * (1 - free)) / snap) * snap;
    this.sun.target.position.set(fx, 0, fz);
    const deep = Math.max(850, r * 1.15), s = this.sun.shadow.camera;
    this.sun.position.copy(SUN).multiplyScalar(deep).add(this.sun.target.position);
    if (s.right !== r) { s.left = s.bottom = -r; s.right = s.top = r; s.near = 10; s.far = deep * 2; s.updateProjectionMatrix(); }
    this.sun.target.updateMatrixWorld();
  }

  get info() { return { calls: this.gl.info.render.calls, tris: this.gl.info.render.triangles, ...this.detail.look, frameMs: this.frameMs }; }
}

/** What bare metal mirrors: the sky with the sun in it, over dark land. */
function sky(gl: THREE.WebGLRenderer): THREE.Texture {
  const made = new THREE.PMREMGenerator(gl), scene = new THREE.Scene();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: "varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.); }",
    fragmentShader: /* glsl */ `varying vec3 vD; ${SKY}
      void main(){ vec3 d = normalize(vD); float sun = max(0., dot(d, SUN));
        vec3 c = mix(skyLight(d) + vec3(1., .80, .52)*pow(sun, 60.)*5., mix(vec3(.20, .17, .12), vec3(.05, .05, .04), smoothstep(0., .5, -d.y)), 1.-smoothstep(-.05, .03, d.y));
        gl_FragColor = vec4(c, 1.); }`,
  }));
  scene.add(ball);
  const t = made.fromScene(scene, 0.01).texture;
  made.dispose(); ball.geometry.dispose(); ball.material.dispose();
  return t;
}
