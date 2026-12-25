/** Bytes that are only ever added to. In pages, so that a long match is never copied as a whole. */
export class Trail {
  private pages: Uint8Array[] = [];
  size = 0;

  add(b: Uint8Array): void {
    for (let i = 0; i < b.length; ) {
      const at = this.size % PAGE;
      if (!at) this.pages.push(new Uint8Array(PAGE));
      const part = b.subarray(i, i + PAGE - at);
      this.pages[this.pages.length - 1]!.set(part, at);
      this.size += part.length; i += part.length;
    }
  }
  /** What was added from `at` on, but no more than `most` bytes of it. */
  from(at = 0, most = Infinity): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(Math.max(0, Math.min(most, this.size - at)));
    for (let i = 0; i < out.length; ) {
      const p = at + i, part = this.pages[Math.floor(p / PAGE)]!.subarray(p % PAGE, (p % PAGE) + out.length - i);
      out.set(part, i); i += part.length;
    }
    return out;
  }
}
const PAGE = 1 << 16;

/** Whole numbers in as few bytes as they need: 7 bits in each, the lowest first, and the high bit when more follow. */
export class Out {
  private b = new Uint8Array(1 << 14);
  private n = 0;
  /** 0 or more */
  u(v: number): void {
    if (this.n + 5 > this.b.length) { const b = new Uint8Array(this.b.length * 2); b.set(this.b); this.b = b; }
    while (v > 127) { this.b[this.n++] = (v & 127) | 128; v >>>= 7; }
    this.b[this.n++] = v;
  }
  /** Either sign: 0, -1, 1, -2, 2 are written as 0, 1, 2, 3, 4. */
  s(v: number): void { this.u(((v << 1) ^ (v >> 31)) >>> 0); }
  /** All of it, good until the next number, and starts over. */
  take(): Uint8Array { const b = this.b.subarray(0, this.n); this.n = 0; return b; }
}
/** Reads what `Out` wrote. */
export class In {
  constructor(private b: Uint8Array, private n = 0) {}
  u(): number {
    let v = 0;
    for (let shift = 0; ; shift += 7) { const c = this.b[this.n++]; if (c === undefined) throw new Error("this recording is damaged"); v |= (c & 127) << shift; if (c < 128) return v >>> 0; }
  }
  s(): number { const v = this.u(); return (v >>> 1) ^ -(v & 1); }
}
