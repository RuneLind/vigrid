import type { Recorder } from "./recorder.ts";

const through = async (b: Uint8Array<ArrayBuffer>, how: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(how as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)).arrayBuffer());

/** A recording in one file: a line of JSON with the length of both parts, then log.jsonl and drawing.bin, all of it gzipped. */
export function pack({ log, drawing }: Pick<Recorder, "log" | "drawing">): Promise<Uint8Array<ArrayBuffer>> {
  const head = new TextEncoder().encode(`${JSON.stringify({ vigrid: 1, log: log.size, drawing: drawing.size })}\n`), all = new Uint8Array(head.length + log.size + drawing.size);
  all.set(head); all.set(log.from(), head.length); all.set(drawing.from(), head.length + log.size);
  return through(all, new CompressionStream("gzip"));
}
/** What is in a gzipped file, or in as much of it as is there and whole. A file that is not gzipped comes back as it is. */
export async function ungzip(b: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;
  const s = new DecompressionStream("gzip"), to = s.writable.getWriter(), from = s.readable.getReader(), out: Uint8Array<ArrayBuffer>[] = [];
  const read = (async () => { for (let r; !(r = await from.read()).done; ) out.push(r.value as Uint8Array<ArrayBuffer>); })().catch(() => {});
  try {
    for (let i = 0; i < b.length; i += PIECE) await to.write(b.subarray(i, i + PIECE));
    await to.close();
  } catch { /* cut off, or damaged from here on */ }
  await read;
  return new Uint8Array(await new Blob(out).arrayBuffer());
}
/** Small, since all of the piece with the fault in it is lost. */
const PIECE = 1 << 11;
/** Throws when it is not a recording. One that was cut off gives what there is. */
export async function unpack(file: Uint8Array<ArrayBuffer>): Promise<{ log: string; drawing: Uint8Array }> {
  const all = await ungzip(file), from = all.indexOf(10) + 1, text = new TextDecoder();
  const head = ((): { vigrid?: number; log: number; drawing: number } | null => { try { return JSON.parse(text.decode(all.subarray(0, Math.min(from, 200)))); } catch { return null; } })();
  if (head?.vigrid !== 1) throw new Error("this is not a recording of Vigrid");
  return { log: text.decode(all.subarray(from, from + head.log)), drawing: all.subarray(from + head.log, from + head.log + head.drawing) };
}
