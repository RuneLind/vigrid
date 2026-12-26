import * as THREE from "three";
import { behind } from "./frame.ts";
import { grain } from "./grain.ts";
import { SUN } from "./sky.ts";

const QUAD = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
const inst = (g: THREE.InstancedBufferGeometry, name: string, n: number, size: number) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(name, a);
  return a;
};
const PREMUL = { side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;

/** Room for what a fight throws up, and for dust and wreck fire. */
const FIGHT = 24000, EXTRA = 16000, MAXP = FIGHT + EXTRA;
type Point = readonly [number, number, number];
/** An explosion larger than this goes off again and again. */
const GREAT = 1.8;

/** Fire, sparks and smoke. Each particle is written once; the shader moves it. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private a: THREE.InstancedBufferAttribute; private b: THREE.InstancedBufferAttribute; private c: THREE.InstancedBufferAttribute; private d: THREE.InstancedBufferAttribute;
  /** Two rings in one list. i: the next place. sent: up to where the graphics card has it. */
  private fight = { at: 0, size: FIGHT, i: 0, sent: 0 };
  private more = { at: FIGHT, size: EXTRA, i: 0, sent: 0 };
  /** The oldest of the extra ones that may still be alive. */
  private oldest = 0;
  private uTime = { value: 0 };
  /** All of the list has changed, not only what is new. */
  private emptied = false;

  constructor() {
    const g = QUAD();
    g.instanceCount = MAXP;
    this.a = inst(g, "aPos", MAXP, 4); // xyz, born
    this.b = inst(g, "aVel", MAXP, 4); // xyz, life
    this.c = inst(g, "aCol", MAXP, 4); // rgb, additive share
    this.d = inst(g, "aSiz", MAXP, 4); // start, end, gravity, shape (0 fire or smoke, 1 ring on the ground, 2 light on what is near, 3 thin dust, 4 spark, 5 flash, 6 flame, 7 fire from a gun: it stays there, and its speed says which way, 8 clod or drop)
    (this.a.array as Float32Array).fill(-1e6);
    const m = new THREE.ShaderMaterial({
      ...PREMUL, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, depthTest: false, // alpha counts how much of the world still shows
      uniforms: { ...behind, uTime: this.uTime, uPuff: { value: null }, uSun: { value: new THREE.Vector3(0, 1, 0) } },
      vertexShader: /* glsl */ `
        attribute vec4 aPos, aVel, aCol, aSiz; uniform float uTime; varying vec2 vUv, vSeed; varying vec4 vCol; varying float vK, vShape, vZ, vSize; varying vec3 vMid;
        void main(){
          float t = uTime - aPos.w, k = t / aVel.w; vUv = position.xy; vCol = aCol; vK = k; vShape = aSiz.w;
          if (k < 0. || k > 1.) { gl_Position = vec4(2.,2.,2.,1.); return; }
          float slow = exp(-2.2*t), drag = (1. - slow) / 2.2;
          vec3 p = aPos.xyz + aVel.xyz*drag; p.y -= aSiz.z*t*t;
          float s = mix(aSiz.x, aSiz.y, sqrt(k)); vSize = s;
          vSeed = fract(sin(aPos.xz*vec2(12.99, 78.23) + aPos.yw*vec2(37.7, 9.13) + aVel.xz)*4375.85); // each puff its own piece of the picture
          vec4 v = viewMatrix*vec4(p, 1.);
          if (vShape > .5 && vShape < 1.5) v = viewMatrix*vec4(p + vec3(position.x, 0., position.y)*s, 1.);
          else if (vShape > 1.5 && vShape < 2.5) { v = viewMatrix*vec4(p + vec3(0., s*.22, 0.), 1.); vMid = v.xyz; v.xy += position.xy*s*1.08; }
          else if (vShape > 3.5 && vShape < 4.5) {
            // a spark is as long as the way it flies while the eye blinks
            vec3 fly = mat3(viewMatrix)*(aVel.xyz*slow - vec3(0., 2.*aSiz.z*t, 0.)); float l = length(fly.xy);
            vec2 d = l > .01 ? fly.xy/l : vec2(0., 1.); float w = max(s*.5, -v.z*.0009);
            v.xy += vec2(-d.y, d.x)*position.x*w + d*position.y*(w + l*.022);
          } else if (vShape > 6.5 && vShape < 7.5) {
            vec3 way = mat3(viewMatrix)*normalize(aVel.xyz); float l = length(way.xy); vec2 d = l > .01 ? way.xy/l : vec2(0., 1.);
            v = viewMatrix*vec4(aPos.xyz, 1.); v.xy += vec2(-d.y, d.x)*position.x*s*.36 + d*(position.y*.5 + .44)*s*max(.4, l);
          } else if (vShape > 7.5) v.xy += position.xy*max(s, v.z*-.0012);
          else if (vShape > 5.5) {
            // a flame stands up, and licks from side to side
            vec2 up = (viewMatrix*vec4(0., 1., 0., 0.)).xy; float l = length(up); up = l > .01 ? up/l : vec2(0., 1.);
            v.xy += vec2(-up.y, up.x)*(position.x*s + sin(uTime*9. + vSeed.x*40.)*s*.25*max(0., position.y)) + up*(position.y + .6)*s*(1. + .75*l);
          } else { float a = vSeed.x*6.283 + (vSeed.y - .5)*k*1.6; v.xy += mat2(cos(a), sin(a), -sin(a), cos(a))*position.xy*s; vUv = mat2(cos(a), sin(a), -sin(a), cos(a))*position.xy; }
          vZ = -v.z; gl_Position = projectionMatrix*v;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv, vSeed; varying vec4 vCol; varying float vK, vShape, vZ, vSize; varying vec3 vMid;
        uniform sampler2D uZ, uWorld, uPuff; uniform vec2 uView, uTan; uniform vec3 uSun;
        // from dark red where it goes out, through orange, to nearly white
        vec3 fire(float hot){ return mix(mix(vec3(.30, .035, .008), vec3(2.6, .72, .10), smoothstep(.05, .55, hot)), vec3(6., 3.7, 1.7), smoothstep(.5, 1., hot)); }
        void main(){
          vec2 at = gl_FragCoord.xy/uView; float z = texture2D(uZ, at).r, r = length(vUv);
          if (vShape > 1.5 && vShape < 2.5) {
            // light thrown on the ground and on units
            vec3 p = vec3((at*2. - 1.)*uTan*z, -z), l = vMid - p, up = cross(dFdx(p), dFdy(p)); float far = length(l)/vSize; if (far > 1.) discard;
            float face = max(0., dot(normalize(up), l/max(far*vSize, 1e-3))), a = (1. - far*far); a *= a*(.3 + .7*face)*(1. - vK);
            gl_FragColor = vec4((texture2D(uWorld, at).rgb*7. + .012)*vCol.rgb*a, 0.); return;
          }
          // the billows of fire and smoke. Looked up before any pixel is dropped: how small a copy will do shows from the pixels beside it
          vec3 lay = vShape > 6.5 ? vec3(.10, .11, -.12) : vShape > 5.5 ? vec3(.21, .12, -.34) : vCol.a > .5 ? vec3(.15, .15, .05) : vec3(.19, .19, .05);
          vec4 n = texture2D(uPuff, vUv*lay.xy + vec2(0., vK*lay.z) + vSeed);
          if (r > 1.) discard;
          // nothing is cut off where it meets the ground: it fades out within its own size
          float round = vShape < .5 || vShape > 4.5 ? vSize*.8 : vShape > 2.5 && vShape < 3.5 ? vSize*.7 : 1.5, soft = clamp((z - vZ + round)/round, 0., 1.), a; vec3 c;
          if (vShape > .5 && vShape < 1.5) { a = smoothstep(.72, .96, r)*(1.-smoothstep(.96, 1., r))*(1.-vK)*(1.-vK); c = vCol.rgb*a*(1. + 5.*smoothstep(450., 900., vZ)); } // on the map it shows where the fight is
          else if (vShape > 7.5) { float k = atan(vUv.y, vUv.x); if (r > .74 + .13*sin(k + vSeed.x*6.3) + .08*sin(k*2. + vSeed.y*6.3) + .05*sin(k*5. + vSeed.x*40.)) discard; a = 1.; c = vCol.rgb*(.55 + 1.5*max(0., dot(vec3(vUv, .6), uSun)))*(.6 + .8*n.r); }
          else if (vShape > 6.5) {
            // widest a little way out, and torn at its end
            float y = vUv.y*.5 + .5, wide = .16 + .84*sin(3.1416*pow(y, .62));
            float left = (1. - abs(vUv.x)/wide)*(1.35 - y*.95) + (n.r - .5)*(.4 + y*1.9) - vK*.75, hot = clamp(left*1.25, 0., 1.);
            a = smoothstep(.0, .32, left)*(1. - smoothstep(.86, 1., y)); c = vCol.rgb*fire(hot)*a; a *= .3;
          }
          else if (vShape > 5.5) {
            float y = vUv.y*.5 + .5, wide = mix(1., .34, y);
            float left = (1. - abs(vUv.x)/wide)*smoothstep(0., .30, y)*(1.22 - y*.62) + (n.r - .55)*(.8 + y*1.9) - vK*.5, hot = clamp(left, 0., 1.);
            a = smoothstep(.0, .4, left)*smoothstep(0., .15, vK)*(1. - smoothstep(.70, 1., y)); c = vCol.rgb*fire(hot*(.70 - vK*.25))*a; a *= .4;
          }
          else if (vShape > 4.5) { a = pow(1.-r, 2.2)*(1.-vK); c = vCol.rgb*a; a = 0.; }
          else if (vShape > 3.5) { a = (1.-abs(vUv.x))*smoothstep(-1., .8, vUv.y)*(1.-smoothstep(.8, 1., vUv.y))*(1.-vK*vK); c = vCol.rgb*a; a = 0.; }
          else {
            float rim = 1. - smoothstep(.7, 1., r);
            if (vCol.a > .5) {
              // fire: a ball at first, which burns away from the outside and between its billows
              float left = 1.2 - r*(.95 + vK*.3) + (n.r - .5)*(.7 + vK*1.1) - vK*.95, hot = clamp(left, 0., 1.);
              a = smoothstep(.0, .40, left)*rim; c = vCol.rgb*fire(hot*(1. - vK*.55))*a; a *= .45;
            } else {
              float left = 1.05 - r + (n.r - .5)*2. - vK*.3, thin = vShape > 2.5 ? .30 : .62; // frayed, not a ball
              a = smoothstep(.05, .75, left)*rim*thin*(1.-vK)*smoothstep(0., .22, vK); // smoke comes after the fire
              vec3 way = normalize(vec3(vUv*.9 - (n.gb - .5)*2., .35 + sqrt(max(0., 1. - r*r)))); // round, with the light of the sun on one side
              c = vCol.rgb*(.75 + 2.1*max(0., dot(way, uSun)))*a;
            }
          }
          gl_FragColor = vec4(c, vCol.a > .5 && vShape > .5 && vShape < 1.5 ? 0. : a)*soft;
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** The picture the puffs are cut from takes a moment to make, so only a real scene asks for it. */
  light(cam: THREE.Camera): void {
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    u.uPuff!.value ??= grain().puff;
    (u.uSun!.value as THREE.Vector3).copy(SUN).transformDirection(cam.matrixWorldInverse);
  }

  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, grav: number, r: number, g: number, b: number, additive: number, shape = 0, later = 0): void {
    if (this.free()) this.put(this.fight, x, y, z, vx, vy, vz, life, s0, s1, grav, r, g, b, additive, shape, later);
  }
  /** For what is nice to have, such as dust and flying earth. It has a part of its own, so it never takes the place of an explosion, and thins out evenly as that part fills up. */
  extra(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, grav: number, r: number, g: number, b: number, additive: number, shape = 0, later = 0): void {
    const used = (this.more.i - this.oldest + EXTRA) % EXTRA;
    if (used < EXTRA - 1 && Math.random() < 2 - (2 * used) / EXTRA) this.put(this.more, x, y, z, vx, vy, vz, life, s0, s1, grav, r, g, b, additive, shape, later);
  }
  /** Steps over places where something is still alive: smoke lives much longer than sparks. @returns false if all places have been used since the last frame. */
  private free(): boolean {
    const f = this.fight, now = this.uTime.value;
    for (let n = 0; ; n++) {
      if ((f.i + 1) % FIGHT === f.sent) return false;
      if (n === 200 || this.a.getW(f.i) + this.b.getW(f.i) <= now) return true;
      f.i = (f.i + 1) % FIGHT;
    }
  }
  private put(ring: { at: number; size: number; i: number }, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, grav: number, r: number, g: number, b: number, additive: number, shape: number, later: number): void {
    const i = ring.at + ring.i;
    this.a.setXYZW(i, x, y, z, this.uTime.value + later); this.b.setXYZW(i, vx, vy, vz, life);
    this.c.setXYZW(i, r, g, b, additive); this.d.setXYZW(i, s0, s1, grav, shape);
    ring.i = (ring.i + 1) % ring.size;
  }

  /** A gun fires. ground: how high the land is there. way: which way the shot goes. cold: a beam, which makes light but no fire */
  muzzle(x: number, y: number, z: number, big: number, ground: number, way?: Point, cold = false): void {
    const s = 2 + big * 2.6, R = Math.random, low = y - ground;
    if (cold) {
      this.add(x, y, z, 0, 0, 0, 0.10, s * 0.8, s * 0.3, 0, 3.4, 5.6, 8.4, 1, 5);
      if (low < 30) this.add(x, ground + 1, z, 0, 0, 0, 0.14, s * 3.2, s * 3.2, 0, 0.12, 0.22, 0.34, 1, 2);
      return;
    }
    this.add(x, y, z, 0, 0, 0, 0.09, s * 0.9, s * 0.4, 0, 9, 5.2, 1.9, 1, 5);
    if (low < 30) this.add(x, ground + 1, z, 0, 0, 0, 0.14, s * 3.6, s * 3.6, 0, 0.40, 0.24, 0.09, 1, 2);
    if (way) {
      const [a, b, c] = way, k = Math.hypot(a, c) || 1;
      this.add(x, y, z, a, b, c, 0.12, s * 1.7, s * 2.6, 0, 1.2, 1, 0.9, 1, 7);
      // the brake at the end of a big gun lets some of it out to the sides
      if (big > 0.6) for (const side of [-1, 1]) this.add(x, y, z, (c / k) * side + a * 0.35, 0.1, (-a / k) * side + c * 0.35, 0.10, s * 0.9, s * 1.5, 0, 1.1, 0.95, 0.9, 1, 7);
      if (big > 0.5) for (let i = 0, n = 2 + big * 2; i < n; i++) { const v = 8 + R() * 22; this.add(x + a * i, y + b * i, z + c * i, a * v + (R() - 0.5) * 7, b * v + 2 + R() * 3, c * v + (R() - 0.5) * 7, 0.6 + R() * 0.7, s * 0.25, s * (0.8 + R() * 0.5), -0.8, 0.17, 0.165, 0.16, 0, 3); }
      // and blows dust off the ground under it
      if (big > 0.6 && low < 14 && ground > 0) for (let i = 0; i < 6; i++) { const t = (i / 6) * 6.28 + R(), v = 9 + big * 9; this.extra(x + a * 2, ground + 0.8, z + c * 2, Math.sin(t) * v + a * v, 0.8 + R() * 2, Math.cos(t) * v + c * v, 0.6 + R() * 0.6, s * 0.3, s * (0.9 + R() * 0.5), -0.3, 0.16, 0.14, 0.105, 0, 3); }
    }
  }

  /** `ground` is how high the land is there. */
  boom(x: number, y: number, z: number, big: number, ground: number): void {
    const R = Math.random, s = big * 9, wet = ground < -0.6;
    this.add(x, y + s * 0.3, z, 0, 0, 0, 0.12 + big * 0.03, s * 1.1, s * 1.5, 0, 7, 4, 1.5, 1, 5);
    if (y - ground < s * 3) this.add(x, ground + 1, z, 0, 0, 0, 0.3 + big * 0.08, s * 3, s * 4, 0, 0.42, 0.21, 0.07, 1, 2); // lights up the ground
    if (big > 1) this.add(x, y + 1.5, z, 0, 0, 0, 0.35 + big * 0.1, s * 0.4, s * 4.2, 0, 0.10, 0.075, 0.05, 1, 1);
    for (let i = 0, n = 3 + big * 5; i < n; i++) {
      const a = R() * 6.28, v = (0.4 + R()) * s * 2;
      this.add(x, y + 1, z, Math.sin(a) * v, (0.4 + R()) * s * 2, Math.cos(a) * v, 0.35 + R() * 0.35 * Math.sqrt(big), s * 0.5, s * (0.8 + R() * 0.5), 6, 1, 0.92 + R() * 0.16, 1, 1);
    }
    for (let i = 0, n = 3 + big * 7; i < n; i++) {
      const a = R() * 6.28, v = (1 + R() * 2) * s * 2.2;
      this.add(x, y + 1, z, Math.sin(a) * v, (0.8 + R() * 1.6) * s * 2.4, Math.cos(a) * v, 0.5 + R() * 0.7, 0.5 + big * 0.14, 0.2, 38, 7, 3, 0.8, 1, 4);
    }
    for (let i = 0, n = 2 + big * 3.5; i < n; i++) {
      const a = R() * 6.28, v = R() * s, g = 0.05 + R() * 0.08;
      this.add(x + Math.sin(a) * s * 0.3, y + 2, z + Math.cos(a) * s * 0.3, Math.sin(a) * v, s * (0.7 + R()), Math.cos(a) * v, 0.9 + R() * big * 0.9, s * 0.5, s * (1.4 + R()), -2, g, g * 0.95, g * 0.9, 0);
    }
    // what is large goes off again and again
    if (big > GREAT) for (let i = 0, n = big * 1.6; i < n; i++) {
      const a = R() * 6.28, d = R() * s * 0.7, px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d, t = 0.10 + R() * 0.55, m = s * (0.22 + R() * 0.2);
      this.add(px, y + 2, pz, 0, 0, 0, 0.12, m * 1.6, m * 2, 0, 6, 3.4, 1.3, 1, 5, t);
      for (let k = 0; k < 4; k++) this.add(px, y + 1, pz, (R() - 0.5) * m * 4, m * (1.5 + R() * 2.5), (R() - 0.5) * m * 4, 0.35 + R() * 0.4, m * 0.5, m * (1 + R() * 0.5), 4, 1, 0.92 + R() * 0.16, 1, 1, 0, t);
    }
    if (big > 1) this.pieces(x, y, z, big, ground);
    if (y - ground < 5 + big * 4) this.earth(x, ground, z, big, wet);
  }

  /** What a blast throws up from the ground: clods, jets of earth, and dust that rolls away from it. From a lake: spray. A great one does so all over the place, and once its flash is there: out of one point it would be a black ball in front of the light. */
  private earth(x: number, ground: number, z: number, big: number, wet: boolean): void {
    const R = Math.random, s = 5 + big * 5.5, great = big > GREAT, y = wet ? -0.5 : ground, tint = (k: number): Point => (wet ? [0.52 * k, 0.58 * k, 0.60 * k] : [0.105 * k, 0.080 * k, 0.054 * k]);
    for (let i = 0, n = 5 + big * 9; i < n; i++) {
      const a = R() * 6.28, v = R() * s * 1.7, d = great ? Math.sqrt(R()) * s * 0.7 : 0;
      this.extra(x + Math.sin(a) * d, y + 0.5, z + Math.cos(a) * d, Math.sin(a) * v, s * (1.3 + R() * 2.7), Math.cos(a) * v, 0.7 + R() * 0.8, 0.30 + R() * 0.35 + big * 0.10, 0.25, 21, ...tint(0.5 + R() * 0.6), 0, 8, great ? 0.03 + R() * 0.15 : 0);
    }
    for (let i = 0, n = 3 + big * 3; i < n; i++) {
      const a = R() * 6.28, v = R() * s * 0.8, d = great ? Math.sqrt(R()) * s * 0.9 : 0;
      this.extra(x + Math.sin(a) * d, y + 0.5, z + Math.cos(a) * d, Math.sin(a) * v, s * (1.2 + R() * 1.9), Math.cos(a) * v, 0.5 + R() * 0.5, s * 0.14, s * (0.34 + R() * 0.24), 10, ...tint(0.8 + R() * 0.5), 0, 0, great ? 0.12 + R() * 0.25 : 0);
    }
    if (big > 0.9) for (let i = 0, n = 7 + big * 4; i < n; i++) {
      const a = ((i + R()) / n) * 6.28, v = s * (1.7 + R() * 0.9), k = 0.8 + R() * 0.4;
      this.extra(x + Math.sin(a) * s * 0.4, y + 1, z + Math.cos(a) * s * 0.4, Math.sin(a) * v, 1 + R() * 2.5, Math.cos(a) * v, 0.9 + R(), s * 0.22, s * (0.6 + R() * 0.45), -0.3, ...(wet ? tint(0.7) : [0.16 * k, 0.14 * k, 0.105 * k] as const), 0, 3);
    }
  }

  /** Burning pieces that fly far out, each with smoke behind it. */
  private pieces(x: number, y: number, z: number, big: number, ground: number): void {
    const R = Math.random, G = 15;
    for (let i = 0, n = Math.min(9, 1.5 + big * 1.7); i < n; i++) {
      const a = R() * 6.28, v = (1.5 + R() * 1.9) * (9 + big * 6), vx = Math.sin(a) * v, vz = Math.cos(a) * v, vy = (1.4 + R() * 1.2) * (10 + big * 6), life = 0.9 + R() * 0.7;
      this.add(x, y + 1, z, vx, vy, vz, life, 0.8 + big * 0.12, 0.5, G, 5, 2, 0.5, 1, 4);
      for (let k = 1; k < 9; k++) {
        const t = (k * life) / 9, d = (1 - Math.exp(-2.2 * t)) / 2.2, h = y + 1 + vy * d - G * t * t, g = 0.05 + R() * 0.03; // the way the shader moves it
        if (h < ground) break;
        this.extra(x + vx * d, h, z + vz * d, vx * 0.05, 1.5, vz * 0.05, 0.5 + R() * 0.6, 0.7 + big * 0.12, (1.6 + big * 0.5) * (0.7 + R() * 0.6), -0.4, g, g * 0.96, g * 0.92, 0, 0, t);
      }
    }
  }

  /** Puts out all fire and smoke. */
  forget(): void {
    (this.a.array as Float32Array).fill(-1e6);
    this.fight.i = this.fight.sent = this.more.i = this.more.sent = this.oldest = 0; this.emptied = true;
  }

  update(time: number): void {
    this.uTime.value = time;
    const { fight, more } = this;
    while (this.oldest !== more.i && this.a.getW(FIGHT + this.oldest) + this.b.getW(FIGHT + this.oldest) <= time) this.oldest = (this.oldest + 1) % EXTRA;
    if (!this.emptied && fight.i === fight.sent && more.i === more.sent) return;
    for (const list of [this.a, this.b, this.c, this.d]) {
      list.clearUpdateRanges();
      if (!this.emptied) for (const { at, size, i, sent } of [fight, more]) {
        if (i > sent) list.addUpdateRange((at + sent) * 4, (i - sent) * 4);
        else if (i < sent) { list.addUpdateRange((at + sent) * 4, (size - sent) * 4); if (i) list.addUpdateRange(at * 4, i * 4); }
      }
      list.needsUpdate = true;
    }
    fight.sent = fight.i; more.sent = more.i; this.emptied = false;
  }
}

const MAXS = 1600;
/** Soft shade where units and buildings meet the ground. */
export class Shade {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  constructor() {
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40,
      vertexShader: "varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix*viewMatrix*instanceMatrix*vec4(position, 1.); }",
      fragmentShader: "varying vec2 vP; void main(){ float d = length(max(abs(vP) - .45, 0.))/.55; gl_FragColor = vec4(0., 0., 0., .62*pow(max(0., 1. - d), 1.6)); }",
    }), MAXS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  put(m: THREE.Matrix4): void { if (this.n < MAXS) this.mesh.setMatrixAt(this.n++, m); }
  end(): void { this.mesh.count = this.n; this.mesh.visible = this.n > 0; this.mesh.instanceMatrix.needsUpdate = this.n > 0; this.n = 0; }
}

const MAXB = 1400;
/** Lasers, tracers and build beams: camera-facing glowing strips, rebuilt every frame. */
export class Beams {
  readonly mesh: THREE.Mesh;
  private g = QUAD();
  private a: THREE.InstancedBufferAttribute; private b: THREE.InstancedBufferAttribute; private c: THREE.InstancedBufferAttribute;
  private n = 0;
  private live: { v: number[]; w: number; c: THREE.Color; born: number; life: number }[] = [];

  constructor() {
    this.a = inst(this.g, "aA", MAXB, 4); this.b = inst(this.g, "aB", MAXB, 4); this.c = inst(this.g, "aC", MAXB, 3);
    const m = new THREE.ShaderMaterial({
      ...PREMUL,
      vertexShader: /* glsl */ `attribute vec4 aA, aB; attribute vec3 aC; varying vec2 vUv; varying vec4 vC; varying float vHalf;
        void main(){ vUv = position.xy; vC = vec4(aC, aB.w);
          vec4 a = viewMatrix*vec4(aA.xyz,1.), b = viewMatrix*vec4(aB.xyz,1.);
          vec2 d = b.xy/-b.z - a.xy/-a.z; d = length(d) > 1e-6 ? normalize(d) : vec2(1.,0.);
          vec4 p = position.y < 0. ? a : b; float w = max(aA.w, -p.z*.0011)*2.6;
          vHalf = length(b.xy - a.xy)*.5/w; vUv.y *= vHalf + 1.; // along the beam, in widths
          p.xy += vec2(-d.y, d.x)*position.x*w + d*position.y*w; gl_Position = projectionMatrix*p; }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec4 vC; varying float vHalf;
        void main(){ float r = min(1., length(vec2(vUv.x, max(0., abs(vUv.y) - vHalf)))), // round ends
             g = pow(1.-r, 2.)*.30 + pow(max(0., 1.-r*2.2), 2.)*2.6, core = 1.-smoothstep(.06, .24, r);
          gl_FragColor = vec4((vC.rgb*g + mix(vC.rgb, vec3(1.), .45)*core*5.)*vC.a, 0.); // the glow around it comes from the frame
        }`,
    });
    this.mesh = new THREE.Mesh(this.g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  begin(): void { this.n = 0; }
  put(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, w: number, c: THREE.Color, a: number): void {
    if (this.n >= MAXB) return;
    this.a.setXYZW(this.n, x0, y0, z0, w); this.b.setXYZW(this.n, x1, y1, z1, a); this.c.setXYZ(this.n, c.r, c.g, c.b);
    this.n++;
  }
  forget(): void { this.live = []; }
  flash(v: number[], w: number, c: THREE.Color, born: number, life: number): void { if (this.live.length < 700) this.live.push({ v, w, c, born, life }); }
  end(time: number): void {
    this.live = this.live.filter((l) => time - l.born < l.life);
    for (const l of this.live) { const k = 1 - (time - l.born) / l.life; this.put(l.v[0]!, l.v[1]!, l.v[2]!, l.v[3]!, l.v[4]!, l.v[5]!, l.w * (0.4 + 0.6 * k), l.c, k); }
    this.g.instanceCount = this.n;
    for (const at of [this.a, this.b, this.c]) at.needsUpdate = true;
  }
}
