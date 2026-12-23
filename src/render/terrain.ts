import * as THREE from "three";
import { COLS, WORLD } from "../sim/defs.ts";
import { HGRID, heightAt, type GameMap } from "../sim/map.ts";
import { Rng } from "../sim/rng.ts";
import { Nav } from "../sim/nav.ts";
import { fill, pass } from "./frame.ts";
import { grain } from "./grain.ts";
import { Kit } from "./models.ts";
import { SKY } from "./sky.ts";
import { LAND, NOISE, Soil } from "./soil.ts";

/** Uniforms shared by everything that must agree on fog, time and zoom. */
export const shared = {
  uFog: { value: null as THREE.Texture | null },
  uStrat: { value: 0 },
  uTime: { value: 0 },
  uFogOn: { value: 1 },
  /** height of the ground, its colours and what grows there (see `Soil`), and what the fight has left on it */
  uHeight: { value: null as THREE.Texture | null },
  uColor: { value: null as THREE.Texture | null },
  uLand: { value: null as THREE.Texture | null },
  uMarks: { value: null as THREE.Texture | null },
  /** close-up surfaces that repeat, see `grain` */
  uSoil: { value: null as THREE.Texture | null },
  uRock: { value: null as THREE.Texture | null },
  uRipple: { value: null as THREE.Texture | null },
};

export const FOG = /* glsl */ `
uniform sampler2D uFog; uniform float uFogOn; uniform float uStrat; uniform float uTime;
vec3 warFog(vec3 c, vec2 xz){
  vec4 f = texture2D(uFog, xz / ${WORLD.toFixed(1)});
  float seen = mix(1., f.r, uFogOn), known = mix(1., f.g, uFogOn), radar = f.b * uFogOn;
  float g = dot(c, vec3(.3,.55,.15));
  vec3 dim = mix(vec3(g), c, .45) * vec3(.50,.55,.62);
  vec3 dark = mix(vec3(g), c, .25) * vec3(.31,.36,.43);
  vec3 o = mix(mix(dark, dim, known), c, seen);
  return o + (vec3(.0,.018,.022) * radar + vec3(.006,.007,.009)) * (1.-seen);
}`;

export class Terrain {
  readonly group = new THREE.Group();
  private fogData = new Uint8Array(COLS * COLS * 4);
  private fogGoal = new Uint8Array(COLS * COLS * 4);
  private fogTex: THREE.DataTexture;
  /** the fog with soft edges, which is the one that is looked up. Blurred once a frame, not in every dot of the picture. */
  private fogSoft = new THREE.WebGLRenderTarget(COLS * 2, COLS * 2, { depthBuffer: false });
  private fogStep: THREE.ShaderMaterial;
  private fogMoved = true;
  private soil: Soil;
  private painted = false;
  private decor: { mesh: THREE.InstancedMesh; at: { cell: number; m: THREE.Matrix4 }[] }[] = [];
  private navVersion = -1;
  /** what the trees and rocks on the graphics card were picked for */
  private shown = "";

  constructor(private map: GameMap) {
    this.fogTex = new THREE.DataTexture(this.fogData, COLS, COLS, THREE.RGBAFormat);
    this.fogTex.magFilter = this.fogTex.minFilter = THREE.LinearFilter;
    this.fogStep = pass({ uFog: { value: this.fogTex } }, /* glsl */ `varying vec2 vUv; uniform sampler2D uFog;
      void main(){ vec4 s = vec4(0.); float all = 0.; for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec2 o = vec2(i, j)*.62; float w = exp(-dot(o, o)*.9); s += texture2D(uFog, vUv + o/${COLS.toFixed(1)})*w; all += w; } gl_FragColor = s/all; }`);
    shared.uFog.value = this.fogSoft.texture;
    const h = new THREE.DataTexture(Uint16Array.from(map.heights, (v) => THREE.DataUtils.toHalfFloat(v)), HGRID + 1, HGRID + 1, THREE.RedFormat, THREE.HalfFloatType);
    h.magFilter = h.minFilter = THREE.LinearFilter;
    h.unpackAlignment = 2;
    h.needsUpdate = true;
    shared.uHeight.value = h;
    this.soil = new Soil(h, map.spots);
    shared.uColor.value = this.soil.color.texture; shared.uLand.value = this.soil.land.texture;
    shared.uSoil.value = grain().soil; shared.uRock.value = grain().rock; shared.uRipple.value = grain().ripple;
    this.group.add(this.ground(), this.water(), this.skirt());
    this.addDecor();
    this.addSpots();
  }

