/// <reference lib="dom" />
import * as THREE from "three";
import type { Lens } from "./lens.ts";
import type { Shot } from "./shots.ts";
import { heavy } from "./words.ts";

/** Flat letters behind each other, so close that they look like thick ones. DEEP: how far back the last is, in heights of the letters. */
const LAYERS = 40, DEEP = 0.3;
const FACE = new THREE.Color(1.9, 1.8, 1.62), SIDE = new THREE.Color(0.055, 0.07, 0.1);

/** The game's name in letters that stand in the scene and face the camera. */
export class Sign {
  private letters: THREE.InstancedMesh;
  constructor(scene: THREE.Scene, private o: NonNullable<Shot["sign"]>) {
    const paper = document.createElement("canvas"), high = 560; paper.width = 4096; paper.height = 700;
    heavy(paper.getContext("2d")!, paper.width / 2, paper.height / 2, high);
    const map = new THREE.CanvasTexture(paper); map.anisotropy = 8;
    this.letters = new THREE.InstancedMesh(new THREE.PlaneGeometry(paper.width / high, paper.height / high), new THREE.MeshBasicMaterial({ map, alphaTest: 0.5 }), LAYERS);
    for (let i = 0; i < LAYERS; i++) this.letters.setColorAt(i, i ? SIDE : FACE);
    this.letters.frustumCulled = false; scene.add(this.letters);
  }
  /** wide: how wide the picture is for each height of it */
  hang(lens: Lens, wide: number): void {
    const { at, f, r, u } = lens.pose, { far, x, y, high } = this.o, whole = 2 * lens.tan * far, a = (x - 0.5) * whole * wide, b = (0.5 - y) * whole, size = high * whole, m = new THREE.Matrix4();
    for (let i = 0; i < LAYERS; i++) {
      const d = far + (i / LAYERS) * size * DEEP, to = (k: "x" | "y" | "z") => [r[k] * size, u[k] * size, -f[k] * size, at[k] + f[k] * d + r[k] * a + u[k] * b] as const;
      this.letters.setMatrixAt(i, m.set(...to("x"), ...to("y"), ...to("z"), 0, 0, 0, 1));
    }
    this.letters.instanceMatrix.needsUpdate = true;
  }
}
