# Idavoll

![Two tank armies fight between a lake and a cliff, with burning wrecks between them](docs/images/battle.jpg)

A real-time strategy game for the browser, in the spirit of Supreme Commander and Beyond All Reason: a metal and energy economy that flows, an army you command from orbit or from one tank's height, and a commander you must not lose. Either side can be played by you, by a scripted AI or by an LLM.

**Play it in the browser: https://runelind.github.io/idavoll/** (you against the script AI, or script against script; LLM players need the server below)

## Run

You need [Bun](https://bun.sh). A match against the script AI needs nothing more; for LLM players, see [below](#llm-players).

```sh
bun install
bun start        # http://localhost:4747
bun run dev      # the same with hot reload
```

To open it from another machine, name the host it is reached by:
`HOST=0.0.0.0 ALLOW_HOST=my-machine.example.ts.net bun start`. Anyone who can reach that address can start LLM matches on your account, fill your disk with recordings, and read those that are there.

`bun run build` writes the page without the server to `dist/`. GitHub Pages gets a new one on every push to `main` (`.github/workflows/pages.yml`).

## The game

On the start screen you choose the map by its number, and how large it is. Large is one and a half times as long on each side as Normal, with more metal spots and longer ways between the bases. The same number gives another land on each size.

"Begin with" says what both sides have when the match starts: only the commander, or a small economy too. That is 3 extractors and 4 solar arrays, already built, so that you can begin with a land factory.

You start with one commander, the Jarl. It builds extractors on the metal spots, solar arrays for energy, and then factories. A finished land factory or air factory can be upgraded where it stands, and then makes heavier units, and a finished extractor can be upgraded to mine twice the metal. The level 2 land factory also makes a heavy builder, the Sindre, and nobody else can start a bastion, a fusion plant or a Forge. A factory takes orders while it is still being built, and begins on them once it stands. Everything you build draws metal and energy little by little while it is being built, so running out slows all of it down. Destroy the enemy's Jarl to win. Lose yours and the match is over.

![A base with solar arrays, extractors, two land factories and an air factory, while builders put up more](docs/images/base.jpg)

One zoom goes all the way from a single tank to the whole map, where units turn into symbols. This is the same moment four times:

| | |
|---|---|
| ![Four tanks close up](docs/images/zoom-1.jpg) | ![The fight they are in](docs/images/zoom-2.jpg) |
| ![The land around it, with symbols over the units](docs/images/zoom-3.jpg) | ![The whole map with both bases as symbols](docs/images/zoom-4.jpg) |

| Unit | |
|---|---|
| **Jarl** | the commander: builds, fights, and has a heavy overcharge shot |
| **Brokk** | builds, repairs, helps factories and reclaims wrecks for metal |
| **Ratatosk** | very fast scout that sees far and hardly fights |
| **Ulv** | fast raider that hunts extractors and builders |
| **Huskarl** | battle tank, the front line |
| **Mjolnir** | artillery that outranges every tower, but is fragile and cannot hit what is close |
| **Skjold** | mobile anti-air |
| **Berserk** | heavy tank, slow and tough, that breaks a line of Huskarls |
| **Ull** | long-range gun that kills Berserks from behind the line, but is fragile and slow to reload |
| **Sindre** | heavy builder that works three times as fast as a Brokk, and the only one that can start a bastion, a fusion plant or a Forge |
| **Heimdall** | heavy anti-air that lets an army live under bombers, also with fighters around them: one for every three or four aircraft |
| **Hugin** | fighter, only hits aircraft |
| **Valkyrie** | bomber, only hits the ground |
| **Munin** | heavy fighter that beats Hugins and lasts longer over missile towers |
| **Fafnir** | slow, heavy bomber that breaks buildings but does little to units |
| **Jotun** | an enormous, slow walker that breaks bases |
| **Fenrir** | a smaller, cheaper and faster giant on four legs. One beats Berserks of the same price, but Huskarls with Ulls behind them stop it |

Land, units and sounds are all made in code. The game has no image, model or sound files.

## Tech tree

**U** in a match, or the button "Tech tree" there and on the start screen, shows what makes what in three levels, from the Jarl to the giants. Point at something to light up the way to it and read what that costs.

![The tech tree: level 1, 2 and 3 side by side, with the way from the Jarl to the Forge lit up](docs/images/tech-tree.png)

In a match it also has how many of each you have, and what you cannot make yet is pale. The match stands still meanwhile. When you look through the other side's eyes, it is about that side.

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
| Hold Command, and move | change the angle, when you watch or the match is over |

| iPad or another touch screen | |
|---|---|
| Tap your own unit | select it, and twice for all of that type in view |
| Tap anything else | order for the selected units: move, attack, reclaim, build an extractor |
| Drag | pan |
| Two fingers | zoom and pan |
| Hold, then drag | box select, or place a row of buildings |
| Hold a unit in a factory | take one off the queue |

Buttons at the right edge stand in for keys: the next idle builder, the whole army, Queue (as Shift) and Cancel or Deselect. To repair or guard a unit of your own, use the button first, as a tap alone selects it. The layout is made for a tablet. On a phone the panels cover most of the map.

A mouse wheel zooms. All keys are listed under **Controls** in the match, with the zoom speed, the sound volume and mute.

## Through the other side's eyes

"See the match as", above the minimap, or **V** shows the match as one side has it: its fog of war, metal and energy, warnings, and all it has on order. Buildings it has planned stand there see-through, with a number for their turn. Select some of its units to see only their orders. With an LLM you can also open the last report it got, word for word.

![A base seen through its own side's eyes: fog around it, and labels on what is planned next](docs/images/one-side.jpg)

It works for the script AI too, and in a match you play yourself, where it spoils the surprise. You cannot give orders until you go back to your own side.

## Watching a match

If no side is yours, you start with both sides in sight and no fog. **O**, or "Fog of war", lays the fog where neither side sees. Through one side's eyes you always have the fog of that side.

Hold **Command** (or **Ctrl**) and move the pointer to see the battle from another angle. Move to the side to go round what is in the middle of the picture, and up to come down to the ground, until you stand there with the tanks. From far away you do not get as low. Scroll meanwhile to get closer. The angle stays when you let go. **N** brings back the usual one, and so does the overview. Whoever plays always has the usual one, until the match is over.

**T**, or "Graphs", shows and hides four graphs of how each side has done since the start: metal and energy per second, what its army is worth, and what it has destroyed. Point at a graph to read the numbers of that moment. After a match you played yourself, you can have both too.

## LLM players

![Opus 5.6 against Sonnet 5.6, with the plans of both and graphs of how they do](docs/images/llm-match.jpg)

*Opus 5.6 (blue) against Sonnet 5.6 (orange), almost six minutes in. On the right is what each of them says and plans.*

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
bun scripts/llm-match.ts --size large
```

`--gap` is the least number of game seconds between reports. `--size large` plays on a large map. Without `--minutes` a match stops after 12 minutes, or after 25 on a large map. The other options are at the top of the script.

## Recordings

Every match in the browser and every `scripts/llm-match.ts` match is recorded, in a folder of its own under `recordings/`, such as `2026-12-05_21-14-03_map7_opus-5-6_vs_script-hard`. On a large map the name says `map7-large`. There is nothing to turn on. The recordings stay on the machine that runs the server, and are sent nowhere else. If you open the game from another machine, that is still where they end up. Once a match is over, its folder can be deleted.

- `log.jsonl.gz` is for reading: one JSON object per line, each with its tick. The first line has the version of the game, which is the commit, with `-dirty` when anything in the repository had been changed or a file the game is made from was not in git, or "unknown" (packages in `node_modules` are not looked at), the number and the size of the map, and all the numbers of every unit. A recording without a size is from a normal map. `outset` is what the sides began with, `bare` or `economy`, and without it they had only their commanders. Then come all orders and what became of them, the economy of both sides every second, what was built and lost and who did it, and what each side had found out. For an LLM it also has every report and every answer, word for word, with time, tokens and price. For a person it has what was selected, the camera and the pauses. `gzcat log.jsonl.gz | jq 'select(.e == "answer")'` shows the answers.
- `drawing.bin.gz` is for playing the match back later: where everything was and what it did, twice a second, and every shot. Nothing shows it yet.

To read them in the game, see [below](#reading-a-match-afterwards).

The files are gzipped when the match ends. One that was cut off can be read up to there. `scripts/llm-match.ts` also finishes its recording when you stop it with Ctrl-C or it gives up after 13 failed turns. If it cannot save, the match goes on, and it says at the end whether the recording is whole. If the server is restarted during a match, the recording goes on in the same folder, and if its files are deleted, the page sends them again. The page keeps trying for ten minutes. The small file `.key` is how the server finds the folder again. A match takes a few hundred KB, and the server stops at 50 MB before gzipping. `RECORDINGS=some/folder` puts them somewhere else.

You can save the recording as a file yourself for as long as the server has not confirmed that it has all of it: with "Save recording" when the match ends, or "Save last match" in the menu, until the next match begins. On the public page there is no server, so that is the only way to keep a recording there.

## Reading a match afterwards

"Recordings" in the menu lists all recorded matches: who played, who won, how long it took and what the models cost. An open match has the price of each model. A match that is still being played, or was cut off, can be read as far as it goes. "Open a file" opens an `.idavoll` file, or a `.vigrid` one from before the game changed its name, also on the public page, and "Save as a file" makes one from a recording on the server.

Under the four graphs is the whole match in one line, with a mark for each loss and each refused order. Click on a mark to open that very order or unit: in its turn when Turns is open, and else in Orders or Units. Click beside the marks, or on a graph, to go to that moment. Below are four views:

- **Turns**, for LLM players: the report beside the answer, and what became of each order in it, with why. When the answer came too late to be used, it lists the orders that were never given. It has the time, tokens and price of each turn, the turns that failed, and what the model was told at the start, with its tokens and price in the whole match. The left and right arrow keys go to the turn before and the next.
- **Orders**: those of both sides in one list, whoever gave them, by side, by unit, and refused or not. An order from a model leads to its turn, and back.
- **Units**: what was built, upgraded, lost and destroyed of each type, and what it was lost to. Choose a unit to read its story from first to last. What went down with its commander stands apart, as the last screen of a match does not count it as lost.
- **Economy**: how long each side was short of metal or energy, from when, and how slowly it built then; how much metal it gathered, and how long its store was full, so that metal was lost. Graphs show what was in store and the building speed. A table has both sides at the moment you have chosen: what was in store, came in and was wanted, and what they had built, lost and destroyed until then. The left and right arrow keys go five seconds back and on. It is worked out from one number a second, so a total can be some seconds off, up to about ten in a match of ten minutes, and a short spell between two of those numbers is missed: a side can have run short earlier than it says, now and then by minutes, or built more slowly.

Esc goes back. Only the game's own page can read recordings from the server.

## Filming a battle

`bun film/film.ts` makes a film of a minute and a half, with the game's own graphics, and with sound and music that are computed in code. It needs a Mac with an Apple chip, [ffmpeg](https://ffmpeg.org) and the Chromium that Playwright keeps, or another one in `CHROME`. Everything goes into `films/`, which is not in git. Run only one at a time. `--draft` makes the same film, small and quick.

The battle is set up for it: both bases stand, both armies are drawn up, orders are given at fixed times, and nobody runs out of metal or energy. So it goes the same way every time, and a shot can be filmed again until it is right. The game's own rules decide the fighting, but the script helps in some places: some units cannot die before their time, and some explosions are larger than in a match or come later. `film/war.ts` has the armies and their orders, and `film/shots.ts` has the shots: where the camera is, for how long, and how fast time goes.

```sh
bun film/film.ts --look fall     # a few pictures of one shot, to see what a change does
bun film/film.ts fall --join     # films that shot again, and puts the film together with it and the others from before
bun film/sound.ts                # only sound and music, to hear what a change to them does
bun film/film.ts --pictures      # large pictures with the game's name on them, to show the film with
```

## Code

| | |
|---|---|
| `src/sim/` | the game itself: no browser, no clock, no `Math.random`. The same seed and orders give the same match |
| `src/ai/` | the scripted opponent |
| `src/llm/` | report, brief, reply format and order translation for LLM players |
| `src/record/` | writes a match down, and reads it again. The log is described in `log.ts`, the drawing in `drawing.ts`, and `story.ts` turns a log into turns, orders, units and totals |
| `src/audio/` | the sounds, computed in code; what is heard, how loud and from which side |
| `src/render/` | three.js: terrain, instanced models, strategic icons, particles, camera |
| `src/input/`, `src/ui/` | touchpad, mouse, fingers and keyboard; panels, minimap, graphs, the tech tree and the pages of recorded matches |
| `server/` | serves the page and holds the LLM sessions |
| `film/` | films a battle that is set up for it, and makes its sound and music |

`bun test` and `bun run typecheck` check it. Unit and building numbers are in `src/sim/defs.ts`. After a change to them, run `bun scripts/fights.ts`: armies of equal price fight it out, and it fails if a unit no longer beats what it is meant to beat. After a change to the match itself or to the recorder, run `bun scripts/check-recording.ts`: it plays 20 maps and checks that a recording leaves the match as it was, gives the same match again, and holds all that happened and all that is drawn. `--size large` plays them on large maps, and `--outset economy` with a small economy from the start.
