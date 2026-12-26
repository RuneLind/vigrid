/** Does the match go on, and has the person stopped it? `help`: the dialog with the controls is open. `waiting`: it stands still for a model. */
export function clock({ paused, help, waiting }: { paused: boolean; help: boolean; waiting: boolean }): { run: boolean; paused: boolean } {
  const stopped = paused || help;
  return { run: !stopped && !waiting, paused: stopped };
}

/** Was the page shown all the time since the last question? Some browsers draw nothing while it is hidden, so the first picture after that must know it too. */
export class Shown {
  private all: boolean;
  constructor(private page: Pick<Document, "hidden" | "addEventListener">) {
    this.all = !page.hidden;
    page.addEventListener("visibilitychange", () => { this.all = false; });
  }
  ask(): boolean {
    const { all } = this;
    this.all = !this.page.hidden;
    return all;
  }
}
