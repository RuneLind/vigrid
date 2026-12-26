import * as THREE from "three";
import { CELL, HSTEP, type Size } from "../sim/defs.ts";
import { heightAt, type GameMap } from "../sim/map.ts";
import type { Nav } from "../sim/nav.ts";
import { Rng, makeNoise } from "../sim/rng.ts";
import type { View } from "./camera.ts";
import { CLIFF, SLAB } from "./earth.ts";
import { LEAF } from "./leaves.ts";
import { growth, type Kind } from "./plants.ts";
import { NOISE } from "./soil.ts";
import { FOG, shared } from "./terrain.ts";

const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** No tree stands higher up than this, where the snow begins. */
export const TIMBER = 78;
/** Below these camera distances plants and stones are drawn in full, and in the middle version. */
const FULL = 220, FAIR = 500, SEEN = 1500;
const STONY = new Set<Kind>(["rock", "slab", "crag", "ore"]), TREES = new Set<Kind>(["spruce", "tall", "young", "pine", "birch", "dead", "bush"]);
/** Seconds a tree takes to fall. */
const FALL = 1.3;
/** How far to the side of where it was pushed a tree may fall. */
const ASIDE = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6];

/** One plant or stone. fall: when it was pushed over, which way, and how far it turns before it lies */
interface One { cell: number; m: THREE.Matrix4; fall?: { t: number; x: number; z: number; turn: number; was: THREE.Matrix4 } }
/** All of one kind. simple: for a free angle, those further away in the middle version and in the simplest. all: also those that have made way for a building. tall: how high they are, before each gets its own size */
interface Stand { kind: Kind; mesh: THREE.InstancedMesh; simple?: THREE.InstancedMesh[]; all: readonly One[]; at: readonly One[]; stale: boolean; tall: number }

/** How a tree of this height comes to lie when it is pushed that way. Where it would stick out over an edge, it falls to the side instead. land: how high the ground is, both seen from its root */
function rest(land: (x: number, z: number) => number, tall: number, way: number): { x: number; z: number; turn: number } {
  let best = { x: 0, z: 0, turn: 0 }, least = Infinity;
  for (const aside of ASIDE) {
    const x = Math.sin(way + aside), z = Math.cos(way + aside);
    let up = -Infinity; // it lies on the highest point under its outer part
    for (let i = 1; i <= 20; i++) { const s = (i / 20) * tall, h = land(x * s, z * s); if (Math.hypot(s, h) > tall * 0.4) up = Math.max(up, Math.atan2(h, s)); }
    const s = tall * 0.8 * Math.cos(up), gap = tall * 0.8 * Math.sin(up) - land(x * s, z * s);
    if (gap < least) { least = gap; best = { x, z, turn: Math.PI / 2 - up - 0.07 }; } // the branches keep the trunk off the ground
    if (gap < 1.5) break;
  }
  return best;
}

/** Trees, bushes, dead wood and boulders. None of them is in anybody's way: units drive trees down, and what is built takes their place for good. */
export class Woods {
  readonly group = new THREE.Group();
  /** how thick the trees stand */
  readonly thick: THREE.DataTexture;
  private stands: Stand[] = [];
  /** the trees that still stand, by the cell their roots are in */
  private trees = new Map<number, { one: One; in: Stand }[]>();
  private falling: { one: One; in: Stand }[] = [];
  private now = 0;
  /** the buildings this was last cleared for */
  private built: Nav | null = null;
  private version = -1;
  /** what is on the graphics card was picked for this */
  private shown = "";
  private q = new THREE.Quaternion();
  private axis = new THREE.Vector3();
  private turn = new THREE.Matrix4();

