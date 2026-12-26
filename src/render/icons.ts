import * as THREE from "three";
import { DEFS, DEF_IDS, type DefId } from "../sim/defs.ts";

export const ICON_BLIP = DEF_IDS.length, ICON_SPOT = DEF_IDS.length + 1, ICON_WRECK = DEF_IDS.length + 2;
/** The sheet of symbols grows a row at a time, so that there is always a place for the last one. */
const COLS = 8, ROWS = Math.ceil((ICON_WRECK + 1) / COLS), PX = 64;
export const iconIndex = (id: DefId) => DEF_IDS.indexOf(id);

type Ctx = CanvasRenderingContext2D;
const poly = (c: Ctx, pts: number[][]) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x!, y!) : c.moveTo(x!, y!))); c.closePath(); };
const frame = (c: Ctx) => { c.lineWidth = 9; c.strokeStyle = "#000"; c.stroke(); c.fillStyle = "#fff"; c.fill(); };
const diamond = (c: Ctx, r = 23) => { poly(c, [[0, -r], [r, 0], [0, r], [-r, 0]]); frame(c); };
const square = (c: Ctx, r = 18) => { poly(c, [[-r, -r], [r, -r], [r, r], [-r, r]]); frame(c); };
const tri = (c: Ctx) => { poly(c, [[0, -24], [24, 18], [-24, 18]]); frame(c); };
const hex = (c: Ctx, r = 25) => { poly(c, Array.from({ length: 6 }, (_, i) => [Math.sin(i * 1.0472) * r, -Math.cos(i * 1.0472) * r])); frame(c); };
const ink = (c: Ctx, w = 5) => { c.strokeStyle = "#000"; c.fillStyle = "#000"; c.lineWidth = w; c.lineCap = "butt"; };
const line = (c: Ctx, ...p: number[]) => { c.beginPath(); c.moveTo(p[0]!, p[1]!); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i]!, p[i + 1]!); c.stroke(); };
const dot = (c: Ctx, x: number, y: number, r: number) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };

/** Strategic symbols: diamond = ground, triangle = air, square = building; the mark inside says which. */
const draw: Record<DefId, (c: Ctx) => void> = {
  commander: (c) => { hex(c, 27); ink(c); poly(c, [[0, -17], [5, -5], [17, -5], [7, 3], [11, 15], [0, 8], [-11, 15], [-7, 3], [-17, -5], [-5, -5]]); c.fill(); },
  engineer: (c) => { diamond(c); ink(c, 6); line(c, -10, 0, 10, 0); line(c, 0, -10, 0, 10); },
  scout: (c) => { diamond(c, 17); ink(c); dot(c, 0, 0, 5); },
  raider: (c) => { diamond(c); ink(c, 5); line(c, -10, 5, 0, -6, 10, 5); },
  tank: (c) => { diamond(c, 26); ink(c, 5); line(c, -12, 0, 0, -11, 12, 0); line(c, -12, 10, 0, -1, 12, 10); },
  artillery: (c) => { diamond(c); ink(c, 5); dot(c, 0, 5, 5); line(c, 0, 5, 0, -13); },
  flak: (c) => { diamond(c); ink(c, 5); line(c, 0, 11, 0, -10); line(c, -7, -2, 0, -10, 7, -2); },
  heavy_tank: (c) => { diamond(c, 26); ink(c, 6); line(c, -13, 0, 0, -12, 13, 0); poly(c, [[0, -2], [13, 9], [0, 19], [-13, 9]]); c.fill(); },
  sniper: (c) => { diamond(c); ink(c, 4); c.beginPath(); c.arc(0, 0, 7, 0, 7); c.stroke(); line(c, 0, -15, 0, 15); line(c, -15, 0, 15, 0); },
  engineer_2: (c) => { diamond(c, 26); ink(c, 9); line(c, -14, 0, 14, 0); line(c, 0, -14, 0, 14); },
  heavy_flak: (c) => { diamond(c, 26); ink(c, 5); for (const x of [-8, 8]) { line(c, x, 11, x, -7); line(c, x - 6, 0, x, -8, x + 6, 0); } },
  jotun: (c) => { hex(c, 29); ink(c, 6); line(c, -13, -11, -5, 2, -13, 14); line(c, 13, -11, 5, 2, 13, 14); line(c, 0, -15, 0, 15); },
  // the head of a wolf
  fenrir: (c) => { hex(c, 29); ink(c); poly(c, [[-14, -17], [-5, -9], [5, -9], [14, -17], [15, 0], [5, 9], [3, 18], [-3, 18], [-5, 9], [-15, 0]]); c.fill(); c.fillStyle = "#fff"; for (const s of [-1, 1]) { poly(c, [[s * 4, 2], [s * 10, -4], [s * 9, 1]]); c.fill(); } },
  fighter: (c) => { tri(c); ink(c, 5); line(c, 0, -8, 0, 12); },
  bomber: (c) => { tri(c); ink(c); dot(c, 0, 5, 7); },
  heavy_fighter: (c) => { tri(c); ink(c, 6); line(c, 0, -10, 0, 15); line(c, -11, 8, 0, -3, 11, 8); },
  heavy_bomber: (c) => { tri(c); ink(c); dot(c, 0, -4, 5.5); dot(c, -9, 10, 5.5); dot(c, 9, 10, 5.5); },
  mex: (c) => { square(c, 15); ink(c); poly(c, [[0, -9], [9, 7], [-9, 7]]); c.fill(); },
  mex_2: (c) => draw.mex(c),
  solar: (c) => { square(c, 15); ink(c, 4); line(c, 3, -11, -5, 1, 5, 0, -3, 11); },
  fusion: (c) => { square(c, 21); ink(c, 6); line(c, 5, -16, -7, 1, 7, 0, -5, 16); },
  fabricator: (c) => { square(c, 15); ink(c, 4); c.strokeRect(-7, -7, 14, 14); },
  silo: (c) => { square(c, 16); ink(c, 5); line(c, -10, -5, 10, -5); line(c, -10, 5, 10, 5); },
  radar: (c) => { square(c, 15); ink(c, 4); c.beginPath(); c.arc(0, 7, 12, 3.9, 5.5); c.stroke(); dot(c, 0, 6, 4); },
  land_factory: (c) => { square(c, 23); ink(c, 6); poly(c, [[0, -13], [13, 0], [0, 13], [-13, 0]]); c.fill(); },
  land_factory_2: (c) => draw.land_factory(c),
  air_factory: (c) => { square(c, 23); ink(c); poly(c, [[0, -14], [14, 11], [-14, 11]]); c.fill(); },
  air_factory_2: (c) => draw.air_factory(c),
  forge: (c) => { square(c, 27); ink(c, 6); poly(c, Array.from({ length: 6 }, (_, i) => [Math.sin(i * 1.0472) * 16, -Math.cos(i * 1.0472) * 16])); c.fill(); },
  laser_tower: (c) => { square(c, 15); ink(c, 5); line(c, 0, -11, 0, 11); },
  aa_tower: (c) => { square(c, 15); ink(c, 5); line(c, 0, 10, 0, -7); line(c, -7, -1, 0, -8, 7, -1); },
  bastion: (c) => { square(c, 20); ink(c, 6); line(c, -6, -14, -6, 14); line(c, 6, -14, 6, 14); },
};

