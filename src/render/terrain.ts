import * as THREE from "three";
import { HSTEP, type Size } from "../sim/defs.ts";
import { heightAt, type GameMap } from "../sim/map.ts";
import type { Nav } from "../sim/nav.ts";
import type { View } from "./camera.ts";
import { Earth } from "./earth.ts";
import { fill, pass } from "./frame.ts";
import { grain } from "./grain.ts";
import { ground } from "./ground.ts";
import { Leaves } from "./leaves.ts";
import { Relief } from "./relief.ts";
import { Soil } from "./soil.ts";
import { water } from "./water.ts";
import { Woods } from "./woods.ts";

/** The walls around the map go down to here, which is lower than any land. */
const BOTTOM = -90;

/** Uniforms shared by everything that must agree on fog, time and zoom, or on the land. */
export const shared = {
  uFog: { value: null as THREE.Texture | null },
  uStrat: { value: 0 },
  uTime: { value: 0 },
  uFogOn: { value: 1 },
  /** height of the ground as the match has it, what it is made of and what grows there (see `Soil`), and what the fight has left on it */
  uHeight: { value: null as THREE.Texture | null },
  uColor: { value: null as THREE.Texture | null },
  uLand: { value: null as THREE.Texture | null },
  uParts: { value: null as THREE.Texture | null },
  uMarks: { value: null as THREE.Texture | null },
  /** the shape of the land as it is drawn, see `Relief` */
  uShape: { value: null as THREE.Texture | null },
  /** the land close up, see `Earth` */
  uTops: { value: null as THREE.Texture | null },
  uBumps: { value: null as THREE.Texture | null },
  /** leaves, needles and blades, see `Leaves` */
  uLeaves: { value: null as THREE.Texture | null },
  /** patches that repeat, see `grain` */
  uSoil: { value: null as THREE.Texture | null },
  uRipple: { value: null as THREE.Texture | null },
  /** what lies around the map, for the lakes to mirror when somebody looks at them from a low angle, and how low that is: see `Beyond` */
  uAround: { value: null as THREE.Texture | null },
  uFree: { value: 0 },
};

export const FOG = ({ world }: Size) => /* glsl */ `
uniform sampler2D uFog; uniform float uFogOn; uniform float uStrat; uniform float uTime;
vec3 warFog(vec3 c, vec2 xz){
  // outside the map it goes on as it is at the edge, and ends further out
  vec4 f = texture2D(uFog, xz / ${world.toFixed(1)}); float on = uFogOn * (1. - smoothstep(0., 700., length(xz - clamp(xz, 0., ${world.toFixed(1)}))));
  float seen = mix(1., f.r, on), known = mix(1., f.g, on), radar = f.b * on;
  float g = dot(c, vec3(.3,.55,.15));
  vec3 dim = mix(vec3(g), c, .45) * vec3(.50,.55,.62);
  vec3 dark = mix(vec3(g), c, .25) * vec3(.31,.36,.43);
  vec3 o = mix(mix(dark, dim, known), c, seen);
  return o + (vec3(.0,.018,.022) * radar + vec3(.006,.007,.009)) * (1.-seen);
}`;

export class Terrain {
  readonly group = new THREE.Group();
  private fogData: Uint8Array<ArrayBuffer>;
  private fogGoal: Uint8Array;
  private fogTex: THREE.DataTexture;
  /** the fog with soft edges, which is the one that is looked up. Blurred once a frame, not in every dot of the picture. */
  private fogSoft: THREE.WebGLRenderTarget;
  private fogStep: THREE.ShaderMaterial;
  private fogMoved = true;
  readonly woods: Woods;
  private soil: Soil;
  private earth = new Earth();
  private leaves = new Leaves();
  private relief: Relief;
  private painted = false;
  /** the buildings that have worn the ground around them */
  private worn = new Set<number>();
  /** where the map ends */
  private walls: THREE.Mesh;
  private floor: THREE.Mesh;

