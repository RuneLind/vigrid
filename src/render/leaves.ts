import * as THREE from "three";
import { fill, pass } from "./frame.ts";

const SIZE = 512;
/** What the pictures in `Leaves` show, in their order. */
export const SPRUCE = 0, PINE = 1, BIRCH = 2, SHRUB = 3, GRASS = 4, HERB = 5, FERN = 6, HEATHER = 7, REED = 8, BERRY = 9;

const TOOLS = /* glsl */ `
float h1(float n){ return fract(sin(n*12.9898 + 4.1)*43758.5453); }
/** Lays something over what is there. c: how much light it gives back, as the picture keeps it: special, leaf, wood */
void over(inout vec4 o, vec3 c, float k){ o = vec4(mix(o.rgb, c, k), o.a + k*(1. - o.a)); }
/** A leaf from a in direction d. wide: how far it reaches to each side. blunt: below 1 it is broadest near its foot */
void leaf(inout vec4 o, vec2 p, vec2 a, vec2 d, float L, float wide, float blunt, vec3 c){
  vec2 q = p - a; float t = dot(q, d)/L; if (t <= 0. || t >= 1.) return;
  float s = dot(q, vec2(d.y, -d.x)), w = wide*pow(max(0., sin(3.1416*pow(t, blunt))), .8), k = clamp((w - abs(s))*${SIZE.toFixed(1)} + .5, 0., 1.);
  if (k > 0.) over(o, c*(.72 + .42*t)*(s > 0. ? 1.08 : .92)*(1. - .25*(1. - smoothstep(0., wide*.22, abs(s)))), k);
}
/** A blade that stands at x and bends over. */
void blade(inout vec4 o, vec2 p, float x, float tall, float lean, float wide, vec3 c){
  float t = p.y/tall; if (t >= 1.) return;
  float m = p.x - x - lean*t*t, k = clamp((wide*(1. - t*t) - abs(m)/sqrt(1. + 4.*lean*lean*t*t))*${SIZE.toFixed(1)} + .5, 0., 1.);
  if (k > 0.) over(o, c*(.34 + .78*t)*(m > 0. ? 1.08 : .92), k);
}
/** A twig with needles to both sides, all of them leaning forward. */
void twig(inout vec4 o, vec2 p, vec2 a, vec2 d, float L, float needle, float seed, float lit){
  vec2 q = p - a; float t = dot(q, d), s = dot(q, vec2(d.y, -d.x)), m = abs(s), w = t - m*.95, e = w/L; if (e < -.02 || e > 1. || m > needle) return;
  float at = w*88. + (s > 0. ? .5 : 0.), r = h1(floor(at)*1.7 + seed*31. + (s > 0. ? 71. : 0.)), len = needle*(.6 + .4*r)*min(1., (1. - e)*5. + .4), k = step(m, len)*clamp((.46*(1. - .5*m/len) - abs(fract(at) - .5))*6., 0., 1.);
  if (k > 0.) over(o, vec3(.42*smoothstep(.62, 1., e), (.50 + .75*m/len)*(.66 + .55*r)*(1. - .4*smoothstep(.62, 1., e)), 0.)*lit, k);
  if (m < .0050*(1.3 - e)) over(o, vec3(0., .12, .62)*lit, 1.);
}`;

