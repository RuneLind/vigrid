/** What the player has set, kept in the browser. */
const KEY = "idavoll", OLD = "vigrid"; // the game was called Vigrid until December 2026, and what was set then still counts
export const load = <T,>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(`${KEY}.${k}`) ?? localStorage.getItem(`${OLD}.${k}`) ?? "{}") }; } catch { return d; } };
export const save = (k: string, v: unknown) => localStorage.setItem(`${KEY}.${k}`, JSON.stringify(v));
