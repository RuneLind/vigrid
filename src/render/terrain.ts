import * as THREE from "three";
import { COLS, WORLD } from "../sim/defs.ts";
import { HGRID, heightAt, type GameMap } from "../sim/map.ts";
import { Rng } from "../sim/rng.ts";
import { Nav } from "../sim/nav.ts";
import { Kit } from "./models.ts";

/** Uniforms shared by everything that must agree on fog, time and zoom. */
export const shared = {
  uFog: { value: null as THREE.Texture | null },
  uStrat: { value: 0 },
  uTime: { value: 0 },
  uFogOn: { value: 1 },
};

const NOISE = /* glsl */ `
float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }`;

const FOG = /* glsl */ `
uniform sampler2D uFog; uniform float uFogOn; uniform float uStrat; uniform float uTime;
vec3 warFog(vec3 c, vec2 xz){
  vec2 uv = xz / ${WORLD.toFixed(1)}; float e = 1.1 / ${COLS.toFixed(1)};
  vec4 f = texture2D(uFog, uv)*.2 + (texture2D(uFog, uv+vec2(e,0.)) + texture2D(uFog, uv-vec2(e,0.)) + texture2D(uFog, uv+vec2(0.,e)) + texture2D(uFog, uv-vec2(0.,e)))*.12
    + (texture2D(uFog, uv+vec2(e)*.8) + texture2D(uFog, uv-vec2(e)*.8) + texture2D(uFog, uv+vec2(e,-e)*.8) + texture2D(uFog, uv+vec2(-e,e)*.8))*.08;
  float seen = mix(1., f.r, uFogOn), known = mix(1., f.g, uFogOn), radar = f.b * uFogOn;
  float g = dot(c, vec3(.3,.55,.15));
  vec3 dim = mix(vec3(g), c, .45) * vec3(.50,.55,.62);
  vec3 dark = mix(vec3(g), c, .25) * vec3(.31,.36,.43);
  vec3 o = mix(mix(dark, dim, known), c, seen);
  return o + vec3(.0,.018,.022) * radar * (1.-seen);
}`;

export class Terrain {
  readonly group = new THREE.Group();
  private fogData = new Uint8Array(COLS * COLS * 4);
  private fogGoal = new Uint8Array(COLS * COLS * 4);
  private fogTex: THREE.DataTexture;
  private decor: { mesh: THREE.InstancedMesh; cells: Int32Array; mats: THREE.Matrix4[] }[] = [];
  private navVersion = -1;

