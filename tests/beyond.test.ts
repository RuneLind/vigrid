import { afterAll, beforeAll, expect, test } from "bun:test";
import { ClampToEdgeWrapping, CubeCamera, Mesh, ShaderLib, ShaderMaterial, Vector3, type Camera, type InstancedMesh, type Material, type Matrix4, type Object3D } from "three";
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
function watched(size: SizeName = "normal", seed = 7) {
  const sim = new Sim(seed, [{ name: "a" }, { name: "b" }], size), scene = new Scene3D(card().canvas, sim), { gl, cam } = scene, draw = gl.render.bind(gl), did: string[] = [], off: number[] = [], fog: number[] = [];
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
      expect([use[1] === "p" ? /vec2 p = ([\w.]+)[,;]/.exec(code)![1]!.replace(/^at\b/, code.includes("lake(vW,") ? "vW" : "at") : use[1], s.uniforms.uFog === shared.uFog, s.uniforms.uFogOn === shared.uFogOn, code.split("vec3 warFog(").length, code.split("uniform sampler2D uFog;").length]).toEqual(["vW.xz", true, true, 2, 2]);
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

test("the land outside begins with the corners that the map ends with, as high as they are drawn, and covers all there is out there once", () => {
  const code = (o: Object3D) => { const s = { uniforms: {}, vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader }; ((o as Mesh).material as Material).onBeforeCompile(s as never, null as never); return s.vertexShader; }, how = (s: string) => /vec3 shaped\(vec2 m\)\{[^}]*\}/.exec(s)![0];
  for (const size of ["normal", "large"] as const) {
    const { scene, frame } = watched(size), { world, dot } = SIZES[size], mid = world / 2; frame(); const mesh = scene["beyond"]!.group.children[1] as Mesh, at = mesh.geometry.getAttribute("position"), idx = mesh.geometry.getIndex()!, [x, y, z] = [0, 1, 2].map((k) => (i: number) => at.getComponent(i, k)) as [(i: number) => number, (i: number) => number, (i: number) => number];
    const edge = (v: number) => v === 0 || v === world, on = Array.from({ length: at.count }, (_, i) => i).filter((i) => (edge(x(i)) && z(i) >= 0 && z(i) <= world) || (edge(z(i)) && x(i) >= 0 && x(i) <= world)), name = (i: number) => `${x(i)} ${z(i)}`;
    const all = new Set<string>(); for (let t = 0; t < world; t += dot) for (const n of [`${t} 0`, `${world} ${t}`, `${world - t} ${world}`, `0 ${world - t}`]) all.add(n);
    expect([size, on.length, on.filter((i) => !all.has(name(i)) || y(i) !== 0), new Set(on.map(name)).size]).toEqual([size, all.size, [], all.size]);
    // no triangle is turned over or missing, and each side of one is the side of just one other, but for those at the bottom and at the far end
    let sum = 0, wrong = 0, down = 0, twice = 0; const sides = new Set<number>(), n = at.count, far = Array.from({ length: n }, (_, i) => Math.max(Math.abs(x(i) - mid), Math.abs(z(i) - mid))), end = far.reduce((a, b) => Math.max(a, b));
    for (let i = 0; i < idx.count; i += 3) {
      const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)], area = ((x(b) - x(a)) * (z(c) - z(a)) - (x(c) - x(a)) * (z(b) - z(a))) / 2; if (Math.min(y(a), y(b), y(c)) < 0) down++; else { sum += area; if (!(area < 0)) wrong++; }
      for (const side of [a * n + b, b * n + c, c * n + a]) { if (sides.has(side)) twice++; sides.add(side); }
    }
    const rim = far.filter((_, i) => y(i) < 0); expect([size, rim.length, rim.every((d) => d < mid && d > mid - 2)]).toEqual([size, all.size, true]); // what hangs down from the edge comes before the walls of the map
    const loose = [...sides].map((s) => [Math.floor(s / n), s % n] as const).filter(([a, b]) => !sides.has(b * n + a)), low = loose.filter((s) => s.every((i) => y(i) < 0)).length, last = loose.filter((s) => s.every((i) => far[i] === end)).length;
    expect([size, wrong, twice, down, low, loose.length - low - last, sum / (world ** 2 - (2 * end) ** 2)]).toEqual([size, 0, 0, all.size * 2, all.size, 0, expect.closeTo(1, 6)]);
    // the height is that of the same corner
    const { terrain, beyond } = scene as unknown as { terrain: { group: Object3D }; beyond: { group: Object3D } }, [map, out] = [terrain.group.children[0]!.children[0]!, beyond.group.children[1]!].map(code) as [string, string];
    expect(how(out)).toBe(how(map)); expect(map).toContain("vec2 m = q.xz + aAt; vec3 s = shaped(m);"); expect(out).toContain("edge = shaped(clamp(position.xz, 0., WORLD)).y; vec3 transformed = vW = vec3(position.x, mix(edge, ");
    expect(/uShape, min\(ivec2\(m\/([\d.]+) \+ \.5\), ivec2\((\d+)\)\), 0\)/.exec(how(map))?.slice(1).map(Number)).toEqual([dot, world / dot - 1]);
  }
}, 60000);

