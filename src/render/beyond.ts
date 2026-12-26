import * as THREE from "three";
import type { Size } from "../sim/defs.ts";
import type { GameMap } from "../sim/map.ts";
import { Rng, makeNoise } from "../sim/rng.ts";
import { CLIFF } from "./earth.ts";
import { fill, pass } from "./frame.ts";
import { growth, type Kind } from "./plants.ts";
import { HEAVEN, SKY } from "./sky.ts";
import { SHAPED } from "./relief.ts";
import { BEACH, COVER, EARTH, LAND, NEEDLES, NOISE, SNOW, STONE } from "./soil.ts";
import { FOG, shared } from "./terrain.ts";
import { LAKE } from "./water.ts";
import { leafMaterial, TIMBER } from "./woods.ts";

/** Edge of the land around the map, in units. The map lies in the middle of it. */
const WIDE = 17000;
/** No place outside is further away than this from any on the map, however high it lies. */
export const FARTHEST = ({ world }: Size) => Math.hypot((WIDE + world) / 2, (WIDE + world) / 2, 3500);
/** Rings of corners go from the edge of the map outwards. The first are `STEP` apart, and each step is this much longer than the one before. */
const GROW = 1.033, STEP = 8;
/** The layer that has only this in it, and the lights. */
const OUTSIDE = 1;
/** Trees stand this far out. Further away they are only a colour. */
export const WOODED = 1150;
/** How high up, this far outside: as far as the snow of the map goes on there, no higher than on the map. */
const GROWS = /* glsl */ `float timber(float d){ return mix(${TIMBER.toFixed(1)}, 200., smoothstep(420., 600., d)); }`;
/** They come in squares of this size. */
const SQUARE = 640;
interface Grove { squares: THREE.InstancedMesh[]; /** how thick they stand, over the map and all the land with trees around it */ thick: THREE.DataTexture }

/**
 * How high the land lies outside the map. It begins as high as the map ends, so that no edge shows. Then come hills, then mountains with
 * fjords between them. The slopes are worn: what is already steep gets less of the finer shapes.
 */
const HEIGHT = (size: Size) => /* glsl */ `${NOISE}${LAND(size)}
vec3 noised(vec2 x){ vec2 i = floor(x), f = x - i, u = f*f*f*(f*(f*6. - 15.) + 10.), du = 30.*f*f*(f*(f - 2.) + 1.); float a = hash21(i), b = hash21(i + vec2(1., 0.)), c = hash21(i + vec2(0., 1.)), d = hash21(i + 1.);
  return vec3(a + (b - a)*u.x + (c - a)*u.y + (a - b - c + d)*u.x*u.y, du*(vec2(b - a, c - a) + (a - b - c + d)*u.yx)); }
const mat2 TURN = mat2(1.6, 1.2, -1.2, 1.6);
float outside(vec2 p){ vec2 o = max(vec2(0.), abs(p - WORLD*.5) - WORLD*.5); return length(o); }
float land(vec2 p, float seed){
  float d = outside(p), edge = texture2D(uHeight, heightUv(clamp(p, 0., WORLD))).r;
  if (d <= 0.) return edge;
  vec2 q = p/2350. + seed; float sum = 0., up = 1.; vec2 slope = vec2(0.);
  for (int i = 0; i < 12; i++) { vec3 n = noised(q); slope += n.yz; sum += up*n.x/(1. + dot(slope, slope)); up *= .53; q = TURN*q + 3.7; }
  float hills = 0.; up = 1.; q = p/330. + seed*3.; for (int i = 0; i < 6; i++) { hills += up*(vnoise(q) - .35); q = TURN*q + 1.9; up *= .47; }
  // fjords wind along the middle of one noise, so that they are long and narrow, and the mountains between them hang together
  vec2 bend = vec2(vnoise(p/900. + seed), vnoise(p/900. + seed + 9.)) - .5; float bed = abs(vnoise(p/3100. + bend*.35 + seed*7.) - .47), valley = smoothstep(.035, .26, bed), high = smoothstep(500., 3000., d);
  float h = mix(16. + hills*46., -46. + hills*30. + valley*(52. + sum*(170. + 1330.*high) + 150.*high*vnoise(p/1700. + seed*2.)), smoothstep(150., 1300., d));
  return mix(edge, h, smoothstep(0., 420., d));
}`;

