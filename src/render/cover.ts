import * as THREE from "three";
import type { Size } from "../sim/defs.ts";
import type { GameMap } from "../sim/map.ts";
import { Rng } from "../sim/rng.ts";
import { SLAB, SPREAD } from "./earth.ts";
import { BERRY, FERN, GRASS, HEATHER, HERB, LEAF, REED } from "./leaves.ts";
import { growth } from "./plants.ts";
import { BARE, LAND, NOISE } from "./soil.ts";
import { FOG, shared } from "./terrain.ts";

/**
 * What covers the ground lies in squares that follow the camera. What leaves on one side comes back on the other.
 * tile: side of the square. n: how many are in it. They are all there below the camera distance `full`, and gone at `gone`.
 */
const NEAR = { tile: 300, n: 24000, cards: 3, full: 120, gone: 235 }, WIDE = { tile: 660, n: 40000, cards: 2, full: 330, gone: 560 }, STONES = { tile: 460, n: 2300, cards: 0, full: 250, gone: 430 };
type Ring = typeof NEAR;

/** Where one of them is, and what is there. Gives back how much of it there is to see. */
const PLACE = (r: Ring, size: Size) => /* glsl */ `attribute vec4 aAt; uniform vec2 uEye; uniform vec4 uBox; uniform float uSize; uniform sampler2D uShape, uMarks;
${NOISE}${LAND(size)}
float place(out vec2 at, out vec3 pos){
  const float T = ${r.tile.toFixed(1)}; at = uEye + mod(aAt.xy*T - uEye + T*.5, T) - T*.5;
  vec4 s = texture2D(uShape, (at + .5*${size.dot.toFixed(1)})/WORLD); pos = vec3(at.x + s.x, s.y, at.y + s.z); // on the ground as it is drawn
  if (min(min(at.x, at.y), WORLD - max(at.x, at.y)) < 1.5 || at.x < uBox.x || at.x > uBox.y || at.y < uBox.z || at.y > uBox.w) return 0.; // the map ends there, or the picture
  return uSize*(1. - smoothstep(.42, .5, length(at - uEye)/T));
}`;

/** Grass, flowers, ferns, heather, reeds and stones around the place the camera looks at. The shader puts each where the soil suits it. */
export class Cover {
  readonly group = new THREE.Group();
  private eye = { value: new THREE.Vector2() };
  private box = { value: new THREE.Vector4() };
  private rings: { ring: Ring; mesh: THREE.Mesh; size: { value: number } }[];

  private size: Size;
  /** places where nothing grows */
  private bare: readonly { x: number; z: number }[];

  constructor(map: Pick<GameMap, "size" | "spots">) {
    this.size = map.size; this.bare = map.spots;
    this.rings = [this.plants(NEAR), this.plants(WIDE), this.stones(STONES)];
    for (const r of this.rings) { r.mesh.frustumCulled = false; r.mesh.receiveShadow = true; this.group.add(r.mesh); }
  }

  private scatter(r: Ring, g: THREE.InstancedBufferGeometry): THREE.InstancedBufferGeometry {
    const at = new Float32Array(r.n * 4), luck = new Rng(r.n), off = () => 1 + luck.range(-0.75, 0.75) / Math.sqrt(r.n);
    // spread evenly, as each next one lands in the largest gap, but not so evenly that they stand in rows
    for (let i = 0; i < r.n; i++) at.set([(i * 0.7548776662 + r.tile * 0.013 + off()) % 1, (i * 0.569840291 + r.tile * 0.027 + off()) % 1, (i * 0.618034) % 1, (i * 2.7888) % 1], i * 4);
    g.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
    g.instanceCount = r.n;
    return g;
  }
  private uniforms(size: { value: number }) { return { ...shared, uEye: this.eye, uBox: this.box, uSize: size, uBare: { value: this.bare.map((p) => new THREE.Vector2(p.x, p.z)) } }; }

