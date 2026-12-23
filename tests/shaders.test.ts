import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { behind } from "../src/render/frame.ts";
import { Scene3D } from "../src/render/scene.ts";
import { shared } from "../src/render/terrain.ts";
import { Sim } from "../src/sim/sim.ts";
import { card } from "./card.ts";
import { alone } from "./glsl.ts";

const ink: object = new Proxy(() => {}, { get: (_, k) => (k === "createImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : ink), apply: () => ink, set: () => true });
const browser = { window: { devicePixelRatio: 2 }, document: { createElement: () => ({ getContext: () => ink }) } };
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

/** Comes from the corners of a triangle, but is the same at all three: see also the tests of the models and the plants. */
const SAME = ["vInst", "vShape", "vCol.a", "vInfo.z", "vLeaf.z"];
/** These have no smaller copies, so it does not matter how small a one is asked for. The shadow map has none either. */
const ONE_SIZE = { uFog: shared.uFog, uHeight: shared.uHeight, uWorld: behind.uWorld };

test("the finished shaders ask how something changes from pixel to pixel only where the pixels beside one ask along", () => {
  const { canvas, shaders } = card(), sim = new Sim(7, [{ name: "a" }, { name: "b" }]), scene = new Scene3D(canvas, sim), { gl } = scene, draw = gl.render.bind(gl), at = sim.commander(0)!;
  gl.render = (s, cam) => { gl.compile(s, cam); draw(s, cam); }; // also what is there, but cannot be seen now
  for (const dist of [200, 1200]) { scene.cam.jump(at.x, at.z, dist); scene.render(1, 0.1, { viewer: -1, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, next: [] }); } // with shadows and without
  const pixel = [...new Set(shaders)].filter((s) => !s.includes("gl_Position")), known = new RegExp(`\\((shadowMap|${Object.keys(ONE_SIZE).join("|")}),`);
  expect([pixel.length > 50, [...new Set(pixel.flatMap((s) => alone(s, SAME)))].filter((a) => !known.test(a))]).toEqual([true, []]);
  expect(Object.values(ONE_SIZE).map((u) => u.value!.generateMipmaps)).toEqual([false, false, false]);
}, 30000);

test("the check of the shaders knows where four pixels go different ways, and where they stay together", () => {
  // vA differs from pixel to pixel, but for vA.z. vInst and uOn do not
  const ask = ([body, more = ""]: string[]) => alone(`in vec4 vA, vInst; in vec2 vUv; uniform float uOn; uniform sampler2D uMap; ${more} void main(){ float w = 0.; ${body} }`, ["vInst", "vA.z"]).length, Q = "w = fwidth(vUv.x);", LOOP = "for (int i = 0; i < 9; i++)";
  const apart = [
    [`if (vA.x > .5) discard; ${Q}`], [`if (vA.x > .5) return; ${Q}`], [`if (vA.x > 0.) { if (uOn > 0.) discard; else return; } ${Q}`], [`if (vA.x > 0.) { w = 1.; if (uOn > 0.) return; } ${Q}`], [`if (uOn > 0.) { if (vA.x > 0.) discard; w = 1.; } ${Q}`],
    ["if (vA.x > .5) w = texture(uMap, vUv).r;"], ["if (vA.x > 0.) w = textureOffset(uMap, vUv, ivec2(1)).r;"], [`if (vA.z > 0. && vA.x > 0.) ${Q}`], [`if (gl_FragCoord.x > 9.) ${Q}`], [`if (gl_FrontFacing) ${Q}`],
    [`if (uOn > 0.) if (vA.x > .5) ${Q}`], [`if (vA.x > .5) ${LOOP} ${Q}`], [`if (vA.x > .5) { w = 1.; } else if (uOn > 0.) { ${Q} }`],
    ["w = vA.x > .5 ? fwidth(vUv.x) : 0.;"], ["w = vA.x > .5 ? 0. : fwidth(vUv.x);"], ["w = uOn > 0. ? vA.x > 0. ? fwidth(vUv.x) : 1. : 2.;"], ["w = vA.x > 0. ? uOn > 0. ? 1. : 2. : fwidth(vUv.x);"], ["if (vA.x > .5 && fwidth(vUv.x) > 0.) w = 1.;"], ["if (vA.x > .5 || fwidth(vUv.x) > 0.) w = 1.;"],
    // through a variable
    [`bool k = vA.y > .6; if (k) ${Q}`], [`float k = 0.; if (vA.x > 0.) k = 1.; if (k > .5) ${Q}`], [`float k = 0.; k += vA.x; if (k > .5) ${Q}`], [`int k = 0; if (vA.x > 0.) k++; if (k > 0) ${Q}`], [`vec2 k = vec2(0.); k.y = vA.x; if (k.y > .5) ${Q}`], [`float k[2]; k[0] = vA.x; if (k[0] > .5) ${Q}`], [`float k; w = modf(vA.x, k); if (k > 0.) ${Q}`],
    [`if ((w = vA.x) > uOn) w = 1.; if (w > 0.) ${Q}`], [`{ float vA = 0.; w = vA; } if (vA.x > 0.) ${Q}`], [`S s; s.a = vA.x; if (s.a > 0.) ${Q}`, "struct S { float a; vec2 b; };"],
    // through a function
    ["if (vA.x > .5) w = f(vUv.x);", "float f(float a){ return fwidth(a); }"], ["w = f(vA.x);", "float f(float a){ if (a > 0.) return 1.; return fwidth(a); }"], ["w = f(vA.x, 1.);", "float f(float a){ return a; } float f(float b, float c){ return b > c ? fwidth(b) : 0.; }"],
    [`if (g()) ${Q}`, "bool f(){ return vA.x > .5; } bool g(){ return !f(); }"], [`float k; f(vA.x, k); if (k > .5) ${Q}`, "void f(float a, out float b){ b = a*2.; }"], [`float k = 0.; f(k); if (k > .5) ${Q}`, "void f(inout float b){ b += vA.x; }"],
    ["k = vA.x; f();", "float k = 0.; void f(){ float u; if (k > 0.) u = fwidth(1.); }"], ["k = vA.x; { float k = 1.; w = k; } f();", "float k = 0.; void f(){ float u; if (k > 0.) u = fwidth(1.); }"], [`if (vA.x > 0.) f(); if (k > 0.) ${Q}`, "float k = 0.; void f(){ k = 1.; }"],
    // through a loop
    [`${LOOP} { if (float(i) > vA.x) break; ${Q} }`], [`${LOOP} { ${Q} if (float(i) > vA.x) break; }`], [`${LOOP} { if (float(i) > vA.x) continue; ${Q} }`], [`${LOOP} { if (float(i) > vA.x) discard; w += 1.; } ${Q}`], [`for (int i = 0; i < int(vA.x*9.); i++) ${Q}`], ["while (w < vA.x) { w += fwidth(vUv.x) + .1; }"], ["for (float x = 0.; x < fwidth(vUv.x); x += .1) w += x;"], [`int n = 0; ${LOOP} { if (vA.x > float(i)) n = i; } if (n > 3) ${Q}`], [`${LOOP} { ${LOOP} { if (vA.x > float(i)) return; w += 1.; } ${Q} }`],
  ], together = [
    [Q], [`if (vA.x > .5) w = 1.; ${Q}`], [`${Q} if (vA.x > .5) discard;`], [`if (uOn > 0.) { w = 1.; } else { ${Q} }`], ["w = uOn > 0. ? fwidth(vUv.x) : 0.;"], [`bool k = uOn > .6; if (k) ${Q}`], ["if (fwidth(vUv.x) > 0. && vA.x > .5) w = 1.;"],
    [`if (vInst.x < 1.) ${Q}`], [`if (vA.z > 0.) ${Q}`], [`if (vInst.x < 1.) discard; ${Q}`], [`if (uOn > 0.) discard; ${Q}`], [`if (uOn > 0.) { if (vA.x > 0.) discard; w = 1.; return; } ${Q}`], [`const float K = 3.; if (K > uOn) ${Q}`],
    ["if (vA.x > .5) w = textureLod(uMap, vUv, 0.).r + textureGrad(uMap, vUv, vec2(0.), vec2(0.)).r + texelFetch(uMap, ivec2(0), 0).r;"],
    [`w = f(vA.x); ${Q}`, "float f(float a){ if (a > 0.) return 1.; return 0.; }"], ["w = f(vA.x);", "float f(float a){ float r = 0.; if (a > 0.) r = 1.; return r + fwidth(a); }"], ["w = f(uOn); if (vA.x > 0.) w = g(vUv.x);", "float f(float a){ return a > 0. ? fwidth(vUv.x) : 0.; } float g(float a){ return a*2.; }"],
    [`${LOOP} { if (i > int(uOn)) break; ${Q} }`], [`${LOOP} { if (float(i) > vA.x) break; w += 1.; } ${Q}`], [`${LOOP} { for (int j = 0; j < 9; j++) { if (vA.x > float(j)) break; w += 1.; } ${Q} }`],
  ];
  expect([apart.filter((c) => ask(c) !== 1), together.filter((c) => ask(c) !== 0)]).toEqual([[], []]);
  // what `#if` leaves out does not count, and what this cannot follow it does not pass over
  const lines = (...l: string[]) => alone(l.join("\n")).length, NOT = "void main(){ this is not read";
  expect([
    lines("#define varying in", "#define FAR 3", "varying vec2 vUv;", "#ifndef FAR", NOT, "#endif", "#if FAR > 2 && !defined(NEAR)", "void main(){ if (vUv.x > 0.) dFdx(vUv.x); }", "#elif 1", NOT, "#else", NOT, "#endif"),
    lines("in vec2 vUv;", "#ifdef NEAR", NOT, "#elif defined( FAR ) || 0", "#if 1", NOT, "#else", NOT, "#endif", "#else", "void main(){ /* if (vUv.x > 0.) */ dFdx(vUv.x); }", "#endif"),
    lines("in vec2 vUv;", "#if 0", NOT, "#elif 1", "void main(){ if (vUv.x > 0.) dFdy(vUv.x); }", "#else", NOT, "#endif"),
  ]).toEqual([1, 0, 1]);
  const M = "void main(){}\n", odd = [
    "#define ask(a) dFdx(a)\n", "#define far(a) (a > vUv.x)\n", "#define FAR \\\nuniform float uOn;\n", "#define FAR 1\n#undef FAR\n", "varying vec2 vUv;", "vec4 f(sampler2D a){ return texture2D(a, vec2(0.)); }", "vec4 f(samplerCube a){ return textureCube(a, vec3(0.)); }",
    "void f(){ switch (1) { case 1: break; }; }", "void f(){ do { } while (false); }", "void f(){ discard; }",
  ];
  expect([alone("#version 300 es\n#define near(a) clamp(a, 0., 1.)\n#define far(a) (1. - near(a))\n" + M), odd.filter((o) => { try { alone(o + M); return true; } catch { return false; } })]).toEqual([[], []]);
});

/** What is raised to a power without `max(0., …)` around it, and why it is never below zero. */
const ABOVE = {
  "fx.ts: 1.-r": "a pixel with r above 1 is dropped, or it counts as 1", "fx.ts: y": "goes from 0 to 1, because r does",
  "leaves.ts: t": "the line before it leaves only 0 to 1", "leaves.ts: sin(3.1416*(v*.76 + .24))": "v ends at .85", "leaves.ts: 1. - v": "v ends at .97",
  "signs.ts: r": "a length",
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