  constructor(private map: GameMap) {
    const { size } = map, { cols, grid } = size;
    this.fogData = new Uint8Array(cols * cols * 4); this.fogGoal = new Uint8Array(cols * cols * 4);
    this.fogSoft = new THREE.WebGLRenderTarget(cols * 2, cols * 2, { depthBuffer: false });
    this.fogTex = new THREE.DataTexture(this.fogData, cols, cols, THREE.RGBAFormat);
    this.fogTex.magFilter = this.fogTex.minFilter = THREE.LinearFilter;
    this.fogStep = pass({ uFog: { value: this.fogTex } }, /* glsl */ `varying vec2 vUv; uniform sampler2D uFog;
      void main(){ vec4 s = vec4(0.); float all = 0.; for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec2 o = vec2(i, j)*.62; float w = exp(-dot(o, o)*.9); s += texture2D(uFog, vUv + o/${cols.toFixed(1)})*w; all += w; } gl_FragColor = s/all; }`);
    shared.uFog.value = this.fogSoft.texture;
    const h = new THREE.DataTexture(Uint16Array.from(map.heights, (v) => THREE.DataUtils.toHalfFloat(v)), grid + 1, grid + 1, THREE.RedFormat, THREE.HalfFloatType);
    h.magFilter = h.minFilter = THREE.LinearFilter;
    h.unpackAlignment = 2;
    h.needsUpdate = true;
    shared.uHeight.value = h;
    shared.uSoil.value = grain().soil; shared.uRipple.value = grain().ripple;
    shared.uTops.value = this.earth.tops.texture; shared.uBumps.value = this.earth.bumps.texture; shared.uLeaves.value = this.leaves.rt.texture;
    this.woods = new Woods(map);
    this.soil = new Soil(h, this.woods.thick, map);
    shared.uColor.value = this.soil.color.texture; shared.uLand.value = this.soil.land.texture; shared.uParts.value = this.soil.parts.texture;
    this.relief = new Relief(map, ground);
    shared.uShape.value = this.relief.uShape.value;
    this.walls = this.skirt(); this.floor = new THREE.Mesh(new THREE.PlaneGeometry(size.world, size.world).rotateX(-Math.PI / 2).translate(size.world / 2, BOTTOM, size.world / 2), this.walls.material); this.floor.visible = false;
    this.group.add(this.relief.mesh, water(size), this.walls, this.woods.group, this.floor);
  }

  /** @param is whether the land goes on around the map. Then the walls stand lower, where nobody sees them, but with a floor they still keep the sky out of the cracks in the cliffs */
  surrounded(is: boolean): void { this.walls.position.y = is ? -8 : 0; this.floor.visible = is; }

  /** Vertical walls down from the rim, so the map reads as a slab on a table when zoomed out. */
  private skirt(): THREE.Mesh {
    const pos: number[] = [], m = this.map, { world, grid } = m.size;
    const wall = (f: (t: number) => [number, number]) => {
      for (let i = 0; i < grid; i++) {
        const [ax, az] = f(i * HSTEP), [bx, bz] = f((i + 1) * HSTEP), ha = heightAt(m, ax, az), hb = heightAt(m, bx, bz);
        pos.push(ax, ha, az, bx, hb, bz, ax, BOTTOM, az, bx, hb, bz, bx, BOTTOM, bz, ax, BOTTOM, az);
      }
    };
    wall((t) => [t, 0]); wall((t) => [t, world]); wall((t) => [0, t]); wall((t) => [world, t]);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x1c2124, side: THREE.DoubleSide }));
  }

  /** @param sides those whose sight counts. None: no fog */
  setFog(sides: { visible: Uint8Array; explored: Uint8Array; radar: Uint8Array }[]): void {
    shared.uFogOn.value = sides.length ? 1 : 0;
    if (!sides.length) return;
    const g = this.fogGoal.fill(0);
    for (const s of sides) for (let i = 0; i < s.visible.length; i++) { if (s.visible[i]) g[i * 4] = 255; if (s.explored[i]) g[i * 4 + 1] = 255; if (s.radar[i]) g[i * 4 + 2] = 255; }
  }

  /** The ground around a building that the player sees is worn bare, and stays so when it is gone. @param r half its side */
  wear(id: number, x: number, z: number, r: number): void {
    if (this.worn.has(id)) return;
    this.worn.add(id);
    this.soil.wear(x, z, r * 1.25 + 3);
  }

  /** The land is again as it was before the match. For when another player looks at it: what has been worn, cleared or pushed over since then may be something that one has never seen. */
  forget(): void { this.worn.clear(); this.soil.forget(); this.woods.restore(); }

  /** @param built the buildings that the player knows of. view: the part of the land that is on the screen. What stands outside it is left out. passed: seconds of the match since the last frame */
  update(dt: number, built: Nav, dist: number, view: View, passed = 0): void {
    const k = Math.min(1, dt * 7), a = this.fogData, b = this.fogGoal;
    for (let i = 0; i < a.length; i++) { const d = b[i]! - a[i]!; if (d) { a[i] = a[i]! + (Math.abs(d) < 5 ? d : Math.trunc(d * k) || Math.sign(d)); this.fogMoved = true; } }
    this.relief.look(dist, view);
    this.woods.update(passed, built, dist, view);
  }

  /** What has to be painted before the land can be drawn. */
  paint(gl: THREE.WebGLRenderer): void {
    const fresh = !this.painted;
    if (fresh) { this.painted = true; this.earth.paint(gl); this.leaves.paint(gl); this.relief.paint(gl); }
    this.soil.paint(gl, fresh);
    if (!this.fogMoved) return;
    this.fogMoved = false;
    this.fogTex.needsUpdate = true;
    fill(gl, this.fogStep, this.fogSoft);
    gl.setRenderTarget(null);
  }
  /** The graphics card has lost the pictures. */
  lost(): void { this.painted = false; this.fogMoved = true; }
  dispose(): void { this.earth.dispose(); this.leaves.dispose(); this.relief.dispose(); this.soil.dispose(); this.woods.dispose(); this.fogSoft.dispose(); }
}
