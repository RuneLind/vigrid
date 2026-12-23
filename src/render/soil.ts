import * as THREE from "three";
import { WORLD } from "../sim/defs.ts";
import { HGRID } from "../sim/map.ts";
import { fill, pass } from "./frame.ts";

export const NOISE = /* glsl */ `
float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }`;

/** Reading the pictures of the land. `heightUv`: where a place lies in the one with the heights, which has its dots on the corners of the land. */
export const LAND = /* glsl */ `
#define WORLD ${WORLD.toFixed(1)}
uniform sampler2D uHeight, uColor, uLand;
vec2 heightUv(vec2 p){ return (p/WORLD*${HGRID.toFixed(1)} + .5)/${(HGRID + 1).toFixed(1)}; }`;

/** Radius of the ground that is kept bare around a metal spot. */
export const BARE = 11;

/**
 * The colours of the land, worked out once for the whole map. What grows where follows from height,
 * slope, and whether a place lies in a hollow or on a ridge.
 */
export class Soil {
  /** root of the colour; alpha: how much of it is bare rock */
  readonly color = map(2048);
  /** how well grass grows, noise that shifts the beds of rock, how wet it is, how much of the sky it sees */
  readonly land = map(1024);

  constructor(private height: THREE.Texture, private spots: readonly { x: number; z: number }[]) {}

  paint(gl: THREE.WebGLRenderer): void {
    for (const [to, what] of [[this.color, 0], [this.land, 1]] as const) {
      const m = pass({ uHeight: { value: this.height }, uBare: { value: this.spots.map((s) => new THREE.Vector2(s.x, s.z)) } }, /* glsl */ `varying vec2 vUv; uniform vec2 uBare[${Math.max(1, this.spots.length)}]; ${NOISE}${LAND}
        float H(vec2 p){ return texture2D(uHeight, heightUv(clamp(p, 0., WORLD))).r; }
        float fbm(vec2 p){ float s = 0., a = .533; for (int i = 0; i < 4; i++) { s += a*vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6)*p + 3.7; a *= .5; } return s; }
        void main(){
          vec2 p = vUv*WORLD; float h = H(p), slope = 1. - normalize(vec3(H(p - vec2(5., 0.)) - H(p + vec2(5., 0.)), 10., H(p - vec2(0., 5.)) - H(p + vec2(0., 5.)))).y;
          // the land around: above 0 in a hollow or at the foot of a slope, below 0 on a ridge
          float near = 0., wide = 0.;
          for (int i = 0; i < 12; i++) { float a = float(i)*.5236; vec2 d = vec2(cos(a), sin(a)); near += H(p + d*13.); wide += H(p + d*46.); }
          near = clamp((near/12. - h)/3.5, -1., 1.); wide = clamp((wide/12. - h)/11., -1., 1.);
          // patches with bent edges
          vec2 q = p + (vec2(fbm(p*.010 + 3.), fbm(p*.010 + 17.)) - .5)*110.;
          float big = fbm(q*.0066), mid = fbm(q*.027 + 7.), small = fbm(p*.105 + 21.), clump = vnoise(p*.43 + 5.);
          float wet = .5 + (big - .5)*2.1 + wide*.30 + (mid - .5)*.5 - smoothstep(24., 90., h)*.22, up = h + (mid - .5)*26. + (big - .5)*18.;
          float high = smoothstep(18., 50., up), beach = 1. - smoothstep(1.6, 6.5, h + (small - .5)*6.), white = smoothstep(86., 106., up)*(1. - smoothstep(.12, .34, slope));
          float rocky = smoothstep(.060, .165, slope + (small - .5)*.075), bare = smoothstep(.53, .66, mid*.5 + small*.5 - wide*.05)*.7, gravel = smoothstep(.25, .8, near)*smoothstep(.015, .06, slope);
          float green = (1. - beach)*(1. - white)*(1. - rocky)*(1. - bare)*(1. - gravel*.7)*mix(1., .62, high);
          ${what ? /* glsl */ `
          for (int i = 0; i < ${this.spots.length}; i++) green *= smoothstep(${BARE.toFixed(1)}, ${(BARE + 3).toFixed(1)}, distance(p, uBare[i]));
          float sky = 0.;
          for (int i = 0; i < 16; i++) { float a = float(i)*.3927, top = 0.; vec2 d = vec2(cos(a), sin(a)); for (int k = 1; k < 9; k++) { float r = float(k*k)*1.9 + 4.; top = max(top, (H(p + d*r) - h)/r); } sky += 1. - top/sqrt(1. + top*top); }
          gl_FragColor = vec4(green, mid, (1. - smoothstep(-.2, 2.2, h + (small - .5)*2.2))*step(-4., h), sky/16.);` : /* glsl */ `
          vec3 c = mix(vec3(.192, .182, .096), vec3(.124, .156, .064), smoothstep(.16, .44, wet));
          c = mix(c, vec3(.074, .114, .048), smoothstep(.48, .86, wet));
          c = mix(c, mix(vec3(.136, .124, .084), vec3(.186, .178, .112), smoothstep(.34, .64, mid)), high*.8);
          c = mix(c, vec3(.156, .132, .092), bare);
          c = mix(c, vec3(.165, .155, .140), gravel*.7);
          c = mix(c, vec3(.225, .200, .145), beach);
          c = mix(c, vec3(.56, .61, .66), white);
          c = mix(c, mix(vec3(.098, .096, .098), vec3(.190, .180, .172), small), rocky);
          // ridges are worn pale, hollows are dark and damp, and nothing is even
          c *= (1. - near*.20 - wide*.10)*(.70 + .36*clump + .24*small);
          c *= 1. - .38*(1. - smoothstep(-.4, 1.8, h + (small - .5)*2.2));
          c = mix(c, vec3(.022, .058, .062), 1. - smoothstep(-13., -.5, h));
          gl_FragColor = vec4(sqrt(c), rocky);`}
        }`);
      fill(gl, m, to);
      m.dispose();
    }
    gl.setRenderTarget(null);
  }
  dispose(): void { this.color.dispose(); this.land.dispose(); }
}

const map = (size: number) => new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 });