  constructor(private map: GameMap) {
    const { fbm, noise } = makeNoise(map.seed * 53 + 17), { size: land } = map, { world, grid: N } = land, S = HSTEP, H = (x: number, z: number) => heightAt(map, x, z);
    const steep = (x: number, z: number, d = 6) => Math.hypot(H(x + d, z) - H(x - d, z), H(x, z + d) - H(x, z - d)) / (2 * d);
    const clear = (x: number, z: number, spot: number, start: number) => map.spots.some((s) => Math.hypot(s.x - x, s.z - z) < spot) || map.starts.some((s) => Math.hypot(s.x - x, s.z - z) < start);
    // the woods lie in patches, with clearings, and end some way up the mountains
    const wood = (x: number, z: number) => smooth(0.515, 0.60, fbm(x / 210 + 9, z / 210 + 4, 3) + (noise(x / 38, z / 38) - 0.5) * 0.20) * smooth(3.5, 8, H(x, z)) * (1 - smooth(52, 72, H(x, z)));
    const dots = new Uint8Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = (i + 0.5) * S, z = (j + 0.5) * S; dots[j * N + i] = clear(x, z, 40, 150) ? 0 : Math.round(255 * wood(x, z) * (1 - smooth(0.7, 1, steep(x, z)))); }
    this.thick = new THREE.DataTexture(dots, N, N, THREE.RedFormat);
    this.thick.magFilter = this.thick.minFilter = THREE.LinearFilter; this.thick.unpackAlignment = 1; this.thick.needsUpdate = true;

