/** What a wheel event means. macOS reports pinch, two-finger scroll and a real mouse wheel all as "wheel". */
export interface WheelLike { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; altKey: boolean; metaKey: boolean; wheelDeltaY?: number }
export interface WheelPrefs { scroll: "pan" | "zoom"; zoomSpeed: number }
export type WheelAction = { kind: "zoom"; factor: number } | { kind: "pan"; dx: number; dy: number };

/**
 * A notched mouse wheel. Chrome and Safari report wheelDeltaY in steps of 120
 * for it, while a touchpad always has wheelDeltaY = -3 * deltaY.
 */
export function isMouseWheel(e: WheelLike): boolean {
  if (e.deltaMode === 1) return true;
  const w = e.wheelDeltaY ?? 0;
  return e.deltaX === 0 && w !== 0 && w % 120 === 0 && Math.abs(Math.abs(w) - Math.abs(e.deltaY) * 3) > 0.5;
}

const cap = (v: number, m: number) => Math.min(m, Math.max(-m, v));

export function readWheel(e: WheelLike, p: WheelPrefs): WheelAction {
  // Pinch arrives as ctrl+wheel in Chrome, Edge and Firefox. Chrome also stamps it with a wheelDeltaY
  // of 120 like a mouse notch, so this must come before the mouse test and go by the small deltaY.
  if (e.ctrlKey && e.deltaMode !== 1) return { kind: "zoom", factor: Math.exp(cap(e.deltaY, 12) * 0.02 * p.zoomSpeed) };
  if (isMouseWheel(e)) return { kind: "zoom", factor: Math.exp(Math.sign(e.deltaY) * 0.24 * p.zoomSpeed) };
  if (e.altKey || e.metaKey || p.scroll === "zoom") return { kind: "zoom", factor: Math.exp(cap(e.deltaY, 80) * 0.006 * p.zoomSpeed) };
  return { kind: "pan", dx: e.deltaX, dy: e.deltaY };
}
