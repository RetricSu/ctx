import type { ManagerEntrustmentScope } from "../../shared/manager-followups.js";
import type { TaskRecord } from "../../shared/ipc.js";
import { isFinishedTask } from "./task-list.js";

export function buildManagerEntrustment(tasks: readonly TaskRecord[], taskIds: readonly string[], instruction: string, actions: Pick<ManagerEntrustmentScope, "startTasks" | "repairTasks">): string {
  const text = instruction.trim();
  if (!text || text.length > 8000) throw new Error("请填写托付要求（最多 8000 字）。");
  if (!taskIds.length || taskIds.length > 32 || new Set(taskIds).size !== taskIds.length) {
    throw new Error("请选择 1–32 个任务。");
  }
  const selected = taskIds.map((id) => tasks.find((task) => task.id === id));
  if (selected.some((task) => !task || isFinishedTask(task))) {
    throw new Error("所选任务已结束或不在当前项目中，请重新选择。");
  }
  return [
    "请为以下任务安排 Manager 跟进。任务范围按优先级排列：",
    ...selected.map((task, index) => `${index + 1}. ${JSON.stringify({ taskId: task!.id, title: task!.title })}`),
    "",
    `允许启动所选任务：${actions.startTasks ? "是" : "否"}；允许在原会话修正：${actions.repairTasks ? "是" : "否"}。`,
    "我的托付要求：",
    text,
    "",
    "仅在所选任务范围和我明确授权的边界内安排跟进；授权或停止条件不明确时，先向我确认。",
  ].join("\n");
}
