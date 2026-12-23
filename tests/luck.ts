import { afterEach, beforeEach } from "bun:test";

/** Call at the top of a test file: the same luck in every run, so that no test fails by chance. SEED=7 bun test tries another. */
export function sameLuck(): void {
  const { random } = Math, seed = Number(process.env.SEED ?? 1);
  beforeEach(() => { let a = seed; Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
  afterEach(() => { Math.random = random; });
}
