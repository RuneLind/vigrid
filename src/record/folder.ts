/** Recordings on disk: a folder for each match. For the server and the scripts, not for the page. */
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Recorder } from "./recorder.ts";

export const RECORDINGS = process.env.RECORDINGS || join(import.meta.dir, "../../recordings");
const PARTS = ["log.jsonl", "drawing.bin"] as const;
const two = (n: number) => String(n).padStart(2, "0");

/** One match being written. The name of its folder is made here, and of a name from outside only letters, digits, dots and dashes are left. */
export class Folder {
  readonly path: string;
  /** bytes of the log and of the drawing so far */
  readonly size: [number, number] = [0, 0];

  constructor(seed: number, players: string[], under = RECORDINGS, now = new Date()) {
    const plain = (s: string) => s.toLowerCase().replace(/^claude-/, "").replace(/[^a-z0-9.]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 30) || "nobody";
    const name = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}_map${Math.trunc(seed)}_${players.slice(0, 2).map(plain).join("_vs_")}`;
    mkdirSync(under, { recursive: true });
    for (let n = 1; ; n++) {
      const path = join(under, n > 1 ? `${name}_${n}` : name);
      try { mkdirSync(path); this.path = path; break; } catch (e) { if ((e as { code?: string }).code !== "EEXIST" || n > 99) throw e; }
    }
    for (const p of PARTS) writeFileSync(join(this.path, p), "");
  }
  add(part: 0 | 1, b: Uint8Array): void { if (b.length) { appendFileSync(join(this.path, PARTS[part]), b); this.size[part] += b.length; } }
  /** The match has ended: both parts are gzipped. Until then they can be read as they are. */
  finish(): void {
    for (const p of PARTS) { const f = join(this.path, p); writeFileSync(`${f}.gz`, gzipSync(readFileSync(f))); rmSync(f); }
  }
}

/** Keeps a recording in a folder. Call `save` now and then, and once more when the match has ended. */
export class ToFolder {
  constructor(private rec: Recorder, readonly folder: Folder) {}
  save(): void {
    ([this.rec.log, this.rec.drawing] as const).forEach((t, i) => this.folder.add(i as 0 | 1, t.from(this.folder.size[i as 0 | 1])));
    if (this.rec.done) this.folder.finish();
  }
}