/** Where a place lies in the pictures of the land outside. */
const AT = ({ world }: Size) => /* glsl */ `
#define WIDE ${WIDE.toFixed(1)}
vec2 wideUv(vec2 p){ return (p - ${(world / 2).toFixed(1)})/WIDE + .5; }`;

/**
 * What one sees who looks along the ground and out over the edge of the map: the sky, and mountains with fjords all around. Nobody can
 * go there. The usual angle shows a strip of what is outside too, at the edge of the map. There it stays dark, and none of this is drawn.
 */
export class Beyond {
  readonly group = new THREE.Group();
  private high: THREE.WebGLRenderTarget;
  private form: THREE.WebGLRenderTarget;
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  /** the sky and the mountains as they are seen from the middle of the map, for the lakes to mirror */
  private around: THREE.CubeCamera;
  private grove: Grove;
  private painted = false;

  /** @param scene where it is put up, with its lights. dots: along an edge of the pictures of the land outside */
  constructor(private map: GameMap, private scene: THREE.Scene, dots = 2048) {
    const { size } = map, soft = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.high = new THREE.WebGLRenderTarget(dots, dots, { ...soft, format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    this.form = new THREE.WebGLRenderTarget(dots, dots, { ...soft, type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8 });
    const uForm = { value: this.form.texture };
    this.sky = dome(); this.grove = woods(map, uForm);
    this.group.add(this.sky, slopes(size, uForm, this.grove.thick), fjords(size, uForm), ...this.grove.squares);
    this.around = new THREE.CubeCamera(5, 14000, new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }));
    this.around.position.set(size.world / 2, 40, size.world / 2);
    this.around.layers.set(OUTSIDE);
    scene.add(this.group);
    this.group.traverse((o) => o.layers.enable(OUTSIDE));
    scene.traverse((o) => { if (o instanceof THREE.Light) o.layers.enable(OUTSIDE); });
  }

  /** After the land has been painted, which has the colours for the slopes in what the lakes mirror. @param at where the eye is. sharp: see `Quality` */
  update(gl: THREE.WebGLRenderer, at: { x: number; y: number; z: number }, time: number, sharp: number): void {
    for (const m of this.grove.squares) {
      const { center } = m.boundingSphere!, d = Math.max(0, Math.hypot(at.x - center.x, at.z - center.z) - SQUARE * 0.6) / sharp, r = (m.geometry.userData.lod as { start: number; count: number }[])[d < 60 ? 2 : d < 300 ? 1 : 0]!;
      m.geometry.setDrawRange(r.start, r.count);
    }
    this.sky.material.uniforms.uTime!.value = time;
    if (this.painted) return;
    this.painted = true;
    this.paint(gl);
    const { uFogOn, uFree, uAround } = shared, on = uFogOn.value, free = uFree.value;
    uFogOn.value = uFree.value = 0; uAround.value = null; // the fog comes and goes, and this stays. And no water can mirror what is just being painted
    this.around.update(gl, this.scene);
    uFogOn.value = on; uFree.value = free; uAround.value = this.around.renderTarget.texture;
  }

  private paint(gl: THREE.WebGLRenderer): void {
    const { size, seed } = this.map, place = `(vUv - .5)*WIDE + ${(size.world / 2).toFixed(1)}`, dot = (WIDE / this.high.width).toFixed(4);
    const high = pass({ uHeight: shared.uHeight, uSeed: { value: (seed % 97) * 1.37 + 11 } }, /* glsl */ `varying vec2 vUv; uniform float uSeed; ${HEIGHT(size)}${AT(size)} void main(){ gl_FragColor = vec4(land(${place}, uSeed)); }`);
    fill(gl, high, this.high);
    // which way it faces, how much of the sun gets there past the mountains, and its height once more, now in a picture that can be looked up between its dots
    const form = pass({ uHigh: { value: this.high.texture } }, /* glsl */ `varying vec2 vUv; uniform sampler2D uHigh; ${SKY}
      float H(vec2 i){ return texelFetch(uHigh, clamp(ivec2(i), ivec2(0), textureSize(uHigh, 0) - 1), 0).r; }
      float soft(vec2 p){ vec2 q = p - .5, i = floor(q), f = q - i; return mix(mix(H(i), H(i + vec2(1., 0.)), f.x), mix(H(i + vec2(0., 1.)), H(i + 1.), f.x), f.y); }
      void main(){
        vec2 c = floor(gl_FragCoord.xy); float h = H(c), clear = 1., t = 1.5; vec2 way = normalize(SUN.xz); float rise = SUN.y/length(SUN.xz)*${dot};
        for (int i = 0; i < 70; i++) { float gap = h + 2. + t*rise - soft(gl_FragCoord.xy + way*t); clear = min(clear, .5 + gap*9./(t*${dot})); if (clear < 0.) break; t *= 1.075; }
        vec3 n = normalize(vec3(H(c - vec2(1., 0.)) - H(c + vec2(1., 0.)), 2.*${dot}, H(c - vec2(0., 1.)) - H(c + vec2(0., 1.))));
        gl_FragColor = vec4(n.x, n.z, smoothstep(0., 1., clear), h);
      }`);
    fill(gl, form, this.form);
    for (const m of [high, form]) m.dispose();
    gl.setRenderTarget(null);
  }
  /** The graphics card has lost the pictures. */
  lost(): void { this.painted = false; }
  dispose(): void { this.high.dispose(); this.form.dispose(); this.around.renderTarget.dispose(); shared.uAround.value = null; this.group.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) o.geometry.dispose(); }); }
}

