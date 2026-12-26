import * as THREE from "three";
import { HSTEP, type Size } from "../sim/defs.ts";
import { heightAt, type GameMap } from "../sim/map.ts";
import type { View } from "./camera.ts";
import { fill, pass } from "./frame.ts";
import { NOISE } from "./soil.ts";

/** The land is drawn in squares of this size, in one of these finenesses: units from corner to corner. */
const CHUNK = 64, CELLS = [1, 2, 4, 8];
/** How far outside the picture the land is drawn towards the sun, so that its shadows fall into it. */
const ROOM = 130;

/** How far a corner of the land at this place on the map is moved sideways, and how high it lies: see `Relief.shape`. */
export const SHAPED = ({ world, dot }: Size) => /* glsl */ `uniform sampler2D uShape; vec3 shaped(vec2 m){ return texelFetch(uShape, min(ivec2(m/${dot.toFixed(1)} + .5), ivec2(${world / dot - 1})), 0).xyz; }`;
/** Puts a corner of the land where it belongs. For its shadow too. */
export const SHAPE = (size: Size) => /* glsl */ `attribute vec2 aAt; varying vec2 vMap; ${SHAPED(size)}
vec3 landAt(vec3 q){ vec2 m = q.xz + aAt; vec3 s = shaped(m); vMap = m; return vec3(m.x + s.x, s.y + q.y, m.y + s.z); }`;

/**
 * The shape of the land as it is drawn. The match knows a height for every 8 units. Between them the land is bent
 * smoothly, and where it is too steep to walk on it is broken into ledges, buttresses and blocks. What can be walked
 * on stays as high as the match has it.
 */
export class Relief {
  readonly mesh = new THREE.Group();
  readonly size: Size;
  /** how far each corner is moved sideways, and its height. One dot for each unit of the land, or fewer: see `dot` in `Size` */
  private shape: THREE.WebGLRenderTarget;
  /** which way the land faces; alpha: whether a place stands out from the rock around it or lies back */
  readonly form: THREE.WebGLRenderTarget;
  readonly uShape: { value: THREE.Texture };
  private heights: THREE.DataTexture;
  private at: { mesh: THREE.Mesh; list: THREE.InstancedBufferAttribute }[] = [];
  /** how steep each square is at its steepest */
  private steep: Float32Array;
  /** squares along an edge of the map */
  private across: number;
  private shown = "";

