import * as THREE from "three";
import type { StrategicCamera } from "./camera.ts";
import { behind } from "./frame.ts";

/** How far out from a ring its dark rim goes, in CSS pixels. */
export const RIM = 4;

/** Rings round what is selected. The line is as wide on the screen at every distance and on every screen, with a faint glow inside it. */
export class Rings {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private o = new THREE.Matrix4();
  constructor(private max: number, private cam: Pick<StrategicCamera, "project" | "turn">) {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, uniforms: { uView: behind.uView, uScreen: behind.uScreen },
      // an instance is as wide as its square, and as high as the radius of the ring on it
      vertexShader: "varying vec2 vP; varying vec3 vC; void main(){ vP = position.xz*instanceMatrix[0].x/instanceMatrix[1].y; vC = instanceColor; gl_Position = projectionMatrix*viewMatrix*instanceMatrix*vec4(position, 1.); }",
      fragmentShader: /* glsl */ `varying vec2 vP; varying vec3 vC; uniform vec2 uView, uScreen;
        void main(){ float r = length(vP), px = max(1e-4, length(vec2(dFdx(r), dFdy(r)))*uScreen.y/uView.y), off = abs(r - 1.); // one CSS pixel. fwidth would make the line thicker on the diagonals
          float line = 1. - smoothstep(px*1.2, px*2.1, off), dark = 1. - smoothstep(px*2., px*${RIM.toFixed(1)}, off), glow = step(r, 1.)*pow(r, 7.)*.30;
          gl_FragColor = vec4(vC*max(line, glow*(1. - dark)), max(line*.95, max(glow, dark*.38)));
          #include <colorspace_fragment>
        }`,
    }), max);
    this.mesh.setColorAt(0, new THREE.Color());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  begin(): void { this.n = 0; }
  put(x: number, y: number, z: number, r: number, color: THREE.Color): void {
    if (this.n >= this.max) return;
    // the radius in CSS pixels, where it gets the fewest: on the far side or to the side. The square ends about where the rim does
    const c = Math.cos(this.cam.turn), n = Math.sin(this.cam.turn), at = (right: number, away: number) => this.cam.project(x + c * right + n * away, y + 1, z + n * right - c * away), s = r * 1.1, px = Math.min(at(0, r).y - at(0, s).y, at(s, 0).x - at(r, 0).x) * 10, half = r * (1 + RIM / Math.max(1, px));
    this.mesh.setMatrixAt(this.n, this.o.makeScale(half, r, half).setPosition(x, y + 1, z)); this.mesh.setColorAt(this.n++, color);
  }
  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = this.n > 0;
  }
}

/** Thin lines over the land: ranges, footprints, where a group forms up. */
export class Lines {
  readonly mesh: THREE.Mesh;
  /** size of the picture in CSS pixels */
  readonly uView = { value: new THREE.Vector2(1, 1) };
  private at: THREE.InstancedInterleavedBuffer; private col: THREE.InstancedBufferAttribute;
  private g = new THREE.InstancedBufferGeometry();
  private c = new THREE.Color();
  private n = 0;
  constructor(private max: number) {
    this.at = new THREE.InstancedInterleavedBuffer(new Float32Array(max * 6), 6).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    this.col = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.g.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)).setIndex([0, 1, 2, 0, 2, 3]);
    this.g.setAttribute("aA", new THREE.InterleavedBufferAttribute(this.at, 3, 0)); this.g.setAttribute("aB", new THREE.InterleavedBufferAttribute(this.at, 3, 3)); this.g.setAttribute("aC", this.col);
    this.mesh = new THREE.Mesh(this.g, new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, uniforms: { uView: this.uView },
      vertexShader: /* glsl */ `attribute vec3 aA, aB, aC; uniform vec2 uView; varying float vS; varying vec3 vC;
        void main(){ vC = aC; vS = position.x;
          vec4 a = projectionMatrix*viewMatrix*vec4(aA, 1.), b = projectionMatrix*viewMatrix*vec4(aB, 1.);
          vec2 d = (b.xy/b.w - a.xy/a.w)*uView; d = length(d) > 1e-4 ? normalize(d) : vec2(1., 0.);
          gl_Position = position.y < .5 ? a : b; gl_Position.xy += vec2(-d.y, d.x)*position.x*2.6/uView*gl_Position.w; }`,
      fragmentShader: /* glsl */ `varying float vS; varying vec3 vC;
        void main(){ gl_FragColor = vec4(vC, .85*(1. - smoothstep(.35, 1., abs(vS))));
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
  }
  begin(): void { this.n = 0; }
  put(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number): void {
    if (this.n >= this.max) return;
    (this.at.array as Float32Array).set([x0, y0, z0, x1, y1, z1], this.n * 6);
    this.c.setHex(color); this.col.setXYZ(this.n++, this.c.r, this.c.g, this.c.b);
  }
  end(): void {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const [a, size] of [[this.at, 6], [this.col, 3]] as const) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * size); a.needsUpdate = this.n > 0; }
  }
}
