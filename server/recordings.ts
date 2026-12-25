import { Folder, RECORDINGS } from "../src/record/folder.ts";

/** Bytes of one match, before they are gzipped. A match that needs more is kept up to there. */
export const MOST = 50 << 20;
/** Matches being written at once. The one that has been quiet for longest makes room. */
const OPEN = 20;
const no = (status: number, error: string) => Response.json({ error }, { status });

/** Takes in recordings, piece by piece. */
export class Recordings {
  private open = new Map<string, Folder>();
  constructor(private under = RECORDINGS, private most = MOST) {}

  /** A new match: `{ seed, players }`, both only for the name of its folder. */
  begin(b: { seed?: unknown; players?: unknown }): Response {
    const { seed, players } = b;
    if (!Number.isSafeInteger(seed) || !Array.isArray(players) || players.length !== 2 || !players.every((p) => typeof p === "string" && p.length <= 100)) return no(400, "bad request");
    const id = crypto.randomUUID();
    this.open.set(id, new Folder(seed as number, players, this.under));
    if (this.open.size > OPEN) this.open.delete(this.open.keys().next().value!);
    return Response.json({ id });
  }

  /**
   * More of a match: first `length` bytes of its log and then its drawing. `log` and `drawing` say where in the whole
   * they belong, so a piece that comes twice, because its answer was lost, is written once.
   */
  add(q: URLSearchParams, body: Uint8Array): Response {
    const id = q.get("id") ?? "", f = this.open.get(id), num = (k: string) => Number(q.get(k) || NaN), at = [num("log"), num("drawing")], length = num("length");
    if (!f) return no(410, "gone");
    if (![...at, length].every((n) => Number.isSafeInteger(n) && n >= 0) || length > body.length) return no(400, "bad request");
    const parts = [body.subarray(0, length), body.subarray(length)] as const;
    if (at.some((n, i) => n > f.size[i]!)) return no(409, "a piece is missing before this one");
    const fresh = parts.map((p, i) => p.subarray(f.size[i]! - at[i]!));
    this.open.delete(id); this.open.set(id, f); // the last one heard from stands last
    const full = f.size[0] + f.size[1] + fresh[0]!.length + fresh[1]!.length > this.most;
    if (!full) fresh.forEach((p, i) => f.add(i as 0 | 1, p));
    if (full || q.get("last")) { this.open.delete(id); f.finish(); }
    return full ? no(413, "this match is too long to keep") : Response.json({ ok: true });
  }
}
