/**
 * Shared classification and copy for provider/server failures on task runs.
 *
 * Both the main process (deciding reconnect vs. fail) and the renderer
 * (showing what happened) must classify the same way, so the classifier and
 * user-facing copy live here instead of being duplicated per side.
 */

/** Messages that mean the model provider/channel/server is the problem, not the Agent. */
const TRANSPORT_FAILURE_PATTERN =
  /503|502|504|429|5\d\d |service unavailable|no available channel|无可用渠道|econnreset|etimedout|distributor|unexpected server error|server error/i;

export function isTransportFailure(issue: string): boolean {
  return TRANSPORT_FAILURE_PATTERN.test(issue);
}

/** Copy used in the reconnect status and the final failed-run issue. */
function reconnectStatusMessage(delaySeconds: number, attempt: number, total: number): string {
  return `Provider connection lost. Reconnecting in ${delaySeconds}s (attempt ${attempt}/${total})…`;
}

export function reconnectResumedMessage(): string {
  return "Provider connection restored.";
}

/** Countdown line with the concrete provider/server reason attached. */
export function reconnectStatusDetail(delaySeconds: number, attempt: number, total: number, detail: string): string {
  const trimmed = detail?.trim();
  const reason = trimmed && trimmed !== reconnectStatusMessage(delaySeconds, attempt, total) ? ` (${trimmed})` : "";
  return `Provider connection lost. Reconnecting in ${delaySeconds}s (attempt ${attempt}/${total})…${reason}`;
}

/** Live status when the runtime itself is reconnecting (no ctx-driven countdown known). */
export function reconnectRuntimeMessage(attempt: number | undefined, detail: string): string {
  const attemptText = attempt === undefined ? "" : ` (attempt ${attempt})`;
  const trimmed = detail?.trim();
  return `Provider connection lost. Reconnecting the provider channel${attemptText}${trimmed ? ` — ${trimmed}` : ""}…`;
}
