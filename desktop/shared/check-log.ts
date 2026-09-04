/** Max characters of check output inlined into the Agent follow-up. */
export const CHECK_FEEDBACK_LOG_CHARS = 4_000;
/** Max characters of stdout/stderr kept on the stored CheckResult (each stream). */
export const CHECK_RESULT_STREAM_CHARS = 40_000;
export const CHECK_LOG_READ_DEFAULT_LINES = 80;
export const CHECK_LOG_READ_MAX_LINES = 200;
/** Max characters returned by one read_check_log call. */
export const CHECK_LOG_READ_MAX_CHARS = 8_000;
export const CHECK_LOG_LINE_MAX_CHARS = 2_000;

export function truncateTail(value: string, limit: number): { text: string; truncated: boolean; originalChars: number } {
  if (value.length <= limit) return { text: value, truncated: false, originalChars: value.length };
  let text = value.slice(-limit);
  const newline = text.indexOf("\n");
  if (newline >= 0 && newline < text.length - 1) text = text.slice(newline + 1);
  return { text, truncated: true, originalChars: value.length };
}

export function truncateTailWithNotice(value: string, limit: number): string {
  const result = truncateTail(value, limit);
  if (!result.truncated) return result.text;
  return `[truncated ${result.originalChars - result.text.length} chars from start]\n${result.text}`;
}

export function splitLogLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export function formatCheckLogRead(input: {
  command: string;
  text: string;
  totalBytes: number;
  startLine: number;
  lineCount: number;
}): string {
  const lines = splitLogLines(input.text);
  const totalLines = lines.length;
  const commandLine = input.command ? `Command: ${input.command}` : "";
  if (totalLines === 0) {
    return ["Acceptance check log is empty.", commandLine].filter(Boolean).join("\n");
  }
  if (input.startLine > totalLines) {
    return [
      `Requested startLine ${input.startLine} but the log has ${totalLines} lines (${input.totalBytes} bytes).`,
      commandLine,
    ].filter(Boolean).join("\n");
  }
  const start = input.startLine;
  const endExclusive = Math.min(totalLines + 1, start + input.lineCount);
  const headerBudget = 180 + commandLine.length;
  const body: string[] = [];
  let chars = 0;
  let lastIncluded = start - 1;
  let stoppedEarly = false;
  for (let number = start; number < endExclusive; number += 1) {
    const raw = lines[number - 1] ?? "";
    const truncated = raw.length > CHECK_LOG_LINE_MAX_CHARS;
    const bodyText = truncated ? raw.slice(0, CHECK_LOG_LINE_MAX_CHARS) : raw;
    const line = `${number}| ${bodyText}${truncated ? " [line truncated]" : ""}`;
    if (body.length > 0 && headerBudget + chars + 1 + line.length > CHECK_LOG_READ_MAX_CHARS) {
      stoppedEarly = true;
      break;
    }
    body.push(line);
    chars += 1 + line.length;
    lastIncluded = number;
  }
  const header = [
    `Acceptance check log · lines ${start}-${lastIncluded} of ${totalLines} (${input.totalBytes} bytes)`,
    commandLine,
  ].filter(Boolean).join("\n");
  const parts = [header, ...body];
  if (stoppedEarly) {
    parts.push(`Stopped at line ${lastIncluded} due to the ${CHECK_LOG_READ_MAX_CHARS}-character cap. Continue with startLine=${lastIncluded + 1}.`);
  } else if (lastIncluded < totalLines) {
    parts.push(`Next: startLine=${lastIncluded + 1}`);
  }
  return parts.join("\n");
}
