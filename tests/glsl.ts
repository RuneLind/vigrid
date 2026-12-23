/** Asks how something changes from pixel to pixel. `texture` does so to know how small a copy of the picture will do. */
const ASKS = /^(dFdx|dFdy|fwidth|texture(Proj)?(Offset)?)$/;
const WORD = /^[A-Za-z_]\w*$/, TOKEN = /[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[uf]?|<<=|>>=|&&|\|\||<<|>>|[-+*/%&|^<>=!]=|\+\+|--|\S/gi;

type Code = string[];
type Step = { k: "run"; e: Code } | { k: "return"; e: Code } | { k: "discard" } | { k: "break" } | { k: "block"; all: Step[] } | { k: "if"; c: Code; a: Step; b: Step } | { k: "loop"; first: Code; c: Code; next: Code; body: Step };
interface Fn { id: string; name: string; args: string[]; out: boolean[]; names: Set<string>; body: Step }
/** What became of the four pixels. lost: some were dropped or left the function, and the others go on. out: the same for a loop. ends: none gets past here. */
interface Way { lost: boolean; out: boolean; ends: boolean }

/** The shader as a graphics card reads it, with `#if` and `#define` worked out. A macro with arguments stays as it is, and looks like a function: it may only use those and what is in `pure`. */
function plain(source: string): string {
  if (source.includes("\\")) throw new Error("a line that goes on in the next is not understood");
  const pure = new Set(["clamp"]), is = new Map<string, string>(), open: { on: boolean; done: boolean }[] = [], out: string[] = [];
  const swap = (s: string): string => { const r = s.replace(/\b[A-Za-z_]\w*/g, (w) => is.get(w) ?? w); return r === s ? s : swap(r); };
  const holds = (s: string) => !!new Function(`return ${swap(s.replace(/\bdefined\s*\(?\s*(\w+)\s*\)?/g, (_, w: string) => (is.has(w) ? "1" : "0"))).replace(/\b[A-Za-z_]\w*/g, "0")}`)();
  for (const line of source.replace(/\/\*[^]*?\*\/|\/\/.*/g, " ").split("\n")) {
    const [, word, rest = ""] = /^\s*#\s*(\w+)\s*(.*)/.exec(line) ?? [], live = open.every((o) => o.on), top = open.at(-1)!;
    if (!word) { if (live) out.push(swap(line)); }
    else if (word === "endif") open.pop();
    else if (word === "else" || word === "elif") { top.on = !top.done && (word === "else" || holds(rest)); top.done ||= top.on; }
    else if (word.startsWith("if")) { const on = word === "if" ? holds(rest) : is.has(rest.trim()) === (word === "ifdef"); open.push({ on, done: on }); }
    else if (word === "define" && live) {
      const [, name, args, body] = /^(\w+)(\(.*?\))?\s*(.*?)\s*$/.exec(rest)!;
      if (!args) is.set(name!, body!); else if ((body!.match(/\b[A-Za-z_]\w*/g) ?? []).every((w) => pure.has(w) || args.split(/\W+/).includes(w))) pure.add(name!); else throw new Error(`not understood: ${line}`);
    } else if (live && word !== "version") throw new Error(`not understood: ${line}`);
  }
  return out.join("\n");
}

/** The first place from i on, outside all brackets, where this holds. */
function find(t: Code, is: (w: string) => boolean, i = 0): number {
  for (let deep = 0; i < t.length; i++) { if (!deep && is(t[i]!)) return i; if (/^[([{]$/.test(t[i]!)) deep++; else if (/^[)\]}]$/.test(t[i]!)) deep--; }
  return -1;
}
const cut = (t: Code, mark: string): Code[] => { const i = find(t, (w) => w === mark); return i < 0 ? [t] : [t.slice(0, i), ...cut(t.slice(i + 1), mark)]; };
/** The variable that is declared or changed there. */
function target(e: Code): string { let name = ""; for (let i = 0; (i = find(e, (w) => WORD.test(w), i)) >= 0; i++) if (e[i - 1] !== ".") name = e[i]!; return name; }

/**
 * What a finished shader asks about the pixels beside a pixel in places where those may not ask along, so that a graphics
 * card can answer anything. It works on four pixels at a time and compares them. That fails after some of the four have
 * gone another way or were dropped. This follows which values can differ among the four, through variables and functions,
 * and in doubt says that they do. Code that it cannot follow makes it fail.
 * @param same what comes from the corners of a triangle and still is the same all over it, like `vInst` or `vInfo.z`
 */
export function alone(source: string, same: readonly string[] = []): string[] {
  const t = plain(source).match(TOKEN) ?? [], from = new Set(["gl_FragCoord", "gl_FrontFacing", "gl_PointCoord"]), top = new Set<string>(), NOTHING: Step = { k: "block", all: [] };
  // the only one built in that also answers through what it is given
  const fns: Fn[] = [{ id: "modf", name: "modf", args: ["a", "b"], out: [false, true], names: new Set(["a", "b"]), body: NOTHING }];
  const odd = t.find((w) => /^(do|switch|varying|texture2D.*|textureCube.*)$/.test(w)); // the last three: the language before this one
  if (odd) throw new Error(`${odd} is not understood`);
  let i = 0;
  const upTo = (mark: string): Code => { const a = i, b = find(t, (w) => w === mark, i); if (b < 0) throw new Error(`no ${mark} after ${t.slice(a, a + 9).join(" ")}`); i = b + 1; return t.slice(a, b); };
  /** the variables declared there. One that is called like one outside is taken for the same. */
  const names = (e: Code): string[] => (WORD.test(e[0] ?? "") && WORD.test(e[1] ?? "") ? cut(e, ",").map((p) => target(cut(p, "=")[0]!)).filter((n) => !top.has(n)) : []);
  const step = (mine: Set<string>): Step => {
    const w = t[i]!, own = (e: Code): Code => { for (const n of names(e)) mine.add(n); return e; };
    if (w === "{") { const all: Step[] = []; for (i++; t[i] !== "}"; ) all.push(step(mine)); i++; return { k: "block", all }; }
    if (w === "if" || w === "for" || w === "while") {
      i += 2; const head = upTo(")");
      if (w === "if") { const a = step(mine); return { k: "if", c: head, a, b: t[i] === "else" ? (i++, step(mine)) : NOTHING }; }
      const [first, c, next] = w === "for" ? cut(head, ";") : [[], head, []];
      return { k: "loop", first: own(first!), c: c!, next: next!, body: step(mine) };
    }
    const e = upTo(";");
    return w === "return" ? { k: "return", e: e.slice(1) } : w === "discard" ? { k: "discard" } : w === "break" || w === "continue" ? { k: "break" } : { k: "run", e: own(e) };
  };
  while (i < t.length) {
    const end = find(t, (w) => w === ";" || w === "(" || w === "=", i), name = t[end - 1]!;
    if (t[end] !== "(") { const e = upTo(";"); if (!e.includes("uniform") && !e.includes("struct")) for (const n of names(e)) { top.add(n); if (e.includes("in") && !e.includes("flat")) from.add(n); } continue; }
    i = end + 1; const args = cut(upTo(")"), ",");
    if (name === "layout" || t[i] === ";") { if (t[i] === ";") i++; continue; }
    const mine = new Set(args.flatMap(names)); fns.push({ id: `${name}/${fns.length}`, name, args: args.map(target), out: args.map((a) => a.includes("out") || a.includes("inout")), names: mine, body: step(mine) });
  }

  /** variables that can differ among the four; functions that are called where not all four are, and whose answer differs whatever they are given */
  const vary = new Set<string>(), apart = new Set<string>(), own = new Set<string>(), found = new Set<string>();
  const key = (f: Fn, w: string) => (f.names.has(w) ? `${f.id} ${w}` : w);
  const differs = (e: Code, f: Fn): boolean => e.map((w, n) => {
    if (!WORD.test(w) || e[n - 1] === ".") return false;
    const yes = e[n + 1] === "(" ? own.has(w) : vary.has(key(f, w)) || (from.has(w) && !same.includes(w) && !(e[n + 1] === "." && same.includes(`${w}.${e[n + 2]}`)));
    if (yes && !f.names.has(w)) own.add(f.name);
    return yes;
  }).some(Boolean);
  /** Goes through an expression. div: not all four are here. */
  const look = (e: Code, f: Fn, div: boolean): void => {
    const list = cut(e, ","), set = find(e, (w) => /^([-+*/%&|^]|<<|>>)?=$/.test(w)), q = find(e, (w) => w === "?"), odd = div || differs(e, f);
    if (list.length > 1) { for (const x of list) look(x, f, div); return; }
    if (set > 0) { if (odd) vary.add(key(f, target(e.slice(0, set)))); look(e.slice(0, set), f, div); look(e.slice(set + 1), f, div); return; }
    if (div && (e.includes("++") || e.includes("--"))) vary.add(key(f, target(e)));
    if (q > 0) { let deep = 0; const c = e.slice(0, q), other = find(e, (w) => (w === "?" ? !++deep : w === ":" && !deep--), q + 1), d = div || differs(c, f); look(c, f, div); look(e.slice(q + 1, other), f, d); look(e.slice(other + 1), f, d); return; }
    for (const mark of ["||", "&&"]) { const p = cut(e, mark); let d = div; if (p.length > 1) { for (const x of p) { look(x, f, d); d ||= differs(x, f); } return; } }
    for (let n = 0; n < e.length; n++) {
      if (e[n] !== "(" && e[n] !== "[") continue;
      const to = find(e, (w) => w === ")" || w === "]", n + 1), name = e[n - 1] ?? "", inner = e.slice(n + 1, to), args = cut(inner, ",");
      look(inner, f, div);
      if (div && ASKS.test(name)) found.add(`${f.name}: ${name}(${inner.join("")})`);
      for (const g of fns) if (g.name === name) {
        if (div) apart.add(name);
        args.forEach((a, k) => { if (differs(a, f)) vary.add(key(g, g.args[k]!)); if (g.out[k] && (div || own.has(name) || differs(inner, f))) vary.add(key(f, target(a))); });
      }
      n = to;
    }
  };
  const go = (s: Step, f: Fn, div: boolean): Way => {
    const way: Way = { lost: false, out: false, ends: false };
    if (s.k === "run") look(s.e, f, div);
    else if (s.k === "break") return { lost: false, out: div, ends: true };
    else if (s.k === "return") { look(s.e, f, div); return { lost: div, out: false, ends: true }; }
    else if (s.k === "discard") { if (f.name !== "main") throw new Error(`discard in ${f.name} is not understood`); return { lost: div, out: false, ends: true }; }
    else if (s.k === "block") for (const x of s.all) { const r = go(x, f, div || way.lost || way.out); way.lost ||= r.lost; way.out ||= r.out; way.ends = r.ends; if (r.ends) break; }
    else if (s.k === "if") {
      look(s.c, f, div); const d = div || differs(s.c, f), a = go(s.a, f, d), b = go(s.b, f, d);
      way.ends = a.ends && b.ends;
      // when all four go the same way and it ends there, nobody comes from there
      for (const r of [a, b]) if (d || !r.ends) { way.lost ||= r.lost; way.out ||= r.out; }
    } else {
      look(s.first, f, div);
      for (let d = div, was = !d; d !== was; ) { was = d; look(s.c, f, d); d ||= differs(s.c, f); const r = go(s.body, f, d); way.lost = r.lost; d ||= r.lost || r.out; look(s.next, f, d); }
    }
    return way;
  };
  for (let was = -1, now = 0; was !== now; ) { found.clear(); for (const f of fns) go(f.body, f, apart.has(f.name)); was = now; now = vary.size + apart.size + own.size; }
  return [...found];
}
