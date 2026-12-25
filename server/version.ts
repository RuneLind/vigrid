/**
 * The commit of the code on the disk now, with `-dirty` when it has been changed since, or "unknown". The page asks
 * as a macro, so that Bun puts the answer in when it makes the page: an old page in a tab keeps the version it has.
 */
export function version(): string {
  const git = (...cmd: string[]) => { const p = Bun.spawnSync(["git", ...cmd], { cwd: import.meta.dir, stderr: "ignore" }); return p.exitCode === 0 ? p.stdout.toString().trim() : ""; };
  try {
    if (!git("ls-files", "version.ts")) return "unknown"; // a repository around the game is not the game's
    return git("describe", "--always", "--dirty", "--exclude=*", "--abbrev=10") || "unknown";
  } catch { return "unknown"; } // no git here
}