    const rng = new Rng(map.seed + 99), found = new Map<Kind, One[]>(), o = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3(), tilt = new THREE.Quaternion();
    /** @param lean how much it follows the slope it stands on. sink: how deep it goes into the ground */
    const put = (kind: Kind, x: number, z: number, size: number, lean = 0, sink = 0.25, flat = 1) => {
      if (x < 14 || z < 14 || x > world - 14 || z > world - 14) return;
      n.set(H(x - 5, z) - H(x + 5, z), 10, H(x, z - 5) - H(x, z + 5)).normalize();
      o.position.set(x, H(x, z) - sink * size, z); o.rotation.set(0, rng.range(0, 6.283), 0); o.updateMatrix();
      tilt.setFromUnitVectors(up, n.lerp(up, 1 - lean).normalize()); o.quaternion.premultiply(tilt); o.scale.set(size, size * flat, size); o.updateMatrix();
      let l = found.get(kind); if (!l) found.set(kind, (l = []));
      l.push({ cell: this.cell(x, z), m: o.matrix.clone() });
    };
    for (const s of map.spots) put("ore", s.x, s.z, 1, 1, 0.1);
    // trees: one place in each square of a grid, taken more often the thicker the wood is. On slopes nobody can drive on they may stand close
    const GAP = 11;
    for (let j = 1; j < world / GAP - 1; j++) for (let i = 1; i < world / GAP - 1; i++) {
      const x = (i + rng.range(0.05, 0.95)) * GAP, z = (j + rng.range(0.05, 0.95)) * GAP, dice = rng.next(), which = rng.next(), size = rng.range(0.72, 1.24), h = H(x, z);
      if (h < 3.5 || h > TIMBER || clear(x, z, 36, 150)) continue;
      const s = steep(x, z), w = wood(x, z), slope = smooth(0.42, 0.62, s) * (1 - smooth(0.95, 1.2, s)) * (1 - smooth(60, TIMBER, h)) * (0.25 + 0.75 * smooth(0.45, 0.6, noise(x / 60 + 5, z / 60 + 8)));
      // groups with gaps between them, not an orchard
      const group = 0.35 + 0.65 * smooth(0.34, 0.58, noise(x / 27 + 3, z / 27 + 11));
      if (s > 1.2 || dice > Math.max(w * 0.86 * group, slope * 0.55, 0.004)) continue;
      const rim = 1 - smooth(0.25, 0.8, w), high = smooth(26, 50, h + (noise(x / 45, z / 45) - 0.5) * 24), low = 1 - smooth(9, 22, h), leafy = smooth(0.50, 0.66, noise(x / 85 + 31, z / 85 + 2));
      const pine = 0.30 * high + 0.05, birch = (0.10 + 0.34 * low) * rim + 0.42 * leafy + 0.03;
      if (which < 0.03) put("dead", x, z, size * 0.95);
      else if (which < 0.03 + pine) put("pine", x, z, size);
      else if (which < 0.03 + pine + birch) put("birch", x, z, size);
      else { const k = (which - 0.03 - pine - birch) / (0.97 - pine - birch); if (k < 0.42) put("spruce", x, z, size); else if (k < 0.70) put("tall", x, z, size); else put("young", x, z, size * 1.15); }
      if (rng.next() < 0.15) put(rng.next() < 0.45 ? "log" : "stump", x + rng.range(-7, 7), z + rng.range(-7, 7), rng.range(0.8, 1.15), 0.9, 0.12);
    }
    // bushes along the edge of the woods and in hollows
    for (let i = 0; i < land.bushes; i++) { const x = rng.range(20, world - 20), z = rng.range(20, world - 20), w = wood(x, z), h = H(x, z); if (h > 3.2 && h < 60 && steep(x, z) < 0.8 && !clear(x, z, 26, 70) && rng.next() < 0.04 + 0.75 * w * (1 - w) * 2 + 0.12 * w) { const m = 1 + rng.int(3); for (let k = 0; k < m; k++) put("bush", x + rng.range(-4, 4) * k, z + rng.range(-4, 4) * k, rng.range(0.6, 1.35), 0.4); } }
    // boulders: heaps at the foot of cliffs, crags in the cliffs, single ones in the open
    for (let i = 0; i < land.stones; i++) {
      const x = rng.range(20, world - 20), z = rng.range(20, world - 20), h = H(x, z), s = steep(x, z), dice = rng.next();
      if (h < -3 || clear(x, z, 30, 95)) continue;
      if (s > 0.85) { if (dice < 0.42) put(rng.next() < 0.6 ? "crag" : "slab", x, z, rng.range(0.55, 1.25), 0.55, 1.1, rng.range(0.8, 1.3)); continue; }
      let foot = 0; for (let a = 0; a < 6; a++) foot = Math.max(foot, H(x + Math.sin(a * 1.047) * 17, z + Math.cos(a * 1.047) * 17) - h);
      const p = 0.008 + 0.34 * smooth(8, 20, foot) + (h < 2.5 ? 0.05 : 0);
      if (dice > p) continue;
      const big = rng.range(0.18, 1) ** 1.8 * 0.95 + 0.10, m = 1 + rng.int(4); put(rng.next() < 0.6 ? "rock" : "slab", x, z, big, 0.8);
      for (let k = 0; k < m; k++) { const a = rng.range(0, 6.283), d = big * 5 + rng.range(0.5, 4), y = rng.range(0.10, 0.45) * Math.max(0.35, big); if (steep(x + Math.sin(a) * d, z + Math.cos(a) * d) < 0.8) put(rng.next() < 0.6 ? "rock" : "slab", x + Math.sin(a) * d, z + Math.cos(a) * d, y, 0.8); }
    }
    const leafy = leafMaterial(land), depth = leafShadow(land), stony = stoneMaterial(land);
    for (const [kind, at] of found) {
      const stone = STONY.has(kind), mesh = new THREE.InstancedMesh(growth(kind), stone ? stony : leafy, at.length), p = mesh.geometry.getAttribute("position"), stand: Stand = { kind, mesh, all: at, at, stale: true, tall: 0 };
      for (let i = 0; i < p.count; i++) stand.tall = Math.max(stand.tall, p.getY(i));
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
      if (!stone) mesh.customDepthMaterial = depth;
      this.group.add(mesh);
      this.stands.push(stand);
    }
    this.restore();
  }

  private col(v: number): number { return Math.max(0, Math.min(this.map.size.cols - 1, Math.floor(v / CELL))); }
  private cell(x: number, z: number): number { return this.col(z) * this.map.size.cols + this.col(x); }

  /** Every plant and stone is there again, and every tree upright. */
  restore(): void {
    this.falling = []; this.trees.clear(); this.built = null;
    for (const s of this.stands) {
      s.at = s.all; s.stale = true;
      for (const one of s.all) if (one.fall) { one.m.copy(one.fall.was); delete one.fall; }
      if (TREES.has(s.kind)) for (const one of s.all) { const l = this.trees.get(one.cell); if (l) l.push({ one, in: s }); else this.trees.set(one.cell, [{ one, in: s }]); }
    }
  }

  /** Pushes over every tree with its root in the circle. dx, dz: which way, or none for away from the middle */
  fell(x: number, z: number, r: number, dx = 0, dz = 0): void {
    const { world, cols } = this.map.size;
    for (let j = this.col(z - r); j <= this.col(z + r); j++) for (let i = this.col(x - r); i <= this.col(x + r); i++) {
      const l = this.trees.get(j * cols + i);
      if (!l) continue;
      const left = l.filter((t) => {
        const e = t.one.m.elements, ax = e[12]! - x, az = e[14]! - z, d = Math.hypot(ax, az);
        if (d > r) return true;
        const px = dx + (ax / (d || 1)) * 0.6, pz = dz + (az / (d || 1)) * 0.6;
        const land = (lx: number, lz: number) => { const gx = e[12]! + lx, gz = e[14]! + lz; return (gx < 0 || gz < 0 || gx > world || gz > world ? -90 : heightAt(this.map, gx, gz)) - e[13]!; };
        t.one.fall = { t: this.now, ...rest(land, t.in.tall * Math.hypot(e[4]!, e[5]!, e[6]!), Math.atan2(px, pz)), was: t.one.m.clone() };
        this.falling.push(t);
        return false;
      });
      if (left.length === l.length) continue;
      if (left.length) this.trees.set(j * cols + i, left); else this.trees.delete(j * cols + i);
    }
  }
  /** Leans the trees that are on their way down a little further. */
  private topple(): void {
    this.falling = this.falling.filter(({ one, in: stand }) => {
      const { t, x, z, turn, was } = one.fall!, k = Math.min(1, (this.now - t) / FALL), e = was.elements, bounce = k > 0.72 ? Math.sin((k - 0.72) * 11.2) * 0.05 * (1 - k) * 3.6 : 0;
      this.turn.makeRotationFromQuaternion(this.q.setFromAxisAngle(this.axis.set(z, 0, -x), Math.min(1, (k / 0.72) ** 2.4) * turn - bounce));
      one.m.copy(was).setPosition(0, 0, 0).premultiply(this.turn).setPosition(e[12]!, e[13]! + 0.4 * k, e[14]!);
      stand.stale = true;
      return k < 1;
    });
  }

  /** @param built the buildings that the player knows of. What makes way for others would give them away. view: the part of the land that is on the screen. What stands outside it is left out. dt: seconds of the match since the last frame */
  update(dt: number, built: Nav, dist: number, view: View): void {
    this.now += dt;
    if (this.falling.length) this.topple();
    const seen = (this.group.visible = dist < SEEN);
    // from so far outside towards the sun shadows can fall into the picture. In steps, so that it is not done in every frame
    const [x0, x1, z0, z1] = [view.x0 - 45, view.x1 + 12, view.z0 - 45, view.z1 + 12].map((v, i) => (i % 2 ? Math.ceil(v / 40) : Math.floor(v / 40)) * 40) as [number, number, number, number], q = dist < FULL ? 2 : dist < FAIR ? 1 : 0, now = `${q} ${x0} ${x1} ${z0} ${z1}`, fresh = built !== this.built || built.version !== this.version;
    if (fresh) { // cleared for good where something was built. The metal is still there
      this.built = built; this.version = built.version; this.shown = "";
      for (const s of this.stands) if (s.kind !== "ore") s.at = s.at.filter((o) => !built.occupied[o.cell]);
      for (const c of [...this.trees.keys()]) if (built.occupied[c]) this.trees.delete(c);
    }
    if (!seen) return;
    const { free } = view, all = now !== this.shown || !!free;
    this.shown = free ? "" : now;
    for (const s of this.stands) {
      if (!all && !s.stale) continue;
      s.stale = false;
      if (free) s.simple ??= [1, 2].map(() => this.another(s.mesh)); else for (const m of s.simple ?? []) m.visible = false;
      const sets = free ? [s.mesh, ...s.simple!] : [s.mesh], n = [0, 0, 0];
      for (const { m, cell } of s.at) {
        const e = m.elements, x = e[12]!, y = e[13]!, z = e[14]!;
        if (x <= x0 || x >= x1 || z <= z0 || z >= z1 || (s.kind === "ore" && built.occupied[cell]) || (free && !free.sees(x, y, z, 45))) continue;
        const d = free ? free.far(x, y, z) * 0.9 : 0, k = d < FULL ? 0 : d < FAIR ? 1 : 2;
        sets[k]!.instanceMatrix.array.set(e, n[k]!++ * 16);
      }
      sets.forEach((mesh, k) => {
        const to = mesh.instanceMatrix, g = mesh.geometry, lod = g.userData.lod as { start: number; count: number }[], pick = (v: number) => g.setDrawRange(lod[v]!.start, lod[v]!.count), v = free ? 2 - k : q;
        mesh.count = n[k]!; mesh.visible = n[k]! > 0;
        to.clearUpdateRanges(); to.addUpdateRange(0, n[k]! * 16); to.needsUpdate = true;
        pick(v);
        mesh.onBeforeShadow = () => pick(Math.max(0, v - 1)); mesh.onAfterShadow = () => pick(v);
      });
    }
  }
  /** The same plants once more, to be drawn in another version. */
  private another(from: THREE.InstancedMesh): THREE.InstancedMesh {
    const g = from.geometry.clone(), m = new THREE.InstancedMesh(g, from.material, from.instanceMatrix.count);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.customDepthMaterial = from.customDepthMaterial;
    this.group.add(m);
    return m;
  }
  dispose(): void { this.thick.dispose(); }
}

