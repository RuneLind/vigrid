/** Recordings on disk: a folder for each match. For the server and the scripts, not for the page. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Recorder } from "./recorder.ts";

export const RECORDINGS = process.env.RECORDINGS || join(import.meta.dir, "../../recordings");
const PARTS = ["log.jsonl", "drawing.bin"] as const;
const two = (n: number) => String(n).padStart(2, "0");

/** Says which match of a page the folder is for, so that a server that has started anew can go on with it. */
const KEY = ".key";
/** Folders to look through for a key, the newest first. */
const LOOK = 200;

/** One match being written. */
export class Folder {
  /** bytes of the log and of the drawing so far */
  readonly size: [number, number] = [0, 0];
  /** gzipped: nothing more is written */
  done = false;

  /** Goes on with what is in a folder. */
  private constructor(readonly path: string) {
    const [raw, zipped] = ["", ".gz"].map((e) => PARTS.map((p) => existsSync(join(path, p + e)))) as [boolean[], boolean[]];
    PARTS.forEach((p, i) => {
      if (raw[i]) this.size[i] = statSync(join(path, p)).size;
      else if (zipped[i]) this.size[i] = readFileSync(join(path, `${p}.gz`)).readUInt32LE(statSync(join(path, `${p}.gz`)).size - 4); // gzip ends with the length of what is in it
    });
    // a part goes away only when it is gzipped, so whoever was here before was about to finish
    if (raw.some((r, i) => !r && zipped[i])) this.finish();
  }
  /** A new one. Its name is made here, and of a name from outside only letters, digits, dots and dashes are left. */
  static make(seed: number, players: string[], under = RECORDINGS, now = new Date(), key = ""): Folder {
    const plain = (s: string) => s.toLowerCase().replace(/^claude-/, "").replace(/[^a-z0-9.]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 30) || "nobody";
    const name = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}_map${Math.trunc(seed)}_${players.slice(0, 2).map(plain).join("_vs_")}`;
    mkdirSync(under, { recursive: true });
    for (let n = 1; ; n++) {
      const path = join(under, n > 1 ? `${name}_${n}` : name);
      try { mkdirSync(path); } catch (e) { if ((e as { code?: string }).code !== "EEXIST" || n > 99) throw e; continue; }
      try {
        if (key) writeFileSync(join(path, KEY), key);
        for (const p of PARTS) writeFileSync(join(path, p), "");
        return new Folder(path);
      } catch (e) { rmSync(path, { recursive: true }); throw e; } // or a full disk gets an empty folder for each try
    }
  }
  /** The one that was made for this key. */
  static find(key: string, under = RECORDINGS): Folder | undefined {
    const names = existsSync(under) ? readdirSync(under).sort().reverse().slice(0, LOOK) : [];
    const name = names.find((n) => { try { return readFileSync(join(under, n, KEY), "utf8") === key; } catch { return false; } });
    return name === undefined ? undefined : new Folder(join(under, name));
  }

  add(part: 0 | 1, b: Uint8Array): void { if (b.length) { appendFileSync(join(this.path, PARTS[part]), b); this.size[part] += b.length; } }
  /** The match has ended: both parts are gzipped. Until then they can be read as they are. */
  finish(): void {
    for (const p of PARTS) { const f = join(this.path, p); if (existsSync(f)) { writeFileSync(`${f}.gz`, gzipSync(readFileSync(f))); rmSync(f); } }
    this.done = true;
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
