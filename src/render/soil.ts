import * as THREE from "three";
import type { Size } from "../sim/defs.ts";
import type { GameMap } from "../sim/map.ts";
import { fill, pass } from "./frame.ts";

export const NOISE = /* glsl */ `
float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }`;

/** Reading the pictures of the land. `heightUv`: where a place lies in the one with the heights, which has its dots on the corners of the land. */
export const LAND = ({ world, grid }: Size) => /* glsl */ `
#define WORLD ${world.toFixed(1)}
uniform sampler2D uHeight, uColor, uLand, uParts;
vec2 heightUv(vec2 p){ return (p/WORLD*${grid.toFixed(1)} + .5)/${(grid + 1).toFixed(1)}; }`;

/** The colour of what is not grass, which has one of its own at each place. */
export const EARTH = "vec3(.150, .116, .078)", STONE = "vec3(.168, .158, .146)", BEACH = "vec3(.262, .232, .168)", NEEDLES = "vec3(.088, .078, .050)", ROCK = "vec3(.158, .150, .144)", SNOW = "vec3(.56, .62, .68)";
/** How much rock, snow and sand there is on land as high as h that faces up as much as this, and how it looks along the water and under it. bare: alpha of `Soil.color`. a, b: something uneven at two sizes, or snow and sand would end along a contour line */
export const COVER = /* glsl */ `float rocky(float bare, float up){ return clamp(bare*1.3 - smoothstep(.70, .93, up)*.66*step(.02, bare), 0., 1.); }
float snowy(float h, float up, float a, float b){ return smoothstep(84., 104., h + (a - .5)*22. + (b - .5)*20.)*smoothstep(.62, .86, up); }
float sandy(float h, float a, float b){ return 1. - smoothstep(1.4, 6., h + (a - .5)*7. + (b - .5)*5.); }
vec3 soaked(vec3 c, float h){ c *= 1. - .42*(1. - smoothstep(-.4, 1.7, h)); return mix(c, vec3(.020, .054, .058), 1. - smoothstep(-13., -.5, h)); }`;

/** Radius of the ground that is kept bare around a metal spot. */
export const BARE = 11;
const WORN = 64;

/**
 * What the land is made of at each place, worked out once for the whole map. What grows or lies where follows
 * from height, slope, whether a place lies in a hollow or on a ridge, and where the woods are.
 */
export class Soil {
  /** root of the colour of the grass; alpha: how much bare rock there is */
  readonly color: THREE.WebGLRenderTarget;
  /** how well grass grows, how lush it is, how wet the ground is, how much of the sky it sees */
  readonly land: THREE.WebGLRenderTarget;
  /** how much there is of earth, scree, sand, and of what falls from trees */
  readonly parts: THREE.WebGLRenderTarget;
  /** the same before anything was built */
  private bare: THREE.WebGLRenderTarget;
  private size: Size;
  private spots: GameMap["spots"];
  private worn: { x: number; z: number; r: number }[] = [];
  private done = 0;
  private again = false;

  /** @param woods how thick the trees stand */
  constructor(private height: THREE.Texture, private woods: THREE.Texture, map: GameMap) {
    this.size = map.size; this.spots = map.spots;
    const { world, dot } = this.size, wide = world / dot;
    this.color = picture(wide);
    this.land = picture(wide / 2); this.parts = picture(wide / 2); this.bare = picture(wide / 2);
  }

  /** What is built here wears the ground around it bare. */
  wear(x: number, z: number, r: number): void { this.worn.push({ x, z, r }); }
  /** Nothing has been built here. */
  forget(): void { this.worn = []; this.done = 0; this.again = true; }