/** Where a leaf is, with the wind in it, and drawn in where the ground under the tree is burnt. @param out for trees outside the map, where nothing burns: the marks at its edge would go on for ever */
const SWAY = ({ world }: Size, out = false) => /* glsl */ `attribute vec4 leaf; varying vec4 vLeaf; uniform float uTime; uniform sampler2D uMarks;
vec3 sway(vec3 p, vec3 root, out float burnt){
  vLeaf = leaf; burnt = ${out ? "0." : `smoothstep(.22, .55, texture2D(uMarks, root.xz/${world.toFixed(1)}).g)`};
  if (leaf.z > 0.) { p.xz *= 1. - burnt*.86; p.y *= 1. - burnt*.22; }
  float gust = .5 + .5*sin(uTime*.9 + root.x*.019 + root.z*.023);
  p.xz += leaf.w*(vec2(sin(uTime*2.1 + root.x + p.y*.7 + p.x), cos(uTime*1.7 + root.z + p.y*.6 + p.z))*.09 + vec2(.20, .12)*gust);
  return p;
}`;
/** What each picture has in it besides leaf, see `Leaves`: fresh shoots, dry needles, yellow leaves. */
const EXTRA = "const vec3 EXTRA[4] = vec3[4](vec3(.115, .150, .040), vec3(.150, .105, .040), vec3(.330, .230, .030), vec3(.200, .110, .035));";

