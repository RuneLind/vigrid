import * as THREE from "three";
import { fill, pass } from "./frame.ts";

const SIZE = 1024;
/** What the land is made of close up, in the order of the pictures in `Earth`. */
export const TURF = 0, MEADOW = 1, SOIL = 2, SCREE = 3, SAND = 4, LITTER = 5, CLIFF = 6, SLAB = 7;
/** How many units of the land one picture covers, and how deep it is from its lowest to its highest point. */
export const SPREAD = [23, 27, 25, 31, 29, 21, 52, 46], DEEP = [0.55, 0.7, 0.5, 1.1, 0.4, 0.4, 3.2, 1.6];

/** Helpers for pictures that repeat without a seam: everything is counted in `n` cells along a side, and the last is followed by the first. */
const TOOLS = /* glsl */ `
float h1(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
vec4 h4(vec2 p){ vec4 q = fract(vec4(p.xyxy)*vec4(.1031, .1030, .0973, .1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw)*q.zywx); }
float vn(vec2 u, vec2 n, float s){ vec2 p = u*n, i = floor(p), f = p - i; f = f*f*(3. - 2.*f); s *= 17.31;
  return mix(mix(h1(mod(i, n) + s), h1(mod(i + vec2(1., 0.), n) + s), f.x), mix(h1(mod(i + vec2(0., 1.), n) + s), h1(mod(i + 1., n) + s), f.x), f.y); }
float fb(vec2 u, float n, float s){ float a = .52, t = 0.; for (int i = 0; i < 5; i++) { t += a*vn(u, vec2(n), s + float(i)*3.7); n *= 2.; a *= .5; } return t; }
/** The nearest of some points: how far it is, how much further the next one is, and a number of its own. */
vec3 cells(vec2 u, float n, float s){ vec2 p = u*n, i = floor(p); float a = 9., b = 9., id = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = i + vec2(x, y); vec4 r = h4(mod(c, n) + s*7.13); float d = distance(c + .12 + r.xy*.76, p); if (d < a) { b = a; a = d; id = r.z; } else b = min(b, d); }
  return vec3(a, b - a, id); }
/** Rock that has broken along flat faces: the hull over planes that lie askew. The height, how near the next plane is, and a number of the plane. */
vec3 facets(vec2 u, vec2 n, float s, float askew){ vec2 p = u*n, i = floor(p); float a = -9., b = -9., id = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = i + vec2(x, y), w = mod(c, n); vec4 r = h4(w + s*7.7), k = h4(w*1.9 + s*3.1 + 33.); vec2 d = p - c - r.xy; float z = r.z*.55 + dot(d, k.xy - .5)*askew - dot(d, d)*.62; if (z > a) { b = a; a = z; id = k.z; } else b = max(b, z); }
  return vec3(a, a - b, id); }
/** Blades, needles or twigs, one in each cell, each lying on what is under it. o: colour and height so far. way: which way they grow, and how much they keep to it */
void blades(inout vec4 o, vec2 u, float n, float s, float len, float wide, float up, vec2 way, float bend, vec3 root, vec3 tip){
  vec2 p = u*n, i = floor(p);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y); vec4 r = h4(mod(c, n) + s*11.7), k = h4(mod(c, n)*1.7 + s*5.3 + 91.); vec2 d = p - c - r.xy;
    float a = mix(r.z*6.2832, way.x + (r.z - .5)*2.2, way.y), ca = cos(a), sa = sin(a), L = len*(.55 + .45*r.w), t = (d.y*ca - d.x*sa)/L;
    if (t < 0. || t > 1.) continue;
    float e = abs(d.x*ca + d.y*sa - (k.x - .5)*bend*L*t*t)/(wide*(.7 + .6*k.y)*(1. - t*t*.96));
    if (e > 1.) continue;
    float z = up*(.35 + .65*k.z)*(.45 + .55*sin(t*2.4)) + (1. - e*e)*.05 + o.a*.25;
    if (z > o.a) o = vec4(mix(root, tip, t*.75 + k.w*.25)*(.80 + .40*k.y)*(1. - .28*e), z);
  }
}
/** Stones of one size, each with flat sides and lying askew. share: how many of the cells have one */
void stones(inout vec4 o, vec2 u, float n, float s, float share, float up, vec3 a0, vec3 b0){
  vec2 p = u*n, i = floor(p);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y), w = mod(c, n); vec4 r = h4(w + s*3.91), k = h4(w*1.3 + s*8.7 + 51.); if (k.w > share) continue;
    vec2 d = p - c - .18 - r.xy*.64; float a = r.z*6.2832; d = vec2(d.x*cos(a) + d.y*sin(a), d.y*cos(a) - d.x*sin(a))/(vec2(.52, .38)*(.62 + .55*r.w));
    d += (vec2(vn(u, vec2(n*4.), s), vn(u, vec2(n*4.), s + 9.)) - .5)*.22;
    float e = max(max(abs(d.x), abs(d.y)), max(abs(d.x + d.y*(.6 + k.x*.5))*.80, abs(d.x*(.7 + k.y*.5) - d.y)*.78));
    if (e > 1.) continue;
    float z = o.a*.35 + up*(.35 + .65*r.w)*(min(1., (1. - e)*2.6)*.72 + .28 + dot(d, k.xy - .5)*.42);
    if (z > o.a) o = vec4(mix(a0, b0, k.z)*(.82 + .34*vn(u, vec2(n*7.), s + 3.))*(1. - .35*smoothstep(.72, 1., e)), z);
  }
}`;

