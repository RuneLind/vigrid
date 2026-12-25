import * as THREE from "three";
import type { Size } from "../sim/defs.ts";
import { NOISE } from "./soil.ts";
import { shared } from "./terrain.ts";

const MAX = 1200, TRACK = 0, SCORCH = 1, FOOT = 2;
/** Seconds for a fresh mark to wear off. Burnt ground lasts three times as long. */
const LAST = 150;

/**
 * What the fight leaves on the ground: tracks, footprints and burnt earth. They are painted into one
 * picture of the whole map, two dots to a unit (see `dot` in `Size`) or as many as the graphics card allows, which the ground shader lays over its own colours. So
 * they follow every slope, and old marks cost nothing. Red is pressed ground, green is burnt ground.
 */
export class Marks {
  private rt: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private wear: THREE.Mesh;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private g = new THREE.InstancedBufferGeometry();
  private a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // x, z, half width, half length
  private b = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // heading, kind, strength, seed
  private c = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2); // a track: distance from the middle, width
  private n = 0;
  private due = 0;
  private steps = 0;
  private fresh = true;

  /** how wide a dot is, compared with the half unit that the edges below are made for */
  private coarse: number;

  /** @param most dots along an edge that the graphics card can do */
  constructor({ world, dot }: Size, most = Infinity) {
    const wide = Math.min((world / dot) * 2, most);
    this.coarse = (world / wide) * 2;
    this.rt = new THREE.WebGLRenderTarget(wide, wide, { format: THREE.RGFormat, depthBuffer: false, generateMipmaps: false });
    const quad = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]);
    this.g.setAttribute("position", new THREE.BufferAttribute(quad, 3));
    for (const [n, at] of [["aA", this.a], ["aB", this.b], ["aC", this.c]] as const) this.g.setAttribute(n, at.setUsage(THREE.DynamicDrawUsage));
    const stamp = new THREE.Mesh(this.g, new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: /* glsl */ `attribute vec4 aA, aB; attribute vec2 aC; varying vec2 vP, vH; varying vec3 vK; varying vec2 vC;
        void main(){ vP = position.xy; vH = aA.zw; vK = aB.yzw; vC = aC; vec2 f = vec2(sin(aB.x), cos(aB.x)), p = position.xy*aA.zw;
          gl_Position = vec4((aA.xy + vec2(f.y, -f.x)*p.x + f*p.y)/${(world / 2).toFixed(1)} - 1., 0., 1.); }`,
      fragmentShader: /* glsl */ `varying vec2 vP, vH; varying vec3 vK; varying vec2 vC; ${NOISE}
        const float wide = ${this.coarse.toFixed(4)};
        void main(){
          vec2 p = vP*vH; float m = 0., burnt = 0.;
          if (vK.x < .5) m = 1. - smoothstep(vC.y*.5 - .25*wide, vC.y*.5 + .35*wide, abs(abs(p.x) - vC.x));
          else if (vK.x < 1.5) { float a = atan(vP.y, vP.x), r = length(vP) + (vnoise(vec2(a*2.2 + 9., vK.z)) - .5)*.36 + (vnoise(vP*5. + vK.z) - .5)*.3; burnt = 1. - smoothstep(.15, .85, r); m = burnt*.8; }
          else { // a round pad with toes around it: four on a big foot, three in front and one behind on a small one
            float big = step(4., vH.x), a = atan(vP.x, vP.y), r = length(vP), toe = big > .5 ? abs(fract(a/1.5708) - .5)*1.5708 : min(abs(abs(a) - .62), min(abs(a), 3.1416 - abs(a)));
            m = max(1. - smoothstep(.50, .62, r), (1. - smoothstep(.13, .22, toe*r))*(1. - smoothstep(.86, 1., r))*smoothstep(.3, .5, r));
          }
          gl_FragColor = vec4(m*vK.y, burnt*vK.y, 0., 1.);
        }`,
    }));
    this.wear = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(quad, 3)), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.ReverseSubtractEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uStep: { value: new THREE.Vector2() } },
      vertexShader: "void main(){ gl_Position = vec4(position.xy, 0., 1.); }", fragmentShader: "uniform vec2 uStep; void main(){ gl_FragColor = vec4(uStep, 0., 0.); }",
    }));
    for (const m of [this.wear, stamp]) { m.frustumCulled = false; this.scene.add(m); }
    this.wear.renderOrder = -1;
    shared.uMarks.value = this.rt.texture;
  }

  private add(x: number, z: number, hw: number, hl: number, heading: number, kind: number, strength: number, off = 0, width = 0): void {
    if (this.n >= MAX) return;
    this.a.setXYZW(this.n, x, z, hw, hl); this.b.setXYZW(this.n, heading, kind, strength, (x * 7.3 + z * 3.1) % 97); this.c.setXY(this.n++, off, width);
  }
  /** Two belts or rows of wheels, `off` from the middle and `width` wide, from one place to the next. */
  track(a: { x: number; z: number }, b: { x: number; z: number }, off: number, width: number): void {
    const dx = b.x - a.x, dz = b.z - a.z;
    this.add((a.x + b.x) / 2, (a.z + b.z) / 2, off + Math.max(width, width / 2 + 0.35 * this.coarse), Math.hypot(dx, dz) / 2 + 0.6 * this.coarse, Math.atan2(dx, dz), TRACK, 0.75, off, width);
  }
  foot(x: number, z: number, heading: number, w: number, l: number): void { this.add(x, z, w, l, heading, FOOT, 0.85); }
  scorch(x: number, z: number, r: number, strength: number): void { this.add(x, z, r, r, x + z, SCORCH, strength); }

  /** Leaves the ground without a mark. */
  clear(): void { this.n = 0; this.fresh = true; }

  /** Paint what is new and let the old wear off. Call before the picture itself is drawn. */
  paint(gl: THREE.WebGLRenderer, dt: number): void {
    this.due += dt;
    const step = LAST / 255, wear = this.due >= step;
    if (!this.n && !wear && !this.fresh) return;
    if (wear) { this.due %= step; this.steps++; }
    this.wear.visible = wear;
    ((this.wear.material as THREE.ShaderMaterial).uniforms.uStep!.value as THREE.Vector2).set(1 / 255, this.steps % 3 ? 0 : 1 / 255);
    this.g.instanceCount = this.n;
    for (const at of [this.a, this.b, this.c]) { at.clearUpdateRanges(); at.addUpdateRange(0, this.n * at.itemSize); at.needsUpdate = true; }
    const auto = gl.autoClear;
    gl.setRenderTarget(this.rt);
    gl.autoClear = false;
    if (this.fresh) { gl.setClearColor(0, 0); gl.clear(); this.fresh = false; }
    gl.render(this.scene, this.cam);
    gl.setRenderTarget(null);
    gl.autoClear = auto;
    this.n = 0;
  }
  dispose(): void { this.rt.dispose(); }
}