/**
 * Rings of corners around the map, close together at its edge and far apart in the distance. The first has as many as the map itself where that is
 * drawn finest.
 * @param hang how far a rim hangs down from the edge, in front of the walls of the map. It closes the gaps where the map is drawn with fewer corners
 */
function rings({ world, dot }: Size, hang = 0): THREE.BufferGeometry {
  const side = Math.round(world / STEP / 4) * 4, fine = STEP / dot, mid = world / 2, end = WIDE / 2 - 1 - mid, pos: number[] = [], idx: number[] = [];
  /** @param d how far out. per: corners for each step along the edge. Near the map they lie straight out from it, or a ridge that goes on there would get teeth, and further out they spread evenly */
  const ring = (d: number, per: number, y = 0) => {
    const out = Math.min(d, end), straight = 10 * Math.exp(-d / 300), n = side * per;
    for (let i = 0; i < n * 4; i++) {
      const t = (i % n) * (world / n) - mid, along = t * (1 + (out / mid) * Math.abs(t / mid) ** straight), to = mid + out, [x, z] = ([[along, -to], [to, along], [-along, to], [-to, -along]] as const)[Math.floor(i / n)]!;
      pos.push(mid + x, y, mid + z);
    }
    return pos.length / 3 - n * 4;
  };
  /** fills the land between two rings that have equally many corners */
  const join = (a: number, b: number, n: number) => { for (let i = 0; i < n; i++) { const k = (i + 1) % n; idx.push(a + i, a + k, b + i, a + k, b + k, b + i); } return b; };
  const edge = ring(0, fine), all = side * 4, many = all * fine, half = fine / 2;
  if (hang) join(ring(-1, fine, -hang), edge, many);
  let last = ring(STEP, 1);
  for (let i = 0; i < all; i++) { // to each step, from as many corners as there are at the edge
    const at = (k: number) => edge + ((i * fine + k) % many), next = last + ((i + 1) % all);
    for (let k = 0; k < fine; k++) idx.push(at(k), at(k + 1), k < half ? last + i : next);
    idx.push(at(half), next, last + i);
  }
  for (let d = STEP; d < end; ) last = join(last, ring((d = d * GROW + STEP), 1), all);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}