/** Each paints colours, compared with the mean of the land around it, and a height from 0 to 1. */
const PAINT: string[] = [
  // turf: short and thick, in clumps
  /* glsl */ `float clump = fb(u, 9., 1.), dry = fb(u, 9., 5.); vec4 o = vec4(vec3(.42, .36, .26)*(.6 + .8*fb(u, 40., 9.)), .12*fb(u, 24., 2.));
    vec2 way = vec2(vn(u, vec2(5.), 8.)*9., .55);
    for (int i = 0; i < 34; i++) { float k = float(i), l = k/34.; vec3 g = mix(vec3(.74, .98, .50), vec3(1.40, 1.22, .66), smoothstep(.34, .74, dry + (h1(vec2(k, 3.)) - .5)*.6)); blades(o, u, 27. + mod(k*5., 13.), k + 1., .95, .052 + .022*h1(vec2(k, 9.)), .34 + .40*l + .26*(clump - .5), way, .9, g*.42, g*1.18); }`,
  // meadow: longer, looser, with leaves and dry stalks between
  /* glsl */ `float clump = fb(u, 5., 3.), open = fb(u, 9., 6.); vec4 o = vec4(vec3(.44, .37, .27)*(.6 + .8*fb(u, 40., 9.)), .14*fb(u, 20., 2.));
    vec2 way = vec2(vn(u, vec2(4.), 4.)*8., .75);
    for (int i = 0; i < 22; i++) { float k = float(i), l = k/22.; vec3 g = mix(vec3(.70, 1., .50), vec3(1.05, 1.08, .56), h1(vec2(k, 5.))); blades(o, u, 19. + mod(k*4., 9.), k + 40., 1., .050 + .02*h1(vec2(k, 2.)), .28 + .40*l + .34*(clump - .5), way, 1.3, g*.38, g*1.16); }
    for (int i = 0; i < 4; i++) { // herbs, each with five leaves around its middle
      float k = float(i), n = 15. + k*4.; vec2 p = u*n, c = floor(p); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 q = c + vec2(x, y); vec4 r = h4(mod(q, n) + k*13.1 + 7.); if (r.w > .26 + .9*(open - .5)) continue; vec2 d = p - q - .25 - r.xy*.5; float R = .20 + .20*r.z, a = mod(atan(d.y, d.x) + r.x*6.28, 1.2566) - .6283, l = length(d); vec2 f = vec2(l*cos(a)/R - .56, l*sin(a)/R); float e = length(f*vec2(2.1, 4.6 + 2.*r.y)); if (e < 1.) { float z = .40 + .26*r.z + .10*sin(l/R*2.6) + .22*(clump - .5); if (z > o.a) o = vec4(vec3(.66, 1.0, .50)*(.60 + .56*r.x)*(.80 + .3*l/R)*(1. - .30*(1. - smoothstep(.0, .05, abs(f.y))))*(1. - .22*e*e), z); } } }
    for (int i = 0; i < 6; i++) { float k = float(i); blades(o, u, 11. + k, k + 80., 1., .017, .92, way*vec2(1., .5), 1.1, vec3(1.1, .94, .56), vec3(1.95, 1.62, .96)); }`,
  // soil: crumbs, cracks where it has dried, small stones, straw
  /* glsl */ `float rough = fb(u, 7., 1.), fine = fb(u, 38., 2.); vec3 crumb = cells(u + (vec2(fb(u, 12., 7.), fb(u, 12., 8.)) - .5)*.03, 62., 3.), crack = cells(u + (vec2(fb(u, 14., 17.), fb(u, 14., 18.)) - .5)*.09, 11., 4.);
    float dried = smoothstep(.50, .66, fb(u, 5., 21.)), h = .16 + rough*.36 + fine*.26 + (1. - smoothstep(.1, .55, crumb.x))*.17*crumb.z, gap = (1. - smoothstep(.015, .055 + .05*fine, crack.y))*dried;
    vec4 o = vec4(vec3(1.02, .99, .93)*(.52 + .72*fine + .30*(rough - .5))*(.86 + .28*crumb.z)*(1. - gap*.72), h - gap*.26);
    o.rgb = mix(o.rgb, o.rgb*vec3(1.22, 1.14, 1.04), dried*.5);
    stones(o, u, 44., 5., .20, .55, vec3(.82, .82, .84), vec3(1.55, 1.48, 1.40)); stones(o, u, 21., 6., .10, .72, vec3(.78, .78, .82), vec3(1.45, 1.40, 1.34));
    for (int i = 0; i < 5; i++) { float k = float(i); blades(o, u, 14. + k*3., k + 20., .9, .020, .62, vec2(0.), 1.2, vec3(1.3, 1.1, .72), vec3(1.75, 1.5, 1.02)); }`,
  // scree: stones of all sizes lying on each other
  /* glsl */ `float fine = fb(u, 60., 2.); vec4 o = vec4(vec3(.50, .47, .43)*(.5 + fine), .10*fine); vec3 a = vec3(.66, .66, .69), b = vec3(1.34, 1.27, 1.18);
    stones(o, u, 72., 1., .9, .22, a, b); stones(o, u, 46., 2., .85, .30, a, b); stones(o, u, 46., 12., .7, .33, a, b); stones(o, u, 27., 3., .75, .44, a, b); stones(o, u, 27., 13., .5, .48, a, b); stones(o, u, 15., 4., .60, .64, a*1.05, b); stones(o, u, 15., 14., .34, .68, a, b); stones(o, u, 8., 5., .36, .92, a*1.1, b*1.04);
    float moss = smoothstep(.55, .72, fb(u, 7., 31.) + (fine - .5)*.3); o.rgb = mix(o.rgb, vec3(.62, .78, .40)*(.6 + .7*fine), moss*.55);`,
  // sand: ripples from the wind, coarse grains, shells
  /* glsl */ `vec2 q = u + (vec2(fb(u, 4., 1.), fb(u, 4., 2.)) - .5)*.16; float amp = smoothstep(.34, .66, fb(u, 5., 3.)), w = sin((q.y*17. + q.x*3.)*6.2832), grain = fb(u, 120., 5.), fine = vn(u, vec2(420.), 6.);
    float r = pow(max(0., .5 + .5*w), 1.5)*amp; vec4 o = vec4(vec3(1., .98, .94)*(.70 + .26*grain + .16*fine + .17*r), .26 + .34*r + .16*grain + .1*fb(u, 9., 8.));
    o.rgb = mix(o.rgb, o.rgb*vec3(.80, .76, .72), smoothstep(.55, .75, fb(u, 8., 14.))*.6);
    stones(o, u, 52., 7., .10, .66, vec3(.7, .7, .72), vec3(1.5, 1.46, 1.4)); stones(o, u, 24., 8., .07, .86, vec3(.62, .62, .66), vec3(1.35, 1.3, 1.24));`,
  // under trees: needles, twigs, cones and cushions of moss
  /* glsl */ `float soft = fb(u, 8., 3.), fine = fb(u, 48., 2.); vec4 o = vec4(vec3(.52, .40, .30)*(.6 + .8*fine), .10 + .14*fine);
    for (int i = 0; i < 26; i++) { float k = float(i); vec3 g = mix(vec3(.80, .68, .50), vec3(1.34, 1.12, .82), h1(vec2(k, 1.))); blades(o, u, 26. + mod(k*7., 15.), k + 3., .9, .024, .18 + .34*k/26., vec2(0.), .5, g*.62, g); }
    float cushion = smoothstep(.50, .68, soft*.6 + fb(u, 21., 14.)*.4); vec3 m = cells(u, 128., 9.); float mz = .20 + .46*cushion + .16*(1. - m.x) + .10*fine; if (cushion > 0. && mz > o.a + .05) o = vec4(vec3(.74, .92, .40)*(.40 + .56*(1. - m.x) + .55*fine), mz);
    for (int i = 0; i < 4; i++) { float k = float(i); blades(o, u, 6. + k*2., k + 60., 1., .020 + .012*k/3., .74, vec2(0.), .7, vec3(.66, .54, .44), vec3(1.0, .86, .72)); }
    stones(o, u, 19., 17., .07, .80, vec3(.62, .46, .32), vec3(1., .74, .50));`,
  // cliff: rock in beds, broken along flat faces. Up is up
  /* glsl */ `vec2 q = u + (vec2(fb(u, 7., 1.), fb(u, 7., 2.)) - .5)*vec2(.10, .05); float fine = fb(u, 52., 4.), rag = fb(u, 24., 3.) - .5;
    vec3 a = facets(q, vec2(4., 6.), 1., 1.9), b = facets(q + a.z*.31, vec2(11., 15.), 2., 1.7), c = facets(q + b.z*.17, vec2(29., 40.), 3., 1.5);
    float y = u.y*13. + (fb(u, 4., 6.) - .5)*2.6 + a.z*.8, bed = fract(y), shelf = smoothstep(.0, .09 + .05*rag, bed)*(1. - smoothstep(.80, 1., bed)*.55); // the beds: each stands out a little over the one below
    float here = smoothstep(.42, .60, fb(u, 5., 26.)), z = .24 + a.x*.74 + b.x*.38 + c.x*.15 + (fine - .5)*.16 + rag*.10 + (shelf - 1.)*.12*here;
    float split = abs(vn(q, vec2(9., 3.), 8.) - .5 + rag*.05), crack = (1. - smoothstep(.004, .026, split))*smoothstep(.48, .62, vn(u, vec2(6., 5.), 9.)); z -= crack*.22;
    vec4 o = vec4(mix(vec3(.95, .97, 1.), vec3(1.07, 1.03, .97), a.z)*(.86 + .13*a.z + .16*(b.z - .5) + .14*(c.z - .5))*(.66 + .64*fine)*(1. - crack*.55)*(1. - (1. - shelf)*.30*here), z);
    o.rgb *= .92 + .16*vn(u, vec2(2., 23.), 31.); // beds of their own colour
    float wet = vn(u, vec2(30., 3.), 12.)*vn(u, vec2(8., 2.), 13.); o.rgb *= 1. - .50*smoothstep(.36, .62, wet);
    float lichen = smoothstep(.54, .68, fb(u, 11., 15.) + (fine - .5)*.5); o.rgb = mix(o.rgb, mix(vec3(1.30, 1.30, 1.12), vec3(1.34, 1.06, .60), step(.66, b.z))*(.62 + .6*fine), lichen*.42);`,
  // rock from above: worn smooth, with a few cracks, lichen, and moss where earth has gathered
  /* glsl */ `vec2 q = u + (vec2(fb(u, 6., 1.), fb(u, 6., 2.)) - .5)*.13; float fine = fb(u, 52., 4.), rag = fb(u, 24., 5.) - .5;
    vec3 a = facets(q, vec2(5.), 3., 1.1), b = facets(q + a.z*.27, vec2(13.), 4., 1.1), c = cells(u + (vec2(fb(u, 15., 21.), fb(u, 15., 22.)) - .5)*.10, 6., 8.);
    float here = smoothstep(.44, .60, fb(u, 5., 27.)), gap = (1. - smoothstep(.010, .060, c.y + rag*.10))*here, z = .30 + a.x*.60 + b.x*.20 + (fine - .5)*.17 + rag*.14 - gap*.30;
    vec4 o = vec4(mix(vec3(.96, .97, 1.), vec3(1.05, 1.02, .98), a.z)*(.90 + .10*a.z + .13*(b.z - .5))*(.62 + .70*fine)*(1. - gap*.50), z);
    float pale = smoothstep(.52, .70, fb(u, 14., 11.) + (fine - .5)*.6); o.rgb = mix(o.rgb, vec3(1.36, 1.36, 1.22)*(.6 + .6*fine), pale*.45);
    float moss = smoothstep(.52, .74, (1. - smoothstep(.0, .22, a.y))*.30 + gap*.3 + fb(u, 9., 19.)*.72 + (fine - .5)*.4); o.rgb = mix(o.rgb, vec3(.70, .84, .40)*(.45 + .8*fine), moss*.8); o.a += moss*.09;
    stones(o, u, 40., 21., .10, .80, vec3(.72, .72, .75), vec3(1.3, 1.24, 1.16));`,
];

