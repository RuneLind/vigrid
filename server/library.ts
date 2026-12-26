/** The recordings on the disk, for the match page. It reads them and writes nothing. */
import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createGunzip } from "node:zlib";
import { RECORDINGS } from "../src/record/folder.ts";
import { Glancer, type Glance } from "../src/record/glance.ts";
import { ungzip } from "../src/record/pack.ts";

const PARTS = { log: "log.jsonl", drawing: "drawing.bin" } as const;
/** Recordings read at once. */
const AT_ONCE = 4;
/** ms until the list answers, though it has not read all recordings yet */
const PATIENCE = 400;
/** ms since something was written, from when a recording without an end is no longer called one of a match that goes on. A page sends every 5 seconds. */
const QUIET = 20_000;

export interface Entry {
  name: string;
  /** "reading": ask again in a moment. "unreadable": there is no log here, or nothing of it can be read */
  state: "ready" | "reading" | "unreadable";
  /** no end yet, and written to a moment ago */ playing?: boolean;
  glance?: Glance;
}
export interface Listed { matches: Entry[]; /** how many have not been read yet */ left: number }

const PIECE = 1 << 16;
/** All of a file, unless it has become a link. */
async function bytes(path: string): Promise<Uint8Array<ArrayBuffer>> { const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); try { return new Uint8Array(await h.readFile()); } finally { await h.close(); } }
const missing = () => Response.json({ error: "there is no such recording" }, { status: 404 });

export class Library {
  /** What has been read, and of which file: another time or size makes it another. */
  private known = new Map<string, { sig: string; glance: Glance | null }>();
  private waiting: { name: string; path: string; sig: string }[] = [];
  private at = new Set<string>();
  constructor(private under = RECORDINGS, private patience = PATIENCE) {}

  /** The folders. A link is none, so nothing outside can be reached through one. */
  private async folders(): Promise<string[]> { try { return (await readdir(this.under, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; } }
  /** Where a part of a recording is, gzipped or not. While the match goes on it is not, and it can be gzipped while we look. */
  private async find(name: string, part: keyof typeof PARTS) {
    for (const end of [".gz", "", ".gz"]) { const path = join(this.under, name, PARTS[part] + end); try { const s = await lstat(path); if (s.isFile()) return { path, zipped: !!end, size: s.size, time: s.mtimeMs }; } catch { /* the next one */ } }
    return null;
  }

  /** All of them, the newest first. Each is read once and remembered. With many new ones it answers before all are read, and says how many are left. */
  async list(): Promise<Listed> {
    const names = (await this.folders()).sort().reverse(), found = await Promise.all(names.map((n) => this.find(n, "log"))), now = Date.now(), here = new Set(names);
    for (const n of this.known.keys()) if (!here.has(n)) this.known.delete(n);
    this.waiting = names.flatMap((name, i) => { const f = found[i], sig = f ? `${f.path} ${f.time} ${f.size}` : ""; return f && this.known.get(name)?.sig !== sig && !this.at.has(name) ? [{ name, path: f.path, sig }] : []; });
    const all = Promise.all(Array.from({ length: Math.max(0, AT_ONCE - this.at.size) }, () => this.work())).then(async () => { while (this.at.size) await Bun.sleep(5); });
    await Promise.race([all, Bun.sleep(this.patience)]);
    const matches = names.map((name, i): Entry => {
      const f = found[i], k = this.known.get(name);
      if (!f || k?.glance === null) return { name, state: "unreadable" };
      return k ? { name, state: "ready", glance: k.glance, playing: !f.zipped && k.glance.how === undefined && now - f.time < QUIET } : { name, state: "reading" };
    });
    return { matches, left: matches.filter((m) => m.state === "reading").length };
  }
  private async work(): Promise<void> {
    for (let w; (w = this.waiting.shift()); ) {
      if (this.at.has(w.name)) continue;
      this.at.add(w.name);
      let g = new Glancer();
      const text = new TextDecoder();
      try {
        const all = await bytes(w.path);
        // in pieces, and between them the server answers others
        if (!w.path.endsWith(".gz")) for (let i = 0; i < all.length; i += PIECE) { g.add(text.decode(all.subarray(i, i + PIECE), { stream: true })); await Bun.sleep(0); }
        else {
          const z = createGunzip();
          z.end(all);
          try { for await (const b of z) g.add(text.decode(b as Uint8Array, { stream: true })); } catch { // damaged. That stream can throw away what came before the fault, so it is read again, slower, as far as it goes
            g = new Glancer();
            g.add(new TextDecoder().decode(await ungzip(all)));
          }
        }
      } catch { /* it is gone */ }
      this.known.set(w.name, { sig: w.sig, glance: g.done() });
      this.at.delete(w.name);
    }
  }

  /** One part of a recording, as it lies on the disk: the page unpacks it. `name` is only ever compared with what is there. */
  async file(name: string, part: string): Promise<Response> {
    if (!Object.hasOwn(PARTS, part) || !(await this.folders()).includes(name)) return missing();
    const f = await this.find(name, part as keyof typeof PARTS);
    if (!f) return missing();
    try { return new Response(await bytes(f.path), { headers: { "content-type": "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": "no-store" } }); } catch { return missing(); }
  }
}

/**
 * A recording holds what a person wrote, so only the game's own page may read one. A browser sends no `Origin` when a page
 * asks its own server, so this goes by the name the server was called by, against DNS rebinding, and by `Sec-Fetch-Site`,
 * which no page can set. Browsers leave that out over plain http to another machine. Then the request must have a header
 * of the page's own: for that, a browser asks the server before it lets another website send it, and this one never says yes.
 */
export function mayRead(req: Request, allowed: ReadonlySet<string>): boolean {
  const host = req.headers.get("host") ?? "", origin = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
  if (!allowed.has(host.replace(/:\d+$/, ""))) return false;
  if (origin !== null && !(URL.canParse(origin) && new URL(origin).host === host)) return false;
  return site !== null ? site === "same-origin" : req.headers.get("x-idavoll") !== null;
}
