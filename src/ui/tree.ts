/** The tech tree: what makes what, from the commander to the last of level 3. All but where each thing stands comes from the table of units. */
import { iconUrl } from "../render/icons.ts";
import { DEFS, DEF_IDS, TICK, type DefId, type UnitDef } from "../sim/defs.ts";
import type { Sim } from "../sim/sim.ts";
import { el } from "./hud.ts";

/** What one of these can make, or turn into. */
const gives = (d: UnitDef): DefId[] => d.build?.options ?? (d.grows ? [d.grows.to] : []);
/** Who can make it. */
export const makersOf = (id: DefId): DefId[] => DEF_IDS.filter((m) => gives(DEFS[m]).includes(id));
/** The first who makes each thing when one goes step by step from what there is. */
function steps(start: DefId[]): Map<DefId, DefId | null> {
  const from = new Map<DefId, DefId | null>(start.map((id) => [id, null]));
  for (const id of from.keys()) for (const to of gives(DEFS[id])) if (!from.has(to)) from.set(to, id);
  return from;
}
/** The same from the commander, whom nobody makes. */
const FROM = steps(["commander"]);
/** The way from the commander to something, with both of them. */
export const wayTo = (id: DefId, from = FROM): DefId[] => { const by = from.get(id); return by ? [...wayTo(by, from), id] : [id]; };

/** How many finished ones a side has of each type. */
export type Have = Map<DefId, number>;
export function owned(sim: Sim, side: number): Have {
  const n: Have = new Map();
  for (const u of sim.units) if (u.owner === side && !u.dead && u.progress >= 1) n.set(u.def.id, (n.get(u.def.id) ?? 0) + 1);
  return n;
}
/** The side it is about, in a match. */
export interface Side { name: string; have: Have }
/** Whether it can be started with what a side has. */
const can = (id: DefId, have: Have): boolean => makersOf(id).some((m) => have.has(m));
/** What is left to make on the way to something, itself last. From the commander when there is nothing to begin with. */
export function ahead(id: DefId, have: Have | null): DefId[] {
  const from = steps([...(have?.keys() ?? [])].filter((k) => k !== id)); // who made the one a side has may be gone
  return wayTo(id, from.has(id) ? from : FROM).slice(1);
}

const W = 84, H = 60;
const COL = [0, 124, 224, 324, 424, 564, 664, 764, 904, 1004], ROW = [44, 137, 215, 295, 369, 449];
/** Where each thing stands: a column and a row, or half way between two rows. The way to the Forge is one straight line. */
const AT: Record<DefId, [col: number, row: number]> = {
  commander: [0, 2.5],
  solar: [1, 0], silo: [2, 0], fabricator: [3, 0], mex: [4, 0], mex_2: [5, 0], fusion: [7, 0],
  laser_tower: [1, 1], aa_tower: [2, 1], radar: [3, 1], bastion: [7, 1],
  land_factory: [1, 2.5], engineer: [2, 2], scout: [3, 2], raider: [4, 2], tank: [2, 3], artillery: [3, 3], flak: [4, 3],
  land_factory_2: [5, 2.5], heavy_tank: [6, 2], sniper: [6, 3], heavy_flak: [6, 1], engineer_2: [7, 2.5], forge: [8, 2.5], jotun: [9, 2], fenrir: [9, 3],
  air_factory: [1, 4.5], fighter: [2, 4], bomber: [2, 5], air_factory_2: [5, 4.5], heavy_fighter: [6, 4], heavy_bomber: [6, 5],
};
const spot = (id: DefId) => { const [c, r] = AT[id]; return { x: COL[c]!, y: (ROW[Math.floor(r)]! + ROW[Math.ceil(r)]!) / 2 }; };
/** What the commander's lines go to together. */
const GROUPS: { name: string; ids: DefId[] }[] = [{ name: "Economy", ids: ["solar", "silo", "fabricator", "mex"] }, { name: "Defence and radar", ids: ["laser_tower", "aa_tower", "radar"] }];
const box = (ids: DefId[]) => { const a = spot(ids[0]!), b = spot(ids.at(-1)!); return { x: a.x - 8, y: a.y - 19, w: b.x + W - a.x + 16, h: H + 25 }; };

