import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMessage } from "@anthropic-ai/sdk/lib/parser";
import { ReplySchema, parseReply, type TurnInfo, type TurnResult, type Unread } from "../src/llm/schema.ts";

/** The first one is the fallback when a saved choice is gone. */
export const MODELS = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2", "claude-opus-5-5", "claude-opus-5"] as const;
export const EFFORTS = ["low", "medium", "high"] as const;
export type Model = (typeof MODELS)[number];
export type Effort = (typeof EFFORTS)[number];

/** One LLM side in one match. Keeps a short running conversation, so the model remembers its last turns. What a failed turn is known by is on the error, as `turn`. */
export interface Session { turn(report: string): Promise<TurnResult>; close(): void }
export interface Provider { name: string; open(o: { model: Model; effort: Effort; system: string }): Session }

/** Start over after this many turns. The model's own notes, repeated in every report, carry the thread. */
const TURNS_PER_CONVERSATION = 14;
const TIMEOUT_MS = 90_000;
const OLD = `the last one had ${TURNS_PER_CONVERSATION} turns`, FAILED = "the turn before failed";

/** All that the model read, also what it had read before. */
interface Usage { input_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null; output_tokens?: number }
const tokensIn = (u?: Usage) => (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);
/** The same error, with what is known of the turn, besides what it had already. */
const failed = (e: unknown, turn: Partial<TurnInfo>) => (e instanceof Error ? Object.assign(e, { turn: { ...(e as { turn?: Partial<TurnInfo> }).turn, ...turn } }) : e);

// ------------------------------------------------------------ Claude Code CLI

const cwd = mkdtempSync(join(tmpdir(), "idavoll-llm-"));

/** A `claude -p` process that is already started and waits for messages: saves about 4 s per turn. */
class CliProcess {
  turns = 0;
  private p: Bun.Subprocess<"pipe", "pipe", "ignore">;
  private rd: ReadableStreamDefaultReader<Uint8Array>;
  private buf = "";
  private dec = new TextDecoder();
  private cost = 0;

  constructor(o: { model: Model; effort: Effort; system: string }) {
    // a key would win over the login, and the match would be billed to the API
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_(API_KEY|AUTH_TOKEN)|CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SESSION.*|SSE_PORT|CHILD.*)|MAX_THINKING_TOKENS)$/.test(k)));
    this.p = Bun.spawn([
      "claude", "-p", "--model", o.model, "--effort", o.effort, "--system-prompt", o.system,
      // a player, not an agent: no tools, no MCP, no settings, nothing saved
      "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--settings", '{"autoMemoryEnabled":false}', "--no-session-persistence",
      "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    ], { cwd, env, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    this.rd = this.p.stdout.getReader();
  }

  async ask(text: string): Promise<{ text: string; inTokens: number; outTokens: number; costUsd: number }> {
    this.turns++;
    this.p.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n");
    this.p.stdin.flush();
    for (;;) {
      const nl = this.buf.indexOf("\n");
      if (nl < 0) {
        const { value, done } = await this.rd.read();
        if (done) throw new Error("the claude process ended. Is Claude Code logged in? Try: claude -p hi");
        this.buf += this.dec.decode(value, { stream: true });
        continue;
      }
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      const e = JSON.parse(line) as { type: string; is_error?: boolean; result?: string; total_cost_usd?: number; usage?: Usage };
      if (e.type !== "result") continue;
      const total = e.total_cost_usd ?? this.cost, spent = Math.max(0, total - this.cost); // reported as a running total
      this.cost = total;
      // it is paid for all the same
      if (e.is_error) throw failed(new Error(e.result || "claude reported an error"), { ...(e.usage && { inTokens: tokensIn(e.usage), outTokens: e.usage.output_tokens ?? 0 }), ...(e.total_cost_usd !== undefined && { costUsd: spent }) });
      return { text: e.result ?? "", inTokens: tokensIn(e.usage), outTokens: e.usage?.output_tokens ?? 0, costUsd: spent };
    }
  }
  kill(): void { this.p.kill(); }
}