/** Hills and mountains. */
function slopes(size: Size, uForm: { value: THREE.Texture }, thick: THREE.Texture): THREE.Mesh {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, { uForm, uThick: { value: thick } });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nvarying vec3 vW; uniform sampler2D uForm; ${LAND(size)}${AT(size)}${SHAPED(size)}`)
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0., 1., 0.);")
      // at the edge it is as high as the map is drawn there
      .replace("#include <begin_vertex>", `vec2 off = max(vec2(0.), abs(position.xz - WORLD*.5) - WORLD*.5); float edge = shaped(clamp(position.xz, 0., WORLD)).y; vec3 transformed = vW = vec3(position.x, mix(edge, textureLod(uForm, wideUv(position.xz), 0.).a, smoothstep(0., 24., length(off))) + position.y, position.z);`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vW; uniform sampler2D uForm, uSoil, uThick; uniform sampler2DArray uTops; vec3 facing; float sunny; ${NOISE}${LAND(size)}${AT(size)}${FOG(size)}${COVER}`)
      .replace("#include <color_fragment>", /* glsl */ `
        // the same grass, woods, rock and snow as on the map, in larger strokes
        vec2 p = vW.xz; vec4 form = texture2D(uForm, wideUv(p)); vec3 n0 = normalize(vec3(form.x, sqrt(max(.02, 1. - dot(form.xy, form.xy))), form.y)); sunny = form.b;
        vec4 g1 = texture2D(uSoil, p/790.), g2 = texture2D(uSoil, p/173. + .3), g3 = texture2D(uSoil, p/41.); float h = vW.y + (g1.r - .5)*130. + (g2.r - .5)*46.;
        vec3 way = abs(n0); vec2 q = way.x > way.z ? vW.zy : vW.xy; vec4 r1 = texture(uTops, vec3(q/430., ${CLIFF.toFixed(1)})), r2 = texture(uTops, vec3(q/97., ${CLIFF.toFixed(1)}));
        vec2 far = max(vec2(0.), abs(p - WORLD*.5) - WORLD*.5); float d = length(far);
        vec3 c = mix(vec3(.112, .124, .050), vec3(.150, .128, .078), smoothstep(30., 150., h + g3.r*20.))*(.72 + .56*g3.r);
        float stand = texture2D(uThick, (p + ${WOODED.toFixed(1)})/(WORLD + ${(WOODED * 2).toFixed(1)})).r, wood = mix(smoothstep(.30, .75, stand + (g3.r - .5)*.5)*.75, smoothstep(.44, .56, g1.a*.55 + g2.r*.45), smoothstep(${(WOODED * 0.75).toFixed(1)}, ${WOODED.toFixed(1)}, d))*(1. - smoothstep(90., 210., h))*smoothstep(.72, .86, n0.y)*smoothstep(3., 9., vW.y);
        c = mix(c, vec3(.032, .050, .020)*(.45 + 1.1*g3.r), wood);
        // it begins with what the map ends with: grass, earth, what falls from trees, scree, sand along the water, rock and snow
        float blur = mix(2., 5.5, smoothstep(0., 130., d)), in_ = exp2(blur)/WORLD, inland = smoothstep(40., 500., d); vec2 last = clamp(p/WORLD, in_, 1. - in_); vec4 near = textureLod(uColor, last, blur), part = textureLod(uParts, last, blur - 1.);
        c = mix(mix(mix(mix(near.rgb*near.rgb, ${EARTH}, part.r), ${NEEDLES}, part.a), ${STONE}, part.g)*(.72 + .56*g3.r), c, smoothstep(0., 190., d + (g2.r - .5)*90.));
        c = mix(c, ${BEACH}*(.72 + .56*g3.r), mix(part.b, sandy(vW.y, g3.r, g2.r), smoothstep(0., 40., d))*(1. - inland));
        // bare rock where it is steep, in bands, and snow on all that holds it
        float steep = n0.y + (g2.r - .5)*.20 + (g3.r - .5)*.12 + (r2.a - .5)*.20, rock = max(1. - smoothstep(.74, .86, steep), rocky(near.a, n0.y)*(1. - smoothstep(40., 160., d + (g2.r - .5)*90.)));
        c = mix(c, vec3(.138, .134, .134)*(.30 + 1.35*r1.g)*(.40 + 1.2*r2.g), rock);
        float snow = smoothstep(.40, .60, smoothstep(170., 360., h) + (g3.r - .5)*.5 + (r2.a - .5)*.4)*smoothstep(.66, .79, steep + smoothstep(400., 1300., h)*.06); c = mix(c, vec3(.60, .66, .72)*(.90 + .2*g3.r), snow);
        c = mix(c, vec3(.150, .138, .112), (1. - smoothstep(1., 6., vW.y + g3.r*3.))*.7*inland); c = mix(soaked(c, vW.y), c, inland); // shingle along the fjords
        float white = snowy(vW.y, n0.y, texture2D(uSoil, p/61.).r, texture2D(uSoil, mat2(.28,.96,-.96,.28)*p/223.).r)*(1. - smoothstep(200., 600., d)); snow = max(snow, white); c = mix(c, ${SNOW}*(.94 + .12*g3.r), smoothstep(.36, .60, white));
        vec3 rough = vec3(g3.g - .5, 0., g3.b - .5)*.8 + vec3(g2.g - .5, 0., g2.b - .5)*.7; facing = normalize(n0 - rough*(1. - snow*.5) - vec3(r1.g - .5, 0., r2.g - .5)*.9*(1. - snow));
        diffuseColor.rgb = c;`)
      .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix*vec4(facing, 0.)).xyz);")
      .replace("#include <aomap_fragment>", "reflectedLight.directDiffuse *= sunny; reflectedLight.indirectDiffuse *= .72 + .28*sunny;")
      .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
  };
  const mesh = new THREE.Mesh(rings(size, 40), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0.7;
  return mesh;
}