/** The lines as SVG, with those of `way` lit up and on top. */
function lines(way: DefId[]): string {
  const all = [...FROM].flatMap(([to, from]) => (from ? [{ from, to, up: !!DEFS[to].from, lit: way.includes(from) && way.includes(to) }] : []));
  // an upgrade is dashed, and lies under the lines to the units
  return `<svg width="100%" height="100%" aria-hidden="true">${all.sort((a, b) => +a.lit - +b.lit || +b.up - +a.up).map(({ from, to, up, lit }) => {
    const a = spot(from), b = spot(to), y = a.y + H / 2, end = b.y + H / 2, out = a.x + W, gap = (out + COL[AT[from][0] + 1]!) / 2, right = b.x > gap, group = GROUPS.find((g) => g.ids.includes(to));
    const beside = Math.abs(AT[from][1] - AT[to][1]) === 0.5; // it hangs on the line out of its factory
    const x = beside ? b.x + W / 2 : right ? (group ? box(group.ids).x : b.x) : b.x + W, tip = beside ? (end < y ? b.y + H : b.y) : end;
    const d = beside ? `M${out} ${y}H${x}V${tip}` : `M${out} ${y}${end === y ? "" : `H${gap}V${end}`}H${x}`, head = beside ? (end < y ? "l-4 6h8z" : "l-4 -6h8z") : right ? "l-7 -4v8z" : "l7 -4v8z";
    return `<g class="${up ? "up " : ""}${lit ? "lit" : ""}"><path d="${d}"/><path class="head" d="M${x} ${tip}${head}"/>${up ? `<text x="${(COL[4]! + W + COL[5]!) / 2}" y="${y - 6}">upgrade</text>` : ""}</g>`;
  }).join("")}</svg>`;
}

const many = (n: number) => Math.round(n).toLocaleString("en");
const HITS = { ground: "only the ground", air: "only aircraft", both: "ground and aircraft" };
/** What a weapon does. A shot waits for the next step of the match, on average half of one. How often an aircraft gets to shoot depends on how it flies, so there it is what one bomb or missile does. */
function hurts(w: NonNullable<UnitDef["weapon"]>, air: boolean): string {
  const each = (n: number) => many(air ? n : n / (w.reload + TICK / 2));
  return `${w.kind === "bomb" ? "" : `range ${w.range}, `}${each(w.damage)} damage${air ? ` a ${w.kind}` : "/s"}${w.toUnits ? ` (${each(w.toUnits)} to units)` : ""}, hits ${HITS[w.hits]}`;
}
/** What there is to say about one of them. */
function facts(id: DefId): [string, string][] {
  const d = DEFS[id], from = FROM.get(id), m = from ? DEFS[from] : null, power = m?.build?.power ?? m?.grows?.power ?? 0;
  return [
    ...(m ? [["Price", `${many(d.metal)} metal, ${many(d.energy)} energy`], ["Time", `${many(d.work / power)} s ${d.from ? "by itself" : `with one ${m.name}`}`], ["Made by", d.from ? `an upgrade of the ${m.name}` : makersOf(id).map((k) => DEFS[k].name).join(", ")]] as [string, string][] : []),
    ["Hit points", many(d.hp)],
    ...(d.weapon ? [["Weapon", hurts(d.weapon, d.cls === "air")] as [string, string]] : []),
  ];
}

/** The dialog. It lights up the way to what one points at. */
export class Tree {
  /** what was looked at last. To begin with the end of the longest way */
  private id: DefId = "jotun";
  private side: Side | null = null;
  private color = "";
  private readonly tiles = new Map<DefId, HTMLElement>();
  private readonly lines = el("div", { className: "lines" });
  private readonly about = el("section", { className: "about", ariaLive: "polite" });

