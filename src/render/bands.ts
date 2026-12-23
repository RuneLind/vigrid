import * as THREE from "three";
import type { Leg } from "./routes.ts";

/** Routes as wide bands lying on the ground, with arrows running the way the units will go. */
export class Bands {
  readonly group = new THREE.Group();
  private g = new THREE.BufferGeometry();
  /** corners there is room for */
  private room = 0;
  private pos!: THREE.BufferAttribute;
  private uv!: THREE.BufferAttribute;
  private col!: THREE.BufferAttribute;
  private idx!: THREE.BufferAttribute;
  private u = { uTime: { value: 0 }, uW: { value: 1 }, uLift: { value: 0 } };
  private full = true;
  private thin = 0.4;
  private nv = 0;
  private ni = 0;
  private c = new THREE.Color();

  constructor(private height: (x: number, z: number) => number) {
    this.grow(16384);
    // the second pass shows faintly where a hill, a tree or a tank is in front
    for (const [depthFunc, strength] of [[THREE.LessEqualDepth, 1], [THREE.GreaterDepth, 0.3]] as const) {
      const m = new THREE.Mesh(this.g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthFunc, side: THREE.DoubleSide, uniforms: { ...this.u, uStrength: { value: strength } },
        // aUv = side (-1 to 1), distance left to the end; aCol.a = opacity, +2 for not ordered yet, +4 for a plain line
        vertexShader: /* glsl */ `attribute vec2 aUv; attribute vec4 aCol; uniform float uLift; varying vec2 vUv; varying vec4 vCol;
          void main(){ vUv = aUv; vCol = aCol; vec4 v = viewMatrix*vec4(position,1.); gl_Position = projectionMatrix*v;
            vec4 q = projectionMatrix*vec4(v.xy, v.z + uLift, 1.); gl_Position.z = q.z/q.w*gl_Position.w; }`,
        fragmentShader: /* glsl */ `uniform float uTime, uW, uStrength; varying vec2 vUv; varying vec4 vCol;
          void main(){
            float side = abs(vUv.x), px = max(1e-4, fwidth(vUv.x)), P = uW*7., s = vUv.y;
            bool line = vCol.a > 3.5, plan = !line && vCol.a > 1.5; float a = line ? vCol.a - 4. : plan ? vCol.a - 2. : vCol.a;
            if (line) { gl_FragColor = vec4(vCol.rgb, (1.-smoothstep(1.-px*1.5, 1., side))*a*uStrength); 
              #include <colorspace_fragment>
              return; }
            float edge = 1.-smoothstep(1.-px*1.5, 1., side), rim = smoothstep(.62, .62+px*1.5, side);
            float q = fract((s - side*uW)/P + uTime*.55), aa = max(1e-4, fwidth((s - side*uW)/P)*1.2);
            float arrow = smoothstep(0., aa, q)*(1.-smoothstep(.26, .26+aa, q))*(1.-rim);
            if (plan) { float d = fract((s - side*uW)/(P*.5) + uTime*.55); edge *= smoothstep(0., aa*2., d)*(1.-smoothstep(.56, .56+aa*2., d)); arrow = 0.; }
            vec3 c = mix(vCol.rgb*.62, vCol.rgb*1.15 + .28, arrow);
            c = mix(c, vec3(.012,.02,.026), rim*(plan ? .6 : .9));
            float o = mix(mix(.55, .72, plan ? 1. : 0.), 1., arrow)*mix(1., .75, rim);
            gl_FragColor = vec4(c, o*edge*a*uStrength);
            if (gl_FragColor.a < .004) discard;
            #include <colorspace_fragment>
          }`,
      }));
      m.frustumCulled = false;
      m.renderOrder = 3;
      this.group.add(m);
    }
  }

  private grow(room: number): void {
    this.g.dispose(); // or the graphics card keeps the old arrays
    const more = (old: THREE.BufferAttribute | undefined, a: Float32Array | Uint32Array, n: number) => { if (old) a.set(old.array); return new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage); };
    this.pos = more(this.pos, new Float32Array(room * 3), 3);
    this.uv = more(this.uv, new Float32Array(room * 2), 2);
    this.col = more(this.col, new Float32Array(room * 4), 4);
    this.idx = more(this.idx, new Uint32Array(room * 3), 1); // six for every two corners
    this.g.setAttribute("position", this.pos); this.g.setAttribute("aUv", this.uv); this.g.setAttribute("aCol", this.col); this.g.setIndex(this.idx);
    this.room = room;
  }

  /** @param full wide with arrows, or a faint line. `width` and `pixel` are in world units. */
  begin(time: number, width: number, pixel: number, full: boolean): void {
    this.thin = Math.max(0.4, (pixel * 3) / width);
    this.nv = this.ni = 0;
    this.u.uTime.value = time; this.u.uW.value = width / 2; this.u.uLift.value = 2 + width * 0.6; this.full = full;
  }

  put(l: Leg, color: number): void {
    if (this.full) this.strip(l.pts, l.ok ? color : 0xff3b30, l.next || !l.ok ? 3 : 1, 1, l.lift);
    else this.strip(l.pts, l.ok ? color : 0xff3b30, 4.6, 1, l.lift);
  }
  /** Thin line from where a unit stands to what it builds, mends or shoots at. */
  link(a: { x: number; z: number }, b: { x: number; z: number }, color: number): void {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 12)), p: number[] = [];
    for (let i = 0; i <= n; i++) p.push(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n);
    this.strip(p, color, 4.8, this.thin, 0);
  }

  private strip(p: number[], color: number, code: number, wide: number, lift: number): void {
    const n = p.length / 2, w = this.u.uW.value * wide;
    if (n < 2) return;
    if (this.nv + n * 2 > this.room) this.grow(Math.max(this.room * 2, this.nv + n * 2));
    this.c.setHex(color);
    let left = 0, dx = 0, dz = 1;
    for (let i = 1; i < n; i++) left += Math.hypot(p[i * 2]! - p[i * 2 - 2]!, p[i * 2 + 1]! - p[i * 2 - 1]!);
    const total = left;
    for (let i = 0; i < n; i++) {
      const x = p[i * 2]!, z = p[i * 2 + 1]!, j = Math.max(0, i - 1) * 2, k = Math.min(n - 1, i + 1) * 2, ex = p[k]! - p[j]!, ez = p[k + 1]! - p[j + 1]!, L = Math.hypot(ex, ez);
      if (L > 1e-4) { dx = ex / L; dz = ez / L; }
      if (i) left -= Math.hypot(x - p[i * 2 - 2]!, z - p[i * 2 - 1]!);
      const up = lift ? Math.max(0, lift - this.height(x, z)) * Math.max(0, 1 - (total - left) / 160) : 0;
      for (const s of [-1, 1]) {
        const vx = x - dz * w * s, vz = z + dx * w * s;
        this.pos.setXYZ(this.nv, vx, this.height(vx, vz) + 0.8 + up, vz);
        this.uv.setXY(this.nv, s, left);
        this.col.setXYZW(this.nv++, this.c.r, this.c.g, this.c.b, code);
      }
      if (i) { const b = this.nv - 4; for (const o of [0, 1, 2, 2, 1, 3]) this.idx.setX(this.ni++, b + o); }
    }
  }

  end(): void {
    this.g.setDrawRange(0, this.ni);
    this.group.visible = this.ni > 0;
    if (!this.ni) return;
    for (const [a, n] of [[this.pos, this.nv * 3], [this.uv, this.nv * 2], [this.col, this.nv * 4], [this.idx, this.ni]] as const) { a.clearUpdateRanges(); a.addUpdateRange(0, n); a.needsUpdate = true; }
  }
}
