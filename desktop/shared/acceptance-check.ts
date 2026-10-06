export type AcceptanceMergeStrategy = "none" | "merge" | "squash";

export const MERGE_COMMANDS: Record<Exclude<AcceptanceMergeStrategy, "none">, string> = {
  merge: '"${CTX_MERGE_AND_ACCEPT}" --merge',
  squash: '"${CTX_MERGE_AND_ACCEPT}" --squash',
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function splitAcceptanceCommand(command: string): {
  checkCommand: string;
  mergeStrategy: AcceptanceMergeStrategy;
} {
  const normalized = command.replace(/\r\n/g, "\n").trim();
  for (const strategy of ["merge", "squash"] as const) {
    const mergeCommand = MERGE_COMMANDS[strategy];
    if (normalized === mergeCommand) return { checkCommand: "", mergeStrategy: strategy };
    const regex = new RegExp(`&&\\s*${escapeRegExp(mergeCommand)}$`);
    const match = normalized.match(regex);
    if (match && match.index !== undefined) {
      return {
        checkCommand: normalized.slice(0, match.index).trimEnd(),
        mergeStrategy: strategy,
      };
    }
  }
  return { checkCommand: command, mergeStrategy: "none" };
}

export function buildAcceptanceCommand(
  checkCommand: string,
  mergeStrategy: AcceptanceMergeStrategy,
): string {
  const trimmed = checkCommand.trim();
  if (mergeStrategy === "none") return trimmed;
  const mergeCommand = MERGE_COMMANDS[mergeStrategy];
  return trimmed ? `${trimmed} &&\n${mergeCommand}` : mergeCommand;
}
