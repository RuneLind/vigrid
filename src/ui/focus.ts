/** Can the keys be used on it? A browser takes the focus from what is hidden or turned off only a moment later. */
export const usable = (e: Element | null): boolean => !!e && e !== document.body && e.isConnected && !e.closest("[hidden], :disabled");
/**
 * Does what can take the thing with the focus off the page, or hide it, and then gives the focus to what stands `now` in its
 * place, so that the keys go on from there. Where the focus is somewhere, as in a field, or was nowhere, it is left alone.
 * Whether there is a ring around it is up to the browser: only for one who used a key last.
 */
export function onward(act: () => void, now: (was: HTMLElement) => HTMLElement | null | undefined): void {
  const was = document.activeElement as HTMLElement | null;
  act();
  if (was && was !== document.body && !usable(document.activeElement)) now(was)?.focus({ preventScroll: true });
}
/** The same thing as `was`, in a page that was drawn anew. */
export const same = (page: HTMLElement, was: HTMLElement): HTMLElement | undefined =>
  [...page.querySelectorAll<HTMLElement>("button, pre, .answer, ol")].find((e) => e.tagName === was.tagName && e.className === was.className && (e.tagName !== "BUTTON" || e.textContent === was.textContent) && usable(e));
