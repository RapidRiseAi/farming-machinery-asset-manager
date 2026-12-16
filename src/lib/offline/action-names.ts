// The stable name of each server action in a build's manifest (offline-first, phase 2). Pure.

type Manifest = { node?: Record<string, { filename?: string; exportedName?: string }> };

/** "src/app/(app)/jobcards/[id]/actions.ts#addLine": the file from the repository's src, and the export. */
export function stableName(filename: string, exportedName: string): string | null {
  const unix = filename.replace(/\\/g, "/");
  const at = unix.lastIndexOf("/src/");
  const rel = at >= 0 ? unix.slice(at + 1) : unix.startsWith("src/") ? unix : null;
  return rel && exportedName ? `${rel}#${exportedName}` : null;
}

export function stableActionNames(manifest: Manifest): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, entry] of Object.entries(manifest.node ?? {})) {
    const name = entry.filename && entry.exportedName ? stableName(entry.filename, entry.exportedName) : null;
    if (name) out[id] = name;
  }
  return out;
}
