/** What the start menu offers for an LLM player. */

/** "claude-opus-5-6" is "Opus 5.6" and "claude-opus-5" is "Opus 5". */
export const modelName = (id: string): string => id.replace(/^claude-/, "").replace(/-(\d+)(?:-(\d+))?$/, (_, a: string, b?: string) => ` ${a}${b ? `.${b}` : ""}`).replace(/^./, (c) => c.toUpperCase());

/** Game seconds from one report to the next, at least. */
export const GAPS: [string, string][] = [["0", "as soon as it has answered"], ["3", "every 3 seconds"], ["5", "every 5 seconds"], ["10", "every 10 seconds"], ["20", "every 20 seconds"]];
