/** The commit that is running, with `-dirty` when the code has been changed since, or "unknown". Run this file to print it, for the build of the public page. */
export function version(): string {
  try {
    const git = Bun.spawnSync(["git", "describe", "--always", "--dirty", "--exclude=*", "--abbrev=10"], { cwd: import.meta.dir, stderr: "ignore" });
    return (git.exitCode === 0 && git.stdout.toString().trim()) || "unknown";
  } catch { return "unknown"; } // no git here
}
if (import.meta.main) console.log(version());