/**
 * Trees and bushes. Each has its own shade of colour, as things have that grow.
 * @param off for those outside the map, which are planted at height 0: the land there, with its height in alpha
 */
export function leafMaterial(size: Size, off?: { uForm: { value: THREE.Texture }; glsl: string }): THREE.Material {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaToCoverage: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, off && { uForm: off.uForm });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec4 color; varying vec3 vW, vAt; varying vec4 vTint, vOwn; ${NOISE}${SWAY(size, !!off)}${off?.glsl ?? ""}`)
      // where a tree has fallen, the light falls on the side that is now on top
      .replace("#include <beginnormal_vertex>", "vec3 sky = vec3(instanceMatrix[0].y, instanceMatrix[1].y, instanceMatrix[2].y)/length(instanceMatrix[1].xyz), objectNormal = normalize(mix(sky*1.2 + normal*.5, normal, smoothstep(.2, .9, sky.y)));")
      .replace("#include <begin_vertex>", "vec3 root = instanceMatrix[3].xyz; float burnt; vec3 transformed = sway(position, root, burnt); vOwn = vec4(hash21(root.xz*.37), hash21(root.zx*.53), burnt, 0.); vTint = color; vAt = position;" + (off ? ` vec4 land = textureLod(uForm, wideUv(root.xz), 0.); transformed = land.a < 4. || land.a > timber(length(root.xz - clamp(root.xz, 0., ${size.world.toFixed(1)}))) || dot(land.xy, land.xy) > .42 ? vec3(0., -9999., 0.) : transformed + vec3(0., land.a/instanceMatrix[1].y, 0.);` : "") + " vW = (instanceMatrix*vec4(transformed, 1.)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vW, vAt; varying vec4 vTint, vOwn, vLeaf; uniform sampler2D uSoil; ${FOG(size)}${LEAF}${EXTRA}`)
      .replace("#include <color_fragment>", /* glsl */ `
        vec4 t = leafAt(vec3(vLeaf.xy, max(0., floor(vLeaf.z*16. + .5) - 1.)), dFdx(vLeaf.xy), dFdy(vLeaf.xy)); bool wood = vLeaf.z < .03; vec3 c = vTint.rgb*vTint.rgb; float g = texture2D(uSoil, vW.xz/9. + vW.y/7.).r;
        if (wood) { vec4 bark = texture2D(uSoil, vec2((vAt.x + vAt.z)*.31, vAt.y*.075)), knot = texture2D(uSoil, vec2((vAt.x - vAt.z)*.05, vAt.y*.33)); c *= .42 + bark.r*1.15; if (vTint.b > .7) c = mix(c, vec3(.035), smoothstep(.56, .66, knot.r)); t.a = 1.; } // a birch has black marks
        else { if (t.a < .03) discard; int k = clamp(int(vLeaf.z*16. - .5), 0, 3);
          c = (c*t.g + EXTRA[k]*t.r)*(.70 + g*.62)*(.80 + .44*vOwn.x)*mix(vec3(.90, 1.02, 1.05), vec3(1.26, 1.05, .74), vOwn.y*vOwn.y) + vec3(.10, .075, .050)*t.b; }
        diffuseColor = vec4(mix(c, vec3(.012, .011, .010)*(.6 + g), vOwn.z*.94), t.a);`)
      .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal), nonPerturbedNormal = normal; float faceDirection = 1.;")
      // little light gets to the inside; against the sun the leaves shine
      .replace("#include <aomap_fragment>", /* glsl */ `reflectedLight.indirectDiffuse *= wood ? vTint.a : vTint.a*1.55; reflectedLight.directDiffuse *= mix(1., vTint.a, .55);
        if (!wood) reflectedLight.directDiffuse += directLight.color*diffuseColor.rgb*vec3(1.1, 1.15, .55)*pow(max(0., dot(-geometryViewDir, directLight.direction)*.5 + .5), 3.)*(1. - vOwn.z)*vTint.a*.24;`)
      .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
  };
  m.customProgramCacheKey = () => `leaves ${size.name}${off ? " outside" : ""}`;
  return m;
}
/** The shadow of a tree has the gaps between its leaves. */
function leafShadow(size: Size): THREE.Material {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${SWAY(size)}`).replace("#include <begin_vertex>", "float burnt; vec3 transformed = sway(position, instanceMatrix[3].xyz, burnt);");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec4 vLeaf; ${LEAF}`)
      .replace("#include <alphatest_fragment>", "vec4 t = leafAt(vec3(vLeaf.xy, max(0., floor(vLeaf.z*16. + .5) - 1.)), dFdx(vLeaf.xy), dFdy(vLeaf.xy)); if (vLeaf.z > .03 && t.a < .5) discard;");
  };
  m.customProgramCacheKey = () => `leaf shadows ${size.name}`;
  return m;
}
/** Boulders, and the rock with metal in it that mines are built on. */
function stoneMaterial(size: Size): THREE.Material {
  const m = new THREE.MeshLambertMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec4 color; varying vec3 vW, vUp; varying vec4 vTint; varying vec2 vOwn; ${NOISE}`)
      .replace("#include <begin_vertex>", "vec3 root = instanceMatrix[3].xyz, transformed = position; vOwn = vec2(hash21(root.xz*.37), hash21(root.zx*.53)); vTint = color; vUp = normalize(mat3(instanceMatrix)*normal); vW = (instanceMatrix*vec4(transformed, 1.)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vW, vUp; varying vec4 vTint; varying vec2 vOwn; uniform sampler2D uSoil; uniform sampler2DArray uTops, uBumps;${NOISE}${FOG(size)}`)
      .replace("#include <color_fragment>", /* glsl */ `
        vec3 way = abs(normalize(vUp)), wx = dFdx(vW), wy = dFdy(vW); bool top = way.y > .62, side = way.x > way.z; const float S = 1./19.; vec2 slant;
        vec3 at = top ? vec3(vW.xz*S, ${SLAB.toFixed(1)}) : side ? vec3(vW.zy*S, ${CLIFF.toFixed(1)}) : vec3(vW.xy*S, ${CLIFF.toFixed(1)}); vec2 gx = top ? wx.xz : side ? wx.zy : wx.xy, gy = top ? wy.xz : side ? wy.zy : wy.xy;
        vec4 t = textureGrad(uTops, at, gx*S, gy*S), b = textureGrad(uBumps, at, gx*S, gy*S); slant = b.rg*2. - 1.;
        vec3 c = vec3(.158, .150, .144)*t.rgb*2.*(.78 + .5*vOwn.x)*mix(vec3(.94, .98, 1.04), vec3(1.12, 1.02, .88), vOwn.y)*mix(1., b.b, .3); float g = texture2D(uSoil, vW.xz/17.).r;
        // metal runs through dark rock in thin bright veins, and rust has run down from them. metal: 1 on a crystal
        vec2 q = vW.xz + vW.y*vec2(.7, -.4); float metal = 1. - vTint.g, vein = 0., w = .013 + length(fwidth(q))*.11;
        if (vTint.r > .02) {
          float a = vnoise(q*.34 + 3.) + (vnoise(q*1.3) - .5)*.34, b = vnoise(q.yx*.27 + 31.) + (vnoise(q*1.7 + 9.) - .5)*.30;
          vein = vTint.r*(1. - metal)*max(1. - smoothstep(w*.4, w, abs(a - .5)), 1. - smoothstep(w*.4, w, abs(b - .52)));
          c = mix(c*mix(vec3(1.), vec3(.50, .53, .62), vTint.r), vec3(.140, .062, .028)*(.5 + t.g), vTint.r*(1. - metal)*(1. - smoothstep(.02, .30, abs(a - .5)))*smoothstep(.45, .75, g)*.75);
          c = mix(c, vec3(.27, .28, .29)*(.70 + .6*t.g), max(vein, metal));
        }
        c = mix(c, vec3(.075, .096, .030)*(.5 + t.g*1.1), smoothstep(.50, .72, vUp.y*.55 + g*.55 + (vOwn.y - .5)*.35)*.85*(1. - max(vTint.r, metal))); c = mix(c, vec3(.56, .62, .68), smoothstep(84., 100., vW.y + g*14.)*smoothstep(.35, .7, vUp.y));
        c *= 1. - .42*(1. - smoothstep(-.3, 1.4, vW.y)); diffuseColor.rgb = c; vec3 own = (top ? vec3(slant.x, 0., slant.y) : side ? vec3(0., slant.y, slant.x) : vec3(slant.x, slant.y, 0.))*mix(.8, .10, metal);`)
      .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(normal - (viewMatrix*vec4(own, 0.)).xyz);")
      .replace("#include <aomap_fragment>", /* glsl */ `reflectedLight.indirectDiffuse *= vTint.a; float shiny = max(vein*.8, metal);
        if (shiny > 0.) { float hit = max(0., dot(normal, normalize(directLight.direction + geometryViewDir))), up = dot(reflect(-geometryViewDir, normal), (viewMatrix*vec4(0., 1., 0., 0.)).xyz);
          reflectedLight.directDiffuse *= 1. - .5*shiny; reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, mix(vec3(.040, .037, .032), vec3(.150, .182, .225), smoothstep(-.10, .85, up))*vTint.a, shiny*.85);
          reflectedLight.directDiffuse += directLight.color*vec3(1., .97, .90)*(pow(hit, 14.)*.07 + pow(hit, 90.)*.55)*shiny; }`)
      .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
  };
  m.customProgramCacheKey = () => `rocks ${size.name}`;
  return m;
}
