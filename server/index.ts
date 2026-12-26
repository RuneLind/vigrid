import page from "../index.html";
import { Library, mayRead } from "./library.ts";
import { EFFORTS, MODELS, pickProvider, type Effort, type Model, type Session } from "./providers.ts";
import { Recordings } from "./recordings.ts";

const PORT = Number(process.env.PORT ?? 4747);
const HOST = process.env.HOST ?? "127.0.0.1";
/** Extra hostnames the page may be opened under, e.g. a tailnet name. */
const ALLOWED = new Set(["localhost", "127.0.0.1", "[::1]", HOST, ...(process.env.ALLOW_HOST ?? "").split(",").map((s) => s.trim()).filter(Boolean)]);

const provider = pickProvider();
const sessions = new Map<string, { s: Session; used: number; busy: boolean }>();
const MAX_SESSIONS = 4;
const IDLE_MS = 5 * 60_000;

setInterval(() => { for (const [id, e] of sessions) if (!e.busy && Date.now() - e.used > IDLE_MS) drop(id); }, 30_000);
function drop(id: string): void { sessions.get(id)?.s.close(); sessions.delete(id); }
function shutdown(): void { for (const id of [...sessions.keys()]) drop(id); process.exit(0); }
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

const recordings = new Recordings(), library = new Library();

/** LLM turns cost money and recordings fill the disk, so another website must not be able to start them through the visitor's browser. */
function foreign(req: Request): boolean {
  const host = req.headers.get("host") ?? "", origin = req.headers.get("origin");
  if (!ALLOWED.has(host.replace(/:\d+$/, ""))) return true;
  return !origin || new URL(origin).host !== host;
}
const post = (f: (body: any, req: Request) => Response | Promise<Response>, read = (req: Request): Promise<unknown> => req.json()) => ({
  POST: async (req: Request) => {
    if (foreign(req)) return Response.json({ error: "this page may not use the LLM or keep recordings" }, { status: 403 });
    try { return await f(await read(req), req); } catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e), turn: (e as { turn?: unknown }).turn }, { status: 502 }); }
  },
});

/** For the match page. */
const get = (f: (name: string, part: string) => Promise<Response>) => ({
  GET: async (req: Bun.BunRequest) => { const p = req.params as Record<string, string>; return mayRead(req, ALLOWED) ? f(p.name ?? "", p.part ?? "") : Response.json({ error: "only the game's own page may read recordings" }, { status: 403 }); },
});

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  idleTimeout: 120,
  maxRequestBodySize: 4 << 20,
  development: process.argv.includes("--hot") || process.env.NODE_ENV === "development",
  routes: {
    "/": page,
    "/api/llm": () => Response.json({ provider: provider?.name ?? null, models: MODELS, efforts: EFFORTS }),
    "/api/llm/open": post((b) => {
      if (!provider) return Response.json({ error: "no LLM available: log in to Claude Code or set ANTHROPIC_API_KEY" }, { status: 503 });
      if (!MODELS.includes(b.model) || !EFFORTS.includes(b.effort) || typeof b.system !== "string" || b.system.length > 40_000) return Response.json({ error: "bad request" }, { status: 400 });
      if (sessions.size >= MAX_SESSIONS) { const [oldest] = [...sessions].filter(([, e]) => !e.busy).sort((a, c) => a[1].used - c[1].used); if (oldest) drop(oldest[0]); else return Response.json({ error: "too many LLM sessions" }, { status: 429 }); }
      const id = crypto.randomUUID();
      sessions.set(id, { s: provider.open({ model: b.model as Model, effort: b.effort as Effort, system: b.system }), used: Date.now(), busy: false });
      return Response.json({ id });
    }),
    "/api/llm/turn": post(async (b) => {
      const e = sessions.get(b.id);
      if (!e) return Response.json({ error: "gone" }, { status: 410 });
      if (e.busy) return Response.json({ error: "still thinking" }, { status: 409 });
      if (typeof b.report !== "string" || b.report.length > 40_000) return Response.json({ error: "bad request" }, { status: 400 });
      e.busy = true;
      try { return Response.json(await e.s.turn(b.report)); } finally { e.busy = false; e.used = Date.now(); }
    }),
    "/api/llm/close": post((b) => { drop(b.id); return Response.json({ ok: true }); }),
    "/api/recording": post((b: Uint8Array, req) => recordings.add(new URL(req.url).searchParams, b), async (req) => new Uint8Array(await req.arrayBuffer())),
    "/api/recordings": get(async () => Response.json(await library.list(), { headers: { "cache-control": "no-store" } })),
    "/api/recordings/:name/:part": get((name, part) => library.file(name, part)),
  },
  fetch: () => new Response("not found", { status: 404 }),
});

console.log(`Idavoll: http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${server.port}   LLM: ${provider?.name ?? "none (log in to Claude Code or set ANTHROPIC_API_KEY)"}`);
