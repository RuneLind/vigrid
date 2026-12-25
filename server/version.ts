/** All that the page and the scripts are made from, but for the packages. */
const MADE_FROM = ["src", "server", "scripts", "index.html", "package.json", "bun.lock", "tsconfig.json", "bunfig.toml"];
/** What the system and editors leave behind. */
const LITTER = [".*", "*~", "Thumbs.db"];

/**
 * The commit of the code on the disk now, or "unknown". With `-dirty` when a file in git has been changed since, or
 * when there is one that git does not know among those the game is made from, also an ignored one. The page asks
 * as a macro, so that Bun puts the answer in when it makes the page: an old page in a tab keeps the version it has.
 */
export function version(): string {
  const git = (...cmd: string[]) => { const p = Bun.spawnSync(["git", ...cmd], { cwd: import.meta.dir, stderr: "ignore" }); return p.exitCode === 0 ? p.stdout.toString().trim() : ""; };
  try {
    if (!git("ls-files", "version.ts")) return "unknown"; // a repository around the game is not the game's
    const at = git("describe", "--always", "--dirty", "--exclude=*", "--abbrev=10");
    const unknown = () => git("ls-files", "--others", ...LITTER.map((l) => `--exclude=${l}`), "--", ...MADE_FROM.map((f) => `../${f}`));
    return at && !at.endsWith("-dirty") && unknown() ? `${at}-dirty` : at || "unknown";
  } catch { return "unknown"; } // no git here
}
