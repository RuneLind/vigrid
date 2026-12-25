import type { Recorder } from "./recorder.ts";

const through = async (b: Uint8Array<ArrayBuffer>, how: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(how as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)).arrayBuffer());

/** A recording in one file: a line of JSON with the length of both parts, then log.jsonl and drawing.bin, all of it gzipped. */
export function pack({ log, drawing }: Pick<Recorder, "log" | "drawing">): Promise<Uint8Array<ArrayBuffer>> {
  const head = new TextEncoder().encode(`${JSON.stringify({ vigrid: 1, log: log.size, drawing: drawing.size })}\n`), all = new Uint8Array(head.length + log.size + drawing.size);
  all.set(head); all.set(log.from(), head.length); all.set(drawing.from(), head.length + log.size);
  return through(all, new CompressionStream("gzip"));
}
export async function unpack(file: Uint8Array<ArrayBuffer>): Promise<{ log: string; drawing: Uint8Array }> {
  const all = await through(file, new DecompressionStream("gzip")), from = all.indexOf(10) + 1, text = new TextDecoder();
  const head = JSON.parse(text.decode(all.subarray(0, from))) as { vigrid?: number; log: number; drawing: number };
  if (head.vigrid !== 1) throw new Error("this is not a recording of Vigrid");
  return { log: text.decode(all.subarray(from, from + head.log)), drawing: all.subarray(from + head.log, from + head.log + head.drawing) };
}
