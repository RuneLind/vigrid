/**
 * Headless match: a real LLM against the scripted AI, or two LLMs.
 *   bun scripts/llm-match.ts --a claude-opus-5-6 --b normal --seed 7 --minutes 10 --gap 5
 *   bun scripts/llm-match.ts --size large
 * A side is a model from MODELS in server/providers.ts, or easy, normal or hard. --gap 0 sends the next report as soon as the model has answered.
 * --size is normal (the default) or large. Without --minutes a match ends after 12 minutes, or 25 on a large map.
 * --effort is low (the default), medium or high. -v prints every turn.
 * The match clock advances by the time each answer really took, so slow models pay for it.
 * Every match is recorded under recordings/, see src/record/log.ts.
 */
import { SkirmishAI, levelIncome, type Level } from "../src/ai/skirmish.ts";
import { buildBrief } from "../src/llm/brief.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import type { TurnInfo } from "../src/llm/schema.ts";
import { Folder, ToFolder } from "../src/record/folder.ts";
import { Recorder } from "../src/record/recorder.ts";
import { SIZES, USUAL, isSize } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";
import { EFFORTS, MODELS, pickProvider, type Effort, type Model } from "../server/providers.ts";
import { version } from "../server/version.ts";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
const sides = [arg("a", "claude-opus-5-6"), arg("b", "normal")], seed = Number(arg("seed", "7")), size = arg("size", USUAL), verbose = process.argv.includes("-v");
const gap = Number(arg("gap", "5")) * 10;
if (!isSize(size)) throw new Error("size: " + Object.keys(SIZES).join(" "));
const limit = Number(arg("minutes", String(SIZES[size].minutes))) * 600;
const effort = arg("effort", "low") as Effort;
if (!EFFORTS.includes(effort)) throw new Error("effort: " + EFFORTS.join(" "));
const isModel = (s: string): s is Model => (MODELS as readonly string[]).includes(s);
for (const s of sides) if (!isModel(s) && !["easy", "normal", "hard"].includes(s)) throw new Error(`no player "${s}". Choose from: easy normal hard ${MODELS.join(" ")}`);
const provider = pickProvider();
if (!provider) throw new Error("no LLM available");

const sim = new Sim(seed, sides.map((s) => ({ name: s, incomeMul: isModel(s) ? 1 : levelIncome(s as Level) })), size);
const rec = new Recorder(sim, { version: version(), seed, wait: false, players: sides.map((s) => (isModel(s) ? { name: s, who: "model", incomeMul: 1, model: s, effort, gap: gap / 10, style: "" } : { name: s, who: "script", incomeMul: levelIncome(s as Level), level: s })) });
const disk = new ToFolder(rec, Folder.make(seed, sides, undefined, undefined, undefined, sim.map.size.name), (why) => console.log(`cannot save the recording: ${why}. The match goes on, and I keep trying`));
const stats = sides.map(() => ({ turns: 0, ms: 0, fails: 0, orders: 0, rejected: 0, out: 0, cost: 0 }));
const script = sides.map((s, i) => (isModel(s) ? null : new SkirmishAI(sim, i, s as Level)));
const llm = sides.map((s, i) => {
  if (!isModel(s)) return null;
  const c = new LlmCommander(sim, i), system = buildBrief(sim, i, "");
  rec.brief(i, system);
  return { c, session: provider.open({ model: s, effort, system }), readyAt: 0, next: 0, apply: null as (() => void) | null };
});

/** The match stops here. All there is of it is saved. */
const stop = () => { for (const l of llm) l?.session.close(); rec.close(); disk.save(); };
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) process.on(signal, () => { stop(); console.log(disk.verdict()); process.exit(code); });

try { while (!sim.over && sim.tick < limit) {
  await Promise.all(llm.map(async (l, i) => {
    if (!l || sim.tick < l.readyAt) return;
    if (l.apply) { l.apply(); l.apply = null; return; } // the next report must show what these orders did
    if (sim.tick < l.next) return;
    const st = stats[i]!;
    const report = l.c.report(), { turn } = l.c;
    rec.report(i, turn, report);
    try {
      const r = await l.session.turn(report);
      st.turns++; st.ms += r.ms; st.out += r.outTokens; st.cost += r.costUsd ?? 0;
      const answered = sim.tick + Math.round(r.ms / 100);
      rec.answer(i, turn, r, answered);
      l.next = Math.max(answered, sim.tick + gap);
      l.readyAt = answered;
      l.apply = () => { const ok = l.c.execute(r.reply, r.unread); rec.orders(i, turn, l.c.outcomes, r.unread); if (verbose && l.c.failed.length) console.log(`    REJECTED ${l.c.failed.join(" | ")}`); st.orders += r.reply.orders.length; st.rejected += r.reply.orders.length - ok.length; if (verbose) console.log(`${(sim.time / 60).toFixed(1)}m ${sides[i]} ${r.ms}ms | ${r.reply.plan}\n    ${ok.join(" | ")}${r.reply.say ? `\n    says: ${r.reply.say}` : ""}`); };
    } catch (e) { st.fails++; l.c.fail(String(e)); l.readyAt = sim.tick + 30; rec.failed(i, turn, String(e), (e as { turn?: Partial<TurnInfo> }).turn, st.fails > 12 ? sim.tick : l.readyAt); if (verbose || st.fails < 4) console.log("turn failed:", String(e).slice(0, 200)); if (st.fails > 12) throw e; }
  }));
  for (const s of script) s?.tick();
  sim.step();
  rec.note();
  sim.fx.length = 0;
  if (sim.tick % 50 === 0) { disk.save(); await Bun.sleep(0); } // the pause lets Ctrl-C in when no model plays
  if (sim.tick % 1200 === 0) console.log(`${sim.tick / 600} min  ` + sim.players.map((p) => `${p.name}: +${p.incM.toFixed(0)}M +${p.incE.toFixed(0)}E ${p.count} units, killed ${p.stats.killed}, lost ${p.stats.lost}`).join("  |  "));
} } catch (e) { stop(); console.log(disk.verdict()); throw e; }
rec.end("limit");
stop();
console.log(sim.over ? `WINNER ${sides[sim.over.winner] ?? "nobody"} after ${(sim.time / 60).toFixed(1)} min` : `no winner after ${(sim.time / 60).toFixed(1)} min`);
stats.forEach((s, i) => { if (llm[i]) console.log(`${sides[i]}: ${s.turns} turns, ${(s.ms / Math.max(1, s.turns) / 1000).toFixed(1)} s each, ${Math.round(s.out / Math.max(1, s.turns))} tokens out, ${s.orders} orders (${s.rejected} rejected), ${s.fails} failed turns, $${s.cost.toFixed(2)}`); });
console.log(disk.verdict());
process.exit(0);
