/** Does the match go on, and has the person stopped it? `help`: the dialog with the controls is open. `waiting`: it stands still for a model. */
export function clock({ paused, help, waiting }: { paused: boolean; help: boolean; waiting: boolean }): { run: boolean; paused: boolean } {
  const stopped = paused || help;
  return { run: !stopped && !waiting, paused: stopped };
}