export const cliProvider: Provider = {
  name: "Claude Code login",
  open(o) {
    let now = new CliProcess(o), spare: CliProcess | null = null, closed = false, fresh: string | undefined;
    return {
      async turn(report) {
        if (closed) throw new Error("session closed");
        if (now.turns >= TURNS_PER_CONVERSATION) { now.kill(); now = spare ?? new CliProcess(o); spare = null; fresh = OLD; }
        if (now.turns === TURNS_PER_CONVERSATION - 2) spare ??= new CliProcess(o);
        const t0 = performance.now(), unread: Unread[] = [], ms = () => Math.round(performance.now() - t0), why = fresh;
        let r: Awaited<ReturnType<CliProcess["ask"]>> | undefined;
        fresh = undefined;
        try {
          r = await withTimeout(now.ask(report));
          return { reply: parseReply(r.text, unread), unread, ...r, ms: ms(), fresh: why };
        } catch (e) {
          // a broken or late process cannot be trusted to line up answers again
          if (!(e instanceof SyntaxError) && !closed) { now.kill(); now = spare ?? new CliProcess(o); spare = null; fresh = FAILED; }
          throw failed(e, { ...r, ms: ms(), fresh: why });
        }
      },
      close() { closed = true; now.kill(); spare?.kill(); },
    };
  },
};

// -------------------------------------------------------------- Anthropic API

export function apiProvider(client = new Anthropic()): Provider {
  return {
    name: "Anthropic API",
    open(o) {
      let messages: Anthropic.MessageParam[] = [], turns = 0;
      const abort = new AbortController();
      return {
        async turn(report) {
          let r: Anthropic.Message | undefined, fresh = turns && !messages.length ? FAILED : undefined; // only a turn that went well is kept
          if (turns++ >= TURNS_PER_CONVERSATION) {
            const held = messages.length / 2, lost = TURNS_PER_CONVERSATION - held;
            if (held) fresh = lost ? `the last one had ${held} turn${held > 1 ? "s" : ""}, and ${lost} failed` : OLD;
            messages = []; turns = 1;
          }
          const t0 = performance.now(), next: Anthropic.MessageParam[] = [...messages, { role: "user", content: report }];
          const info = () => ({ ms: Math.round(performance.now() - t0), costUsd: null, fresh, ...(r && { text: r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""), inTokens: tokensIn(r.usage), outTokens: r.usage.output_tokens }) });
          const ask = { model: o.model, max_tokens: 16000, system: o.system, cache_control: { type: "ephemeral" as const }, output_config: { effort: o.effort, format: zodOutputFormat(ReplySchema) }, messages: next };
          try {
            // what client.messages.parse() does, in two steps: when it cannot read an answer, the answer is lost
            r = await client.messages.create(ask, { signal: abort.signal, timeout: TIMEOUT_MS });
            const m = parseMessage(r, ask, { logger: console });
            if (m.stop_reason !== "end_turn" || !m.parsed_output) throw new Error(`no usable answer (${m.stop_reason})`);
            messages = [...next, { role: "assistant", content: m.content }];
            return { reply: m.parsed_output, unread: [], text: "", inTokens: 0, outTokens: 0, ...info() };
          } catch (e) { throw failed(e, info()); }
        },
        close() { abort.abort(); },
      };
    },
  };
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let t: Timer;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(`no answer within ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS); })]).finally(() => clearTimeout(t));
}

/** LLM_PROVIDER=cli|api decides; otherwise an API key wins when set, then the claude CLI. */
export function pickProvider(): Provider | null {
  const want = process.env.LLM_PROVIDER;
  const key = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
  if (want === "api" || (want !== "cli" && key)) return apiProvider();
  return Bun.which("claude") ? cliProvider : null;
}
