/** Recordings on disk: a folder for each match. For the server and the scripts, not for the page. */
import { appendFileSync, closeSync, existsSync, fstatSync, ftruncateSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Trail } from "./bytes.ts";
import { USUAL, type SizeName } from "../sim/defs.ts";
import { mapTag } from "./log.ts";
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
    // a part goes away only when it is gzipped, so whoever was here before was about to finish, unless the other part is gone: then all is written anew
    const ending = raw.some((r) => !r) && raw.every((r, i) => r || zipped[i]);
    PARTS.forEach((p, i) => {
      if (raw[i]) this.size[i] = statSync(join(path, p)).size;
      else if (ending) this.size[i] = readFileSync(join(path, `${p}.gz`)).readUInt32LE(statSync(join(path, `${p}.gz`)).size - 4); // gzip ends with the length of what is in it
    });
    if (ending) this.finish();
  }
  /** A new one. Its name is made here, and of a name from outside only letters, digits, dots and dashes are left. */
  static make(seed: number, players: string[], under = RECORDINGS, now = new Date(), key = "", size: SizeName = USUAL): Folder {
    const plain = (s: string) => s.toLowerCase().replace(/^claude-/, "").replace(/[^a-z0-9.]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 30) || "nobody";
    const name = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}_${mapTag(seed, size)}_${players.slice(0, 2).map(plain).join("_vs_")}`;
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
  /** The one that was made for this key, as it is on the disk now. @param last where it was the last time */
  static find(key: string, under = RECORDINGS, last?: string): Folder | undefined {
    const is = (path: string) => { try { return readFileSync(join(path, KEY), "utf8") === key; } catch { return false; } };
    const path = last && is(last) ? last : existsSync(under) ? readdirSync(under).sort().reverse().slice(0, LOOK).map((n) => join(under, n)).find(is) : undefined;
    return path === undefined ? undefined : new Folder(path);
  }

  /** Also with nothing to add there is a file afterwards. */
  add(part: 0 | 1, b: Uint8Array): void { appendFileSync(join(this.path, PARTS[part]), b); this.size[part] += b.length; }
  /** Brings a part up to `all` there is of it. A file that is gone is written anew from the start, and half a piece from a full disk is written over. */
  keep(part: 0 | 1, all: Trail): void {
    const f = join(this.path, PARTS[part]);
    if (!existsSync(f)) this.size[part] = 0;
    mkdirSync(this.path, { recursive: true });
    const fd = openSync(f, existsSync(f) ? "r+" : "w"); // not to append: that would begin a deleted file in the middle
    try {
      this.size[part] = Math.min(this.size[part], fstatSync(fd).size);
      ftruncateSync(fd, this.size[part]);
      const b = all.from(this.size[part]);
      for (let i = 0, n; i < b.length; i += n, this.size[part] += n) if (!(n = writeSync(fd, b, i, b.length - i, this.size[part]))) throw new Error("the disk takes no more");
    } finally { closeSync(fd); }
  }
  /** The match has ended: both parts are gzipped. Until then they can be read as they are. Throws when one is not all there. */
  finish(): void {
    for (const [i, p] of PARTS.entries()) {
      const f = join(this.path, p), half = `${f}.gz.part`;
      if (!existsSync(f) && existsSync(`${f}.gz`)) continue;
      const b = readFileSync(f);
      if (b.length < this.size[i]!) throw new Error(`${p} was cut`);
      try { writeFileSync(half, gzipSync(b)); renameSync(half, `${f}.gz`); } catch (e) { rmSync(half, { force: true }); throw e; } // a .gz is always a whole one
      rmSync(f);
    }
    this.done = true;
  }
}

/**
 * Keeps a recording in a folder. Call `save` now and then, and once more when the match has ended. It never throws, as
 * no match may stop for its recording: `trouble` is told of the first failure, and each save tries all that is missing.
 */
export class ToFolder {
  /** why the last save failed */
  private why = "";
  private told = false;
  constructor(private rec: Recorder, readonly folder: Folder, private trouble: (why: string) => void = () => {}) {}

  save(): void {
    const { rec, folder } = this;
    if (folder.done) return;
    this.why = "";
    const go = (f: () => void) => { try { f(); } catch (e) { this.why ||= e instanceof Error ? e.message : String(e); } };
    [rec.log, rec.drawing].forEach((t, i) => go(() => folder.keep(i as 0 | 1, t))); // one can fail and the other not
    if (rec.done && !this.why) go(() => folder.finish());
    if (this.why && !this.told) { this.told = true; this.trouble(this.why); }
  }
  /** After the last save: where the recording is, and whether it is whole. */
  verdict(): string {
    const { rec, folder: { path, size, done } } = this;
    if (done) return `recorded in ${path}`;
    if (rec.done && size[0] === rec.log.size && size[1] === rec.drawing.size) return `recorded in ${path}, but not gzipped: ${this.why}`;
    return `THE RECORDING IS NOT WHOLE. ${existsSync(path) ? `What there is of it is in ${path}` : "Nothing of it is on the disk"}: ${this.why}`;
  }
}
