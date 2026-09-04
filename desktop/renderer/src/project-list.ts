/** Keep the sidebar's project order stable while the workspace refreshes. */

export function mergeSidebarProjects<T extends { repoId: string; kind?: string }>(
  current: readonly T[],
  next: readonly T[],
): T[] {
  if (current.length === 0) return [...next];
  const incoming = new Map(next.map((project) => [project.repoId, project]));
  const merged: T[] = [];
  const seen = new Set<string>();
  for (const project of current) {
    const updated = incoming.get(project.repoId);
    if (!updated) continue;
    merged.push(updated);
    seen.add(project.repoId);
  }
  const additions = next.filter((project) => !seen.has(project.repoId));
  if (additions.length === 0) return merged;
  const newInbox = additions.filter((project) => project.kind === "inbox");
  const newRepos = additions.filter((project) => project.kind !== "inbox");
  const existingInbox = merged.filter((project) => project.kind === "inbox");
  const existingRepos = merged.filter((project) => project.kind !== "inbox");
  return [...newInbox, ...existingInbox, ...newRepos, ...existingRepos];
}
