/**
 * Turns full screen on or off. Esc cancels orders in a match, so the page asks to keep that key; holding it down
 * still leaves full screen. Safari and Firefox take this as an option, Chrome and Edge as a call of its own.
 */
export async function toggleFull(): Promise<void> {
  const page = document.documentElement, { keyboard } = navigator as { keyboard?: { lock(keys: string[]): Promise<void> } };
  try {
    if (document.fullscreenElement) return await document.exitFullscreen();
    await page.requestFullscreen({ keyboardLock: "browser" }).catch(() => page.requestFullscreen());
    await keyboard?.lock(["Escape"]);
  } catch { /* the browser or the player said no */ }
}