const PAINT: string[] = [
  // a bough of a spruce from above, its stem from the bottom to the top
  /* glsl */ `for (int i = 0; i < 16; i++) { float k = float(i), side = mod(k, 2.)*2. - 1., v = .01 + floor(k*.5)*.112 + mod(k, 2.)*.055, a = mix(1.0, .60, v), L = .50*(.22 + .78*pow(sin(3.1416*(v*.76 + .24)), .9))*(.70 + .48*h1(k + 2.)); twig(o, p, vec2(.5, v), vec2(side*sin(a), cos(a)), L, .040, k, .74 + .42*h1(k + 9.)); }
    twig(o, p, vec2(.5, 0.), vec2(0., 1.), .99, .040, 50., 1.05);`,
  // a tuft of a pine from its end: bundles of long needles
  /* glsl */ `for (int j = 0; j < 8; j++) { float b = float(j), far = b < 1. ? 0. : .17 + .09*h1(b); b = mod(b + 3., 8.); vec2 c = vec2(.5) + vec2(cos(b*.9), sin(b*.9))*far; float lit = .62 + .55*h1(b + 5.);
      for (int i = 0; i < 34; i++) { float k = float(i) + b*37., a = (float(i) + h1(k))*.1848, r = h1(k + 3.); leaf(o, p, c, vec2(cos(a), sin(a)), .18 + .09*r, .0092, .5, vec3(.10*step(.86, r), .55 + .75*r, 0.)*lit); }
      over(o, vec3(0., .25, .45), 1. - smoothstep(.006, .013, distance(p, c))); }`,
  // a birch twig: many small leaves
  /* glsl */ `for (int i = 0; i < 6; i++) { float k = float(i); float a = (h1(k) - .5)*1.5; vec2 d = vec2(sin(a), cos(a)); float t = dot(p - vec2(.5, .02), d), s = abs(dot(p - vec2(.5, .02), vec2(d.y, -d.x))); if (t > 0. && t < .8 && s < .0035) over(o, vec3(0., .05, .30), 1.); }
    for (int i = 0; i < 78; i++) { float k = float(i), r = h1(k + 1.), z = k/78.; vec2 a = vec2(.5 + (h1(k + 20.) - .5)*.84*sin(3.1416*(.16 + .74*h1(k + 50.))), .02 + .86*h1(k + 50.)); float w = (h1(k + 70.) - .5)*3.4 + (a.x - .5)*2.; leaf(o, p, a, vec2(sin(w), cos(w)), .085 + .045*r, .027 + .010*r, .72, vec3(step(.86, h1(k + 90.))*.9, .95 - step(.86, h1(k + 90.))*.6, 0.)*(.42 + .75*z)*(.8 + .4*r)); }`,
  // a shrub from above: broad leaves around a middle
  /* glsl */ `for (int i = 0; i < 84; i++) { float k = float(i), r = h1(k + 1.), z = k/84., a = k*2.39996, far = .36*sqrt(1. - z)*(.8 + .4*h1(k + 5.)), w = a + (h1(k + 8.) - .5)*1.3; vec2 c = vec2(.5) + vec2(cos(a), sin(a))*far; leaf(o, p, c, vec2(cos(w), sin(w)), .11 + .045*r, .030 + .010*r, .8, vec3(step(.90, h1(k + 90.))*.7, 1. - step(.90, h1(k + 90.))*.5, 0.)*(.40 + .72*z)*(.78 + .44*r)); }`,
  // a tuft of grass from the side
  /* glsl */ `for (int i = 0; i < 46; i++) { float k = float(i), r = h1(k + 1.), z = k/46., x = .5 + (h1(k + 11.) - .5)*.56, dry = step(.80, h1(k + 31.)); blade(o, p, x, (.42 + .56*r)*(1. - .35*z), (x - .5)*1.3 + (h1(k + 21.) - .5)*.42, .0105 + .006*h1(k + 41.), vec3(dry*.95, 1. - dry*.75, 0.)*(.62 + .55*z)*(.8 + .4*h1(k + 51.))); }`,
  // flowers on their stalks
  /* glsl */ `for (int i = 0; i < 26; i++) { float k = float(i), r = h1(k + 1.), x = .5 + (h1(k + 11.) - .5)*.55; blade(o, p, x, .22 + .30*r, (x - .5)*1.4 + (h1(k + 21.) - .5)*.4, .015, vec3(0., .85, 0.)*(.6 + .5*h1(k + 51.))); }
    for (int i = 0; i < 11; i++) { float k = float(i) + 60., r = h1(k + 1.), x = .5 + (h1(k + 11.) - .5)*.44, tall = .46 + .44*r, lean = (x - .5)*1.1 + (h1(k + 21.) - .5)*.25; blade(o, p, x, tall + .02, lean, .0058, vec3(0., .9, 0.));
      vec2 q = p - vec2(x + lean, tall); q.y *= 1.35; float R = .046 + .018*h1(k + 5.), a = atan(q.y, q.x), l = length(q); if (l < R*(.78 + .22*cos(a*7. + k))) over(o, l < R*.30 ? vec3(.25, .0, .75) : vec3(1.7, 0., 0.)*(.72 + .28*l/R)*(.85 + .3*r), 1.); }`,
  // a fern from the side: fronds that spread from one foot, each with leaflets in pairs that get shorter towards its tip
  /* glsl */ `for (int j = 0; j < 5; j++) { float b = float(j < 2 ? j : j == 2 ? 4 : j == 3 ? 3 : 2), way = (b - 2.)*.31 + (h1(b + 3.) - .5)*.16, L = .93 - abs(b - 2.)*.09 - .08*h1(b + 9.), lit = .74 + .46*h1(b + 17.), bend = way*.34; vec2 up = vec2(sin(way), cos(way)), side = vec2(up.y, -up.x), foot = p - vec2(.5, 0.);
      float t0 = dot(foot, up)/L, m0 = dot(foot, side) - bend*t0*t0*L; if (t0 > 0. && t0 < 1. && abs(m0) < .0055*(1.3 - t0)) over(o, vec3(.10, .55, .16)*lit, 1.);
      for (int i = 0; i < 46; i++) { float k = float(i), s = mod(k, 2.)*2. - 1., v = .13 + floor(k*.5)*.0378, r = h1(k + b*61.); vec2 d = normalize(up + side*bend*2.*v); leaf(o, p, vec2(.5, 0.) + (up*v + side*bend*v*v)*L, normalize(vec2(d.y, -d.x)*s + d*.50), .235*L*pow(1. - v, .75)*smoothstep(.02, .32, v) + .010, .0098, .50, vec3(.16*step(.80, r), .88, 0.)*(.66 + .55*r)*(.52 + .62*v)*lit); } }`,
  // heather: stiff stalks with small flowers along them
  /* glsl */ `for (int i = 0; i < 40; i++) { float k = float(i), r = h1(k + 1.), z = k/40., x = .5 + (h1(k + 11.) - .5)*.50, tall = (.44 + .50*r)*(1. - .3*z), lean = (x - .5)*1.5 + (h1(k + 21.) - .5)*.3, t = p.y/tall; if (t >= 1.) continue;
      float m = p.x - x - lean*t*t, e = h1(floor(t*17.) + k*3.1), w = (.012 + .012*e)*(1. - .55*t); if (abs(m) < w) over(o, (t > .36 + .2*r ? vec3(.55 + .85*e, .16, 0.) : vec3(0., .62, .12))*(.40 + .72*t)*(.62 + .5*z), 1.); }`,
  // reeds: tall and thin, some with a seed head
  /* glsl */ `for (int i = 0; i < 26; i++) { float k = float(i), r = h1(k + 1.), z = k/26., x = .5 + (h1(k + 11.) - .5)*.62, dry = step(.72, h1(k + 31.)); blade(o, p, x, .55 + .43*r, (h1(k + 21.) - .5)*.34, .0095, vec3(dry*.8, 1. - dry*.7, 0.)*(.6 + .5*z)); }
    for (int i = 0; i < 5; i++) { float k = float(i) + 70., x = .5 + (h1(k + 11.) - .5)*.4, tall = .74 + .2*h1(k), lean = (h1(k + 21.) - .5)*.14; blade(o, p, x, tall + .05, lean, .0045, vec3(.5, .4, 0.)); vec2 q = p - vec2(x + lean*.9, tall - .05); q.x *= 5.2; if (length(q) < .068) over(o, vec3(0., 0., .55)*(1.1 - 6.*abs(q.x)), 1.); }`,
  // a low shrub from the side: a dome of very small leaves on thin stalks
  /* glsl */ `for (int i = 0; i < 9; i++) { float k = float(i); blade(o, p, .5 + (h1(k + 4.) - .5)*.34, .50 + .36*h1(k), (h1(k + 21.) - .5)*.72, .0062, vec3(0., .10, .70)); }
    for (int i = 0; i < 150; i++) { float k = float(i), r = h1(k + 1.), z = k/150., y = .05 + .82*h1(k + 50.), red = step(.90, h1(k + 90.)), w = (h1(k + 70.) - .5)*2.8; vec2 a = vec2(.5 + (h1(k + 20.) - .5)*.92*sqrt(1. - y*y*.86), y); leaf(o, p, a, vec2(sin(w), cos(w)), .058 + .028*r, .0165 + .006*r, .78, vec3(red*.9, 1. - red*.9, 0.)*(.42 + .40*y + .34*z)*(.76 + .46*r)); }`,
];

