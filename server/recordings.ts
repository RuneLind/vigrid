import { Folder, RECORDINGS } from "../src/record/folder.ts";
import { USUAL, isSize } from "../src/sim/defs.ts";
import type { Answer } from "../src/record/sender.ts";

/** Bytes of one match, before they are gzipped. A match that needs more is kept up to there. */
export const MOST = 50 << 20;
/** Matches remembered at once. The one that has been quiet for longest makes room, and is found on the disk if it goes on. */
const OPEN = 20;

/** Takes in recordings, piece by piece. */
export class Recordings {
  /** where they are. How much there is of them only the disk knows: files can be deleted, and a write can fail halfway */
  private open = new Map<string, string>();
  constructor(private under = RECORDINGS, private most = MOST) {}

  /**
   * More of a match: first `length` bytes of its log and then its drawing. `log` and `drawing` say where in the whole
   * they belong, so a piece that comes twice, because its answer was lost, is written once. `key` is made by the page
   * and says which match it is. It is only ever compared, and `seed`, `size` and `player` are only for the name of a new folder. A page from before maps had sizes sends none.
   * A closing page may have no room left for an older match. If that one is new here, it gets no folder.
   */
  add(q: URLSearchParams, body: Uint8Array): Response {
    const key = q.get("key") ?? "", players = q.getAll("player"), num = (k: string) => Number(q.get(k) || NaN), seed = num("seed"), size = q.get("size") ?? USUAL, at = [num("log"), num("drawing")], length = num("length");
    if (!/^[0-9a-f]{32}$/.test(key) || players.length !== 2 || players.some((p) => p.length > 100) || !Number.isSafeInteger(seed) || !isSize(size)
      || ![...at, length].every((n) => Number.isSafeInteger(n) && n >= 0) || length > body.length) return Response.json({ error: "bad request" }, { status: 400 });
    const answer = (status: number, { size: [a, b], done }: Pick<Folder, "size" | "done">) => Response.json({ has: [a, b], done } satisfies Answer, { status });
    const f = Folder.find(key, this.under, this.open.get(key)) ?? (at.some(Boolean) || !body.length ? null : Folder.make(seed, players, this.under, new Date(), key, size));
    this.open.delete(key); // remembered again below, so that the last one heard from stands last
    if (!f) return answer(409, { size: [0, 0], done: false });
    if (f.done) return answer(200, f);
    const ahead = at.some((n, i) => n > f.size[i]!), fresh = [body.subarray(0, length), body.subarray(length)].map((p, i) => p.subarray(f.size[i]! - at[i]!));
    const full = !ahead && f.size[0] + f.size[1] + fresh[0]!.length + fresh[1]!.length > this.most;
    if (!ahead) {
      fresh.forEach((p, i) => f.add(i as 0 | 1, full ? new Uint8Array() : p));
      if (full || q.get("last")) { f.finish(); return answer(full ? 413 : 200, f); }
    }
    this.open.set(key, f.path);
    if (this.open.size > OPEN) this.open.delete(this.open.keys().next().value!);
    return answer(ahead ? 409 : 200, f);
  }
}
