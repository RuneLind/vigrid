/** What is written in the film, and the name of the game in strokes as straight as runes. */
type Ink = CanvasRenderingContext2D;
type Stroke = [number, number][];

/** Each letter in a box that is 1 high, with its width first. y goes down. */
const LETTERS: Record<string, [wide: number, ...Stroke[]]> = {
  I: [0, [[0, 0], [0, 1]]],
  D: [0.56, [[0, 0], [0.56, 0.5], [0, 1], [0, 0]]],
  A: [0.74, [[0, 1], [0.37, 0], [0.74, 1]]],
  V: [0.74, [[0, 0], [0.37, 1], [0.74, 0]]],
  O: [0.76, [[0.38, 0], [0.76, 0.5], [0.38, 1], [0, 0.5], [0.38, 0]]],
  L: [0.42, [[0, 0], [0, 1], [0.42, 1]]],
};
const clamp = (v: number) => Math.max(0, Math.min(1, v)), ease = (k: number) => 1 - (1 - clamp(k)) ** 3;

/**
 * Draws the name with its middle at x, y.
 * @param size how high the letters are. drawn: 0..1, how much of it is there: the strokes grow, one letter after the other. alpha: how much of it shows
 */
export function name(c: Ink, x: number, y: number, size: number, drawn: number, alpha: number, gap = 0.44): void {
  const word = [..."IDAVOLL"], wide = word.reduce((n, l) => n + LETTERS[l]![0], 0) + gap * (word.length - 1);
  c.save(); c.translate(x - (wide * size) / 2, y - size / 2); c.scale(size, size); c.globalAlpha = alpha; c.lineWidth = 0.088; c.lineJoin = "miter"; c.miterLimit = 6; c.lineCap = "butt"; c.strokeStyle = "#f6f1e6";
  c.shadowColor = "rgba(8,14,22,.8)"; c.shadowBlur = size * 0.5;
  let at = 0;
  word.forEach((l, i) => {
    const [w, ...strokes] = LETTERS[l]!, k = ease((drawn * (word.length + 3) - i) / 4);
    if (k > 0) for (const s of strokes) {
      const long = s.slice(1).reduce((n, p, j) => n + Math.hypot(p[0] - s[j]![0], p[1] - s[j]![1]), 0), closed = s[0]![0] === s[s.length - 1]![0] && s[0]![1] === s[s.length - 1]![1];
      c.beginPath(); s.forEach((p, j) => (j ? c.lineTo(at + p[0], p[1]) : c.moveTo(at + p[0], p[1])));
      if (k < 1) c.setLineDash([long * k, long * 2]); else { c.setLineDash([]); if (closed) c.closePath(); }
      c.stroke();
    }
    at += w + gap;
  });
  c.restore();
}

/** The name in heavy white letters with flat ends, for what is seen small. x, y: its middle. */
export function heavy(c: Ink, x: number, y: number, size: number): void {
  const thick = 0.2, half = thick / 2, gap = 0.3, word = [..."IDAVOLL"], wide = word.reduce((n, l) => n + LETTERS[l]![0], 0) + gap * (word.length - 1) + thick;
  c.save(); c.translate(x - (wide * size) / 2, y - size / 2); c.scale(size, size); c.beginPath(); c.rect(0, 0, wide, 1); c.clip(); // cut off flat above and below
  c.lineWidth = thick; c.lineJoin = "miter"; c.miterLimit = 9; c.lineCap = "square"; c.strokeStyle = "#fff";
  let at = half;
  for (const l of word) {
    const [w, ...strokes] = LETTERS[l]!, foot = l === "L" ? 1 - half : 1;
    for (const s of strokes) { c.beginPath(); s.forEach((p, j) => c[j ? "lineTo" : "moveTo"](at + p[0], Math.min(foot, p[1]))); if (s[0]![0] === s[s.length - 1]![0] && s[0]![1] === s[s.length - 1]![1]) c.closePath(); c.stroke(); }
    at += w + gap;
  }
  c.restore();
}

/** One line in the game's typeface. */
export function line(c: Ink, text: string, x: number, y: number, size: number, alpha: number, weight = 500, space = 0.02, color = "#e9e4d8"): void {
  if (alpha <= 0) return;
  c.save(); c.globalAlpha = alpha; c.fillStyle = color; c.textAlign = "center"; c.textBaseline = "middle"; c.font = `${weight} ${size}px "Barlow Condensed"`; c.letterSpacing = `${size * space}px`;
  c.shadowColor = "rgba(0,0,0,.6)"; c.shadowBlur = size * 0.35; c.fillText(text, x + (size * space) / 2, y); c.restore();
}
/** Several beside each other, with their middle at x and the same gap between them. alpha: of each */
export function row(c: Ink, texts: string[], x: number, y: number, size: number, alpha: (i: number) => number): void {
  c.save(); c.font = `500 ${size}px "Barlow Condensed"`; c.letterSpacing = `${size * 0.02}px`; const wide = texts.map((t) => c.measureText(t).width), gap = size * 1.5; c.restore();
  let at = x - (wide.reduce((n, w) => n + w, 0) + gap * (texts.length - 1)) / 2;
  texts.forEach((t, i) => { line(c, t, at + wide[i]! / 2, y, size, alpha(i)); at += wide[i]! + gap; });
}
/** Comes at `a`, is there from `b`, begins to go at `c` and is gone at `d`. */
export const shown = (t: number, a: number, b: number, c: number, d: number) => Math.min(clamp((t - a) / (b - a)), clamp((d - t) / (d - c)));
