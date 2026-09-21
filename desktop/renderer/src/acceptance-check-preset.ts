export type AcceptanceMergeStrategy = "none" | "merge" | "squash";

const MERGE_COMMANDS: Record<Exclude<AcceptanceMergeStrategy, "none">, string> = {
  merge: '"${CTX_MERGE_AND_ACCEPT}" --merge',
  squash: '"${CTX_MERGE_AND_ACCEPT}" --squash',
};

export function splitAcceptanceCommand(command: string): {
  checkCommand: string;
  mergeStrategy: AcceptanceMergeStrategy;
} {
  const trimmed = command.trim();
  for (const strategy of ["merge", "squash"] as const) {
    const mergeCommand = MERGE_COMMANDS[strategy];
    if (trimmed === mergeCommand) return { checkCommand: "", mergeStrategy: strategy };
    const suffix = `&&\n${mergeCommand}`;
    if (trimmed.endsWith(suffix)) {
      return {
        checkCommand: trimmed.slice(0, -suffix.length).trimEnd(),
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
