export function mergeToolDetail(previous?: string | null, next?: string | null, limit = 20_000): string | null | undefined {
  if (!previous) return next;
  if (!next || previous === next || previous.includes(next)) return previous;
  if (next.includes(previous)) return next;
  return `${previous}\n\n${next}`.slice(-limit);
}