test("while the land outside is there the dark walls of the map stand out of sight, but close every crack towards the sky together with a floor", () => {
  for (const [seed, size] of [[7, "normal"], [45, "normal"], [435, "normal"], [7, "large"]] as const) {
    const { scene, frame } = watched(size, seed), { world, grid } = SIZES[size], box = scene["terrain"].group.children as Mesh[], walls = box[2]!, floor = box[4], at = walls.geometry.getAttribute("position"), there = (free: number) => { frame(free); return [walls.visible, walls.position.y < 0, !!floor?.visible, scene["beyond"] && scene["beyond"].group.visible]; };
    /** how far the walls stand over the land as it is drawn at the edge, bent through four heights as in `Relief`: at most, and at least */
    const over = () => { const all: number[] = []; for (let w = 0; w < 4; w++) { const h = (i: number) => (i < grid ? at.getY((w * grid + Math.max(0, i)) * 6) : at.getY((w * grid + grid - 1) * 6 + 1)); for (let i = 0; i < grid; i++) for (let f = 0; f < 1; f += 1 / 8) { const [a, b, c, d] = [h(i - 1), h(i), h(i + 1), h(i + 2)] as const; all.push(walls.position.y + b + (c - b) * f - (b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a))))); } } return [Math.max(...all), Math.min(...all)]; };
    const usual = there(0), low = there(0.02), [most, least] = over(), lower = there(9), back = there(0), { geometry } = scene["beyond"]!.group.children[1] as Mesh; geometry.computeBoundingBox(); expect(walls.position.y).toBe(0);
    expect([size, seed, most! < -2, least! > geometry.boundingBox!.min.y + 2]).toEqual([size, seed, true, true]); // always under the land, and never under the rim that hangs down there
    expect([usual, low, lower, back]).toEqual([[true, false, false, null], [true, true, true, true], [true, true, true, true], [true, false, false, false]]);
    floor!.geometry.computeBoundingBox(); walls.geometry.computeBoundingBox(); const [f, w] = [floor!.geometry.boundingBox!, walls.geometry.boundingBox!];
    expect([f.min.x, f.min.z, f.max.x, f.max.z]).toEqual([0, 0, world, world].map((v) => expect.closeTo(v, 6))); expect([f.min.y >= w.min.y, f.max.y < Math.min(...scene["sim"].map.heights)]).toEqual([true, true]);
  }
}, 60000);

const step = (a: number, b: number, v: number) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); }, get = (code: string, line: RegExp) => line.exec(code)![1]!;
const HALF = { r: 0.5, g: 0.5, b: 0.5, a: 0.5 }, none = () => 0;
/**
 * What a part of a shader works out: an expression, with or without lines before it. A colour is a single number here, one of red, green and blue, and so is a place: the way along one side of the map. All noise is a half, unless it is known.
 * @param own functions of the shader itself that it uses. rgb: 0, 1 or 2
 */
