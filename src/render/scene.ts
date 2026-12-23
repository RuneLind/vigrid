import * as THREE from "three";
import { CELL, DEFS, WORLD, type DefId, type UnitDef } from "../sim/defs.ts";
import type { Order, Sim, Unit, Wreck } from "../sim/sim.ts";
import { Bands } from "./bands.ts";
import { StrategicCamera, FOV } from "./camera.ts";
import { Cover } from "./cover.ts";
import { Beams, Particles, Shade } from "./fx.ts";
import { ICON_BLIP, ICON_SPOT, ICON_WRECK, Sprites, iconIndex, iconSize } from "./icons.ts";
import { Marks } from "./marks.ts";
import { unitMaterial } from "./material.ts";
import { model } from "./models.ts";
import { Routes, type Plan } from "./routes.ts";
import { building, inSight } from "./sight.ts";
import { Terrain, shared } from "./terrain.ts";

export const TEAM = ["#3fa9dc", "#ee6234"];
const teamColor = TEAM.map((c) => new THREE.Color(c));
const teamBeam = [new THREE.Color("#57c4ff"), new THREE.Color("#ff7a3d")];
const NANO = new THREE.Color("#7dffb0"), TRACER = new THREE.Color("#ffc46b"), MISSILE = new THREE.Color("#ffe2b0");
const GREY = new THREE.Color("#8a949b"), SPOT = new THREE.Color("#e7d08c"), WRECK = new THREE.Color("#98a2a8");
const HP = [new THREE.Color("#e2483a"), new THREE.Color("#e6b13c"), new THREE.Color("#62c466")], PROG = new THREE.Color("#7dffb0");

/** Small parts are drawn when the camera is nearer than this. Icons begin to take over a little further out. */
const FINE = 560;
/** Seconds a wreck burns. */
const BURN = 22;

/** What the player interface wants drawn on top of the world this frame. */
export interface Overlay {
  /** -1 = spectator, sees everything */
  viewer: number;
  selected: Set<number>;
  hover: number;
  place: { def: DefId; at: { x: number; z: number }[]; ok: boolean[] } | null;
  line: { x: number; z: number }[] | null;
  /** Shift is held: show every queued order, not only the current one */
  showOrders: boolean;
  /** what the next click would add to the queue */
  next: Order[];
}

/** Every instance of one model part, drawn in a single call. */
class Batch {
  mesh: THREE.InstancedMesh;
  private team!: THREE.InstancedBufferAttribute;
  private info!: THREE.InstancedBufferAttribute;
  n = 0;
  constructor(private geo: THREE.BufferGeometry, private mat: THREE.Material, private scene: THREE.Scene, private shadow: boolean, private cap = 32) { this.mesh = this.alloc(); }
  private alloc(): THREE.InstancedMesh {
    const g = this.geo.clone();
    this.team = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3);
    this.info = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
    for (const a of [this.team, this.info]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("iTeam", this.team);
    g.setAttribute("iInfo", this.info);
    const m = new THREE.InstancedMesh(g, this.mat, this.cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.castShadow = m.receiveShadow = this.shadow;
    m.frustumCulled = false;
    this.scene.add(m);
    return m;
  }
  put(mat: THREE.Matrix4, team: THREE.Color, progress: number, flash: number, height: number, dim: number): void {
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
    this.team.setXYZ(this.n, team.r, team.g, team.b);
    this.info.setXYZW(this.n, progress, flash, height, dim);
    this.n++;
  }
  /** @param fine also draw the small parts, which come last in the model */
  end(fine: boolean): void {
    this.mesh.geometry.setDrawRange(0, fine ? Infinity : this.mesh.geometry.userData.far);
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) this.mesh.instanceMatrix.needsUpdate = this.team.needsUpdate = this.info.needsUpdate = true;
    this.n = 0;
  }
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
  private camera = new THREE.PerspectiveCamera(FOV, 1, 5, 8000);
  private sun = new THREE.DirectionalLight(0xfff0d8, 3.6);
  private terrain: Terrain;
  private routes: Routes;
  private bands: Bands;
  /** the routes on screen, for the stop badges */
  plan: Plan = { legs: [], stops: [] };
  private parts = new Map<string, Batch>();
  private mat = unitMaterial();
  private fx = new Particles();
  private beams = new Beams();
  private shade = new Shade();
  private marks = new Marks();
  private cover: Cover;
  /** where each unit last left a mark on the ground, and which foot is next */
  private prints = new Map<number, { x: number; z: number; left: boolean }>();
  /** when each wreck was made: it burns for a while */
  private burning = new Map<number, number>();
  private lastTick = -1;
  private icons = new Sprites("icons", 2600);
  private bars = new Sprites("bars", 900);
  private rings: THREE.InstancedMesh;
  private lines: THREE.LineSegments;
  private linePos = new Float32Array(60000 * 3);
  private lineCol = new Float32Array(60000 * 3);
  private nLine = 0;
  private fogVersion = -1;
  private fogViewer = -2;
  private time = 0;
  private ratio = 1;
  private slow = 0;
  private shake = 0;
  private o = new THREE.Object3D();
  private m2 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3();
  private c = new THREE.Color();
  /** how far each unit's tracks have run, within one link */
  private run = new WeakMap<Unit, number>();