  constructor(private map: GameMap, paint: (relief: Relief) => THREE.Material) {
    const { world, grid, dot } = (this.size = map.size), dots = world / dot, across = (this.across = world / CHUNK);
    this.shape = new THREE.WebGLRenderTarget(dots, dots, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.form = new THREE.WebGLRenderTarget(dots, dots, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 });
    this.uShape = { value: this.shape.texture };
    this.steep = new Float32Array(across * across);
    const land = paint(this), h = (this.heights = new THREE.DataTexture(map.heights as Float32Array<ArrayBuffer>, grid + 1, grid + 1, THREE.RedFormat, THREE.FloatType)), W = grid + 1, per = CHUNK / HSTEP;
    h.needsUpdate = true;
    for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
      const k = j * W + i, m = map.heights, s = Math.max(Math.abs(m[k + 1]! - m[k]!), Math.abs(m[k + W]! - m[k]!)) / HSTEP;
      // a neighbour that is steep reaches over the border
      for (const [a, b] of [[i - 1, j - 1], [i + 1, j + 1], [i - 1, j + 1], [i + 1, j - 1]]) { const c = Math.floor(a! / per), r = Math.floor(b! / per); if (c >= 0 && r >= 0 && c < across && r < across) this.steep[r * across + c] = Math.max(this.steep[r * across + c]!, s); }
    }
    const depth = new THREE.MeshDepthMaterial();
    depth.onBeforeCompile = (s) => { s.uniforms.uShape = this.uShape; s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${SHAPE(map.size)}`).replace("#include <begin_vertex>", "vec3 transformed = landAt(position);"); };
    depth.customProgramCacheKey = () => `land ${map.size.name}`;
    for (const fine of CELLS) {
      // a corner has to lie on a dot
      const cell = Math.max(fine, dot), n = CHUNK / cell, pos: number[] = [], idx: number[] = [], g = new THREE.InstancedBufferGeometry(), id = (i: number, j: number) => j * (n + 1) + i;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(i * cell, 0, j * cell);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) idx.push(id(i, j), id(i, j + 1), id(i + 1, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1));
      // a rim that hangs down hides the gap to a neighbour of another fineness
      const rim = [...Array.from({ length: n }, (_, i) => id(i, 0)), ...Array.from({ length: n }, (_, j) => id(n, j)), ...Array.from({ length: n }, (_, i) => id(n - i, n)), ...Array.from({ length: n }, (_, j) => id(0, n - j))], low = pos.length / 3;
      for (const c of rim) pos.push(pos[c * 3]!, -1.5 - cell * 0.4, pos[c * 3 + 2]!);
      rim.forEach((a, i) => { const k = (i + 1) % rim.length, b = rim[k]!; idx.push(a, b, low + i, b, low + k, low + i); });
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      const list = new THREE.InstancedBufferAttribute(new Float32Array(across * across * 2), 2).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute("aAt", list);
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, land);
      mesh.customDepthMaterial = depth;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.renderOrder = 0.5; // after all that stands on it, which hides a good part of it
      this.mesh.add(mesh);
      this.at.push({ mesh, list });
    }
  }

  /**
   * Picks the squares that can be seen, and how fine each of them has to be. Only what is steeper than the sun stands can throw a shadow, and
   * that is in the finest ones. From a free angle some squares are much further away than others, so each goes by its own distance.
   */
  look(dist: number, view: View): void {
    const { across } = this, { free } = view, at = (v: number) => Math.max(0, Math.min(across - 1, Math.floor(v / CHUNK))), fine = (d: number) => (d < 150 ? 0 : d < 480 ? 1 : d < 1000 ? 2 : 3);
    const x0 = at(view.x0 - ROOM), x1 = at(view.x1 + (free ? ROOM : 0)), z0 = at(view.z0 - ROOM), z1 = at(view.z1 + (free ? ROOM : 0)), all = fine(dist), now = `${all} ${x0} ${x1} ${z0} ${z1}`;
    if (now === this.shown && !free) return;
    this.shown = free ? "" : now;
    const n = CELLS.map(() => 0);
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
      const s = this.steep[j * across + i]!, x = (i + 0.5) * CHUNK, z = (j + 0.5) * CHUNK, y = free ? heightAt(this.map, x, z) : 0;
      if (free && !free.sees(x, y, z, CHUNK + ROOM)) continue;
      const far = free ? fine(Math.max(0, free.far(x, y, z) - CHUNK * 0.7) * 0.9) : all, q = Math.min(3, far + (s > 0.74 ? 0 : s > 0.4 ? 1 : 2)); this.at[q]!.list.setXY(n[q]!++, i * CHUNK, j * CHUNK);
    }
    this.at.forEach(({ mesh, list }, q) => { (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = n[q]!; mesh.visible = n[q]! > 0; mesh.castShadow = free ? q < 3 : q === all; list.clearUpdateRanges(); list.addUpdateRange(0, n[q]! * 2); list.needsUpdate = true; });
  }

  paint(gl: THREE.WebGLRenderer): void {
    for (const [to, what] of [[this.shape, 0], [this.form, 1]] as const) {
      const m = pass({ uH: { value: this.heights } }, /* glsl */ `uniform sampler2D uH; ${NOISE}
        float at(ivec2 i){ return texelFetch(uH, clamp(i, ivec2(0), ivec2(${this.size.grid})), 0).r; }
        /** The height, bent smoothly through what the match knows, and how fast it rises each way. */
        vec3 base(vec2 p){
          vec2 q = p/${HSTEP.toFixed(1)}, i = floor(q), f = q - i; ivec2 o = ivec2(i) - 1; vec2 f2 = f*f, f3 = f2*f;
          vec4 a = vec4(-.5*f.x + f2.x - .5*f3.x, 1. - 2.5*f2.x + 1.5*f3.x, .5*f.x + 2.*f2.x - 1.5*f3.x, -.5*f2.x + .5*f3.x), da = vec4(-.5 + 2.*f.x - 1.5*f2.x, -5.*f.x + 4.5*f2.x, .5 + 4.*f.x - 4.5*f2.x, -f.x + 1.5*f2.x);
          vec4 b = vec4(-.5*f.y + f2.y - .5*f3.y, 1. - 2.5*f2.y + 1.5*f3.y, .5*f.y + 2.*f2.y - 1.5*f3.y, -.5*f2.y + .5*f3.y), db = vec4(-.5 + 2.*f.y - 1.5*f2.y, -5.*f.y + 4.5*f2.y, .5 + 4.*f.y - 4.5*f2.y, -f.y + 1.5*f2.y), h, d;
          for (int j = 0; j < 4; j++) { vec4 r = vec4(at(o + ivec2(0, j)), at(o + ivec2(1, j)), at(o + ivec2(2, j)), at(o + ivec2(3, j))); h[j] = dot(r, a); d[j] = dot(r, da); }
          return vec3(dot(h, b), vec2(dot(d, b), dot(h, db))/${HSTEP.toFixed(1)});
        }
        float hash31(vec3 p){ p = fract(p*.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y)*p.z); }
        float noise3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
          return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y), mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z); }
        /** Which of the blocks that rock breaks into a place belongs to: a number of its own. */
        float block(vec3 p){ vec3 i = floor(p), f = fract(p); float best = 9., id = 0.;
          for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec3 c = vec3(x, y, z), q = i + c; vec3 d = c + vec3(hash31(q), hash31(q + 17.), hash31(q + 41.)) - f; float k = max(abs(d.x) + abs(d.z)*.6, abs(d.y)*1.1) + dot(d, d)*.2; if (k < best) { best = k; id = hash31(q + 71.); } }
          return id; }
        /** One bed of rock on the other, each standing out by its own measure. */
        float beds(float y, float thick, float seed){ float k = floor(y/thick), t = fract(y/thick); return mix(hash21(vec2(k, seed)), hash21(vec2(k + 1., seed)), smoothstep(.70, .98, t)); }
        /** Where a place on the map lies in space. out: how much it stands out from the rock around it */
        vec3 surface(vec2 p, out float stands){
          vec3 b = base(p); float slope = length(b.yz), rock = smoothstep(.74, 1.30, slope)*smoothstep(1., 26., min(min(p.x, p.y), ${this.size.world.toFixed(1)} - max(p.x, p.y)));
          stands = 0.;
          if (rock <= 0.) return vec3(p.x, b.x, p.y);
          vec2 away = -b.yz/slope; vec3 q = vec3(p.x, b.x, p.y);
          float bent = b.x + (noise3(q*.021) - .5)*17. + dot(p, vec2(.045, .03));
          float d = (beds(bent, 12.5, 3.) - .5)*6.4 + (beds(bent + 3., 5.3, 8.) - .5)*2.4; // ledges
          d += (noise3(q*vec3(.036, .009, .036)) - .5)*13. + (abs(noise3(q*vec3(.095, .02, .095) + 9.) - .5)*2. - .4)*3.6; // buttresses with gullies between them
          d += (block(q*vec3(.135, .115, .135)) - .5)*3.4 + (block(q*vec3(.30, .26, .30) + 7.) - .5)*1.1;
          d = mix(d, abs(d)*.7 + .8, 1. - smoothstep(1.5, 7., abs(b.x + .6))); // out over the water, never back from it
          stands = d*rock;
          return vec3(p.x + away.x*stands, b.x + stands*.12, p.y + away.y*stands);
        }
        /** What is only seen in the light: the ground is never quite even. */
        float uneven(vec2 p){ return (vnoise(p*.071) - .5)*1.5 + (vnoise(p*.19 + 7.) - .5)*.62 + (vnoise(p*.43 + 19.) - .5)*.24; }
        void main(){
          vec2 p = floor(gl_FragCoord.xy)*${this.size.dot.toFixed(1)}; float s, k;
          ${what
            ? `const float e = .8; vec3 a = surface(p + vec2(e, 0.), k) - surface(p - vec2(e, 0.), k), b = surface(p + vec2(0., e), k) - surface(p - vec2(0., e), k); surface(p, s);
          a.y += uneven(p + vec2(e, 0.)) - uneven(p - vec2(e, 0.)); b.y += uneven(p + vec2(0., e)) - uneven(p - vec2(0., e));
          gl_FragColor = vec4(normalize(cross(b, a))*.5 + .5, clamp(.5 + s/15., 0., 1.));`
            : "vec3 v = surface(p, s); gl_FragColor = vec4(v.x - p.x, v.y, v.z - p.y, 1.);"}
        }`);
      fill(gl, m, to);
      m.dispose();
    }
    gl.setRenderTarget(null);
  }
  dispose(): void { this.shape.dispose(); this.form.dispose(); }
}