function work(code: string, known: Record<string, unknown> = {}, own = "", rgb = 0): number {
  const all: Record<string, unknown> = {
    smoothstep: step, mix: (a: number, b: number, k: number) => a + (b - a) * k, clamp: (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), step: (a: number, v: number) => +(v >= a), exp2: (v: number) => 2 ** v, max: Math.max, min: Math.min, abs: Math.abs, sqrt: Math.sqrt,
    length: Math.abs, normalize: none, dot: none, vec2: (v: number) => v, mat2: none, wideUv: none, vec3: (...v: number[]) => v[v.length > 1 ? rgb : 0], texture2D: () => HALF, texture: () => HALF, textureLod: () => HALF, vW: {}, WORLD: 2048, c: 0, facing: 0, sunny: 0,
    ...Object.fromEntries((code.match(/\bu[A-Z]\w*/g) ?? []).map((name) => [name, name])), ...known,
  };
  const js = (s: string) => s.replace(/\/\/.*/g, "").replace(/\b(?:float|vec3) (\w+)\(([^)]*)\)\{/g, (_, name: string, given: string) => `function ${name}(${given.replace(/\w+ (?=\w)/g, "")}){`).replace(/\b(?:float|vec[234]) (?=\w+ = )/g, "let "), end = code.lastIndexOf(";") + 1;
  return new Function(...Object.keys(all), `${js(own)} { ${js(code.slice(0, end))} return (${code.slice(end)}); }`)(...Object.values(all)) as number;
}
/** a part of a shader, worked out for a place this far outside the map, where the noise is this strong */
const worth = (part: string, d: number, r = 0.5) => work(part, { d, g2: { r } });

test("a lake at the edge of the map goes on outside, as high, with no dry strip between, and looks the same until further out", () => {
  const { scene, frame } = watched(); frame(); const lakes = scene["terrain"].group.children[1] as Mesh, out = scene["beyond"]!.group.children[2] as Mesh, at = out.geometry.getAttribute("position"), mid = SIZES.normal.world / 2, [inside, outside] = [lakes, out].map((m) => m.material as ShaderMaterial) as [ShaderMaterial, ShaderMaterial];
  // how far it is from the middle of each side to the first of the water outside, and none lies over the lakes
  const least = (of: (x: number, z: number) => number) => Array.from({ length: at.count }, (_, i) => of(at.getX(i), at.getZ(i))).reduce((a, b) => Math.min(a, b));
  expect([[0, mid], [mid * 2, mid], [mid, 0], [mid, mid * 2]].map(([a, b]) => least((x, z) => Math.hypot(x - a!, z - b!)))).toEqual([0, 0, 0, 0]); expect(least((x, z) => Math.max(Math.abs(x - mid), Math.abs(z - mid)))).toBe(mid);
  expect([lakes.geometry.getAttribute("position").getY(0), get(outside.vertexShader, /vW = vec3\(position\.x, ([-.\d]+), position\.z\)/)]).toEqual([expect.closeTo(-0.6, 6), "-.6"]);
  const how = (m: ShaderMaterial) => m.fragmentShader.slice(m.fragmentShader.indexOf("vec4 lake("), m.fragmentShader.indexOf("return vec4(warFog(c, p) + glint")); expect(how(outside)).toBe(how(inside)); expect(how(outside).length).toBeGreaterThan(1000);
  expect(inside.fragmentShader).toContain("gl_FragColor = lake(vW, max(0., -.6 - texture2D(uHeight, heightUv(vW.xz)).r));"); expect([inside.transparent, outside.transparent]).toEqual([true, true]); // one sees the bed in the shallows
  const [, far, world] = /gl_FragColor = mix\(lake\(vW, deep\), [^;]*?, (smoothstep\([\d., ]*)length\(p - clamp\(p, 0\., ([\d.]+)\)\)\)\);/.exec(outside.fragmentShader)!; expect([Number(world), worth(`${far}d)`, 0), worth(`${far}d)`, 900)]).toEqual([mid * 2, 0, 1]);
}, 30000);

