import { BIG } from "../ai/skirmish.ts";
import { DEFS, DEF_IDS, OUTSETS, OVERCHARGE, oneOf, type DefId } from "../sim/defs.ts";
import type { Sim } from "../sim/sim.ts";
import { LETTERS, sectorOf, sectorSide } from "./places.ts";

/** The part of the prompt that stays the same for the whole match: rules, unit table, map. */
export function buildBrief(sim: Sim, me: number, style: string): string {
  const units = DEF_IDS.map((id) => {
    const d = DEFS[id], w = d.weapon;
    const bits = [`${d.metal}M ${d.energy}E`, `hp ${d.hp}`];
    if (d.speed) bits.push(`speed ${d.speed}`);
    if (w) bits.push(`range ${w.range}${w.minRange ? ` (min ${w.minRange})` : ""}`, `dps ${Math.round(w.damage / w.reload)} vs ${w.hits}${w.toUnits ? `, but only ${Math.round(w.toUnits / w.reload)} vs units and commanders` : ""}`);
    return `- ${id}: ${d.role}. ${d.from ? `Upgrade of ${d.from}, at this price. ` : ""}${bits.join(", ")}`;
  }).join("\n");
  const factories = DEF_IDS.filter((id) => DEFS[id].cls === "building" && DEFS[id].build).map((id) => `${id} makes: ${DEFS[id].build!.options.filter((o) => !DEFS[o].from).join(", ")}.`).join(" ");
  const builders = DEF_IDS.filter((id) => DEFS[id].cls !== "building" && DEFS[id].build), can = (id: DefId) => DEFS[id].build!.options, shared = can(builders[0]!).filter((o) => builders.every((id) => can(id).includes(o)));
  const alone = builders.flatMap((id) => { const own = can(id).filter((o) => !shared.includes(o)); return own.length ? [` Only ${oneOf(id)} can start: ${own.join(", ")}. Any builder can assist one that has begun.`] : []; }).join("");
  const faster = +(DEFS.engineer_2.build!.power / DEFS.engineer.build!.power).toFixed(1);
  const upgrades = DEF_IDS.flatMap((id) => (DEFS[id].from ? [`A finished ${DEFS[id].from} becomes ${oneOf(id)} with {"do":"produce","who":"#31","what":"${id}"}.`] : [])).join(" ");

  // energy for each metal, and what a level 2 air factory takes per second, both on average over what is made
  const made = (id: DefId) => DEFS[id].build!.options.map((o) => DEFS[o]).filter((o) => !o.from), avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const perMetal = (id: DefId) => Math.round(avg(made(id).map((o) => o.energy / o.metal))), takes = (k: "metal" | "energy") => Math.round((avg(made("air_factory_2").map((o) => o[k] / o.work)) * DEFS.air_factory_2.build!.power) / 10) * 10;
  const up = DEFS.land_factory_2, wing = DEFS.air_factory_2, deep = DEFS.mex_2, plant = DEFS.fusion, rows: string[] = [];
  // of the cells of a sector so many make it water, cliff or broken ground
  const { size } = sim.map, n = size.cols / 16, many = (n * n * 26) / 64;
  for (let r = 0; r < 16; r++) {
    let s = String(r + 1).padStart(2) + " ";
    for (let c = 0; c < 16; c++) {
      let wet = 0, cliff = 0;
      for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const i = (r * n + z) * size.cols + c * n + x; if (sim.map.water[i]) wet++; else if (sim.map.blocked[i]) cliff++; }
      s += wet > many ? "~" : cliff > many ? "^" : wet + cliff > many ? "x" : ".";
    }
    rows.push(s);
  }
  const { mex, solar } = OUTSETS[sim.outset], opening = mex ? `Both sides begin with ${mex} mex and ${solar} solar, finished, near their commander. Opening that follows from that: commander builds land_factory, then more solar` : "Opening that works: commander builds 3 mex near home, 2 solar, land_factory, more solar";
  const home = sim.map.starts[me]!, foe = sim.map.starts[1 - me]!;
  const spots = sim.map.spots
    .map((s) => ({ s, d: Math.hypot(s.x - home.x, s.z - home.z) }))
    .sort((a, b) => a.d - b.d)
    .map(({ s, d }) => `${s.id}@${sectorOf(s.x, s.z, size)}(${Math.round(d)})`)
    .join(" ");

  return `You command one side in Idavoll, a real-time strategy game in the style of Supreme Commander and Beyond All Reason. The game keeps running while you think. Every few seconds you get a REPORT and answer with ORDERS. Destroy the enemy commander to win. If your commander dies you lose.
${style ? `\nHow to play this match: ${style}\n` : ""}
ECONOMY
Metal (M) and energy (E) flow in per second and are spent gradually while things are built. If either runs dry, ALL construction slows down together. Extractors (mex) on metal spots are the main metal income and solars the first energy source. As a rule of thumb each 1 M/s you spend needs ${perMetal("land_factory_2")} E/s, but on aircraft ${perMetal("air_factory_2")} E/s: an air_factory_2 at work takes about ${takes("metal")} M/s and ${takes("energy")} E/s. Storage is limited, so do not float: a full bar means you should build more factories, units or engineers.

UNITS AND STRUCTURES (cost, stats)
${units}
Builders (${builders.join(", ")}) can build: ${shared.join(", ")}.${alone} An engineer_2 builds ${faster} times as fast as an engineer.
${factories}
${upgrades} An upgrade goes through the queue. A factory makes nothing while its upgrade runs, but an extractor goes on mining, and several can be upgraded with one order that names them all, by id or by metal spot. The line EXTRACTORS in the report has both. Builders can assist. An upgrade is taken once, also with repeat on, and keeps the queue. Cancelling it gives back what it has cost so far, but only as much as your storage has room for: usually most of the energy of an extractor's upgrade, and less than half of a factory's.
Raiders are cheap map control and kill undefended extractors. For the same metal, heavy_tank beats tank, and bastion beats heavy_tank. sniper behind tanks beats heavy_tank, but loses to an army of tanks only. Artillery outranges towers but needs tanks in front; together they beat an army of tanks only, but lose to heavy_tank in fights below about 8000 M a side. Aircraft ignore terrain. For the same metal, heavy_fighter beats fighter and lives longer over aa_tower, but still loses to aa_tower, flak and heavy_flak. Against bomber, also with fighter around them, an army needs heavy_flak: one for every 3 or 4 of their aircraft, and at least one. flak for the same metal does much worse. If they have ground units too, make the rest of the army heavy_tank: with tank, or tank and sniper, it mostly loses to that mix. heavy_flak cannot hit the ground, so make it once you have seen bombers. Only a land_factory_2 makes it: until you have one, make flak. Unless told to focus, heavy_bomber chooses buildings before units. 2 of them also break a level 1 factory in one run, but 4 aa_tower beside a bastion stop them. Against tanks, bomber does more for the same metal. For the same metal, one or two fenrir beat heavy_tank, but lose to laser_tower, and to sniper behind tanks or heavy_tank. One or two jotun beat all of those. bomber beats both giants. Units fire on their own at anything in range.

MAP ${16}x${16} sectors, ${sectorSide(size)} units each, columns ${LETTERS[0]}-${LETTERS[15]} west to east, rows 1-16 north to south.
   ${LETTERS}
${rows.join("\n")}
(. open, ~ water, ^ cliffs, x broken ground. Ground units cannot cross water or cliffs; pathfinding is automatic.)
Your base: ${sectorOf(home.x, home.z, size)}. Enemy base starts at: ${sectorOf(foe.x, foe.z, size)}.
Metal spots, nearest first, with distance from your base: ${spots}

HOW TO ORDER
Reply with one JSON object and nothing else:
{"plan":"one sentence","notes":"memory for yourself, under 60 words","say":"optional short taunt or reply to the opponent","orders":[...]}
Each order: {"do":KIND,"who":...,"what":...,"where":...,"count":N,"type":...,"queue":true}. Leave out fields you do not need.
Places ("where"): a sector "F7", a metal spot "m12", a unit or building "#31", or "home". M7 is a sector, m7 a metal spot.
Who: ids "#5" or "#5,#8", a squad name, a builder type like "engineer_2" (all of that type), "idle" (idle builders, the commander too), "builders" (without the commander), or "army" (all squads and the reserve).
- build: who=builder, what=structure, where=place. {"do":"build","who":"#5","what":"mex","where":"m4"}. A free legal position near the place is chosen for you. Several orders for the same unit or squad in one reply are carried out one after the other. The first one replaces what it was doing, unless you add "queue":true.
- produce: who=factory id, what=unit or upgrade, count. For the upgrade of extractors, who="#5,m17" (ids and metal spots) or "all". Without who, count is how many buildings take an upgrade, nearest home first. cancel: the same fields as produce. repeat: who=factory id, what="on" or "off" (keeps cycling the queue).
- rally: who=factory id or "all", where. New combat units join the squad "reserve".
- squad: move units between squads. who=source squad or ids, what=target squad name, optional count and type. {"do":"squad","who":"reserve","what":"alpha","type":"raider","count":6}
- attack: who=squad, where. Moves there and fights everything on the way. move: goes there without stopping to fight (use it to retreat). patrol: who, where.
- focus: who=squad, what="#id" of an enemy in sight, or of one under KNOWN ENEMY STRUCTURES, also out of sight. It fails if that is gone. overcharge: what="#id": your commander fires its ${OVERCHARGE.damage}-damage shot, range ${OVERCHARGE.range}, costs ${OVERCHARGE.energy} E.
- assist: who=builder, what="#id" of a building, factory or unit to help build or repair. reclaim: who=builder, where=place with wrecks (gives metal). stop: who.

ADVICE
Orders stay in force between turns, so only send changes. Queue 2-4 builds per builder and put factories on repeat, because you cannot react every second. Never leave builders idle or factories empty. ${opening}; factory makes 2-3 engineers, then raiders and tanks. Send engineers to take metal spots away from the enemy. In test matches between scripts, upgrading a land_factory paid when it began at an income of about 28 M/s with some army standing; it costs ${up.metal} M and stops that factory for ${up.work / DEFS.land_factory.build!.power} seconds, less if assisted. Upgrading an air_factory decided nothing, and lost matches when little was in store: wait for 40 M/s, with a fifth of your metal and two fifths of your energy storage full. It costs ${wing.metal} M and ${wing.energy} E and stops that factory for ${wing.work / DEFS.air_factory.build!.power} seconds, less if assisted. One engineer_2 is enough for bastions, a fusion and a forge. Unless you want bastions sooner, it is of little use before about ${BIG.sindre} M/s. A fusion costs ${plant.metal} M and ${plant.energy} E, and gives as much as ${Math.floor(plant.makes!.energy / DEFS.solar.makes!.energy)} solars. A fusion and then a forge cost no matches when each was begun above ${BIG.income} M/s with ${BIG.metal} M in store, or above ${BIG.flow} M/s whatever was in store. Begun with little in store, or with the forge first, they did. One jotun takes ${DEFS.jotun.energy} E, one fenrir ${DEFS.fenrir.energy} E. Upgrading extractors paid from an income of about 25 M/s, one at a time and the one nearest home first, with no armed enemy near it; four at a time was no better. An extractor upgrade costs ${deep.metal} M and earns it back in about ${Math.round(deep.metal / (deep.makes!.metal - DEFS.mex.makes!.metal))} seconds. Keep the commander near home. Scout or build a radar before you commit an army, attack in groups of 8 or more, and keep attacking when you are ahead. At most 12 orders per turn. Answer quickly.`;
}