/**
 * The land close up: eight pictures that repeat, painted once by the graphics card from what the thing is made of, down to
 * the single blade and stone. `tops`: the colour compared with the mean of the picture, times a half, and the height.
 * `bumps`: how it slopes each way, and how open a place lies.
 */
export class Earth {
  readonly tops = this.stack();
  readonly bumps = this.stack();

  private stack(): THREE.WebGLArrayRenderTarget {
    return new THREE.WebGLArrayRenderTarget(SIZE, SIZE, PAINT.length, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8 });
  }

  paint(gl: THREE.WebGLRenderer): void {
    const draft = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    const from = { tDraft: { value: draft.texture }, uSteep: { value: 1 } };
    const top = pass(from, "varying vec2 vUv; uniform sampler2D tDraft; void main(){ vec4 o = texture2D(tDraft, vUv), mean = textureLod(tDraft, vec2(.5), 10.); gl_FragColor = vec4(o.rgb/mean.rgb*.5, clamp(o.a, 0., 1.)); }");
    const bump = pass(from, /* glsl */ `varying vec2 vUv; uniform sampler2D tDraft; uniform float uSteep; const float E = 1./${SIZE.toFixed(1)};
      float H(vec2 o, float lod){ return textureLod(tDraft, vUv + o*E, lod).a; }
      void main(){
        vec2 s = vec2(H(vec2(1., 0.), 0.) - H(vec2(-1., 0.), 0.), H(vec2(0., 1.), 0.) - H(vec2(0., -1.), 0.))*uSteep; s /= sqrt(1. + dot(s, s));
        float h = H(vec2(0.), 0.), low = max(0., H(vec2(0.), 2.5) - h)*1.6 + max(0., H(vec2(0.), 4.) - h)*1.3 + max(0., H(vec2(0.), 5.5) - h)*.8;
        gl_FragColor = vec4(s*.5 + .5, 1./(1. + low*3.2), 1.);
      }`);
    PAINT.forEach((code, i) => {
      const m = pass({}, `varying vec2 vUv; ${TOOLS}\nvoid main(){ vec2 u = vUv; ${code}\n gl_FragColor = vec4(max(o.rgb, 0.), clamp(o.a, 0., 1.)); }`), last = i === PAINT.length - 1;
      fill(gl, m, draft);
      from.uSteep.value = (DEEP[i]! * SIZE) / SPREAD[i]! / 2;
      this.tops.texture.generateMipmaps = this.bumps.texture.generateMipmaps = last; // once, for all of them
      fill(gl, top, this.tops, i);
      fill(gl, bump, this.bumps, i);
      m.dispose();
    });
    for (const o of [draft, top, bump]) o.dispose();
    gl.setRenderTarget(null);
  }
  dispose(): void { this.tops.dispose(); this.bumps.dispose(); }
}