/** The water between the mountains, a sheet as on the lakes of the map. A lake at the edge goes on in it: close to the map it looks as they do. */
function fjords(size: Size, uForm: { value: THREE.Texture }): THREE.Mesh {
  const m = new THREE.ShaderMaterial({
    uniforms: { ...shared, uForm }, transparent: true,
    vertexShader: "varying vec3 vW; void main(){ vW = vec3(position.x, -.6, position.z); gl_Position = projectionMatrix*viewMatrix*vec4(vW, 1.); }",
    fragmentShader: /* glsl */ `varying vec3 vW; uniform sampler2D uForm; ${AT(size)}${LAKE(size)}
      void main(){
        vec2 p = vW.xz; float t = uTime, px = length(fwidth(p)), far = smoothstep(.3, 6., px); const mat2 R = mat2(.80,.60,-.60,.80);
        vec4 w1 = texture2D(uRipple, p/210. + t*vec2(.006,.004)), w2 = texture2D(uRipple, R*p/61. + t*vec2(-.016,.011)), w3 = texture2D(uRipple, R*p/1900.);
        vec2 tilt = ((w1.gb - .5)*.8 + (w2.gb - .5)*R*.8)*(.35 + w3.r)*(1. - .72*far);
        vec3 v = normalize(cameraPosition - vW), n = normalize(vec3(-tilt.x*.4, 1., -tilt.y*.4)), m = reflect(-v, n); m.y = abs(m.y);
        float low = 1. - max(0., dot(n, v)), mirror = .04 + .80*low*low*low*low, deep = max(0., -.6 - texture2D(uForm, wideUv(p)).a);
        // what it mirrors is dark where a mountain stands behind it
        float hill = 0.; for (int i = 1; i < 9; i++) { float s = float(i*i)*42.; hill = max(hill, (texture2D(uForm, wideUv(p + normalize(m.xz)*s)).a - s*m.y/length(m.xz))/60.); }
        vec3 c = mix(mix(vec3(.055,.120,.115), vec3(.012,.040,.056), 1. - exp(-deep*.12)), mix(skyLight(m), vec3(.13, .15, .16), clamp(hill, 0., 1.)*.85), mirror);
        vec4 w4 = texture2D(uRipple, R*p/exp2(floor(log2(max(1e-4, px)*70.))) + t*vec2(.09,-.07)); vec2 spark = tilt*1.5 + (w4.gb - .5)*.5;
        c += vec3(1., .86, .66)*pow(max(0., dot(normalize(vec3(-spark.x, 1., -spark.y)), normalize(v + SUN))), 420.)*3.*texture2D(uForm, wideUv(p)).b;
        gl_FragColor = mix(lake(vW, deep), vec4(warFog(c, p), 1.), smoothstep(40., 500., length(p - clamp(p, 0., ${size.world.toFixed(1)}))));
      }`,
  });
  const mesh = new THREE.Mesh(rings(size), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0.75;
  return mesh;
}

/** The woods go on outside the map, in squares, of which only those in the picture are drawn. The shader stands each tree on the land, and leaves out what would stand in the water or in the snow. */
function woods(map: GameMap, uForm: { value: THREE.Texture }): Grove {
  const { size, seed } = map, { world } = size, { fbm, noise } = makeNoise(seed * 53 + 17), rng = new Rng(seed + 991), GAP = 13, squares: THREE.InstancedMesh[] = [], o = new THREE.Object3D(), leaves = leafMaterial(size, { uForm, glsl: `uniform sampler2D uForm; ${AT(size)}${GROWS}` });
  const kinds: Kind[] = ["spruce", "tall", "pine", "birch"], found = new Map<string, { kind: Kind; at: THREE.Matrix4[]; x: number; z: number }>();
  // the same patches as in `Woods`, thinner further out
  const wood = (x: number, z: number) => Math.max(0, Math.min(1, (fbm(x / 210 + 9, z / 210 + 4, 3) + (noise(x / 38, z / 38) - 0.5) * 0.2 - 0.49) / 0.1)) * (0.35 + 0.65 * Math.min(1, Math.max(0, (noise(x / 27 + 3, z / 27 + 11) - 0.34) / 0.24)));
  const N = Math.round((world + WOODED * 2) / 16), dots = Uint8Array.from({ length: N * N }, (_, i) => 255 * wood(((i % N) + 0.5) * 16 - WOODED, (Math.floor(i / N) + 0.5) * 16 - WOODED)), thick = new THREE.DataTexture(dots, N, N, THREE.RedFormat);
  thick.magFilter = thick.minFilter = THREE.LinearFilter; thick.unpackAlignment = 1; thick.needsUpdate = true;
  for (let z = -WOODED; z < world + WOODED; z += GAP) for (let x = -WOODED; x < world + WOODED; x += GAP) {
    const px = x + rng.range(0, GAP), pz = z + rng.range(0, GAP), dice = rng.next(), which = rng.next(), d = Math.hypot(Math.max(0, -px, px - world), Math.max(0, -pz, pz - world));
    if (d < 3 || d > WOODED) continue;
    if (dice > Math.max(0.012, wood(px, pz) * 0.72) * (1 - (d / WOODED) * 0.45)) continue;
    const kind = kinds[which < 0.36 ? 0 : which < 0.6 ? 1 : which < 0.84 ? 2 : 3]!, a = Math.floor(px / SQUARE), b = Math.floor(pz / SQUARE), key = `${kind} ${a} ${b}`, s = rng.range(0.75, 1.3);
    let f = found.get(key); if (!f) found.set(key, (f = { kind, at: [], x: (a + 0.5) * SQUARE, z: (b + 0.5) * SQUARE }));
    o.position.set(px, 0, pz); o.rotation.set(0, rng.range(0, 6.283), 0); o.scale.setScalar(s); o.updateMatrix(); f.at.push(o.matrix.clone());
  }
  for (const { kind, at, x, z } of found.values()) {
    const mesh = new THREE.InstancedMesh(growth(kind).clone(), leaves, at.length);
    at.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, 80, z), SQUARE * 0.75 + 120);
    squares.push(mesh);
  }
  return { squares, thick };
}