  constructor(private readonly dialog: HTMLDialogElement) {
    // the controls of the match hear no key from inside a dialog
    dialog.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "u" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) dialog.close(); });
  }

  /** @param at what to begin with */
  toggle(color: string, side: Side | null, at: DefId = this.id): void {
    if (this.dialog.open) return this.dialog.close();
    const have = side?.have ?? null, you = side?.name === "You";
    this.side = side; this.color = color; this.tiles.clear();
    for (const id of Object.keys(AT) as DefId[]) {
      const { x, y } = spot(id), n = have?.get(id), show = () => { if (this.id !== id) this.show(id); }, point = () => { show(); tile.focus({ preventScroll: true }); }; // the ring of the keys goes along with the pointer, once it moves: when the dialog opens, it lies on some tile
      const tile = el("button", { type: "button", className: have && !n && !can(id, have) ? "far" : "", style: `left:${x}px;top:${y}px`, onclick: point, onfocus: show, onpointermove: (e: PointerEvent) => { if (e.movementX || e.movementY) point(); } }, el("img", { src: iconUrl(id, color), alt: "" }), DEFS[id].name, el("b", { textContent: n ? String(n) : "" }));
      this.tiles.set(id, tile);
    }
    const levels = [[1, 4], [5, 7], [8, 9]].map(([a, b], i) => el("div", { className: "level", style: `left:${COL[a!]! - 14}px;width:${COL[b!]! + W + 28 - COL[a!]!}px` }, `Level ${i + 1}`));
    const groups = GROUPS.map(({ name, ids }) => { const { x, y, w, h } = box(ids); return el("div", { className: "group", style: `left:${x}px;top:${y}px;width:${w}px;height:${h}px` }, name); });
    const names = ([["Land", "land_factory"], ["Air", "air_factory"]] as const).map(([name, id]) => { const { x, y } = spot(id); return el("div", { className: "band", style: `left:${x}px;top:${y - 18}px` }, name); });
    this.dialog.replaceChildren(
      el("header", {}, el("h2", { textContent: "Tech tree" }), el("p", { textContent: side ? `The number is how many ${you ? "you have" : `${side.name} has`}. What is pale takes something ${you ? "you do" : "it does"} not have yet.` : "Point at something to see the way to it, and what that costs." }), el("button", { type: "button", className: "go", onclick: () => this.dialog.close() }, side ? "Back to the match" : "Close")),
      el("div", { className: "wide" }, el("div", { className: "chart", style: `width:${COL.at(-1)! + W + 14}px;height:${ROW.at(-1)! + H + 8}px` }, ...levels, ...groups, ...names, this.lines, ...this.tiles.values())),
      this.about,
    );
    this.show(at);
    this.dialog.showModal();
    this.tiles.get(at)!.focus();
  }

  private show(id: DefId): void {
    this.id = id;
    const d = DEFS[id], { side } = this, have = side?.have ?? null, way = wayTo(id), left = ahead(id, have), first = left.slice(0, -1).map((k) => DEFS[k].name), n = have?.get(id);
    for (const [k, b] of this.tiles) { b.classList.toggle("way", way.includes(k)); b.classList.toggle("on", k === id); }
    this.lines.innerHTML = lines(way);
    const sum = (what: "metal" | "energy") => many(left.reduce((s, k) => s + DEFS[k][what], 0)), all = `it costs ${sum("metal")} metal and ${sum("energy")} energy`;
    const now = [n ? `${side!.name === "You" ? "You have" : `${side!.name} has`} ${n}.` : "", first.length ? (have ? `First: ${first.join(", then ")}. With ${first.length > 1 ? "those" : "that"} ${all}.` : `With all that comes before it, ${all}.`) : have && !n && can(id, have) ? "Nothing has to come first." : ""].filter(Boolean).join(" ");
    this.about.replaceChildren(
      el("img", { src: iconUrl(id, this.color), alt: "" }),
      el("div", {}, el("h3", { textContent: d.name }), el("p", { textContent: d.role }), el("p", { className: first.length ? "yet" : "fine", textContent: now })),
      el("dl", {}, ...facts(id).flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })])),
    );
  }
}
