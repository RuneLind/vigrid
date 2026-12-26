/** What the film tool starts, and what is only there while it works. None of it is left when this ends, also when somebody interrupts it. */
import { mkdtempSync, renameSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

const running = new Set<{ kill(signal: "SIGKILL"): unknown }>(), passing = new Set<string>();
process.on("exit", () => { for (const p of running) p.kill("SIGKILL"); for (const f of passing) clear(f); });
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => process.exit(1));

/** A program that is stopped along with this one. */
export const kept = <T extends { kill(signal: "SIGKILL"): unknown }>(p: T): T => { running.add(p); return p; };
/** An empty folder. */
export function folder(): string { const f = mkdtempSync(join(tmpdir(), "idavoll-film-")); passing.add(f); return f; }
/** A file that gets its name when it is complete. One from before stays as it was until then, and so does the one that another run is making. Its time is that of the code it was made with, which this read when it began. */
export function fresh(file: string): { file: string; part: string; done(): void } {
  const part = join(dirname(file), `part-${process.pid}-${basename(file)}`), began = performance.timeOrigin / 1000; passing.add(part);
  return { file, part, done: () => { utimesSync(part, began, began); renameSync(part, file); } };
}
/** Takes one of them away. A browser that has just been stopped may still write there for a moment. */
export function clear(it: string): void { for (let i = 0; i < 40; i++) try { rmSync(it, { recursive: true, force: true }); passing.delete(it); return; } catch { Bun.sleepSync(50); } }