type Place = { h: number; up?: number; d?: number; noise?: number; near?: number; bare?: number; part?: object };
/** What there is this far outside, which is the same on both sides of the map. */
const both = (d: number, at: (xz: number) => number) => { const [a, b] = [at(-d), at(2048 + d)]; expect([d, a]).toEqual([d, b]); return a; };
/** The land and the trees of a match, worked out from their finished shaders. */
function painted(seed = 7) {
  const { scene, frame } = watched("normal", seed); frame(); const { terrain, beyond } = scene as unknown as { terrain: { group: Object3D; woods: { stands: { kind: string; all: { m: Matrix4 }[] }[] } }; beyond: { group: Object3D; grove: { squares: InstancedMesh[] } } };
  const code = (o: Object3D) => { const { vertexShader, fragmentShader } = ShaderLib.lambert, s = { uniforms: {}, vertexShader, fragmentShader }; ((o as Mesh).material as Material).onBeforeCompile(s as never, null as never); return s; };
  const own = (s: string) => (s.match(/\b(?:float|vec3) (?:rocky|snowy|sandy|soaked|timber)\([^)]*\)\{[^}]*\}/g) ?? []).join(" "), map = code(terrain.group.children[0]!.children[0]!).fragmentShader, out = code(beyond.group.children[1]!).fragmentShader, trees = code(beyond.grove.squares[0]!).vertexShader;
  /** The land outside. h: how high. up: how far it faces up. d: how far outside. near, bare, part: the colour, the rock and the rest at the edge of the map */
  const outside = (what: string, { h, up = 1, d = 0, noise = 0.5, near = 0.7, bare = 0, part }: Place, rgb = 0) => both(d, (xz) => work(`${get(out, /(vec2 p = vW\.xz; vec4 form[^]*?)diffuseColor\.rgb = c;/)} ${what}`, { vW: { y: h, xz }, normalize: () => ({ y: up }), texture2D: () => ({ r: noise, g: noise, b: noise, a: noise }), textureLod: (of: string, at: number) => ({ r: 0, g: 0, b: 0, a: 0, rgb: 0, ...(Math.abs(at - +(xz > 0)) > 0.03 ? {} : of === "uColor" ? { rgb: near, a: bare } : part) }) }, own(out), rgb));
  /** The land of the map, as it is painted from far up, before it turns into the strategic map, but with as much rock as from close up. */
  const inside = ({ h, up = 1, near = 0.7, bare = 0, part }: Place, rgb = 0) => work(`${get(map, /\} else \{\s*(c = mix\(mix[^}]*?;)\s*\}/)} ${get(map, /dark under it\n\s*([^\n]*;)/)} c`, { h, soft: 0, white: 0, g1: HALF, grass: { rgb: near, a: work("rocky(bare, up)", { bare, up }, own(map)) }, part: { r: 0, g: 0, b: 0, a: 0, ...part }, snow: work("snowy(h, up, .5, .5)", { h, up }, own(map)) }, own(map), rgb);
  /** Whether a tree stands there outside. */
  const stands = (h: number, d: number, steep = 0) => !both(d, (xz) => work(get(trees, /transformed = (land\.a [^?]*?) \? vec3\(0\., -9999\., 0\.\)/), { root: { xz }, land: { a: h }, dot: () => steep }, own(trees)));
  return { map, out, outside, inside, stands, woods: terrain.woods };
}

