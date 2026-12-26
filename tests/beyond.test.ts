import { afterAll, beforeAll, expect, test } from "bun:test";
import { ClampToEdgeWrapping, CubeCamera, Mesh, ShaderLib, ShaderMaterial, Vector3, type Camera, type InstancedMesh, type Material, type Object3D } from "three";
import { Scene3D } from "../src/render/scene.ts";
import { FOG, shared } from "../src/render/terrain.ts";
import { water } from "../src/render/water.ts";
import { SIZES, type SizeName } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";
import { card } from "./card.ts";

const ink: object = new Proxy(() => {}, { get: (_, k) => (k === "createImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : ink), apply: () => ink, set: () => true });
const browser = { window: { devicePixelRatio: 2 }, document: { createElement: () => ({ getContext: () => ink }) } };
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

const OUT = "screen, with the land outside";
/** A match that somebody watches, and what is drawn in each frame: "land" when the ground gets its colours, "mirror" for each side of what the lakes mirror, "screen" for the view itself, or "screen, with the land outside". `off`: how far each of those who drew the sky was from the middle of it. `fog`: whether the fog of war was on for them. */
function watched(size: SizeName = "normal") {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }], size), scene = new Scene3D(card().canvas, sim), { gl, cam } = scene, draw = gl.render.bind(gl), did: string[] = [], off: number[] = [], fog: number[] = [];
  const { soil } = scene["terrain"] as unknown as { soil: { paint(...a: unknown[]): void } }, paint = soil.paint.bind(soil);
  soil.paint = (...a) => { did.push("land"); paint(...a); };
  const sky = new Vector3();
  gl.render = (s, by: Camera) => {
    draw(s, by); const mirror = by.parent instanceof CubeCamera, dome = scene["beyond"]?.["sky"];
    if (!mirror && (by !== scene["camera"] || s !== scene["scene"])) return;
    const out = !!dome && by.layers.test(dome.layers) && scene["beyond"]!.group.visible;
    did.push(mirror ? "mirror" : out ? OUT : "screen");
    if (out) { off.push(sky.setFromMatrixPosition(dome.modelViewMatrix).length()); fog.push(shared.uFogOn.value); } // three.js has just worked out where it is for this one
  };
  /** @param free 1 goes on towards a low angle, less than 1 is a smaller step, and 0 goes back to the usual one */
  const frame = (free = 1, viewer = -1) => { did.length = off.length = fog.length = 0; if (free) cam.orbit(0, -200 * free); else { cam.straighten(); for (let i = 0; i < 100; i++) cam.update(0.1); } scene.render(1, 0.1, { viewer, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, plans: false, next: [] }); return [...did]; };
  cam.jump(400, 1700, 300);
  return { scene, cam, frame, off, fog };
}

test("the sky is all around whoever looks, also around what paints the mirror of the lakes in the middle of the map, and it does not tremble when the view does", () => {
  const { scene, frame, off } = watched(); scene["shake"] = 9;
  expect(frame().filter((d) => d === "mirror").length).toBe(6);
  expect([off.length, ...off.map((d) => Math.round(d))]).toEqual([7, 0, 0, 0, 0, 0, 0, 0]);
}, 30000);

test("what the lakes mirror is painted once, when somebody first looks from a low angle, and again when the graphics card has lost it: after the land has its colours", () => {
  const { scene, frame } = watched(), mirror = Array<string>(6).fill("mirror"), lose = () => scene["repaint"]();
  expect([frame(0), frame(), frame()]).toEqual([["land", "screen"], ["land", ...mirror, OUT], ["land", OUT]]);
  expect(shared.uAround.value).toBe(scene["beyond"]!["around"].renderTarget.texture);
  lose(); expect([frame(), frame()]).toEqual([["land", ...mirror, OUT], ["land", OUT]]);
  // nobody sees it from the usual angle, so there it can wait
  frame(0); lose(); expect([frame(0), frame(), frame()]).toEqual([["land", "screen"], ["land", ...mirror, OUT], ["land", OUT]]);
}, 30000);

test("the land outside is there, and painted, from the first small step away from the usual angle", () => {
  const { cam, frame } = watched(); expect([frame(0), frame(0.02)]).toEqual([["land", "screen"], ["land", ...Array<string>(6).fill("mirror"), OUT]]); expect(cam.free).toBeGreaterThan(0); expect(cam.free).toBeLessThan(0.5);
}, 30000);

test("the trees outside are fine near the eye and coarse far away, and the clouds go on with the time", () => {
  const { scene, cam, frame } = watched(); frame(); const { grove, sky } = scene["beyond"] as unknown as { grove: { squares: InstancedMesh[] }; sky: Mesh<never, ShaderMaterial> };
  for (const [x, z] of [[30, 1000], [SIZES.normal.world - 30, 1000], [1000, 30]] as const) {
    cam.jump(x, z, 80); frame(); const { at } = cam.pose, off = ({ boundingSphere }: InstancedMesh) => Math.hypot(at.x - boundingSphere!.center.x, at.z - boundingSphere!.center.z), all = [...grove.squares].sort((a, b) => off(a) - off(b));
    const detail = ({ geometry: { drawRange: d, userData } }: InstancedMesh) => (userData.lod as { start: number; count: number }[]).findIndex((l) => l.start === d.start && l.count === d.count); // 2 is the finest
    expect([x, z, detail(all[0]!), detail(all.at(-1)!)]).toEqual([x, z, 2, 0]);
  }
  expect(scene["time"]).toBeGreaterThan(0.3); expect(sky.material.uniforms.uTime!.value).toBe(scene["time"]);
}, 30000);

