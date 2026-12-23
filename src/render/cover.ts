import * as THREE from "three";
import { FOG, NOISE, SOIL, shared } from "./terrain.ts";

/** Side of the square that follows the camera. What leaves on one side comes back on the other. */
const TILE = 360, TUFTS = 24000, STONES = 2600;
/** Grass and stones are there below the first camera distance, and gone at the second. */
const FULL = 170, GONE = 330;
/** Radius of the ground that is kept bare around a place. */
const BARE = 11;

/** Grass and small stones around the place the camera looks at. The shader puts them on the ground where the soil suits them. */
export class Cover {
  readonly group = new THREE.Group();
  private eye = { value: new THREE.Vector2() };
  private size = { value: 1 };

  /** @param bare places where nothing grows, such as the metal spots */
  constructor(private bare: readonly { x: number; z: number }[]) {
    const blades: number[] = [];
    for (let i = 0; i < 6; i++) {
      const a = i * 1.13 + 0.4, x = Math.sin(a) * (0.12 + i * 0.06), z = Math.cos(a) * (0.12 + i * 0.06), w = 0.11, lean = 0.28 + (i % 3) * 0.13, h = 0.75 + ((i * 7) % 5) * 0.1;
      blades.push(x - Math.cos(a) * w, 0, z + Math.sin(a) * w, x + Math.cos(a) * w, 0, z - Math.sin(a) * w, x + Math.sin(a) * lean, h, z + Math.cos(a) * lean);
    }
    const stone = new THREE.IcosahedronGeometry(0.55, 0);
    stone.scale(1, 0.6, 1.25);
    this.group.add(this.scatter(new Float32Array(blades), TUFTS, true), this.scatter(stone.getAttribute("position").array as Float32Array, STONES, false));
  }

  private scatter(shape: Float32Array, n: number, grass: boolean): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry(), at = new Float32Array(n * 4);
    // spread evenly: each next one lands in the largest gap
    for (let i = 0; i < n; i++) at.set([(i * 0.7548776662) % 1, (i * 0.5698402910) % 1, (i * 0.618034) % 1, (i * 0.381966 * 7.3) % 1], i * 4);
    const pos = new THREE.BufferAttribute(shape, 3);
    g.setAttribute("position", pos);
    g.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
    g.instanceCount = n;
    if (!grass) { g.computeVertexNormals(); }
    else g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(shape.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, side: grass ? THREE.DoubleSide : THREE.FrontSide });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, shared, { uEye: this.eye, uSize: this.size, uBare: { value: this.bare.map((p) => new THREE.Vector2(p.x, p.z)) } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\nattribute vec4 aAt; uniform vec2 uEye; uniform float uSize, uTime; uniform vec2 uBare[${this.bare.length}]; uniform sampler2D uHeight, uMarks; varying vec3 vC2; varying vec2 vXZ; ${NOISE}${SOIL}
          float ground(vec2 p){ return texture2D(uHeight, heightUv(p)).r; }`)
        .replace("#include <beginnormal_vertex>", grass ? "vec3 objectNormal = vec3(0., 1., 0.);" : "float a0 = aAt.z*6.283; vec3 objectNormal = vec3(normal.x*cos(a0) + normal.z*sin(a0), normal.y, normal.z*cos(a0) - normal.x*sin(a0));")
        .replace("#include <begin_vertex>", /* glsl */ `
          vec2 tile = aAt.xy*${TILE.toFixed(1)}, at = uEye + mod(tile - uEye + ${(TILE / 2).toFixed(1)}, ${TILE.toFixed(1)}) - ${(TILE / 2).toFixed(1)};
          float h = ground(at), slope = 1. - normalize(vec3(ground(at - vec2(4., 0.)) - ground(at + vec2(4., 0.)), 8., ground(at - vec2(0., 4.)) - ground(at + vec2(0., 4.)))).y;
          float green, rocky; vec3 c = soil(at, h, slope, green, rocky);
          vec2 pressed = texture2D(uMarks, at/WORLD).rg;
          float s = (.55 + aAt.w*.9)*uSize*(1. - smoothstep(.40, .5, length(at - uEye)/${TILE.toFixed(1)}));
          s *= step(1.5, min(min(at.x, at.y), WORLD - max(at.x, at.y))); // the map ends there
          for (int i = 0; i < ${this.bare.length}; i++) s *= smoothstep(${BARE.toFixed(1)}, ${(BARE + 3).toFixed(1)}, distance(at, uBare[i]));
          ${grass
            ? "s *= smoothstep(.15, .7, green + (vnoise(at*.16 + 3.) - .5)*1.1)*(1. - pressed.r*.85)*(1. - pressed.g); vC2 = c*mix(.62, 1.75, position.y)*mix(vec3(.92, 1.06, .85), vec3(1.16, 1.02, .78), aAt.z);"
            : "s *= step(.35, vnoise(at*.09 + 11.) + rocky*.4)*step(2.5, h)*(.3 + aAt.w*aAt.w*aAt.w*1.2); vC2 = mix(vec3(.13, .125, .12), c*1.25, .4)*(.75 + .6*aAt.z);"}
          float a = aAt.z*6.283; vec3 v = position*s; v.y *= ${grass ? "1.9" : "1."};
          vec3 transformed = vec3(v.x*cos(a) + v.z*sin(a), v.y - .06, v.z*cos(a) - v.x*sin(a));
          ${grass ? "transformed.xz += vec2(sin(uTime*1.5 + at.x*.09 + at.y*.05), cos(uTime*1.1 + at.y*.08))*.10*v.y;" : ""}
          transformed += vec3(at.x, h, at.y); vXZ = at;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vC2; varying vec2 vXZ;${FOG}`)
        .replace("#include <color_fragment>", "diffuseColor.rgb = vC2;")
        .replace("#include <opaque_fragment>", "outgoingLight = warFog(outgoingLight, vXZ);\n#include <opaque_fragment>");
      if (grass) s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal), nonPerturbedNormal = normal; float faceDirection = 1.;");
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }

  update(x: number, z: number, dist: number): void {
    this.group.visible = dist < GONE;
    this.eye.value.set(x, z);
    this.size.value = 1 - Math.max(0, (dist - FULL) / (GONE - FULL));
  }
}