  constructor(private canvas: HTMLCanvasElement, private sim: Sim) {
    this.cam = new StrategicCamera((x, z) => sim.height(x, z));
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.12;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.scene.background = new THREE.Color("#0c1115");
    this.mat.envMap = sky(this.gl);
    this.mat.envMapIntensity = 0.42;
    this.scene.add(new THREE.HemisphereLight(0xb8d0e6, 0x4c4a40, 1.7), this.sun, this.sun.target);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 1.2;
    this.terrain = new Terrain(sim.map);
    this.routes = new Routes(sim);
    this.bands = new Bands((x, z) => sim.height(x, z));
    this.cover = new Cover(sim.map.spots);
    this.scene.add(this.terrain.group, this.cover.group, this.shade.mesh, this.bands.group, this.fx.mesh, this.beams.mesh, this.icons.mesh, this.bars.mesh);
    const ring = new THREE.RingGeometry(0.93, 1.06, 40).rotateX(-Math.PI / 2);
    this.rings = new THREE.InstancedMesh(ring, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false, depthTest: false }), 700);
    this.rings.setColorAt(0, this.c);
    this.rings.frustumCulled = false;
    this.rings.renderOrder = 4;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(this.linePos, 3).setUsage(THREE.DynamicDrawUsage));
    lg.setAttribute("color", new THREE.BufferAttribute(this.lineCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthTest: false }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 8;
    this.scene.add(this.rings, this.lines);
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.gl.setPixelRatio(this.ratio);
    this.gl.setSize(w, h, false);
    this.cam.w = w; this.cam.h = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.icons.uView.value.set(w, h);
    this.bars.uView.value.set(w, h);
  }

  dispose(): void { this.marks.dispose(); this.gl.dispose(); }

  /** @param sketch a see-through model, which throws no shadow */
  private part(id: DefId, which: "body" | "turret", sketch = false): Batch | null {
    const key = id + which + sketch;
    let b = this.parts.get(key);
    if (!b) {
      const g = model(id)[which];
      if (!g) return null;
      this.parts.set(key, (b = new Batch(g, this.mat, this.scene, !sketch)));
    }
    return b;
  }

  private seg(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number): void {
    if (this.nLine + 2 > this.linePos.length / 3) return;
    this.c.setHex(color);
    for (const [x, y, z] of [[x0, y0, z0], [x1, y1, z1]] as const) {
      const i = this.nLine++ * 3;
      this.linePos[i] = x; this.linePos[i + 1] = y; this.linePos[i + 2] = z;
      this.lineCol[i] = this.c.r; this.lineCol[i + 1] = this.c.g; this.lineCol[i + 2] = this.c.b;
    }
  }
  private circle(x: number, z: number, r: number, color: number): void {
    const n = Math.max(24, Math.min(96, Math.round(r / 3))), h = (a: number) => { const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r; return [px, this.sim.height(px, pz) + 1.5, pz] as const; };
    let p = h(0);
    for (let i = 1; i <= n; i++) { const q = h((i / n) * Math.PI * 2); this.seg(...p, ...q, color); p = q; }
  }

  /** alpha: how far we are between the last two sim ticks. dt: real seconds, 0 while paused. */
  render(alpha: number, dt: number, ov: Overlay): void {
    const { sim, cam } = this, t0 = performance.now();
    this.time += dt;
    shared.uTime.value = this.time;
    cam.update(dt);
    const strat = cam.strategic, near = cam.dist < 1050;
    shared.uStrat.value = strat;

    if (sim.fogVersion !== this.fogVersion || ov.viewer !== this.fogViewer) {
      this.fogVersion = sim.fogVersion; this.fogViewer = ov.viewer;
      this.terrain.setFog(ov.viewer < 0 ? null : sim.players[ov.viewer]!);
    }
    this.terrain.update(dt, sim.nav, cam.dist < 1500);
    this.cover.update(cam.x, cam.z, cam.dist);
    this.consumeFx(ov.viewer);
    this.leaveMarks(ov.viewer);

    this.beams.begin(); this.icons.begin(); this.bars.begin();
    this.nLine = 0;
    let rings = 0;
    const view = cam.bounds(60), pxScale = 1 / cam.unitsPerPixel;
    const inView = (x: number, z: number) => x > view.x0 && x < view.x1 && z > view.z0 && z < view.z1;
    const ring = (x: number, y: number, z: number, r: number, color: THREE.Color) => {
      if (rings >= 700) return;
      this.o.position.set(x, y + 1, z); this.o.quaternion.identity(); this.o.scale.setScalar(r); this.o.updateMatrix();
      this.rings.setMatrixAt(rings, this.o.matrix); this.rings.setColorAt(rings++, color);
    };

    if (strat > 0.02) {
      for (const s of sim.map.spots) if (sim.spotOwner(s.id) === undefined || (ov.viewer >= 0 && sim.spotOwner(s.id) !== ov.viewer && !sim.players[ov.viewer]!.ghosts.size))
        this.icons.put(s.x, sim.height(s.x, s.z), s.z, SPOT, ICON_SPOT, 7, strat * 0.9);
    }
    for (const w of sim.wrecks.values()) {
      if (!inView(w.x, w.z) || (ov.viewer >= 0 && !sim.players[ov.viewer]!.explored[(Math.floor(w.z / 16)) * 128 + Math.floor(w.x / 16)])) continue;
      if (near) {
        const y = sim.height(w.x, w.z);
        this.o.position.set(w.x, y - (w.def.cls === "building" ? 0 : w.def.height * 0.18), w.z); const flat = w.def.cls === "building"; this.o.rotation.set(flat ? 0 : 0.12, w.heading, flat ? 0 : 0.16, "YXZ"); this.o.scale.set(1, flat ? 0.45 : 0.7, 1); this.o.updateMatrix();
        this.part(w.def.id, "body")!.put(this.o.matrix, GREY, 1, 0, w.def.height, 1);
        this.contact(w.def);
        if (dt > 0 && cam.dist < 900 && (ov.viewer < 0 || sim.sees(ov.viewer, { owner: -1, x: w.x, z: w.z }))) this.burn(w, y, dt);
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
      const sel = ov.selected.has(u.id);
      if (near) this.drawUnit(u, x, y, z, alpha, dt, col);
      if (strat > 0.02) this.icons.put(x, y + u.def.height * 0.5, z, col, iconIndex(u.def.id), iconSize(u.def.id), strat, sel ? 1 : 0);
      if (sel || ov.hover === u.id) {
        if (strat < 0.7) ring(x, y, z, u.def.radius * (u.def.cls === "building" ? 1.25 : 1.35) + 1, sel ? (u.owner === ov.viewer || ov.viewer < 0 ? HP[2]! : HP[0]!) : GREY);
      }
      const hurt = u.hp < u.def.hp * 0.995;
      if (strat < 0.6 && (sel || ov.hover === u.id || (hurt && u.progress >= 1) || u.progress < 1 || u.making)) {
        const w = Math.max(11, u.def.radius * pxScale * 1.05), k = u.hp / u.def.hp;
        const up = u.def.cls === "building" ? u.def.radius * pxScale * 0.75 + 7 : u.def.radius * pxScale + 7;
        if (u.progress < 1) this.bars.put(x, y + u.def.height, z, PROG, u.progress, w, up);
        else {
          if (sel || hurt || ov.hover === u.id) this.bars.put(x, y + u.def.height, z, HP[k > 0.6 ? 2 : k > 0.3 ? 1 : 0]!, k, w, up);
          if (u.making && (u.owner === ov.viewer || ov.viewer < 0)) this.bars.put(x, y + u.def.height, z, PROG, Math.min(1, u.making.progress), w, up - 6);
        }
      }
      if (u.job && near) this.nano(u, x, y, z);
    }

    if (ov.viewer >= 0) for (const g of sim.players[ov.viewer]!.ghosts.values()) {
      if (!inView(g.x, g.z)) continue;
      const u = sim.get(g.id);
      if (u && sim.sees(ov.viewer, u)) continue;
      const y = sim.height(g.x, g.z);
      if (near) { this.o.position.set(g.x, y, g.z); this.o.rotation.set(0, 0, 0); this.o.scale.setScalar(1); this.o.updateMatrix(); this.part(g.def.id, "body")!.put(this.o.matrix, teamColor[g.owner]!, 1, 0, g.def.height, 1); }
      if (strat > 0.02) this.icons.put(g.x, y, g.z, this.c.copy(teamColor[g.owner]!).multiplyScalar(0.6), iconIndex(g.def.id), iconSize(g.def.id), strat * 0.8);
    }

    this.drawProjectiles(alpha, ov.viewer, inView);
    this.drawRoutes(ov, near);
    if (ov.place) this.drawPlacement(ov.place, ov.viewer);
    if (ov.line && ov.line.length > 1) for (let i = 1; i < ov.line.length; i++) { const a = ov.line[i - 1]!, b = ov.line[i]!; this.seg(a.x, sim.height(a.x, a.z) + 2, a.z, b.x, sim.height(b.x, b.z) + 2, b.z, 0x9fe8ff); }
    if (ov.selected.size <= 12) for (const id of ov.selected) { const u = sim.get(id); if (u?.def.weapon && (u.def.cls === "building" || ov.selected.size === 1)) this.circle(u.x, u.z, u.def.weapon.range, 0x8a3b2c); }

    for (const b of this.parts.values()) b.end(cam.dist < FINE);
    this.shade.end(); this.beams.end(this.time); this.icons.end(); this.bars.end();
    this.fx.update(this.time);
    this.rings.count = rings;
    this.rings.visible = rings > 0;
    this.rings.instanceMatrix.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
    this.lines.geometry.setDrawRange(0, this.nLine);
    for (const n of ["position", "color"]) { const a = this.lines.geometry.getAttribute(n) as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, this.nLine * 3); a.needsUpdate = true; }

    this.placeCamera(dt);
    this.marks.paint(this.gl, dt);
    this.gl.render(this.scene, this.camera);
    this.adapt(dt, performance.now() - t0);
  }

  private drawUnit(u: Unit, x: number, y: number, z: number, alpha: number, dt: number, col: THREE.Color): void {
    const h = lerpA(u.pheading, u.heading, alpha), o = this.o, sim = this.sim, d = u.def;
    o.scale.setScalar(1);
    if (d.cls === "ground" && this.cam.dist < 700) {
      const r = d.radius, nx = sim.height(x - r, z) - sim.height(x + r, z), nz = sim.height(x, z - r) - sim.height(x, z + r);
      this.up.set(nx, r * 2, nz).normalize();
      o.quaternion.setFromUnitVectors(o.up, this.up).multiply(this.q.setFromAxisAngle(o.up, h));
    } else if (d.cls === "air") o.rotation.set(0, h, -Math.max(-0.7, Math.min(0.7, lerpA(0, u.heading - u.pheading, 1) * 3.2)), "YXZ");
    else o.rotation.set(0, d.cls === "building" ? 0 : h, 0);
    const bob = d.id === "commander" || d.id === "jotun" ? Math.abs(Math.sin(this.time * (d.id === "jotun" ? 2.6 : 6))) * Math.min(1, u.speed / 10) * d.radius * 0.07 : 0;
    o.position.set(x, y + bob, z);
    o.updateMatrix();
    const flash = Math.max(0, 1 - (sim.tick + alpha - u.lastHit) / 1.6), p = u.progress >= 1 ? 1 : u.progress;
    let run = 0;
    if (d.cls === "ground") { run = ((this.run.get(u) ?? 0) + u.speed * dt) % 0.95; this.run.set(u, run); }
    this.part(d.id, "body")!.put(o.matrix, col, p, flash, d.height, -run);
    if (d.cls !== "air") this.contact(d);
    if (d.cls === "ground" && dt > 0 && u.speed > 6 && this.cam.dist < 620 && Math.random() < dt * u.speed * 0.13) {
      const a = Math.random() - 0.5, back = d.radius * 0.8, k = 0.8 + Math.random() * 0.4;
      this.fx.add(x - Math.sin(h + a) * back, y + 1, z - Math.cos(h + a) * back, -Math.sin(h) * 3, 3 + Math.random() * 3, -Math.cos(h) * 3, 0.9 + Math.random() * 0.8, d.radius * 0.4, d.radius * (1.2 + Math.random() * 0.8), -0.4, 0.10 * k, 0.088 * k, 0.066 * k, 0, 3);
    }
    const t = this.part(d.id, "turret");
    if (t) {
      const spin = d.id === "radar" ? this.time * 0.9 : lerpA(u.pturret, u.turret, alpha) - (d.cls === "building" ? 0 : h);
      this.m2.makeRotationY(spin).setPosition(0, model(d.id).ty ?? 0, 0).premultiply(o.matrix);
      t.put(this.m2, col, p >= 1 ? 1 : Math.max(0, p * 2 - 1), flash, d.height - (model(d.id).ty ?? 0), 0);
    }
    if (u.making && d.cls === "building") {
      const md = DEFS[u.making.def], pr = Math.min(0.999, u.making.progress);
      o.position.set(x, y + 5, z + 6); o.rotation.set(0, 0, 0); o.updateMatrix();
      this.part(md.id, "body")!.put(o.matrix, col, pr, 0, md.height, 0);
      const mt = this.part(md.id, "turret");
      if (mt) { this.m2.makeTranslation(0, model(md.id).ty ?? 0, 0).premultiply(o.matrix); mt.put(this.m2, col, Math.max(0, pr * 2 - 1), 0, md.height, 0); }
      if (building(this.sim, u) && this.cam.dist < 700) for (const s of [-1, 1]) {
        const a = this.time * 3 + s;
        this.beams.put(x + s * d.radius * 0.6, y + 20, z + Math.sin(a) * 16, x + Math.sin(a * 1.7) * md.radius * 0.6, y + 6 + pr * md.height, z + 6 + Math.cos(a * 1.3) * md.radius * 0.6, 0.5, NANO, 0.55);
      }
    }
    if (u.hp < d.hp * 0.45 && p >= 1 && Math.random() < 0.09 && this.cam.dist < 900) this.fx.add(x, y + d.height * 0.7, z, (Math.random() - 0.5) * 4, 9, (Math.random() - 0.5) * 4, 1.4, d.radius * 0.3, d.radius * 0.9, -1, 0.04, 0.04, 0.045, 0);
  }

  /** Shade under the thing whose place `this.o` holds right now. */
  private contact(d: UnitDef): void {
    const s = d.cls === "building" ? d.size * CELL * 0.72 : d.radius * 1.25;
    this.shade.put(this.m2.makeScale(s, 1, s * (d.cls === "building" ? 1 : 1.2)).setPosition(0, 0.25, 0).premultiply(this.o.matrix));
  }

  /** Once per tick: tracks and footprints behind everything on the ground that the viewer sees. */
  private leaveMarks(viewer: number): void {
    const { sim } = this;
    if (sim.tick === this.lastTick) return;
    this.lastTick = sim.tick;
    for (const u of sim.units) {
      if (u.dead || u.def.cls !== "ground" || u.progress < 1) continue;
      const seen = viewer < 0 || sim.sees(viewer, u), last = this.prints.get(u.id), d = last ? Math.hypot(u.x - last.x, u.z - last.z) : 0;
      if (!seen) { if (last) this.prints.delete(u.id); continue; }
      if (!last || d > 60) { this.prints.set(u.id, { x: u.x, z: u.z, left: false }); continue; }
      const track = model(u.def.id).body.userData.track as [number, number] | null, r = u.def.radius;
      if (d < (track ? 3 : r * 0.9)) continue;
      if (track) this.marks.track(last, u, ...track);
      else for (const s of u.def.id === "jotun" ? [-1, 1] : [last.left ? -1 : 1]) {
        const side = s * r * (u.def.id === "jotun" ? 0.72 : 0.42), k = u.def.id === "jotun" ? r * 0.2 : r * 0.26;
        this.marks.foot(u.x + Math.cos(u.heading) * side, u.z - Math.sin(u.heading) * side, u.heading, k, k * 1.5);
      }
      last.x = u.x; last.z = u.z; last.left = !last.left;
    }
    for (const id of this.prints.keys()) if (!sim.get(id)) this.prints.delete(id);
    for (const w of sim.wrecks.values()) if (!this.burning.has(w.id)) this.burning.set(w.id, sim.tick);
    for (const id of this.burning.keys()) if (!sim.wrecks.has(id)) this.burning.delete(id);
  }

  private burn(w: Wreck, y: number, dt: number): void {
    const left = 1 - (this.sim.tick - (this.burning.get(w.id) ?? -1e9)) / (BURN * 10), r = w.def.radius, R = Math.random;
    if (left <= 0) return;
    const x = w.x + (R() - 0.5) * r, z = w.z + (R() - 0.5) * r, top = y + w.def.height * 0.4;
    if (R() < dt * 16 * left) this.fx.add(x, top, z, 0, 7 + R() * 6, 0, 0.35 + R() * 0.3, r * 0.34, r * 0.1, -2, 1.2, 0.42 + R() * 0.2, 0.08, 1);
    if (R() < dt * 5 * Math.sqrt(left)) { const g = 0.03 + R() * 0.03; this.fx.add(x, top + 2, z, 3, 11 + R() * 5, 1, 2.2 + R(), r * 0.3, r * 1.5, -0.6, g, g, g, 0); }
    if (R() < dt * 3 * left) this.fx.add(w.x, y + 1.5, w.z, 0, 0, 0, 0.5, r * 2.6, r * 2.2, 0, 0.30, 0.13, 0.03, 1, 2);
  }

  private nano(u: Unit, x: number, y: number, z: number): void {
    const j = u.job!, t = this.time * 9 + u.id;
    const w = j.kind === "reclaim" ? this.sim.wrecks.get(j.id) : undefined, v = w ?? this.sim.get(j.id);
    if (!v) return;
    const r = v.def.radius * 0.6, h = ("progress" in v ? Math.max(0.1, v.progress) : 0.4) * v.def.height, ty = this.sim.height(v.x, v.z);
    for (let k = 0; k < 2; k++) {
      const a = t * (0.7 + k * 0.5) + k * 2, p = [v.x + Math.sin(a) * r, ty + h * (0.5 + 0.5 * Math.sin(a * 1.3)), v.z + Math.cos(a * 0.8) * r] as const;
      this.beams.put(x, y + u.def.height * 0.75, z, ...p, 0.55, j.kind === "reclaim" ? SPOT : NANO, 0.5);
      if (Math.random() < 0.25) this.fx.add(...p, (Math.random() - 0.5) * 8, 6, (Math.random() - 0.5) * 8, 0.4, 1, 0.2, 0, 0.5, 1.4, 0.8, 1);
    }
  }

  private drawProjectiles(alpha: number, viewer: number, inView: (x: number, z: number) => boolean): void {
    for (const p of this.sim.projectiles) {
      const x = lerp(p.px, p.x, alpha), y = lerp(p.py, p.y, alpha), z = lerp(p.pz, p.z, alpha);
      if (!inView(x, z) || (viewer >= 0 && !this.sim.sees(viewer, { owner: p.owner, x, z }))) continue;
      const dx = p.x - p.px, dy = p.y - p.py, dz = p.z - p.pz, L = Math.hypot(dx, dy, dz) || 1, len = p.kind === "bomb" ? 3 : p.kind === "arty" ? 7 : 9;
      this.beams.put(x - (dx / L) * len, y - (dy / L) * len, z - (dz / L) * len, x, y, z, p.kind === "arty" ? 1.5 : p.damage > 200 ? 1.6 : 1, p.kind === "missile" ? MISSILE : TRACER, 1);
      if (p.kind === "missile" && Math.random() < 0.6 && this.cam.dist < 1100) this.fx.add(x, y, z, 0, 2, 0, 0.6, 1, 3.2, 0, 0.16, 0.16, 0.17, 0);
    }
  }

  private consumeFx(viewer: number): void {
    const vis = (x: number, z: number, owner = -1) => inSight(this.sim, viewer, x, z, owner);
    for (const f of this.sim.fx) {
      if (f.k === "beam") { if (vis(f.x0, f.z0, f.owner) || vis(f.x1, f.z1)) this.beams.flash([f.x0, f.y0, f.z0, f.x1, f.y1, f.z1], 0.5 + f.big * 0.8, teamBeam[f.owner]!, this.time, 0.1 + f.big * 0.05); if (vis(f.x1, f.z1)) this.fx.add(f.x1, f.y1, f.z1, 0, 6, 0, 0.2, 2 + f.big * 2.4, 0.5, 0, 1.4, 1, 0.6, 1); }
      else if (f.k === "muzzle") {
        if (!vis(f.x, f.z)) continue;
        const u = this.sim.get(f.by), m = u && model(u.def.id), tip = m?.turret?.userData.tip as { y: number; z: number } | undefined;
        const [x, y, z] = u && tip ? [u.x + Math.sin(u.turret) * tip.z, u.y + (m!.ty ?? 0) + tip.y, u.z + Math.cos(u.turret) * tip.z] : [f.x, f.y, f.z];
        this.fx.muzzle(x, y, z, f.big, this.sim.height(x, z));
      }
      else if (f.k === "boom") { if (vis(f.x, f.z)) { this.fx.boom(f.x, f.y, f.z, f.big); this.scorch(f.x, f.y, f.z, f.big); if (f.big > 1.8) this.shake = Math.min(9, this.shake + (f.big * 900) / (300 + this.cam.dist + Math.hypot(f.x - this.cam.x, f.z - this.cam.z) * 2)); } }
      else if (vis(f.x, f.z, f.owner)) this.fx.add(f.x, this.sim.height(f.x, f.z) + 2, f.z, 0, 0, 0, 0.7, 4, DEFS[f.def].radius * 2, 0, 0.35, 1, 0.65, 1, 1);
    }
    this.sim.fx.length = 0;
  }

  /** Burnt ground, when it went off near enough to it. */
  private scorch(x: number, y: number, z: number, big: number): void {
    const h = this.sim.height(x, z);
    if (big > 0.45 && h > 0 && y - h < 6 + big * 5) this.marks.scorch(x, z, 3 + big * 8, Math.min(1, 0.45 + big * 0.2));
  }

  /** The way ahead of the selected units: all of it with Shift held, else a faint line to the current order. */
  private drawRoutes(ov: Overlay, near: boolean): void {
    const mine: Unit[] = [], full = ov.showOrders;
    for (const id of ov.selected) { const u = this.sim.get(id); if (u && u.owner === ov.viewer) mine.push(u); }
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
      this.part(id, "body", true)!.put(this.o.matrix, team, 0.0001, 0, d.height, 0);
      const t = this.part(id, "turret", true), ty = model(id).ty ?? 0;
      if (t) { this.m2.makeTranslation(0, ty, 0).premultiply(this.o.matrix); t.put(this.m2, team, 0.0001, 0, d.height - ty, 0); }
    }
    for (const [a, b, c, e] of [[-s, -s, s, -s], [s, -s, s, s], [s, s, -s, s], [-s, s, -s, -s]] as const) this.seg(at.x + a, y + 2, at.z + b, at.x + c, y + 2, at.z + e, outline);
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
    const c = this.cam, p = c.position();
    this.shake *= Math.exp(-dt * 6);
    const sx = this.shake > 0.05 ? (Math.random() - 0.5) * this.shake : 0, sz = this.shake > 0.05 ? (Math.random() - 0.5) * this.shake : 0;
    this.camera.near = Math.max(2, c.dist * 0.08);
    this.camera.far = c.dist * 3 + 1200;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(p.x + sx, p.y, p.z + sz);
    this.camera.rotation.set(-c.tilt, 0, 0);
    this.camera.updateMatrixWorld();
    // the shadow map follows the view and is skipped on the strategic map
    const on = c.dist < 1100;
    this.sun.castShadow = on;
    const r = Math.min(760, Math.max(150, c.dist * 0.95)), snap = (r * 2) / 2048 * 8;
    const fx = Math.round(c.x / snap) * snap, fz = Math.round((c.z - r * 0.15) / snap) * snap;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx - 420, 520, fz - 330);
    const s = this.sun.shadow.camera;
    if (s.right !== r) { s.left = s.bottom = -r; s.right = s.top = r; s.near = 10; s.far = 1700; s.updateProjectionMatrix(); }
    this.sun.target.updateMatrixWorld();
  }

  /** Drop render resolution on machines that cannot hold the frame rate. */
  private adapt(dt: number, cpu: number): void {
    this.frameMs += (cpu - this.frameMs) * 0.05;
    if (dt <= 0 || dt > 0.2) return;
    this.slow = dt > 0.024 ? this.slow + dt : Math.max(0, this.slow - dt * 2);
    if (this.slow > 2.5 && this.ratio > 1) { this.ratio = Math.max(1, this.ratio - 0.25); this.slow = 0; this.resize(); }
  }

  get info() { return { calls: this.gl.info.render.calls, tris: this.gl.info.render.triangles, ratio: this.ratio, frameMs: this.frameMs }; }
  static readonly center = WORLD / 2;
}

/** What bare metal mirrors: a pale sky with a bright patch where the sun stands, over dark land. */
function sky(gl: THREE.WebGLRenderer): THREE.Texture {
  const made = new THREE.PMREMGenerator(gl), scene = new THREE.Scene();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: "varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.); }",
    fragmentShader: /* glsl */ `varying vec3 vD;
      void main(){ vec3 d = normalize(vD); float up = d.y, sun = max(0., dot(d, normalize(vec3(-.55, .62, -.45))));
        vec3 c = mix(mix(vec3(.95, .90, .80), vec3(.30, .46, .68), smoothstep(0., .7, up)), mix(vec3(.22, .20, .15), vec3(.05, .05, .04), smoothstep(0., .5, -up)), smoothstep(.03, -.05, up));
        gl_FragColor = vec4(c + vec3(1., .85, .6)*(pow(sun, 16.)*1.1 + pow(sun, 90.)*2.), 1.); }`,
  }));
  scene.add(ball);
  const t = made.fromScene(scene, 0.01).texture;
  made.dispose(); ball.geometry.dispose(); ball.material.dispose();
  return t;
}
