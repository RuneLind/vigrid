import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { ShaderChunk, ShaderLib, type BufferAttribute, type Matrix4, type InstancedBufferAttribute, type Mesh, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from "three";
import { behind } from "../src/render/frame.ts";
import { CRANE, SWAY } from "../src/render/kit.ts";
import { unitMaterial } from "../src/render/material.ts";
import { Scene3D } from "../src/render/scene.ts";
import { shared } from "../src/render/terrain.ts";
import { SIZES, USUAL, type SizeName } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";
import { card } from "./card.ts";
import { alone } from "./glsl.ts";

const ink: object = new Proxy(() => {}, { get: (_, k) => (k === "createImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : ink), apply: () => ink, set: () => true });
const browser = { window: { devicePixelRatio: 2 }, document: { createElement: () => ({ getContext: () => ink }) } };
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

/** Comes from the corners of a triangle, but is the same at all three. `vInst`, `vShape` and the `vCol` of a particle come from the instance, see below. The tests of the models, the plants and the bands look at the rest. */
const SAME = ["vInst", "vShape", "vCol.a", "vInfo.z", "vLeaf.z"];
/** These have no smaller copies, so it does not matter how small a one is asked for. Nor has the shadow map. */
const ONE_SIZE = { uFog: shared.uFog, uHeight: shared.uHeight, uWorld: behind.uWorld };

test("the finished shaders ask how something changes from pixel to pixel only where the pixels beside one ask along", () => {
  const { canvas, shaders } = card(), sim = new Sim(7, [{ name: "a" }, { name: "b" }]), scene = new Scene3D(canvas, sim), { gl } = scene, draw = gl.render.bind(gl), at = sim.commander(0)!, brings = new Set<string>();
  gl.render = (s, cam) => {
    gl.compile(s, cam); draw(s, cam); // also what is there, but cannot be seen now
    s.traverse((o) => { const g = (o as Mesh).geometry; for (const n of g?.getAttribute("aSiz") ? ["aSiz", "aCol"] : g?.getAttribute("iInfo") ? ["iInfo"] : []) brings.add(`${n} ${(g.getAttribute(n) as InstancedBufferAttribute).isInstancedBufferAttribute}`); });
  };
  for (const dist of [200, 1200]) { scene.cam.jump(at.x, at.z, dist); scene.render(1, 0.1, { viewer: -1, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, plans: false, next: [] }); } // with shadows and without
  scene.cam.orbit(300, -200); for (let i = 0; i < 100; i++) scene.cam.update(0.1); scene.render(1, 0.1, { viewer: -1, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, plans: false, next: [] }); // and from a low angle, with what lies outside the map
  const all = [...new Set(shaders)], pixel = all.filter((s) => !s.includes("gl_Position")), known = new RegExp(`^\\w+: texture\\w*\\((shadowMap|${Object.keys(ONE_SIZE).join("|")}),`);
  expect([pixel.length > 50, [...new Set(pixel.flatMap((s) => alone(s, SAME)))].filter((a) => !known.test(a))]).toEqual([true, []]);
  expect([...Object.values(ONE_SIZE).map((u) => u.value!), scene["sun"].shadow.map!.depthTexture!].map((t) => t.generateMipmaps)).toEqual([false, false, false, false]);
  expect([[...new Set(all.flatMap((s) => s.match(/\bv(Inst|Shape|Col) = [^;]*/g) ?? []))].sort(), [...brings].sort()]).toEqual([["vCol = aCol", "vInst = iInfo", "vShape = aSiz.w"], ["aCol true", "aSiz true", "iInfo true"]]);
  expect(pixel.some((s) => s.includes("if (holo && mod("))).toBe(true); // what is not built yet is drawn see-through
  expect(all.flatMap((s) => s.match(/.*(\$\{|\bundefined\b|\bNaN\b).*/g) ?? [])).toEqual([]); // nothing was left out where a shader was put together, which only a graphics card would notice
}, 30000);

/** The numbers of the usual size in the shaders of another one, with what stands before them: where somebody wrote the size down and did not ask the map. */
function strange(size: SizeName, code: string): string[] {
  const of = (n: SizeName) => { const { world, cols, grid, dot } = SIZES[n]; return [world, world / 2, world / dot, world / dot - 1, cols, grid, grid + 1, world / 16]; }, own = of(size), usual = of(USUAL).filter((n) => !own.includes(n));
  // the pictures of the earth are 1024 dots wide, the moss on them has 128 cushions to a side, and three.js packs numbers with 256
  const rest = code.replaceAll("const float E = 1./1024.0;", "").replaceAll("cells(u, 128., 9.)", "").replace(/^const .*(PackUpscale|PackFactors).*$|^.*modf\( v \* 256\., vuf \).*$/gm, "");
  return [...new Set([...rest.matchAll(/(?<![\w.])\d+\.?\d*(?!\w)/g)].filter((m) => usual.includes(Number(m[0]))).map((m) => rest.slice(Math.max(0, m.index - 40), m.index + m[0].length).split("\n").at(-1)!))];
}
test("each match has the size of its own map in its shaders and its pictures, and one of the marks that the graphics card can do", () => {
  const seen = (size: SizeName, most?: number) => {
    const { canvas, shaders } = card(most), sim = new Sim(7, [{ name: "a" }, { name: "b" }], size), scene = new Scene3D(canvas, sim), { gl } = scene, draw = gl.render.bind(gl);
    gl.render = (s, cam) => { gl.compile(s, cam); draw(s, cam); };
    scene["terrain"].wear(1, 300, 300, 16); // or the ground around a building is not painted
    for (const [dist, low] of [[200, 0], [3000, 0], [300, -200]] as const) { scene.cam.jump(1024, 1024, dist); scene.cam.orbit(0, low); for (let i = 0; i < 100; i++) scene.cam.update(0.1); scene.render(1, 0.1, { viewer: 0, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, plans: false, next: [] }); }
    const all = [...new Set(shaders)].join("\n"), of = (what: RegExp) => [...new Set([...all.matchAll(what)].map((m) => Number(m[1])))];
    expect([size, strange(size, all)]).toEqual([size, []]);
    const { world, cols, grid, dot } = SIZES[size], dots = world / dot, { fogTex, fogSoft, fogData, fogGoal, relief: { shape, form, heights }, soil: { color, land, parts, bare }, woods, group } = scene["terrain"] as any, wide = (...of: { width: number; height: number }[]) => of.flatMap((p) => [p.width, p.height]);
    expect([size, "fog", ...wide(fogTex.image, fogSoft), fogData.length, fogGoal.length]).toEqual([size, "fog", cols, cols, cols * 2, cols * 2, cols * cols * 4, cols * cols * 4]);
    expect([size, "land", ...wide(shared.uHeight.value!.image as ImageData, heights.image, shape, form, color, land, parts, bare, woods.thick.image)]).toEqual([size, "land", ...[grid + 1, grid + 1, dots, dots, dots, dots / 2, dots / 2, dots / 2, grid].flatMap((n) => [n, n])]);
    const walls: BufferAttribute = group.children[2].geometry.getAttribute("position"), rim = (v: number) => v === 0 || v === world; expect([size, walls.count, Array.from({ length: walls.count }, (_, i) => i).filter((i) => !rim(walls.getX(i)) && !rim(walls.getZ(i)))]).toEqual([size, 4 * grid * 6, []]);
    for (const kind of ["bush", "rock"]) for (const at of [12, 14]) { const far = Math.max(...woods.stands.find((s: { kind: string }) => s.kind === kind).all.map((o: { m: Matrix4 }) => o.m.elements[at])); expect([size, kind, far > world * 0.93, far <= world]).toEqual([size, kind, true, true]); }
    return [of(/#define WORLD ([\d.]+)/g), of(/fract\(p\/([\d.]+)-/g), (scene["traces"].marks as unknown as { rt: { width: number } }).rt.width];
  };
  expect([seen("large"), seen("normal"), seen("large", 16384), seen("normal", 2048)]).toEqual([[[3072], [192], 4096], [[2048], [128], 4096], [[3072], [192], 6144], [[2048], [128], 2048]]);
  for (const { name, world } of Object.values(SIZES).slice(2)) expect([name, ...seen(name).slice(0, 2)]).toEqual([name, [world], [world / 16]]);
}, 30000);

test("a shadow is as dark as it should be over most of the land that the sun is asked about, and fades out where that ends", () => {
  const code = ShaderChunk.shadowmap_pars_fragment, all = [...code.matchAll(/vec2 rim = abs\(shadowCoord\.xy\*2\. - 1\.\); return ([^;]*);/g)], step = (a: number, b: number, v: number) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
  expect([all.length > 0, code.includes("return mix( 1.0, shadow, shadowIntensity );")]).toEqual([true, false]); // each way that three.js has of asking
  for (const [, sum] of all) {
    const light = new Function("x", "y", "shadow", "shadowIntensity", "smoothstep", `const { max, abs } = Math, mix = (a, b, k) => a + (b - a)*k, rim = { x: abs(x*2 - 1), y: abs(y*2 - 1) }; return ${sum}`), at = (x: number, y: number) => light(x, y, 0, 1, step) as number;
    for (const [x, y] of [[0.5, 0.5], [0.1, 0.5], [0.5, 0.9], [0.9, 0.1]] as const) expect([x, y, at(x, y)]).toEqual([x, y, 0]);
    for (const [x, y] of [[0, 0.5], [0.5, 1], [1, 0.3]] as const) expect([x, y, at(x, y)]).toEqual([x, y, 1]);
    expect(at(0.04, 0.5)).toBeGreaterThan(0.2); expect(at(0.04, 0.5)).toBeLessThan(0.8); expect(light(0.5, 0.5, 1, 1, step)).toBe(1); // and land in the sun stays in it
  }
});

test("an upgrade lifts the cranes of a factory in the shader, and nothing else that sways", () => {
  const { paint, depth } = unitMaterial();
  for (const [m, lib] of [[paint, ShaderLib.standard], [depth, ShaderLib.depth]] as const) {
    const s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader }; m.onBeforeCompile(s as WebGLProgramParametersWithUniforms, null as unknown as WebGLRenderer);
    // the line of the shader that a part of this kind comes to, worked out with its own numbers
    const lines = [...s.vertexShader.matchAll(/^ *(?:\} )?else (?:if \((kind < [\d.]+)\) )?(.*)$/gm)].map(([, when, what]) => ({ when, what: what! })), sums = (code: string, kind: number, x: number, run: number) => new Function("kind", "iInfo", "run", "m", `const { sin, max } = Math, vec2 = (...a) => a; return ${code}`)(kind, { x }, run, { x: 5, y: 6, z: 0.33, w: 2.1 });
    const line = (kind: number) => lines.find(({ when }) => !when || sums(when, kind, 1, 0))!.what, lift = /^p\.yz \+= (vec2\(.*\));/.exec(line(CRANE))![1]!;
    expect(line(SWAY)).toStartWith("p.xz +="); // to the sides only
    for (const [x, up] of [[0.9999, 0], [1, 0], [1.5, 2.5], [2, 5]] as const) for (const run of [0, 7]) expect(sums(lift, CRANE, x, run)).toEqual([up, 6 * Math.sin(0.33 * run + 2.1)]);
  }
});

test("the check of the shaders lists what not all four pixels are certain to ask, and nothing that a shader of ours needs", () => {
  // vA differs from pixel to pixel, but for vA.z. vInst and uOn do not
  const ask = ([body, before = "", after = ""]: string[]) => alone(`in vec4 vA, vInst; in vec2 vUv; uniform float uOn; uniform sampler2D uMap; ${before} void main(){ float w = 0.; ${body} } ${after}`, ["vInst", "vA.z"]).length;
  const Q = "w = fwidth(vUv.x);", LOOP = "for (int i = 0; i < 9; i++)";
  const apart = [
    // some have gone another way, or are gone
    [`if (vA.x > .5) discard; ${Q}`], [`if (vA.x > .5) return; ${Q}`], [`if (vA.x > 0.) { w = 1.; if (uOn > 0.) return; } ${Q}`], [`if (uOn > 0.) { if (vA.x > 0.) discard; w = 1.; } ${Q}`], [`if (uOn > 0.) w = 1.; else if (vA.x > 0.) discard; ${Q}`], [`if (vA.x > 0.) w = 1.; else discard; ${Q}`], [`if (vA.x > 0.) { if (uOn > 0.) w = 1.; else discard; } ${Q}`], [`if (uOn > 0.) { if (vA.x > 0.) discard; else w = 1.; } ${Q}`], [`if (vA.x > 0.) { ${LOOP} { if (i > 3) discard; } } ${Q}`],
    ["if (vA.x > .5) w = texture(uMap, vUv).r;"], ["if (vA.x > 0.) w = textureProjOffset(uMap, vA.xyz, ivec2(1)).r;"], ["if (vA.x > 0.) w = textureNew(uMap, vUv).r;"], [`if (vA.z > 0. && vA.x > 0.) ${Q}`], [`if (vA.zx.y > 0.) ${Q}`], [`if (gl_FragCoord.x > 9.) ${Q}`],
    [`if (uOn > 0.) if (vA.x > .5) ${Q}`], [`if (vA.x > .5) ${LOOP} ${Q}`], [`if (vA.x > .5) { w = 1.; } else if (uOn > 0.) { ${Q} }`], [`if (textureLod(uMap, vUv, 0.).r > .5) ${Q}`],
    ["w = vA.x > .5 ? fwidth(vUv.x) : 0.;"], ["w = vA.x > .5 ? 0. : fwidth(vUv.x);"], ["w = uOn > 0. ? vA.x > 0. ? fwidth(vUv.x) : 1. : 2.;"], ["w = vA.x > 0. ? uOn > 0. ? 1. : 2. : fwidth(vUv.x);"], ["if (vA.x > .5 && fwidth(vUv.x) > 0.) w = 1.;"], ["if (vA.x > .5 || fwidth(vUv.x) > 0.) w = 1.;"], ["float k[2]; k[vA.x > 0. ? int(fwidth(vUv.x)) : 0] = 1.;"],
    ["vA.x > 0. ? w : w = fwidth(vUv.x);"], ["vA.x > 0. ? w = fwidth(vUv.x) : 1.;"], ["w = vA.x > 0. ? 1., fwidth(vUv.x) : 2.;"], ["if (vA.x > 0. ^^ vA.y > 0. && fwidth(vUv.x) > 0.) w = 1.;"],
    // through a variable
    [`bool k = vA.y > .6; if (k) ${Q}`], [`float k = 0.; if (vA.x > 0.) k = 1.; if (k > .5) ${Q}`], [`float k = 0.; k += vA.x; if (k > .5) ${Q}`], [`int k = 0; if (vA.x > 0.) k++; if (k > 0) ${Q}`], [`int k = 0, m = 0; if (vA.x > 0.) w = float(--k + ++(m)); if (k > 0) ${Q}`], [`int k = 0, m = 0; if (vA.x > 0.) w = float(--k + ++(m)); if (m > 0) ${Q}`], [`int k = 0; if (vA.x > 0.) w = float((k)++); if (k > 0) ${Q}`],
    [`vec2 k = vec2(0.); k.y = vA.x; if (k.y > .5) ${Q}`], [`vec2 k = vec2(0.); k[0] = vA.x; if (k.x > .5) ${Q}`], [`mat2 k = mat2(0.); k[0].y = vA.x; if (k[0].y > .5) ${Q}`], [`float k = 0.; w = modf(vA.x, k); if (k > 0.) ${Q}`], [`float k; if (k > 0.) ${Q}`], [`S s; s.a = vA.x; if (s.a > 0.) ${Q}`, "struct S { float a; vec2 b; };"],
    // called like something else
    [`float uOn = vA.x; if (uOn > 0.) ${Q}`], [`float[2] uOn = float[2](vA.x, 0.); if (uOn[0] > 0.) ${Q}`], [`{ float vA = 0.; w = vA; } if (vA.x > 0.) ${Q}`], [`float k = 0.; { float k; if (k > .5) ${Q} }`], [`${LOOP} w += 1.; { float i = vA.x; if (i > .5) ${Q} }`], ["w = f(vA.x);", "float f(float uOn){ return uOn > 0. ? fwidth(1.) : 0.; }"], [`if (saturate(1.) > .5) ${Q}`, "float saturate(float a){ return vA.x; }"],
    // through a function
    ["if (vA.x > .5) w = f(vUv.x);", "float f(float a){ return fwidth(a); }"], ["if (vA.x > .5) w = f(vUv.x);", "float g(float a){ return fwidth(a); } float f(float a){ return g(a); }"], ["if (vA.x > .5) w = f(vUv.x);", "float f(float a);", "float f(float a){ return fwidth(a); }"],
    ["w = f(vA.x);", "float f(float a){ if (a > 0.) return 1.; return fwidth(a); }"], ["w = f(vA.x, 1.);", "float f(float a){ return a; } float f(float b, float c){ return b > c ? fwidth(b) : 0.; }"], [`if (f() > .5) ${Q}`, "float f(){ return vA.x; }"],
    [`float k = 0.; f(vA.x, k); if (k > .5) ${Q}`, "void f(float a, out float b){ b = a*2.; }"], [`float k = 0.; f(k); if (k > .5) ${Q}`, "void f(inout float b){ b += vA.x; }"], [`k = vA.x; if (vA.y > 0.) w = f(); if (f() > 0.) ${Q}`, "float k = 0.; float f(){ return k; }"], [`if (vA.x > 0.) f(); if (k > 0.) ${Q}`, "float k = 0.; void f(){ k = 1.; }"],
    // through a loop
    [`${LOOP} { if (float(i) > vA.x) break; ${Q} }`], [`${LOOP} { ${Q} if (float(i) > vA.x) break; }`], [`${LOOP} { if (float(i) > vA.x) continue; ${Q} }`], [`${LOOP} { if (float(i) > vA.x) discard; w += 1.; } ${Q}`], [`${LOOP} { ${LOOP} { if (vA.x > float(i)) return; w += 1.; } ${Q} }`],
    [`${LOOP} { ${Q} if (uOn > 0.) { if (vA.x > 0.) break; w = 1.; continue; } }`], [`${LOOP} { if (uOn > 0.) { if (vA.x > 0.) discard; continue; } w += 1.; } ${Q}`], [`${LOOP} { if (uOn > 0.) { if (vA.x > 0.) return; break; } w += 1.; } ${Q}`],
    [`for (int i = 0; i < int(vA.x*9.); i++) ${Q}`], [`for (int i = int(vA.x*9.); i < 9; i++) ${Q}`], [`for (int i = 0; i < 9; i += int(vA.x*9.)) ${Q}`], [`${LOOP} { if (vA.x > 0.) i++; ${Q} }`], [`for (int i = 0; i < 9; ) { if (vA.x > 0.) i++; ${Q} }`], [`${LOOP} { { int i = int(vA.x*9.); if (i > 0) ${Q} } }`], ["while (w < vA.x) { w += fwidth(vUv.x) + .1; }"], ["for (float x = 0.; x < fwidth(vUv.x); x += .1) w += x;"], ["for (float x = 0.; x < 1.; x += fwidth(vUv.x) + .1) w += x;"], ["if (vA.x > 0.) for (float x = fwidth(vUv.x); x < 1.; x += .1) w += x;"],
    // harmless, but not certain
    ["w = f(uOn);", "float f(float a){ return a > 0. ? fwidth(vUv.x) : 0.; }"], [`${LOOP} { if (i > int(uOn)) break; ${Q} }`], [`if (gl_FrontFacing) ${Q}`],
  ], together = [
    [Q], [`if (vA.x > .5) w = 1.; ${Q}`], [`${Q} if (vA.x > .5) discard;`], [`if (uOn > 0.) { w = 1.; } else { ${Q} }`], ["w = uOn > 0. ? fwidth(vUv.x) : 0.;"], [`bool k = uOn > .6; if (k) ${Q}`], ["if (fwidth(vUv.x) > 0. && vA.x > .5) w = 1.;"], ["float k = vA.x > 0. ? 1. : 2., m = fwidth(vUv.x);"],
    [`if (vInst.x < 1.) ${Q}`], [`if (vA.z > 0.) ${Q}`], [`if (vInst.x < 1.) discard; ${Q}`], [`const float K = 3.; if (min(K, 2.) > uOn) ${Q}`], [`if (K[1] > uOn) ${Q}`, "const float K[2] = float[2](1., 2.);"],
    [`if (uOn > 0.) { if (vA.x > 0.) discard; w = 1.; return; } ${Q}`], [`if (uOn > 0.) { if (vA.x > 0.) discard; else return; } ${Q}`], [`if (vA.x > 0.) { ${LOOP} { if (i > 3) break; w += 1.; } } ${Q}`],
    ["if (vA.x > .5) w = textureLod(uMap, vUv, 0.).r + textureProjGradOffset(uMap, vA.xyz, vec2(0.), vec2(0.), ivec2(1)).r + texelFetch(uMap, ivec2(0), 0).r + float(textureSize(uMap, 0).x);"],
    [`w = f(vA.x); ${Q}`, "float f(float a){ if (a > 0.) return 1.; return 0.; }"], ["w = f(vA.x);", "float f(float a){ float r = 0.; if (a > 0.) r = 1.; return r + fwidth(a); }"], ["w = f(uOn); if (vA.x > 0.) w = g(vUv.x);", "float f(float a){ return a + fwidth(vUv.x); } float g(float a){ return a*2.; }"],
    [`${LOOP} ${Q}`], [`${LOOP} w += 1.; ${LOOP} { float k = float(i)*2.; if (k > 3.) ${Q} }`], [`${LOOP} { if (float(i) > vA.x) break; w += 1.; } ${Q}`], [`${LOOP} { for (int j = 0; j < 9; j++) { if (vA.x > float(j)) break; w += 1.; } ${Q} }`],
  ];
  expect([apart.filter((c) => ask(c) !== 1), together.filter((c) => ask(c) !== 0)]).toEqual([[], []]);
  expect(alone("in vec2 vUv; float vInst; void main(){ vInst = vUv.x; if (vInst > 0.) dFdx(vUv); }", ["vInst"]).length).toBe(1);
  // what `#if` leaves out does not count, and what this cannot follow it does not pass over
  const lines = (...l: string[]) => alone(l.join("\n")).length, NOT = "void main(){ this is not read";
  expect([
    lines("#define varying in", "#define FAR 3", "varying vec2 vUv;", "#ifndef FAR", NOT, "#endif", "#if FAR > 2 && !defined(NEAR)", "void main(){ if (vUv.x > 0.) dFdx(vUv.x); }", "#elif 1", NOT, "#else", NOT, "#endif"),
    lines("in vec2 vUv;", "#ifdef NEAR", NOT, "#elif defined( FAR ) || 0", "#if 1", NOT, "#else", NOT, "#endif", "#else", "void main(){ /* if (vUv.x > 0.) */ dFdx(vUv.x); }", "#endif"),
    lines("in vec2 vUv;", "#if 0", NOT, "#elif 1", "void main(){ if (vUv.x > 0.) dFdy(vUv.x); }", "#else", NOT, "#endif"),
    lines("in vec2 vUv;", "#if !defined GL_ES || __VERSION__ < 300", NOT, "#else", "void main(){ if (vUv.x > 0.) dFdy(vUv.x); }", "#endif"),
    lines("in vec2 vUv; // here\r#if 1\rvoid main(){ if (vUv.x > 0.) dFdy(vUv.x); }\r#else", NOT, "#endif"),
  ]).toEqual([1, 0, 1, 1, 1]);
  const says = (code: string) => { try { return alone(`${code}\nvoid main(){}`); } catch (x) { return (x as Error).message; } };
  expect(["#version 300 es\n#define saturate( a ) clamp( a, 0.0, 1.0 )\n#define whiteComplement( a ) ( 1.0 - saturate( a ) )", "#define put(a, b) a = b", "#define saturate( a ) dFdx( a )", "#undef FAR", "#ifdef GL_EXT_a", "#if defined(GL_EXT_a) || __LINE__ > 3", "#if __LINE__ > 3", "#if 3 / 2 == 1", "#define FAR \\\nuniform float uOn;", "void f(){ switch (1) { case 1: break; } }", "void f(){ do { } while (false); }", "void f(){ discard; }"].map(says)).toEqual([
    [], "not understood: #define put(a, b) a = b", "not understood: #define saturate( a ) dFdx( a )", "not understood: #undef FAR", "only the graphics card knows GL_EXT_a", "only the graphics card knows GL_EXT_a", "only the graphics card knows __LINE__", "a division is not understood", "a line that goes on in the next is not understood", "switch is not understood", "do is not understood", "discard in f is not understood",
  ]);
});

/** What is raised to a power without `max(0., …)` around it, and why it is never below zero. */
const ABOVE = {
  "fx.ts: 1.-r": "a pixel with r above 1 is dropped, or it counts as 1", "fx.ts: y": "goes from 0 to 1, because r does",
  "leaves.ts: t": "the line before it leaves only 0 to 1", "leaves.ts: sin(3.1416*(v*.76 + .24))": "v ends at .85", "leaves.ts: 1. - v": "v ends at .97",
  "signs.ts: r": "a length",
  "sky.ts: smoothstep(-.02, .80, up)": "goes from 0 to 1",
};

test("what our shaders raise to a power is kept from going below zero, or it says here why it cannot", () => { // a graphics card could answer anything
  const dir = `${import.meta.dir}/../src/render/`, found = new Set<string>();
  const upTo = (s: string, mark: RegExp) => { let deep = 0; return s.slice(0, [...s].findIndex((c) => (!deep && mark.test(c)) || ((deep += +(c === "(") - +(c === ")")), false))); };
  const safe = (s: string) => s.startsWith("max(0.,") && s === `max(${upTo(s.slice(4), /\)/)})`;
  for (const file of readdirSync(dir)) {
    const code = readFileSync(dir + file, "utf8");
    for (const { index, 0: { length } } of code.matchAll(/(?<!Math\.)\bpow\(/g)) {
      const base = upTo(code.slice(index + length), /,/), set = upTo(code.slice(0, index).split(` ${base} = `).at(-1)!, /[,;]/);
      if (!safe(base) && !safe(set)) found.add(`${file}: ${base}`);
    }
  }
  expect([...found].sort()).toEqual(Object.keys(ABOVE).sort());
});
