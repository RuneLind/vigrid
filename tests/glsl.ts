/** Asks how something changes from pixel to pixel. A lookup does so too, to know how small a copy of the picture will do, unless it is told. */
const ASKS = /^(dFdx|dFdy|fwidth|texture(?!Size$|(Proj)?(Lod|Grad)(Offset)?$)\w*)$/;
/** Give the same answer to the same question. The last two are macros of three.js, the only ones with arguments that are understood. */
const PURE = /^(float|int|bool|vec[234]|abs|floor|fract|mod|min|max|clamp|mix|step|length|dot|saturate|whiteComplement)$/;
const MACROS = ["saturate( a ) clamp( a, 0.0, 1.0 )", "whiteComplement( a ) ( 1.0 - saturate( a ) )"];
const WORD = /^[A-Za-z_]\w*$/, SETS = /^([-+*/%&|^]|<<|>>)?=$/, COUNTS = /^(\+\+|--)$/, FORKS = /^(\?|&&|\|\|)$/;
const TOKEN = /[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[uf]?|<<=|>>=|&&|\|\||<<|>>|[-+*/%&|^<>=!]=|\+\+|--|\S/gi;

type Code = string[];
type Loop = { k: "loop"; first: Code; c: Code; next: Code; body: Step; code: Code; names: string[] };
type Step = { k: "run"; e: Code } | { k: "leave"; how: string; e: Code } | { k: "block"; all: Step[] } | { k: "if"; c: Code; a: Step; b: Step } | Loop;
/** outs: it also answers through what it is given. names: what it is given and declares. sure: those of them that are certain to be the same for all four pixels. */
interface Fn { name: string; outs: boolean; code: Code; names: string[]; sure: Set<string>; body: Step }

/** The shader as a graphics card reads it, with `#if` and `#define` worked out. */
function plain(source: string): string {
  if (source.includes("\\")) throw new Error("a line that goes on in the next is not understood");
  const is = new Map([["GL_ES", "1"], ["__VERSION__", "300"]]), open: { on: boolean; done: boolean }[] = [], out: string[] = [];
  const swap = (s: string): string => { const r = s.replace(/\b[A-Za-z_]\w*/g, (w) => is.get(w) ?? w); return r === s ? s : swap(r); };
  const has = (w: string) => { if (!is.has(w) && /^(GL_|__)/.test(w)) throw new Error(`only the graphics card knows ${w}`); return is.has(w); };
  const holds = (s: string): boolean => {
    const sum = swap(s.replace(/\bdefined\s*\(?\s*(\w+)\s*\)?/g, (_, w: string) => `${+has(w)}`)).replace(/\b[A-Za-z_]\w*/g, (w) => `${+has(w)}`);
    if (sum.includes("/")) throw new Error("a division is not understood"); // it drops the remainder, here it would not
    return !!new Function(`return ${sum}`)();
  };
  for (const line of source.replace(/\/\*[^]*?\*\/|\/\/.*/g, " ").split(/[\r\n]+/)) {
    const [, word, rest = ""] = /^\s*#\s*(\w+)\s*(.*)/.exec(line) ?? [], live = open.every((o) => o.on), top = open.at(-1)!;
    if (!word) { if (live) out.push(swap(line)); }
    else if (word === "endif") open.pop();
    else if (word === "else" || word === "elif") { top.on = !top.done && (word === "else" || holds(rest)); top.done ||= top.on; }
    else if (word.startsWith("if")) { const on = word === "if" ? holds(rest) : has(rest.trim()) === (word === "ifdef"); open.push({ on, done: on }); }
    else if (live && word !== "version") {
      const [, name, body] = /^(\w+)(?![\w(])\s*(.*)/.exec(rest) ?? [];
      if (word !== "define" || (!name && !MACROS.includes(rest.trim()))) throw new Error(`not understood: ${line}`);
      if (name) is.set(name, body!);
    }
  }
  return out.join("\n");
}

/** The first place from i on, outside all brackets, where this holds. `?` and `:` are brackets too: between them an `=` and a comma may stand bare. */
function find(t: Code, is: (w: string) => boolean, i = 0): number {
  for (let deep = 0; i < t.length; i++) { if (!deep && is(t[i]!)) return i; if (/^[([{?]$/.test(t[i]!)) deep++; else if (/^[)\]}:]$/.test(t[i]!)) deep--; }
  return -1;
}
const cut = (t: Code, mark: string): Code[] => { const i = find(t, (w) => w === mark); return i < 0 ? [t] : [t.slice(0, i), ...cut(t.slice(i + 1), mark)]; };
/** The last name there, outside all brackets. */
function last(e: Code): string { let name = ""; for (let i = 0; (i = find(e, (w) => WORD.test(w), i)) >= 0; i++) name = e[i]!; return name; }
/** The variables that are declared there. */
const declared = (e: Code): string[] => (WORD.test(e[0] ?? "") && WORD.test(e[e[1] === "[" ? find(e, (w) => w === "]", 2) + 1 : 1] ?? "") ? cut(e, ",").map((p) => last(cut(p, "=")[0]!)) : []);
/** Does anyone leave from in there? far: leaving a loop does not count, only dropping the pixel or leaving the function. */
const leaves = (s: Step, far = false): boolean =>
  s.k === "leave" ? !far || s.how === "return" || s.how === "discard" : s.k === "block" ? s.all.some((x) => leaves(x, far)) : s.k === "if" ? leaves(s.a, far) || leaves(s.b, far) : s.k === "loop" && leaves(s.body, true);

/**
 * What a finished shader asks about the pixels beside a pixel in places where those may not ask along, so that a graphics
 * card can answer anything. It works on four pixels at a time and compares them. That fails after some of the four have
 * gone another way or were dropped. So this lists every question, unless it is certain that all four get there. They do
 * when all that decides about it is the same for them: numbers, uniforms, constants, and variables set once from these.
 * @param same what comes from the corners of a triangle and still is the same all over it, like `vInst` or `vInfo.z`
 */
export function alone(source: string, same: readonly string[] = []): string[] {
  const t = plain(source).match(TOKEN) ?? [], fns: Fn[] = [], is = (name: string) => fns.some((f) => f.name === name);
  /** outside all functions: every name, and those that are the same for all four */
  const outer = new Set<string>(), sure = new Set(["true", "false"]);
  let i = 0;
  const upTo = (mark: string): Code => { const a = i, b = find(t, (w) => w === mark, i); if (b < 0) throw new Error(`no ${mark} after ${t.slice(a, a + 9).join(" ")}`); i = b + 1; return t.slice(a, b); };
  const step = (names: string[]): Step => {
    const from = i, was = names.length, w = t[i]!, own = (e: Code): Code => { names.push(...declared(e)); return e; };
    if (/^(do|switch)$/.test(w)) throw new Error(`${w} is not understood`);
    if (w === "{") { const all: Step[] = []; for (i++; t[i] !== "}"; ) all.push(step(names)); i++; return { k: "block", all }; }
    if (w === "if" || w === "for" || w === "while") {
      i += 2; const head = upTo(")");
      if (w === "if") { const a = step(names); return { k: "if", c: head, a, b: t[i] === "else" ? (i++, step(names)) : { k: "block", all: [] } }; }
      const [first, c, next] = (w === "for" ? cut(head, ";") : [[], head, []]).map(own), body = step(names);
      return { k: "loop", first: first!, c: c!, next: next!, body, code: t.slice(from, i), names: names.slice(was) };
    }
    const e = upTo(";");
    return /^(return|discard|break|continue)$/.test(w) ? { k: "leave", how: w, e: e.slice(1) } : { k: "run", e: own(e) };
  };
  while (i < t.length) {
    const from = i, end = find(t, (w) => w === ";" || w === "(" || w === "=", i), name = t[end - 1]!;
    if (t[end] !== "(") { const e = upTo(";"); for (const n of declared(e)) { outer.add(n); for (const s of e.includes("in") ? same.filter((s) => s.split(".")[0] === n) : e.includes("uniform") || e.includes("const") ? [n] : []) sure.add(s); } continue; }
    i = end + 1; const args = cut(upTo(")"), ",");
    if (name === "layout") continue;
    if (t[i] === ";") { i++; continue; }
    const names = args.map(last), body = step(names); fns.push({ name, outs: args.some((a) => a.includes("out") || a.includes("inout")), code: t.slice(from, i), names, sure: new Set(), body });
  }

  /** How many times a variable is changed there. */
  const changes = (name: string, code: Code): number => code.filter((w, n) => {
    if (code[n + 1] === "(" && (w === "modf" || fns.some((f) => f.outs && f.name === w))) return code.slice(n + 2, find(code, (x) => x === ")", n + 2)).includes(name);
    if (w !== name || code[n - 1] === ".") return false;
    let a = n - 1, b = n + 1;
    while (code[a] === "(") a--;
    while (/^[).[]$/.test(code[b] ?? "")) b = code[b] === ")" ? b + 1 : code[b] === "." ? b + 2 : find(code, (x) => x === "]", b + 1) + 1;
    return SETS.test(code[b] ?? "") || COUNTS.test(code[a] ?? "") || COUNTS.test(code[b] ?? "");
  }).length;
  const once = (name: string, { code, names }: { code: Code; names: string[] }, times: number) => !outer.has(name) && names.filter((n) => n === name).length === 1 && changes(name, code) === times;
  /** Is this certain to be the same for all four? Only if each word in it is. */
  const certain = (e: Code, f: Fn): boolean => e.every((w, n) =>
    !WORD.test(w) || e[n - 1] === "." || (e[n + 1] === "(" ? PURE.test(w) && !is(w) : f.names.includes(w) ? f.sure.has(w) : sure.has(w) || (e[n + 1] === "." && sure.has(`${w}.${e[n + 2]}`))));

  /** the functions that are called from where not all four may be */
  const apart = new Set<string>(), found = new Set<string>();
  /** Goes through an expression. all: it is certain that all four are here. */
  const look = (e: Code, f: Fn, all: boolean): void => {
    for (const p of cut(e, ",")) p.forEach((w, n) => {
      if (p[n + 1] !== "(") return;
      const at = find(p, (x) => SETS.test(x) || FORKS.test(x)), from = SETS.test(p[at] ?? "") ? at + 1 : 0, before = p.slice(n < from ? 0 : from, n);
      if (all && (certain(before, f) || !before.some((x) => FORKS.test(x)))) return;
      if (is(w)) apart.add(w); else if (ASKS.test(w)) found.add(`${f.name}: ${w}(${p.slice(n + 2, find(p, (x) => x === ")", n + 2)).join("")})`);
    });
  };
  /** Goes through a step. Tells if it is certain that all four come out of it together, but for those who leave together, and if nobody does. */
  const go = (s: Step, f: Fn, all: boolean): { all: boolean; gone: boolean } => {
    let gone = false;
    if (s.k === "block") { for (const x of s.all) ({ all, gone } = go(x, f, all)); }
    else if (s.k === "if") {
      look(s.c, f, all);
      const one = all && certain(s.c, f), a = go(s.a, f, one), b = go(s.b, f, one);
      all &&= one ? (a.all || a.gone) && (b.all || b.gone) : !leaves(s.a) && !leaves(s.b); gone = a.gone && b.gone;
    } else if (s.k === "loop") {
      // they take the same turns when it counts from and to what is certain, and nobody leaves early
      const n = declared(s.first)[0] ?? "", start = certain(s.first.slice(find(s.first, (w) => w === "=") + 1), f);
      look(s.first, f, all); f.sure.add(n);
      const even = all && start && once(n, s, 2) && changes(n, s.next) === 1 && certain([...s.c, ...s.next], f) && !leaves(s.body);
      look(s.c, f, even); look(s.next, f, even); go(s.body, f, even); f.sure.delete(n);
      all &&= !leaves(s.body, true);
    } else {
      look(s.e, f, all);
      if (s.k === "leave") { gone = s.how === "return" || s.how === "discard"; if (s.how === "discard" && f.name !== "main") throw new Error(`discard in ${f.name} is not understood`); }
      else if (declared(s.e).length) for (const p of cut(s.e, ",")) { const [name, ...set] = cut(p, "="), n = last(name!); if (set.length === 1 && once(n, f, 1) && certain(set[0]!, f)) f.sure.add(n); }
    }
    return { all, gone };
  };
  for (let was = -1; was !== apart.size; ) { was = apart.size; for (const f of fns) go(f.body, f, !apart.has(f.name)); }
  return [...found];
}
