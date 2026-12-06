export interface DiffFile {
  path: string;
  /** Previous path for renames. */
  oldPath: string | null;
  status: "added" | "deleted" | "modified" | "renamed" | "binary";
  additions: number;
  deletions: number;
  /** This file's part of the unified diff, header included. */
  patch: string;
}

/** Split a `git diff` patch into files with +/- counts (for the diff panel's file list). */
export function parsePatch(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  const chunks = patch.split(/^(?=diff --git )/m).filter((c) => c.startsWith("diff --git "));
  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    const header = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(lines[0] ?? "");
    let oldPath = header?.[1] ?? null;
    let path = header?.[2] ?? oldPath ?? "?";
    let status: DiffFile["status"] = "modified";
    let additions = 0;
    let deletions = 0;
    let inHunk = false;
    for (const line of lines.slice(1)) {
      if (!inHunk) {
        if (line.startsWith("new file mode")) status = "added";
        else if (line.startsWith("deleted file mode")) status = "deleted";
        else if (line.startsWith("rename from ")) {
          status = "renamed";
          oldPath = line.slice("rename from ".length);
        } else if (line.startsWith("rename to ")) path = line.slice("rename to ".length);
        else if (line.startsWith("Binary files")) status = "binary";
        else if (line.startsWith("--- /dev/null")) status = "added";
        else if (line.startsWith("+++ /dev/null")) status = "deleted";
        else if (line.startsWith("+++ b/")) path = line.slice(6);
        else if (line.startsWith("@@")) inHunk = true;
        continue;
      }
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    }
    files.push({ path, oldPath: status === "renamed" ? oldPath : null, status, additions, deletions, patch: chunk });
  }
  return files;
}