  constructor(private map: GameMap) {
    this.fogTex = new THREE.DataTexture(this.fogData, COLS, COLS, THREE.RGBAFormat);
    this.fogTex.magFilter = this.fogTex.minFilter = THREE.LinearFilter;
    shared.uFog.value = this.fogTex;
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
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, shared);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vN2;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = position; vN2 = normal;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vW; varying vec3 vN2;${NOISE}${FOG}`)
        .replace("#include <color_fragment>", /* glsl */ `
          vec3 n0 = normalize(vN2);
          float slope = 1. - n0.y, h = vW.y;
          float n1 = vnoise(vW.xz*.013), n2 = vnoise(vW.xz*.06+7.), n3 = vnoise(vW.xz*.31), n4 = vnoise(vW.xz*1.3);
          float grain = (n3-.5)*.30 + (n4-.5)*.22;
          vec3 moss = mix(vec3(.085,.125,.058), vec3(.150,.170,.082), n1);
          vec3 heath = mix(vec3(.190,.168,.100), vec3(.118,.125,.076), smoothstep(.25,.75,n1*.6+n2*.4));
          vec3 rock = mix(vec3(.105,.102,.104), vec3(.185,.176,.170), n2);
          vec3 snow = vec3(.56,.61,.66);
          vec3 sand = vec3(.200,.182,.135);
          float up = h + (n2-.5)*16. + (n1-.5)*14.;
          vec3 c = mix(moss, heath, smoothstep(16., 46., up));
          c = mix(c, sand, 1.-smoothstep(1.5, 6., h + (n3-.5)*3.));
          c = mix(c, snow, smoothstep(88., 108., up) * (1.-smoothstep(.12,.34,slope)));
          c = mix(c, rock, smoothstep(.055,.17, slope + (n3-.5)*.05));
          c *= 1. + grain;
          c = mix(c, vec3(.03,.075,.085), smoothstep(0., -14., h));
          // strategic map: flatter colours, contour lines, sector grid
          float cl = abs(fract(h/11.-.5)-.5) / max(fwidth(h/11.), 1e-4);
          float land = step(0., h);
          vec3 chart = mix(vec3(.080,.105,.075), vec3(.205,.196,.150), smoothstep(0., 90., h));
          chart = mix(chart, rock*.75, smoothstep(.06,.2,slope)*.8);
          chart = mix(vec3(.030,.062,.080), chart, land);
          chart *= mix(1., .72, (1.-smoothstep(.0,1.3,cl))*land);
          c = mix(c, chart, uStrat*.8);
          vec2 gw = abs(fract(vW.xz/128.-.5)-.5) / fwidth(vW.xz/128.);
          c += vec3(.10,.13,.14) * (1.-min(1., min(gw.x,gw.y))) * uStrat * .32;
          diffuseColor.rgb = c;`)
        .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  private water(): THREE.Mesh {
    const g = new THREE.PlaneGeometry(WORLD, WORLD).rotateX(-Math.PI / 2).translate(WORLD / 2, -0.6, WORLD / 2);
    const m = new THREE.ShaderMaterial({
      uniforms: shared, transparent: true, depthWrite: false,
      vertexShader: "varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }",
      fragmentShader: /* glsl */ `varying vec3 vW; ${NOISE}${FOG}
        void main(){
          vec2 p = vW.xz; float t = uTime;
          const mat2 R = mat2(.80,.60,-.60,.80); // turn each layer, or the noise grid shows as squares
          float a = vnoise(R*p*.045+vec2(t*.22,t*.1)), b = vnoise(R*R*p*.12-vec2(t*.17,t*.24)), d = vnoise(R*R*R*p*.29+vec2(-t*.4,t*.3));
          vec3 n = normalize(vec3((a-.5)*.14+(b-.5)*.12+(d-.5)*.08, 1.3, (b-.5)*.12+(a-.5)*.1-(d-.5)*.08));
          vec3 v = normalize(cameraPosition - vW), l = normalize(vec3(-.55,.62,-.45));
          float fr = pow(1.-max(dot(n,v),0.), 3.), sp = pow(max(dot(reflect(-l,n),v),0.), 60.);
          vec3 c = mix(vec3(.025,.085,.100), vec3(.20,.31,.36), fr*.8+.05+(a*.5+b*.35+d*.15-.5)*.16) + sp*vec3(.10,.09,.07)*(1.-uStrat);
          c = mix(c, vec3(.028,.070,.092), uStrat*.85);
          gl_FragColor = vec4(warFog(c, p), .80);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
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
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x0b0f12, side: THREE.DoubleSide }));
  }

  private addDecor(): void {
    const rng = new Rng(this.map.seed + 99), m = this.map;
    const pine = new Kit().cyl(0.7, 1, 4, 5, 0, 2, 0, "#3a2c20").cyl(0, 5, 9, 6, 0, 7, 0, "#2c4a31").cyl(0, 3.8, 8, 6, 0, 12, 0, "#3a5c3d").cyl(0, 2.2, 5, 6, 0, 16.5, 0, "#8fa3a0").geo();
    const rock = new Kit().box(9, 7, 7, 0, 2.5, 0, "#4c4844", { ry: 0.5, rz: 0.2, taper: 0.6 }).box(5, 5, 6, 6, 1.6, 2, "#3f3c39", { ry: 1.2, taper: 0.5 }).geo();
    const place = (geo: THREE.BufferGeometry, want: number, ok: (x: number, z: number, h: number) => boolean, size: [number, number]) => {
      const mats: THREE.Matrix4[] = [], cells: number[] = [], o = new THREE.Object3D();
      for (let t = 0; t < want * 14 && mats.length < want; t++) {
        const x = rng.range(20, WORLD - 20), z = rng.range(20, WORLD - 20), h = heightAt(m, x, z);
        if (h < 4 || !ok(x, z, h)) continue;
        if (m.spots.some((s) => Math.hypot(s.x - x, s.z - z) < 34) || m.starts.some((s) => Math.hypot(s.x - x, s.z - z) < 150)) continue;
        o.position.set(x, h - 0.6, z); o.rotation.y = rng.range(0, 6.3); o.scale.setScalar(rng.range(...size)); o.updateMatrix();
        mats.push(o.matrix.clone()); cells.push(Nav.cell(x, z));
      }
      const mesh = new THREE.InstancedMesh(geo, decorMaterial(), mats.length);
      mats.forEach((a, i) => mesh.setMatrixAt(i, a));
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
      this.group.add(mesh);
      this.decor.push({ mesh, mats, cells: Int32Array.from(cells) });
    };
    const wood = (x: number, z: number) => Math.sin(x * 0.011 + m.seed) + Math.sin(z * 0.013 - m.seed * 2) + Math.sin((x + z) * 0.007) > 0.75;
    place(pine, 1300, (x, z, h) => h < 62 && wood(x, z), [0.7, 1.35]);
    place(rock, 260, () => true, [0.35, 1.1]);
  }

  private addSpots(): void {
    const k = new Kit();
    for (let i = 0; i < 6; i++) { const a = i * 1.047; k.box(4.2, 5 + (i % 3) * 2, 4.2, Math.cos(a) * 9, 1.6, Math.sin(a) * 9, i % 2 ? "#c9b27a" : "#a9bcc4", { ry: a, rz: 0.35, taper: 0.35 }); }
    k.cyl(12.5, 14.5, 1.4, 10, 0, 0.5, 0, "#57504a");
    const mesh = new THREE.InstancedMesh(k.geo(), decorMaterial(0.35, 0.65), this.map.spots.length), o = new THREE.Object3D();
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

  update(dt: number, nav: Nav, detail: boolean): void {
    const k = Math.min(1, dt * 7), a = this.fogData, b = this.fogGoal;
    for (let i = 0; i < a.length; i++) { const d = b[i]! - a[i]!; if (d) a[i] = a[i]! + (Math.abs(d) < 5 ? d : Math.trunc(d * k) || Math.sign(d)); }
    this.fogTex.needsUpdate = true;
    for (const d of this.decor) d.mesh.visible = detail;
    if (nav.version !== this.navVersion) {
      // clear trees and rocks where something was built
      this.navVersion = nav.version;
      const gone = new THREE.Matrix4().makeScale(0, 0, 0);
      for (const d of this.decor) { d.cells.forEach((c, i) => { if (nav.occupied[c]) d.mesh.setMatrixAt(i, gone); }); d.mesh.instanceMatrix.needsUpdate = true; }
    }
  }
}

function decorMaterial(rough = 0.9, metal = 0): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: metal });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (instanceMatrix * vec4(position,1.)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vW;${FOG}`).replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
  };
  return m;
}