test("the lakes mirror what lies in that direction, and not on the other side", () => {
  const { scene, frame } = watched(); frame(); const around = scene["beyond"]!["around"], code = (water(SIZES.normal).material as ShaderMaterial).fragmentShader;
  // which direction that is, on a lake without waves: as far up as the eye is, and away from it
  const [seen, flat] = [/vec3 seen = (.*?), sky = /, /vec3 flat_ = (.*?);/].map((l) => l.exec(code)![1]!.replace(/-v\b/g, "v.clone().negate()")) as [string, string], vec3 = (...n: number[]) => new Vector3(...n), up = vec3(0, 1, 0);
  const glsl = { vec3, reflect: (d: Vector3, n: Vector3) => d.clone().reflect(n), mix: (a: Vector3, b: Vector3, k: number) => a.clone().lerp(b, k), normalize: (d: Vector3) => d.clone().normalize() }, run = (line: string, known: object) => new Function(...Object.keys(known), `return ${line}`)(...Object.values(known)) as Vector3;
  for (let i = 1; i < 20; i++) { const v = vec3(Math.sin(i * 2.4), i / 10, Math.cos(i * 2.4)).normalize(), one = run(seen, { ...glsl, v, n: up }), all = run(flat, { ...glsl, v, seen: one }); for (const { x, y, z } of [one, all]) expect([i, x, y, z]).toEqual([i, expect.closeTo(-v.x, 6), expect.closeTo(v.y, 6), expect.closeTo(-v.z, 6)]); }
  const asked = new Function("flat_", "vec3", `return ${/textureCube\(uAround, (.*?), [\d.]+ \+/.exec(code)![1]!}`) as (d: Vector3, vec3: (...n: number[]) => Vector3) => Vector3;
  /** Which of the six pictures a graphics card takes for a direction, and where in it, from -1 to 1. */
  const found = ({ x, y, z }: Vector3): [number, number, number] => { const a = Math.abs(x), b = Math.abs(y), c = Math.abs(z); return a >= b && a >= c ? (x > 0 ? [0, -z / a, -y / a] : [1, z / a, -y / a]) : b >= c ? (y > 0 ? [2, x / b, z / b] : [3, x / b, -z / b]) : z > 0 ? [4, x / c, -y / c] : [5, -x / c, -y / c]; };
  for (let i = 0; i < 60; i++) {
    const up = 1 - i / 30, w = Math.sqrt(1 - up * up), to = new Vector3(w * Math.sin(i * 2.4), up, w * Math.cos(i * 2.4)), [side, s, t] = found(asked(to, (...n) => new Vector3(...n))), at = to.clone().multiplyScalar(900).add(around.position).project(around.children[side] as Camera);
    expect([i, at.x, at.y, at.z < 1]).toEqual([i, expect.closeTo(s, 6), expect.closeTo(t, 6), true]); // it is there that the camera of that picture has painted what lies in that direction
  }
}, 30000);