  paint(gl: THREE.WebGLRenderer, fresh: boolean): void {
    if (fresh) { this.paintAll(gl); this.copy(gl, this.parts, this.bare); } else if (this.again) this.copy(gl, this.bare, this.parts);
    this.again = false;
    if (this.done >= this.worn.length) return;
    const list = { value: Array.from({ length: WORN }, () => new THREE.Vector3()) }, n = { value: 0 };
    const m = pass({ uAt: list, uN: n }, /* glsl */ `varying vec2 vUv; uniform vec3 uAt[${WORN}]; uniform int uN; ${NOISE}
      float rag(vec2 p){ float s = 0., a = 1.; for (int i = 0; i < 4; i++) { p = mat2(1.6, 1.2, -1.2, 1.6)*p + 3.7; s += a*(vnoise(p) - .5); a *= .55; } return s; } // turned from one layer to the next, or the edge would follow the map's own directions
      void main(){ vec2 p = vUv*${this.size.world.toFixed(1)}, q = p + vec2(rag(p*.021 + 5.), rag(p*.021 + 23.))*13.; float k = 0., edge = rag(q*.040)*.72; for (int i = 0; i < uN; i++) { float d = distance(p, uAt[i].xy)/uAt[i].z; if (d < 1.9) k = max(k, 1. - smoothstep(.70, 1.55, d + edge)); } if (k <= 0.) discard; gl_FragColor = vec4(1., 0., 0., k); }`, { transparent: true, blending: THREE.CustomBlending, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    const auto = gl.autoClear;
    gl.autoClear = false;
    for (; this.done < this.worn.length; this.done += n.value) {
      n.value = Math.min(WORN, this.worn.length - this.done);
      for (let i = 0; i < n.value; i++) { const w = this.worn[this.done + i]!; list.value[i]!.set(w.x, w.z, w.r); }
      fill(gl, m, this.parts);
    }
    gl.autoClear = auto;
    m.dispose();
    gl.setRenderTarget(null);
  }

  private copy(gl: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget): void {
    const m = pass({ uFrom: { value: from.texture } }, "varying vec2 vUv; uniform sampler2D uFrom; void main(){ gl_FragColor = textureLod(uFrom, vUv, 0.); }");
    fill(gl, m, to);
    m.dispose();
    gl.setRenderTarget(null);
  }

  private paintAll(gl: THREE.WebGLRenderer): void {
    this.done = 0;
    const from = { uHeight: { value: this.height }, uWoods: { value: this.woods }, uBare: { value: this.spots.map((s) => new THREE.Vector2(s.x, s.z)) } };
    for (const [to, what] of [[this.color, 0], [this.land, 1], [this.parts, 2]] as const) {
      const m = pass(from, /* glsl */ `varying vec2 vUv; uniform vec2 uBare[${Math.max(1, this.spots.length)}]; uniform sampler2D uWoods; ${NOISE}${LAND(this.size)}${COVER}
        float H(vec2 p){ return texture2D(uHeight, heightUv(clamp(p, 0., WORLD))).r; }
        float fbm(vec2 p){ float s = 0., a = .533; for (int i = 0; i < 4; i++) { s += a*vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6)*p + 3.7; a *= .5; } return s; }
        void main(){
          vec2 p = vUv*WORLD; float h = H(p); vec2 rise = vec2(H(p + vec2(5., 0.)) - H(p - vec2(5., 0.)), H(p + vec2(0., 5.)) - H(p - vec2(0., 5.)))/10.; float slope = 1. - 1./sqrt(1. + dot(rise, rise));
          // the land around: above 0 in a hollow or at the foot of a slope, below 0 on a ridge
          float near = 0., wide = 0., foot = 0.;
          for (int i = 0; i < 12; i++) { float a = float(i)*.5236; vec2 d = vec2(cos(a), sin(a)); float n = H(p + d*13.); near += n; foot = max(foot, n - h); wide += H(p + d*46.); }
          near = clamp((near/12. - h)/3.5, -1., 1.); wide = clamp((wide/12. - h)/11., -1., 1.); foot = smoothstep(7., 16., foot);
          // patches with bent edges, and stripes that run down the slopes
          vec2 q = p + (vec2(fbm(p*.010 + 3.), fbm(p*.010 + 17.)) - .5)*110.;
          float big = fbm(q*.0066), mid = fbm(q*.027 + 7.), small = fbm(p*.105 + 21.), clump = vnoise(p*.43 + 5.), run = vnoise(vec2(dot(p, vec2(-rise.y, rise.x)/max(length(rise), .05))*.16, dot(p, rise/max(length(rise), .05))*.018));
          float wet = .5 + (big - .5)*2.1 + wide*.30 + (mid - .5)*.5 - smoothstep(24., 90., h)*.22, up = h + (mid - .5)*26. + (big - .5)*18.;
          float high = smoothstep(18., 50., up), bare = smoothstep(.085, .215, slope + (small - .5)*.10), wood = texture2D(uWoods, vUv + (vec2(fbm(p*.034 + 51.), fbm(p*.034 + 67.)) - .5)*70./WORLD).r;
          float sand = sandy(h, small, mid);
          float scree = max(foot*smoothstep(.30, .56, small*.6 + mid*.4 + near*.2), smoothstep(.030, .085, slope)*smoothstep(.50, .66, small*.5 + mid*.5 + high*.06)*.9);
          float earth = smoothstep(.55, .70, mid*.5 + small*.5 - wide*.05 + smoothstep(.02, .10, slope)*(run - .5)*.5)*.92, litter = smoothstep(.22, .60, wood + (small - .5)*.5);
          for (int i = 0; i < ${this.spots.length}; i++) earth = max(earth, 1. - smoothstep(${(BARE + 1).toFixed(1)}, ${(BARE + 13).toFixed(1)}, distance(p, uBare[i]) + (small - .5)*16.));
          ${[/* glsl */ `
          vec3 c = mix(vec3(.216, .188, .092), vec3(.146, .162, .062), smoothstep(.12, .42, wet));
          c = mix(c, vec3(.078, .118, .042), smoothstep(.46, .82, wet));
          c = mix(c, mix(vec3(.150, .128, .078), vec3(.196, .176, .104), smoothstep(.34, .64, mid)), high*.75);
          c = mix(c, mix(vec3(.118, .074, .066), vec3(.150, .088, .098), clump), smoothstep(.54, .66, fbm(q*.036 + 41.))*smoothstep(.15, .7, high)*.62); // heather
          c = mix(c, vec3(.070, .088, .034), litter*.6);
          // ridges are worn pale, hollows are dark and damp, and nothing is even
          c *= (1. - near*.20 - wide*.10)*(.74 + .26*clump + .26*small);
          gl_FragColor = vec4(sqrt(c), bare);`, /* glsl */ `
          float green = (1. - sand)*(1. - bare)*(1. - earth)*(1. - scree*.8)*(1. - smoothstep(84., 98., up))*mix(1., .62, high)*(1. - litter*.55), sky = 0.;
          for (int i = 0; i < 16; i++) { float a = float(i)*.3927, top = 0.; vec2 d = vec2(cos(a), sin(a)); for (int k = 1; k < 9; k++) { float r = float(k*k)*1.9 + 4.; top = max(top, (H(p + d*r) - h)/r); } sky += 1. - top/sqrt(1. + top*top); }
          gl_FragColor = vec4(green, smoothstep(.30, .72, wet), (1. - smoothstep(-.2, 2.2, h + (small - .5)*2.2))*step(-4., h), sky/16.*(1. - litter*.22));`, /* glsl */ `
          gl_FragColor = vec4(earth, scree, sand, litter*(1. - sand));`][what]!}
        }`);
      fill(gl, m, to);
      m.dispose();
    }
    gl.setRenderTarget(null);
  }
  dispose(): void { for (const t of [this.color, this.land, this.parts, this.bare]) t.dispose(); }
}

const picture = (dots: number) => new THREE.WebGLRenderTarget(dots, dots, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 });
