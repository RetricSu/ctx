export function runtimeDisplayName(runtimeId: string | undefined): string {
  if (runtimeId === "codex") return "Codex";
  if (runtimeId === "pi") return "Pi";
  if (runtimeId === "omp") return "Oh My Pi";
  if (runtimeId === "dsh") return "DeepSeek Harness";
  if (runtimeId === "agy") return "Antigravity";
  return "OpenCode";
}
