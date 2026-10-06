export type AcceptanceMergeStrategy = "none" | "merge" | "squash";

export const MERGE_COMMANDS: Record<Exclude<AcceptanceMergeStrategy, "none">, string> = {
  merge: '"${CTX_MERGE_AND_ACCEPT}" --merge',
  squash: '"${CTX_MERGE_AND_ACCEPT}" --squash',
};

const KNOWN_MERGE_PATTERNS: Array<{
  strategy: Exclude<AcceptanceMergeStrategy, "none">;
  regex: RegExp;
}> = [
  {
    strategy: "squash",
    regex: /(?:(?:\.\/)?scripts\/merge-and-accept\.sh\s+--squash|"\$\{CTX_MERGE_AND_ACCEPT\}"\s+--squash)/,
  },
  {
    strategy: "merge",
    regex: /(?:(?:\.\/)?scripts\/accept-and-merge-master\.sh|(?:\.\/)?scripts\/merge-and-accept\.sh(?:\s+--merge)?|"\$\{CTX_MERGE_AND_ACCEPT\}"(?:\s+--merge)?)/,
  },
];

export function splitAcceptanceCommand(command: string): {
  checkCommand: string;
  mergeStrategy: AcceptanceMergeStrategy;
} {
  const normalized = command.replace(/\r\n/g, "\n").trim();
  for (const { strategy, regex } of KNOWN_MERGE_PATTERNS) {
    const fullRegex = new RegExp(`^${regex.source}$`);
    if (fullRegex.test(normalized)) return { checkCommand: "", mergeStrategy: strategy };
    const suffixRegex = new RegExp(`&&\\s*${regex.source}$`);
    const match = normalized.match(suffixRegex);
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