export function drawIcon(c: Ctx, id: DefId): void {
  if (DEFS[id].level !== 2) return draw[id](c);
  // level 2: the symbol a little smaller, over two bars
  c.save(); c.translate(0, -6); c.scale(0.8, 0.8); draw[id](c); c.restore();
  for (const x of [-10, 10]) { poly(c, [[x - 7, 20], [x + 7, 20], [x + 7, 27], [x - 7, 27]]); c.lineWidth = 7; c.strokeStyle = "#000"; c.stroke(); c.fillStyle = "#fff"; c.fill(); }
}

/** The same symbol as a data URL, for the build menu. */
const urls = new Map<string, string>();
export function iconUrl(id: DefId, color: string): string {
  const key = id + color;
  let u = urls.get(key);
  if (!u) {
    const layer = () => { const cv = document.createElement("canvas"); cv.width = cv.height = PX; return { cv, c: cv.getContext("2d")! }; };
    const mark = layer(), out = layer();
    mark.c.translate(PX / 2, PX / 2);
    drawIcon(mark.c, id);
    out.c.drawImage(mark.cv, 0, 0);
    out.c.globalCompositeOperation = "multiply"; // white becomes the team colour, black stays
    out.c.fillStyle = color;
    out.c.fillRect(0, 0, PX, PX);
    out.c.globalCompositeOperation = "destination-in";
    out.c.drawImage(mark.cv, 0, 0);
    urls.set(key, (u = out.cv.toDataURL()));
  }
  return u;
}