/**
 * Leaves, needles and blades close up, with nothing between them: painted once by the graphics card. Red, green and blue
 * say how much light three kinds of stuff give back there: what stands out (a flower, a dry blade, a fresh shoot), leaf,
 * and wood. So every plant brings its own colours. Alpha: what is covered.
 */
export class Leaves {
  readonly rt = new THREE.WebGLArrayRenderTarget(SIZE, SIZE, PAINT.length, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 });

  paint(gl: THREE.WebGLRenderer): void {
    PAINT.forEach((code, i) => {
      const m = pass({}, `varying vec2 vUv; ${TOOLS}\nvoid main(){ vec2 p = vUv; vec4 o = vec4(0., .55, 0., 0.); ${code}\n gl_FragColor = vec4(o.rgb*.5, o.a); }`);
      this.rt.texture.generateMipmaps = i === PAINT.length - 1; // once, for all of them
      fill(gl, m, this.rt, i);
      m.dispose();
    });
    gl.setRenderTarget(null);
  }
  dispose(): void { this.rt.dispose(); }
}

/**
 * Looks up a leaf. at: the place in the picture and which one, dx, dy: how that changes from pixel to pixel. Gives back the
 * three kinds of stuff and how much of the pixel is covered. From afar the gaps would eat up the leaves, so there they close.
 */
export const LEAF = /* glsl */ `uniform sampler2DArray uLeaves;
vec4 leafAt(vec3 at, vec2 dx, vec2 dy){
  vec4 t = textureGrad(uLeaves, at, dx, dy); float far = max(0., .5*log2(max(dot(dx, dx), dot(dy, dy))*${(SIZE * SIZE).toFixed(1)} + 1e-9)), a = t.a*(1. + far*.17);
  return vec4(t.rgb*2., clamp((a - .5)/max(fwidth(a), .04) + .5, 0., 1.));
}`;