  private ground(): THREE.Mesh {
    const W = HGRID + 1, pos = new Float32Array(W * W * 3), step = WORLD / HGRID;
    for (let j = 0, k = 0; j < W; j++) for (let i = 0; i < W; i++) { pos[k++] = i * step; pos[k++] = this.map.heights[j * W + i]!; pos[k++] = j * step; }
    const idx = new Uint32Array(HGRID * HGRID * 6);
    for (let j = 0, k = 0; j < HGRID; j++) for (let i = 0; i < HGRID; i++) { const a = j * W + i, b = a + W; idx[k++] = a; idx[k++] = b; idx[k++] = a + 1; idx[k++] = a + 1; idx[k++] = b; idx[k++] = b + 1; }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial();
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, shared);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vN2;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = position; vN2 = normal;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vW; varying vec3 vN2; uniform sampler2D uMarks, uSoil, uRock; vec3 facing; float open, shine, shadow;${NOISE}${LAND}${FOG}`)
        .replace("#include <color_fragment>", /* glsl */ `
          vec3 n0 = normalize(vN2);
          vec2 p = vW.xz, uv = p/WORLD; const mat2 R = mat2(.80,.60,-.60,.80);
          float slope = 1. - n0.y, h = vW.y, px = length(fwidth(p));
          vec4 base = texture2D(uColor, uv), land = texture2D(uLand, uv);
          vec3 c = base.rgb*base.rgb; float rocky = base.a, green = land.r;
          open = land.a; shine = land.b; facing = n0;
          shadow = mix(1., .3 + .7*texture2D(uFog, uv).r, uFogOn); // weak where the player does not see now, or the land could not be read there
          if (uStrat < 1.) {
            // the surface close up: three sizes of the same picture, turned so that it never lines up with itself
            vec4 g1 = texture2D(uSoil, p/31.), g2 = texture2D(uSoil, R*p/113.), g3 = texture2D(uSoil, R*R*p/11.);
            rocky = smoothstep(.25, .75, rocky + (g1.r*.6 + g3.r*.4 - .5)*.7);
            vec2 tilt = (g1.gb - .5)*1.1 + (g2.gb - .5)*R*.8 + (g3.gb - .5)*(R*R)*.6;
            c *= 1. + (g1.r - .5)*.9 + (g2.a - .5)*.4 + (g2.r - .5)*.5 + (g3.r - .5)*.7;
            c = mix(c, c*vec3(1.12, .98, .82), smoothstep(.45, .7, g1.a)*.35*(1. - rocky));
            // cliffs, seen from the two sides
            vec4 rx = texture2D(uRock, vec2(p.y/70., h/46. + land.g*.07)), rz = texture2D(uRock, vec2(p.x/70. + .37, h/46. + land.g*.07));
            float side = abs(n0.x)/(abs(n0.x) + abs(n0.z) + 1e-4); side = smoothstep(.25, .75, side);
            vec4 rk = mix(rz, rx, side);
            c = mix(c, c*(.42 + rk.r*1.35)*(1. - rk.a*.55), rocky);
            facing.xz -= tilt*mix(1., .5, rocky);
            facing -= (vec3(0., rx.b - .5, rx.g - .5)*side + vec3(rz.g - .5, rz.b - .5, 0.)*(1. - side))*rocky*1.5;
            if (px < .32) { // pebbles
              vec2 pc = floor(p/1.35), pr = vec2(hash21(pc), hash21(pc + 17.3)), pd = fract(p/1.35) - .3 - pr*.4;
              float peb = step(.86, hash21(pc + 5.1) + rocky*.1 - green*.08)*(1. - smoothstep(.07 + pr.x*.10, .10 + pr.x*.13, length(pd*vec2(1., .75 + pr.y*.6))))*(1.-smoothstep(.05, .32, px))*step(1., h);
              c = mix(c, vec3(.20,.19,.18)*(.6 + pr.y*.8), peb*.85); facing.xz += pd*peb*4.5;
            }
            // tracks and burnt ground
            vec2 mark = texture2D(uMarks, uv).rg;
            float track = smoothstep(.14, .5, mark.r + (g3.r - .5)*.3*mark.r);
            c = mix(c, c*vec3(.56,.50,.45), track*.9*(1. - rocky*.7));
            c = mix(c, vec3(.014,.013,.012)*(.6 + g1.r + g3.r), clamp(mark.g*1.25 + (g1.r-.5)*mark.g*1.3, 0., .93));
            facing = normalize(mix(facing, n0, uStrat));
          }
          if (uStrat > 0.) {
            // strategic map: flatter colours, contour lines, sector grid
            float cl = abs(fract(h/11.-.5)-.5) / max(fwidth(h/11.), 1e-4), dry = step(0., h);
            vec3 chart = mix(vec3(.080,.105,.075), vec3(.205,.196,.150), smoothstep(0., 90., h));
            chart = mix(chart, vec3(.108,.104,.103), smoothstep(.06,.2,slope)*.8);
            chart = mix(vec3(.030,.062,.080), chart, dry);
            chart *= mix(1., .72, (1.-smoothstep(.0,1.3,cl))*dry);
            c = mix(c, chart, uStrat*.8);
            vec2 gw = abs(fract(p/128.-.5)-.5) / max(vec2(1e-4), fwidth(p/128.));
            c += vec3(.10,.13,.14) * (1.-min(1., min(gw.x,gw.y))) * uStrat * .32;
          }
          diffuseColor.rgb = c;`)
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix*vec4(facing, 0.)).xyz);")
        .replace("#include <lights_fragment_begin>", THREE.ShaderChunk.lights_fragment_begin.replace("directionalLightShadow.shadowIntensity", "directionalLightShadow.shadowIntensity*shadow"))
        // less light from the sky in a gorge, and wet sand shines
        .replace("#include <aomap_fragment>", "reflectedLight.indirectDiffuse *= open; reflectedLight.directDiffuse += directLight.color*pow(max(0., dot(normal, normalize(directLight.direction + geometryViewDir))), 50.)*shine*.06*(1. - uStrat);")
        .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = 0.5; // after all that stands on it, which hides a good part of it
    return mesh;
  }

  private water(): THREE.Mesh {
    const g = new THREE.PlaneGeometry(WORLD, WORLD).rotateX(-Math.PI / 2).translate(WORLD / 2, -0.6, WORLD / 2);
    const m = new THREE.ShaderMaterial({
      uniforms: shared, transparent: true, // it hides the bed also from what asks how far away things are
      vertexShader: "varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }",
      fragmentShader: /* glsl */ `varying vec3 vW; uniform sampler2D uRipple; ${LAND}${SKY}${FOG}
        void main(){
          vec2 p = vW.xz; float t = uTime, px = length(fwidth(p)); const mat2 R = mat2(.80,.60,-.60,.80);
          float deep = max(0., -.6 - texture2D(uHeight, heightUv(p)).r);
          // three sizes of waves, each on its way somewhere else
          vec4 w1 = texture2D(uRipple, p/83. + t*vec2(.012,.008)), w2 = texture2D(uRipple, R*p/37. + t*vec2(-.022,.014)), w3 = texture2D(uRipple, R*R*p/15. + t*vec2(.035,-.042));
          float gust = texture2D(uRipple, R*p/410. + t*vec2(.004,.003)).r, far = smoothstep(.09, .42, px); // smooth here and rough there, and from afar they even out
          vec2 tilt = ((w1.gb - .5)*.9 + (w2.gb - .5)*R*.8 + (w3.gb - .5)*(R*R)*.6)*mix(.35, 1., smoothstep(0., 5., deep))*(.45 + gust*1.1)*(1. - .78*far);
          vec3 v = normalize(cameraPosition - vW), n = normalize(vec3(-tilt.x*.5, 1., -tilt.y*.5));
          float low = 1. - max(0., dot(n, v)), mirror = .05 + .75*low*low*low;
          vec3 body = mix(vec3(.060,.150,.140), vec3(.010,.042,.058), 1. - exp(-deep*.30))*(.8 + .55*w1.r);
          vec3 c = mix(body, skyLight(reflect(-v, n)), mirror);
          // the sun breaks into sparks on the steepest of the waves
          vec3 s = normalize(vec3(-tilt.x*1.5, 1., -tilt.y*1.5)); float hit = max(0., dot(s, normalize(v + SUN)));
          vec3 glint = vec3(1., .86, .66)*(pow(hit, 340.)*3.6*(1. - .9*far) + pow(hit, 60.)*.035)*(1. - uStrat)*mix(1., texture2D(uFog, p/WORLD).r, uFogOn);
          c = mix(c, vec3(.022,.062,.084)*(.85 + .3*w1.r), uStrat*.85);
          // the shore: clear shallows, and foam that comes and goes
          float wave = sin(deep*1.7 - t*1.1 + texture2D(uRipple, p/160.).r*14.), lace = texture2D(uRipple, p/9. - t*.02).r*.5 + w2.r*.5;
          float foam = smoothstep(.34, .85, lace*.45 + (1. - smoothstep(.0, 2.6, deep))*(.36 + .20*wave))*(1. - smoothstep(1., 3.2, deep))*(1. - smoothstep(1.5, 5., px));
          c = mix(c, vec3(.62,.68,.68), foam*.75*(1.-uStrat)*mix(1., .45, smoothstep(.1, .5, px)));
          gl_FragColor = vec4(warFog(c, p) + glint, mix(mix(.30, 1., 1. - exp(-deep*.55)), .86, uStrat) + foam*.2);
        }`,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 1;
    return mesh;
  }

  /** Vertical walls down from the rim, so the map reads as a slab on a table when zoomed out. */
  private skirt(): THREE.Mesh {
    const pos: number[] = [], step = WORLD / HGRID, m = this.map;
    const wall = (f: (t: number) => [number, number]) => {
      for (let i = 0; i < HGRID; i++) {
        const [ax, az] = f(i * step), [bx, bz] = f((i + 1) * step), ha = heightAt(m, ax, az), hb = heightAt(m, bx, bz);
        pos.push(ax, ha, az, bx, hb, bz, ax, -90, az, bx, hb, bz, bx, -90, bz, ax, -90, az);
      }
    };
    wall((t) => [t, 0]); wall((t) => [t, WORLD]); wall((t) => [0, t]); wall((t) => [WORLD, t]);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x1c2124, side: THREE.DoubleSide }));
  }

  private addDecor(): void {
    const rng = new Rng(this.map.seed + 99), m = this.map;
    const pine = new Kit().cyl(0.7, 1, 4, 5, 0, 2, 0, "#3a2c20");
    for (let i = 0; i < 6; i++) pine.cyl(i < 5 ? 1.1 - i * 0.16 : 0, 5.2 - i * 0.82, 4.4 - i * 0.2, 7, 0, 4.6 + i * 2.55, 0, ["#22391f", "#274225", "#2d4b2b", "#345531", "#3f6039", "#587a50"][i]!, { ry: i * 0.8, rx: (i % 2 - 0.5) * 0.09, rz: (i % 3 - 1) * 0.07 });
    const rock = boulder();
    const place = (geo: THREE.BufferGeometry, want: number, ok: (x: number, z: number, h: number) => boolean, size: [number, number]) => {
      const at: { cell: number; m: THREE.Matrix4 }[] = [], o = new THREE.Object3D();
      for (let t = 0; t < want * 14 && at.length < want; t++) {
        const x = rng.range(20, WORLD - 20), z = rng.range(20, WORLD - 20), h = heightAt(m, x, z);
        if (h < 4 || !ok(x, z, h)) continue;
        if (m.spots.some((s) => Math.hypot(s.x - x, s.z - z) < 34) || m.starts.some((s) => Math.hypot(s.x - x, s.z - z) < 150)) continue;
        o.position.set(x, h - 0.6, z); o.rotation.y = rng.range(0, 6.3); o.scale.setScalar(rng.range(...size)); o.updateMatrix();
        at.push({ cell: Nav.cell(x, z), m: o.matrix.clone() });
      }
      const mesh = new THREE.InstancedMesh(geo, decorMaterial(new THREE.MeshLambertMaterial({ vertexColors: true }), true), at.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
      this.group.add(mesh);
      this.decor.push({ mesh, at });
    };
    const wood = (x: number, z: number) => Math.sin(x * 0.011 + m.seed) + Math.sin(z * 0.013 - m.seed * 2) + Math.sin((x + z) * 0.007) > 0.75;
    place(pine.geo(), 1300, (x, z, h) => h < 62 && wood(x, z), [0.7, 1.35]);
    place(rock, 260, () => true, [0.35, 1.1]);
  }

  private addSpots(): void {
    const k = new Kit();
    for (let i = 0; i < 6; i++) { const a = i * 1.047; k.box(4.2, 5 + (i % 3) * 2, 4.2, Math.cos(a) * 9, 1.6, Math.sin(a) * 9, i % 2 ? "#c9b27a" : "#a9bcc4", { ry: a, rz: 0.35, taper: 0.35 }); }
    k.cyl(12.5, 14.5, 1.4, 10, 0, 0.5, 0, "#57504a");
    const mesh = new THREE.InstancedMesh(k.geo(), decorMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.65 })), this.map.spots.length), o = new THREE.Object3D();
    this.map.spots.forEach((s, i) => { o.position.set(s.x, heightAt(this.map, s.x, s.z), s.z); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  setFog(src: { visible: Uint8Array; explored: Uint8Array; radar: Uint8Array } | null): void {
    shared.uFogOn.value = src ? 1 : 0;
    if (!src) return;
    const g = this.fogGoal;
    for (let i = 0; i < src.visible.length; i++) { g[i * 4] = src.visible[i]! * 255; g[i * 4 + 1] = src.explored[i]! * 255; g[i * 4 + 2] = src.radar[i]! * 255; }
  }

  /** @param view the part of the land that is on the screen. What stands outside it is left out. */
  update(dt: number, nav: Nav, detail: boolean, view: { x0: number; x1: number; z0: number; z1: number }): void {
    const k = Math.min(1, dt * 7), a = this.fogData, b = this.fogGoal;
    for (let i = 0; i < a.length; i++) { const d = b[i]! - a[i]!; if (d) { a[i] = a[i]! + (Math.abs(d) < 5 ? d : Math.trunc(d * k) || Math.sign(d)); this.fogMoved = true; } }
    for (const d of this.decor) d.mesh.visible = detail;
    // so far outside that no shadow falls into the picture from there, and in steps, so that it is not done in every frame
    const [x0, x1, z0, z1] = [view.x0 - 90, view.x1 + 90, view.z0 - 90, view.z1 + 90].map((v, i) => (i % 2 ? Math.ceil(v / 40) : Math.floor(v / 40)) * 40) as [number, number, number, number], now = `${nav.version} ${x0} ${x1} ${z0} ${z1}`;
    if (nav.version !== this.navVersion) { this.navVersion = nav.version; for (const d of this.decor) d.at = d.at.filter((o) => !nav.occupied[o.cell]); } // cleared for good where something was built
    if (!detail || now === this.shown) return;
    this.shown = now;
    for (const d of this.decor) {
      const to = d.mesh.instanceMatrix, list = to.array;
      let n = 0;
      for (const { m } of d.at) { const x = m.elements[12]!, z = m.elements[14]!; if (x > x0 && x < x1 && z > z0 && z < z1) list.set(m.elements, n++ * 16); }
      d.mesh.count = n;
      to.clearUpdateRanges(); to.addUpdateRange(0, n * 16); to.needsUpdate = true;
    }
  }

  /** What has to be painted before the land can be drawn. */
  paint(gl: THREE.WebGLRenderer): void {
    if (!this.painted) { this.painted = true; this.soil.paint(gl); }
    if (!this.fogMoved) return;
    this.fogMoved = false;
    this.fogTex.needsUpdate = true;
    fill(gl, this.fogStep, this.fogSoft);
    gl.setRenderTarget(null);
  }
  /** The graphics card has lost the pictures. */
  lost(): void { this.painted = false; this.fogMoved = true; }
  dispose(): void { this.soil.dispose(); this.fogSoft.dispose(); }
}

/** A lump of rock: a ball with its corners pushed in and out. */
function boulder(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.getAttribute("position"), v = new THREE.Vector3(), col: number[] = [];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 5.2 * (0.86 + 0.2 * Math.sin(v.x * 4.1 + v.z * 2.3) + 0.16 * Math.sin(v.y * 5.3 - v.x * 3.1 + 1) + 0.12 * Math.sin(v.z * 7.7 + v.y * 2.9));
    p.setXYZ(i, v.x * k * 1.25, v.y * k * 0.8 + 1.6, v.z * k);
  }
  g.computeVertexNormals();
  for (let i = 0; i < p.count; i++) { const c = 0.082 + 0.03 * Math.sin(Math.floor(i / 3) * 2.7); col.push(c * 1.04, c, c * 0.94); }
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** @param grown each one has its own shade of colour, as things have that grow and weather */
function decorMaterial(m: THREE.Material, grown = false): THREE.Material {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nvarying vec3 vW; varying vec2 vOwn;${NOISE}`).replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (instanceMatrix * vec4(position,1.)).xyz; vOwn = vec2(hash21(instanceMatrix[3].xz*.37), hash21(instanceMatrix[3].zx*.53));");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vW; varying vec2 vOwn; uniform sampler2D uSoil;${FOG}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n{ float g = texture2D(uSoil, vW.xz/17. + vW.y/9.).r; diffuseColor.rgb *= .45 + g*1.15; ${grown ? "diffuseColor.rgb *= (.84 + .62*vOwn.x)*mix(vec3(.90, 1.02, 1.04), vec3(1.26, 1.05, .74), vOwn.y*vOwn.y);" : ""} }`)
      .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
  };
  m.customProgramCacheKey = () => `decor ${grown}`;
  return m;
}
