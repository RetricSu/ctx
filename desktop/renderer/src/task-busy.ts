export type TaskBusyActions = Readonly<Record<string, string>>;

export function markTaskBusy(current: TaskBusyActions, taskId: string, action: string): TaskBusyActions {
  if (current[taskId] === action) return current;
  return { ...current, [taskId]: action };
}

export function clearTaskBusy(current: TaskBusyActions, taskId: string, action: string): TaskBusyActions {
  if (current[taskId] !== action) return current;
  const next = { ...current };
  delete next[taskId];
  return next;
}

export function taskBusyAction(current: TaskBusyActions, taskId: string | null): string | null {
  return taskId ? current[taskId] ?? null : null;
}