test("grass, earth, sand, rock and snow go on outside as they are at the edge of the map, and change little by little further out", () => {
  const { map, out, outside, inside } = painted(), rgb = [0, 1, 2];
  // the same question about the same place, once the names are filled in
  const [h, g1, g2, B] = [/float h = ([^,;]*),/, /vec4 g1 = ([^;]*?\)), g2/, /g2 = (texture2D\([^;]*?\)); float far/, /, B = (mat2\([^)]*\))/].map((l) => get(map, l)), asked = get(map, /float snow = (snowy\([^;]*?\)),/).replace("snowy(h,", `snowy(${h},`).replace("g1.r", `${g1}.r`).replace("g2.r", `${g2!.replace("B*", `${B}*`)}.r`);
  expect(out).toContain(`float white = ${asked}*`);
  const places: Record<string, Place> = { grass: { h: 30 }, earth: { h: 30, part: { r: 1 } }, "under trees": { h: 30, part: { a: 1 } }, sand: { h: 3, part: { b: 1 } }, "wet sand": { h: 0, part: { b: 1 } }, "the bed of a lake": { h: -8, part: { b: 1 } }, "a cliff": { h: 60, up: 0.5, bare: 1 }, "flat rock": { h: 60, bare: 1 }, snow: { h: 130 } };
  for (const [name, at] of Object.entries(places)) {
    expect([name, ...rgb.map((k) => outside("c", at, k) / inside(at, k)).map((v) => v > 0.8 && v < 1.2)]).toEqual([name, true, true, true]);
    let most = 0, was = outside("c", at); for (let d = 2; d < 900; d += 2) { const now = outside("c", { ...at, d }); most = Math.max(most, Math.abs(now - was)); was = now; } expect([name, most < 0.05]).toEqual([name, true]);
  }
  expect(rgb.map((k) => outside("c", { h: 30, part: { g: 1 } }, k))).toEqual(rgb.map((k) => expect.closeTo(work(get(map, /lay\(part\.g, [\d.]+, (vec3\([^)]*\)),/), {}, "", k), 6))); // scree, which the map leaves out from far up
  expect(rgb.map((k) => outside("c", { h: 1, d: 60 }, k) / inside({ h: 1, part: { b: 1 } }, k)).map((v) => v > 0.8 && v < 1.2)).toEqual([true, true, true]); // sand lies all along the water
  // far enough out it is all the same what the map ends with
  for (const noise of [0, 0.5, 1]) for (const h of [-8, 3, 30, 130]) expect([noise, h, outside("c", { h, noise, d: 900, near: 0.2 }), outside("white", { h, noise, d: 900 })]).toEqual([noise, h, outside("c", { h, noise, d: 900, near: 0.9, bare: 1, part: { r: 1, g: 1, b: 1, a: 1 } }), 0]);
}, 30000);

test("the trees outside stand as high up as those on the map, and never in its snow, in the water or on a cliff", () => {
  const { outside, stands, woods } = painted(435), top = Math.max(...woods.stands.filter((s) => ["spruce", "tall", "pine", "birch"].includes(s.kind)).flatMap((s) => s.all.map((t) => t.m.elements[13]!)));
  /** how high up the last ones stand, this far outside */
  const highest = (d: number) => { let [yes, no] = [10, 500]; for (let i = 0; i < 20; i++) { const h = (yes + no) / 2; if (stands(h, d)) yes = h; else no = h; } return yes; };
  expect([highest(3) > top, highest(3) < top + 4]).toEqual([true, true]);
  for (let d = 3; d < 1150; d += 7) expect([d, highest(d), outside("white", { h: highest(d), d, noise: 0.5 }) < 0.36]).toEqual([d, expect.any(Number), true]); // so little of it is not seen
  expect([600, 1100].map(highest)).toEqual([200, 200].map((v) => expect.closeTo(v, 1))); // where that snow has ended, up to that of the mountains
  expect([stands(3, 3), stands(5, 3), stands(5, 3, 0.5)]).toEqual([false, true, false]);
}, 30000);

test("no water asks for the mirror of the lakes while that is being painted", () => {
  const { scene, frame } = watched(), { gl } = scene, draw = gl.render.bind(gl), asked: boolean[] = []; gl.render = (s, by) => { if (by.parent && by.parent === scene["beyond"]?.["around"]) asked.push(!!shared.uAround.value || shared.uFree.value !== 0); draw(s, by); };
  frame(); scene["repaint"](); frame(); expect(asked).toEqual(Array<boolean>(12).fill(false)); // the second time there is one already
  expect([!!shared.uAround.value, shared.uFree.value]).toEqual([true, scene.cam.free]);
}, 30000);

test("the air takes away colour over long distances from a low angle, and not at all from the usual one", () => {
  const { scene, frame } = watched(), haze = () => { const { value } = scene["frame"]["toScreen"].uniforms.uHaze as { value: { toArray(): number[] } }; return value.toArray(); };
  frame(0); expect(haze()[0]).toBe(0);
  frame(); expect(haze().filter((v) => !(v > 0))).toEqual([]); // what is 0 there would be worked out for each dot, and never be seen
}, 30000);
