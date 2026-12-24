# Vigrid

A real-time strategy game for the browser, in the spirit of Supreme Commander and Beyond All Reason: a metal and energy economy that flows, an army you command from orbit or from one tank's height, and a commander you must not lose. Either side can be played by you, by a scripted AI or by an LLM.

**Play it in the browser: https://runelind.github.io/vigrid/** (you against the script AI, or script against script; LLM players need the server below)

## Run

```sh
bun install
bun start        # http://localhost:4747
bun run dev      # the same with hot reload
```

To open it from another machine, name the host it is reached by:
`HOST=0.0.0.0 ALLOW_HOST=my-machine.example.ts.net bun start`. Anyone who can reach that address can start LLM matches on your account.

`bun run build` writes the page without the server to `dist/`. GitHub Pages gets a new one on every push to `main` (`.github/workflows/pages.yml`).

## Controls

| Touchpad | |
|---|---|
| Pinch | zoom at the cursor, from one tank to the whole map |
| Two-finger scroll | pan (can be set to zoom under Controls) |
| Space | overview, and back down to the cursor |
| Click, drag | select, box select |
| Two-finger click | order: move, attack, repair, reclaim |
| Two-finger click and drag | draw the line the group forms up on |
| Shift | add to the selection, queue orders, and see the way the selected units will take |
| F | full screen, on and off |

A mouse wheel zooms. All keys are listed under **Controls** in the match, with the zoom speed, the sound volume and mute.

## Through the other side's eyes

"See the match as", above the minimap, or **V** shows the match as one side has it: its fog of war, metal and energy, warnings, and all it has on order. Buildings it has planned stand there see-through, with a number for their turn. Select some of its units to see only their orders. With an LLM you can also open the last report it got, word for word.

It works for the script AI too, and in a match you play yourself, where it spoils the surprise. You cannot give orders until you go back to your own side.

## Watching a match

If no side is yours, you start with both sides in sight and no fog. **O**, or "Fog of war", lays the fog where neither side sees. Through one side's eyes you always have the fog of that side.

**T**, or "Graphs", shows and hides four graphs of how each side has done since the start: metal and energy per second, what its army is worth, and what it has destroyed. Point at a graph to read the numbers of that moment. After a match you played yourself, you can have both too.

## LLM players

Choose "An LLM" for a side, pick a model and how often it gets a report, and optionally tell it how to play. During the match you can talk to it and look at its plans. "Stop the clock" pauses the match while it thinks.

The models are Opus 5.6, Sonnet 5.6, Haiku 5.5, Fable 5.2, Opus 5.5 and Opus 5. With reports "as soon as it has answered" a model gives more orders and uses more tokens. If the clock is stopped too, a second of the match goes by between reports.

The model gets a text report of what its side can see, fog of war included, and answers with a plan and orders as JSON. Those orders go through the same `sim.issue()` as mouse clicks, so it has no powers you lack. A bad order is refused, and the next report tells it why.

The server picks the connection:

1. `ANTHROPIC_API_KEY`, if set, uses the Claude API and is billed there.
2. Otherwise the logged-in `claude` command, which counts against that plan's usage. The price shown in the match is what the same tokens would cost on the API.

`LLM_PROVIDER=cli` or `LLM_PROVIDER=api` forces one. The `claude` command is started without `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`, so it uses its own login even when you have set one. Another provider needs one function in `server/providers.ts`.

Matches also run without a browser:

```sh
bun scripts/llm-match.ts --a claude-opus-5-6 --b hard --seed 7 --minutes 15 -v
bun scripts/llm-match.ts --a claude-sonnet-5-6 --b claude-haiku-5-5 --gap 0
```

`--gap` is the least number of game seconds between reports. The other options are at the top of the script.

## Code

| | |
|---|---|
| `src/sim/` | the game itself: no browser, no clock, no `Math.random`. The same seed and orders give the same match |
| `src/ai/` | the scripted opponent |
| `src/llm/` | report, brief, reply format and order translation for LLM players |
| `src/audio/` | the sounds, computed in code; what is heard, how loud and from which side |
| `src/render/` | three.js: terrain, instanced models, strategic icons, particles, camera |
| `src/input/`, `src/ui/` | touchpad, mouse and keyboard; panels, minimap and graphs |
| `server/` | serves the page and holds the LLM sessions |

`bun test` and `bun run typecheck` check it. Unit and building numbers are in `src/sim/defs.ts`.