function dome(): Beyond["sky"] {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { uTime: { value: 0 } },
    // as far away as anything can be
    vertexShader: "varying vec3 vD; void main(){ vD = position; vec4 v = projectionMatrix*modelViewMatrix*vec4(position*50., 1.); gl_Position = v.xyww; }",
    fragmentShader: /* glsl */ `varying vec3 vD; uniform float uTime; ${SKY}${HEAVEN}${NOISE}
      float cloud(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 7; i++) { s += a*vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6)*p + vec2(uTime*.004, 0.); a *= .5; } return s; }
      void main(){
        vec3 d = normalize(vD); float sun = max(0., dot(d, SUN)), up = max(d.y, 0.);
        vec3 c = heaven(d) + vec3(1., .80, .52)*(pow(sun, 1800.)*40. + pow(sun, 220.)*.9);
        // clouds lie in one layer far above. Towards the horizon one sees more of their sides and less of the sky between them
        if (up > .004) {
          vec2 p = d.xz/(up + .16)*1.15 + uTime*vec2(.0030, .0011) + 3.7, bend = vec2(cloud(p*.7 + 9.), cloud(p*.7 + 31.)) - .5; p += bend*.7;
          float n = cloud(p), thick = smoothstep(.49, .70, n), lit = clamp(.62 + (n - cloud(p + SUN.xz*.13))*4.2 - (n - .49)*.9, 0., 1.);
          vec3 body = mix(vec3(.30, .36, .46), vec3(1.02, .95, .86), lit) + vec3(1., .70, .38)*pow(sun, 10.)*.7*(1. - thick*.6);
          c = mix(c, mix(body, heaven(vec3(d.x, 0., d.z)), exp(-up*13.)*.9), thick*.93);
        }
        gl_FragColor = vec4(c, 1.);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0.8; // after all that stands in front of it
  // it is equally far away in every direction, wherever one goes, and also for what paints the mirror of the lakes
  mesh.onBeforeRender = (_gl, _scene, camera) => { mesh.matrixWorld.copyPosition(camera.matrixWorld); };
  return mesh;
}