  /** Each plant is a few pictures that lean away from a common foot. */
  private plants(r: Ring): Cover["rings"][number] {
    const g = this.scatter(r, new THREE.InstancedBufferGeometry()), pos: number[] = [], idx: number[] = [], size = { value: 1 }, m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaToCoverage: true, depthWrite: false });
    for (let j = 0; j < r.cards; j++) { pos.push(-1, 0, j, 1, 0, j, 1, 1, j, -1, 1, j); idx.push(j * 4, j * 4 + 1, j * 4 + 2, j * 4, j * 4 + 2, j * 4 + 3); }
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => +(i % 3 === 1)), 3)); // it takes the light as the ground does
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms(size));
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\nuniform float uTime; varying vec3 vTint, vExtra, vAt; varying vec2 vXZ; ${PLACE(r, this.size)}`)
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = normal;")
        .replace("#include <begin_vertex>", /* glsl */ `
          vec2 at; vec3 root, transformed = vec3(0., -99., 0.); float s = place(at, root); vXZ = at; vTint = vExtra = vec3(0.); vAt = vec3(position.x*.5 + .5, position.y, ${GRASS.toFixed(1)});
          if (s > .01) {
            vec2 uv = at/WORLD, mark = texture2D(uMarks, uv).rg; vec4 base = texture2D(uColor, uv), land = texture2D(uLand, uv), part = texture2D(uParts, uv); vec3 c = base.rgb*base.rgb;
            float h = root.y, d1 = aAt.w, d2 = fract(aAt.w*7.13 + aAt.z*3.7), some = vnoise(at*.045 + 11.), spot = vnoise(at*.019 + 57.), heath = smoothstep(1.24, 1.38, c.r/max(c.g, 1e-3));
            // grass, unless something else fits better here. tall, wide: its size. lean: how far it leans out
            float grow = smoothstep(.15, .62, land.r + (some - .5)*.6 + (d2 - .5)*.3), tall = mix(1.15, 2.05, land.g)*(.75 + .5*some), wide = 1.15, lean = .62; vExtra = vec3(.330, .275, .125); vTint = c*1.35;
            if (h < 1.3) { grow = h > -1.5 ? smoothstep(.52, .60, some)*step(d1, .75) : 0.; vAt.z = ${REED.toFixed(1)}; tall = 4.3; wide = 1.35; lean = .20; vTint = vec3(.125, .165, .055); vExtra = vec3(.300, .235, .110); }
            else if (part.a > .28 + d1*.45) { bool fern = spot + (d2 - .5)*.3 > .5; grow = step(d2, fern ? .55 : .42)*(1. - part.r); vAt.z = fern ? ${FERN.toFixed(1)} : ${BERRY.toFixed(1)}; tall = fern ? 2.4 : 1.25; wide = fern ? 1.25 : 1.05; lean = fern ? .98 : .66; vTint = fern ? vec3(.082, .124, .036) : vec3(.052, .080, .032); vExtra = fern ? vec3(.19, .16, .05) : vec3(.185, .058, .030); }
            else if (heath*land.r > .22 + d2*.4) { grow = 1.; vAt.z = ${HEATHER.toFixed(1)}; tall = 1.30; wide = 1.05; lean = .60; vTint = vec3(.080, .092, .042); vExtra = mix(vec3(.255, .090, .200), vec3(.215, .105, .105), spot); }
            else if (d1 < smoothstep(.54, .72, spot)*.34*land.r) { vAt.z = ${HERB.toFixed(1)}; tall = 1.9; wide = .95; lean = .42; float k = vnoise(at*.034 + 91.); vExtra = k < .42 ? vec3(.62, .60, .52) : k < .58 ? vec3(.62, .43, .035) : vec3(.235, .175, .56); }
            grow *= (1. - smoothstep(.25, .75, part.r))*(1. - mark.g)*(1. - smoothstep(82., 94., h + (some - .5)*18.))*(1. - smoothstep(.10 + .35*d1, .25 + .35*d1, mark.r)); tall *= 1. - .5*mark.r; // what is driven over is gone, and comes back one by one
            s *= grow*(.62 + .62*d2);
            if (s > .06) {
              float a = aAt.z*6.283 + position.z*${r.cards === 2 ? "1.71" : "2.0944"}; vec2 side = vec2(cos(a), sin(a)), away = vec2(-side.y, side.x);
              vec2 wind = vec2(sin(uTime*1.5 + at.x*.09 + at.y*.05), cos(uTime*1.1 + at.y*.08))*.11*position.y*position.y;
              transformed = root + vec3(side.x*position.x*wide*s + away.x*position.y*sin(lean)*tall*s + wind.x, position.y*cos(lean)*tall*s - .08, side.y*position.x*wide*s + away.y*position.y*sin(lean)*tall*s + wind.y);
              vTint *= mix(vec3(.86, 1.02, .90), vec3(1.16, 1.02, .82), aAt.z)*(.84 + .32*d2);
            }
          }`)
        .replace("#include <project_vertex>", "vec4 mvPosition = viewMatrix*vec4(transformed, 1.); gl_Position = projectionMatrix*mvPosition;")
        .replace("#include <worldpos_vertex>", "vec4 worldPosition = vec4(transformed, 1.);");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vTint, vExtra, vAt; varying vec2 vXZ;${FOG(this.size)}${LEAF}`)
        .replace("#include <color_fragment>", "vec4 t = leafAt(vec3(vAt.xy, floor(vAt.z + .5)), dFdx(vAt.xy), dFdy(vAt.xy)); if (t.a < .03) discard; diffuseColor = vec4(vTint*t.g + vExtra*t.r + vec3(.100, .062, .030)*t.b, t.a);")
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal), nonPerturbedNormal = normal; float faceDirection = 1.;")
        // against the sun it shines
        .replace("#include <aomap_fragment>", "reflectedLight.directDiffuse += directLight.color*diffuseColor.rgb*vec3(1.1, 1.12, .6)*pow(max(0., dot(-geometryViewDir, directLight.direction)*.5 + .5), 3.)*vAt.y*.20;")
        .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vXZ);\n#include <opaque_fragment>");
    };
    m.customProgramCacheKey = () => `plants ${r.tile} ${this.size.name}`;
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 0.6; // after the ground, and unknown to what looks for corners: each blade would get a dark spot round it
    return { ring: r, mesh, size };
  }

  private stones(r: Ring): Cover["rings"][number] {
    const from = growth("stone"), { start, count } = from.userData.lod[0] as { start: number; count: number }, g = this.scatter(r, new THREE.InstancedBufferGeometry()), size = { value: 1 }, m = new THREE.MeshLambertMaterial();
    g.setAttribute("position", from.getAttribute("position")); g.setAttribute("normal", from.getAttribute("normal"));
    g.setIndex([...from.index!.array.slice(start, start + count)]);
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms(size));
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\nuniform vec2 uBare[${Math.max(1, this.bare.length)}]; varying vec3 vW, vTint, vUp; ${PLACE(r, this.size)}`)
        .replace("#include <beginnormal_vertex>", "float a0 = aAt.z*6.283; mat3 turn = mat3(cos(a0), 0., -sin(a0), 0., 1., 0., sin(a0), 0., cos(a0)); vec3 objectNormal = vUp = turn*normal;")
        .replace("#include <begin_vertex>", /* glsl */ `
          vec2 at; vec3 root, transformed = vec3(0., -99., 0.); float s = place(at, root); vTint = vec3(0.);
          if (s > .01) {
            vec2 uv = at/WORLD; vec4 land = texture2D(uLand, uv), part = texture2D(uParts, uv); float d2 = fract(aAt.w*7.13 + aAt.z*3.7), some = vnoise(at*.06 + 11.);
            for (int i = 0; i < ${this.bare.length}; i++) s *= step(${BARE.toFixed(1)}, distance(at, uBare[i]));
            // they lie together, and most of them where nothing grows
            s *= step(d2, .05 + .60*smoothstep(.56, .72, some) + part.g*.7 + part.r*.35)*step(-2.5, root.y)*(1. - part.b*.6)*(1. - smoothstep(84., 98., root.y)*.8);
            float big = s*(.055 + .22*aAt.w*aAt.w*aAt.w*aAt.w + .05*d2);
            if (s > .01) { transformed = root + turn*(position*vec3(1., .85, 1.)*big) - vec3(0., big*.9, 0.); vTint = vec3(.205, .195, .184)*(.75 + .55*d2)*mix(vec3(.94, .98, 1.05), vec3(1.14, 1.02, .86), aAt.z)*(1. - .42*(1. - smoothstep(-.3, 1.4, root.y))); }
          }
          vW = transformed;`)
        .replace("#include <project_vertex>", "vec4 mvPosition = viewMatrix*vec4(transformed, 1.); gl_Position = projectionMatrix*mvPosition;")
        .replace("#include <worldpos_vertex>", "vec4 worldPosition = vec4(transformed, 1.);");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vW, vTint, vUp; uniform sampler2DArray uTops;${FOG(this.size)}`)
        .replace("#include <color_fragment>", `vec4 t = texture(uTops, vec3((vW.xz + vW.y*.6)/${(SPREAD[SLAB]! * 0.3).toFixed(1)}, ${SLAB.toFixed(1)})); diffuseColor.rgb = mix(vTint*t.rgb*2., vec3(.075, .096, .030)*(.5 + t.g*1.1), smoothstep(.75, .95, vUp.y + t.a*.3 - .15)*.45);`)
        .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vW.xz);\n#include <opaque_fragment>");
    };
    m.customProgramCacheKey = () => `stones ${this.bare.length} ${this.size.name}`;
    return { ring: r, mesh: new THREE.Mesh(g, m), size };
  }

  /** @param view the part of the land that is on the screen */
  update(x: number, z: number, dist: number, view: { x0: number; x1: number; z0: number; z1: number }): void {
    this.eye.value.set(x, z);
    this.box.value.set(view.x0, view.x1, view.z0, view.z1);
    for (const { ring, mesh, size } of this.rings) { size.value = Math.min(1, 1 - (dist - ring.full) / (ring.gone - ring.full)); mesh.visible = size.value > 0; }
  }
}