function atlas(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = COLS * PX; cv.height = ROWS * PX;
  const c = cv.getContext("2d")!;
  const cell = (i: number, f: (c: Ctx) => void) => { c.save(); c.translate(((i % COLS) + 0.5) * PX, (Math.floor(i / COLS) + 0.5) * PX); f(c); c.restore(); };
  DEF_IDS.forEach((id, i) => cell(i, (c) => drawIcon(c, id)));
  cell(ICON_BLIP, (k) => { k.beginPath(); k.arc(0, 0, 11, 0, 7); frame(k); });
  cell(ICON_SPOT, (k) => { k.lineWidth = 12; k.strokeStyle = "#000"; k.beginPath(); k.arc(0, 0, 15, 0, 7); k.stroke(); k.lineWidth = 6; k.strokeStyle = "#fff"; k.stroke(); });
  cell(ICON_WRECK, (k) => { k.lineWidth = 11; k.strokeStyle = "#000"; line(k, -10, -10, 10, 10); line(k, 10, -10, -10, 10); k.lineWidth = 5; k.strokeStyle = "#fff"; line(k, -10, -10, 10, 10); line(k, 10, -10, -10, 10); });
  const t = new THREE.CanvasTexture(cv);
  t.flipY = false;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

const PER = 11;
/** Instanced screen-space sprites. `icons` uses the atlas, `bars` draws health bars. */
export class Sprites {
  readonly mesh: THREE.Mesh;
  private g = new THREE.InstancedBufferGeometry();
  private buf: THREE.InstancedInterleavedBuffer;
  private n = 0;
  readonly uView = { value: new THREE.Vector2(1, 1) };

  constructor(kind: "icons" | "bars", private max: number) {
    this.g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.g.setIndex([0, 1, 2, 0, 2, 3]);
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(max * PER), PER);
    this.buf.setUsage(THREE.DynamicDrawUsage);
    this.g.setAttribute("aPos", new THREE.InterleavedBufferAttribute(this.buf, 3, 0));
    this.g.setAttribute("aCol", new THREE.InterleavedBufferAttribute(this.buf, 3, 3));
    this.g.setAttribute("aDat", new THREE.InterleavedBufferAttribute(this.buf, 4, 6));
    this.g.setAttribute("aSel", new THREE.InterleavedBufferAttribute(this.buf, 1, 10));
    const icons = kind === "icons";
    const m = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false,
      uniforms: { uView: this.uView, uMap: { value: icons ? atlas() : null } },
      vertexShader: /* glsl */ `attribute vec3 aPos, aCol; attribute vec4 aDat; attribute float aSel; uniform vec2 uView; varying vec2 vUv; varying vec3 vCol; varying vec4 vDat; varying float vSel;
        void main(){ vUv = position.xy; vCol = aCol; vDat = aDat; vSel = aSel; gl_Position = projectionMatrix*viewMatrix*vec4(aPos,1.);
          vec2 px = ${icons ? "position.xy*aDat.y" : "vec2(position.x*aDat.y, position.y*2.6 + aDat.z)"};
          gl_Position.xy += px*2./uView*gl_Position.w; }`,
      fragmentShader: icons
        ? /* glsl */ `uniform sampler2D uMap; varying vec2 vUv; varying vec3 vCol; varying vec4 vDat; varying float vSel;
          void main(){ vec2 c = vec2(mod(vDat.x, ${COLS}.), floor(vDat.x/${COLS}.)); vec2 uv = (c + vec2(vUv.x, -vUv.y)*.5+.5) / vec2(${COLS}.,${ROWS}.);
            vec4 t = texture2D(uMap, uv); if (t.a < .02) discard;
            float inside = t.r / max(t.a, .01); vec3 edge = mix(vec3(.02,.03,.035), vec3(1.), vSel);
            gl_FragColor = vec4(mix(edge, vCol, inside), t.a*vDat.z);
            #include <colorspace_fragment>
          }`
        : /* glsl */ `varying vec2 vUv; varying vec3 vCol; varying vec4 vDat;
          void main(){ float x = vUv.x*.5+.5; bool rim = abs(vUv.y) > .6 || abs(vUv.x) > 1.-1.2/vDat.y;
            gl_FragColor = rim ? vec4(0.,0.,0.,.75) : x < vDat.x ? vec4(vCol, 1.) : vec4(.03,.04,.05,.75);
            #include <colorspace_fragment>
          }`,
    });
    this.mesh = new THREE.Mesh(this.g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = icons ? 10 : 9;
  }
  begin(): void { this.n = 0; }
  put(x: number, y: number, z: number, c: THREE.Color, d0: number, d1: number, d2: number, sel = 0): void {
    if (this.n >= this.max) return;
    const a = this.buf.array as Float32Array, o = this.n++ * PER;
    a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = c.r; a[o + 4] = c.g; a[o + 5] = c.b; a[o + 6] = d0; a[o + 7] = d1; a[o + 8] = d2; a[o + 9] = 0; a[o + 10] = sel;
  }
  end(): void { this.g.instanceCount = this.n; this.buf.needsUpdate = true; }
}

export const iconSize = (id: DefId): number => {
  const d = DEFS[id];
  if (id === "commander") return 17;
  if (d.level === 3 && d.cls !== "building") return 19;
  return (d.cls === "building" ? (d.size >= 5 ? 15 : d.size === 3 ? 11 : 9.5) : 11) * (d.level === 2 ? 1.25 : 1); // room for the bars
};