test("the fog of war goes on outside the map as it is at the edge, on the land, the water and the trees, and ends further out", () => {
  const { scene, frame, fog } = watched(); frame(1, 0); expect(fog).toEqual([0, 0, 0, 0, 0, 0, 1]); // but not in the mirror of the lakes, which is painted once
  /** how many of the materials in there put the fog over their colour, and how many do not */
  const fogged = (what: Object3D) => {
    const all = new Set<Material>(), n = [0, 0]; what.traverse((o) => { if (o instanceof Mesh) all.add(o.material as Material); });
    for (const m of all) {
      const s = { uniforms: m instanceof ShaderMaterial ? m.uniforms : {} as ShaderMaterial["uniforms"], vertexShader: "", fragmentShader: m instanceof ShaderMaterial ? m.fragmentShader : ShaderLib.lambert.fragmentShader }; m.onBeforeCompile(s as never, null as never); const code = s.fragmentShader, use = /(?<!vec3 )warFog\(\w+, ([\w.]+)\)/.exec(code);
      n[use ? 0 : 1]!++; if (!use) continue;
      // that of the map, at the place that is drawn
      expect([use[1] === "p" ? /vec2 p = ([\w.]+)[,;]/.exec(code)![1] : use[1], s.uniforms.uFog === shared.uFog, s.uniforms.uFogOn === shared.uFogOn, code.split("vec3 warFog(").length, code.split("uniform sampler2D uFog;").length]).toEqual(["vW.xz", true, true, 2, 2]);
    }
    return n;
  };
  expect(fogged(scene["beyond"]!.group)).toEqual([3, 1]); // all but the sky
  const W = SIZES.normal.world, line = /float on = ([^;]*);/.exec(FOG(SIZES.normal))![1]!.replace(/length\(xz - clamp\(xz, 0\., ([\d.]+)\)\)/, "off($1)"), inside = (v: number, w: number) => Math.min(w, Math.max(0, v));
  const on = (x: number, z: number, uFogOn = 1) => new Function("uFogOn", "smoothstep", "off", `return ${line}`)(uFogOn, (a: number, b: number, v: number) => { const k = inside((v - a) / (b - a), 1); return k * k * (3 - 2 * k); }, (w: number) => Math.hypot(x - inside(x, w), z - inside(z, w))) as number;
  for (const [x, z] of [[0, 0], [W, W], [1000, 1000], [W, 3], [0, W - 1]] as const) expect([x, z, on(x, z), on(x, z, 0)]).toEqual([x, z, 1, 0]);
  for (const [x, z] of [[-300, 1000], [W + 300, 1000], [1000, -300], [W + 200, W + 200]] as const) { expect(on(x, z)).toBeGreaterThan(0.3); expect(on(x, z)).toBeLessThan(0.8); }
  expect([on(-1000, 1000), on(1000, W + 1000), on(-800, -800), on(-300, 1000, 0)]).toEqual([0, 0, 0, 0]);
  // where it is off a colour stays as it is
  const [, seen, known, radar] = /float seen = ([^;]*?), known = ([^;]*?), radar = ([^;]*?);/.exec(FOG(SIZES.normal))!, k = (on: number) => [seen, known, radar].map((l) => new Function("f", "on", "mix", `return ${l}`)({ r: 0.2, g: 0.4, b: 0.6 }, on, (a: number, b: number, v: number) => a + (b - a) * v) as number);
  expect([k(0), k(1)]).toEqual([[1, 1, 0], [0.2, 0.4, 0.6].map((v) => expect.closeTo(v, 9))]); expect(FOG(SIZES.normal).split("uFogOn").length).toBe(3); // where it is declared, and in the line above
  const { wrapS, wrapT } = shared.uFog.value!; expect([wrapS, wrapT]).toEqual([ClampToEdgeWrapping, ClampToEdgeWrapping]); // that is where it is looked up from out there
}, 30000);

test("all of the land outside is near enough to be drawn, from wherever one looks at it", () => {
  for (const size of ["normal", "large"] as const) {
    const { scene, cam, frame } = watched(size), { world } = SIZES[size];
    for (const [x, z] of [[0, 0], [world, 0], [0, world], [world, world]] as const) for (const dist of [70, 700, SIZES[size].farthest]) for (const free of [0.02, 9]) {
      frame(0); cam.jump(x, z, dist); frame(free); const eye = scene["camera"], at = (scene["beyond"]!.group.children[1] as Mesh).geometry.getAttribute("position"), v = new Vector3();
      let most = 0; for (let i = at.count - 1200; i < at.count; i++) most = Math.max(most, v.fromBufferAttribute(at, i).setY(1500).distanceTo(eye.position));
      expect([size, x, z, dist, free, cam.free > 0, most > 8000, most < eye.far]).toEqual([size, x, z, dist, free, true, true, true]);
    }
  }
}, 60000);

test("an explosion at the edge of the map burns the trees on it, and does nothing to those outside", () => {
  const { scene, frame } = watched(); frame();
  /** how burnt each tree in there is, with its shadow */
  const burnt = (what: Object3D) => {
    const all = new Set<Material>(), found = new Set<string>(); what.traverse((o) => { if (o instanceof Mesh) for (const m of [o.material, o.customDepthMaterial]) if (m) all.add(m as Material); });
    for (const m of all) { const s = { uniforms: {}, vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader }; m.onBeforeCompile(s as never, null as never); const [, how] = /burnt = ([^;]*);/.exec(s.vertexShader) ?? []; if (how) found.add(`${m.type}: ${how}`); }
    return [...found].sort();
  };
  const marks = "smoothstep(.22, .55, texture2D(uMarks, root.xz/2048.0).g)"; expect(burnt(scene["terrain"].woods.group)).toEqual([`MeshDepthMaterial: ${marks}`, `MeshLambertMaterial: ${marks}`]);
  expect(burnt(scene["beyond"]!.group)).toEqual(["MeshLambertMaterial: 0."]); // where the marks end, those at the edge would go on for ever
}, 30000);

test("the air takes away colour over long distances from a low angle, and not at all from the usual one", () => {
  const { scene, frame } = watched(), haze = () => { const { value } = scene["frame"]["toScreen"].uniforms.uHaze as { value: { toArray(): number[] } }; return value.toArray(); };
  frame(0); expect(haze()[0]).toBe(0);
  frame(); expect(haze().filter((v) => !(v > 0))).toEqual([]); // what is 0 there would be worked out for each dot, and never be seen
}, 30000);
