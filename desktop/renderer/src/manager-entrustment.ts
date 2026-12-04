import type { ManagerEntrustmentScope } from "../../shared/manager-followups.js";
import type { TaskRecord } from "../../shared/ipc.js";
import { isFinishedTask } from "./task-list.js";

export function buildManagerEntrustment(tasks: readonly TaskRecord[], taskIds: readonly string[], instruction: string, actions: Pick<ManagerEntrustmentScope, "startTasks" | "repairTasks" | "autoAccept" | "createTasks">): string {
  const text = instruction.trim();
  if (!text || text.length > 8000) throw new Error("请填写托付要求（最多 8000 字）。");
  if (taskIds.length > 32 || new Set(taskIds).size !== taskIds.length) {
    throw new Error("最多选择 32 个任务。");
  }
  const selected = taskIds.map((id) => tasks.find((task) => task.id === id));
  if (selected.some((task) => !task || isFinishedTask(task))) {
    throw new Error("所选任务已结束或不在当前项目中，请重新选择。");
  }
  const switches = [
    `允许启动任务：${actions.startTasks ? "是" : "否"}`,
    `允许在原会话修正：${actions.repairTasks ? "是" : "否"}`,
    `允许自动验收（项目检查通过时）：${actions.autoAccept ? "是" : "否"}`,
    `允许拆解创建新任务：${actions.createTasks ? "是" : "否"}`,
  ].join("；");
  if (!selected.length) {
    return [
      "请为整个项目建立长期托管。托付范围：当前及今后项目中符合目标的任务，由你在分诊时判断纳入或排除。",
      "",
      switches + "。",
      "我的托付要求：",
      text,
      "",
      "请保存为项目级托管（taskIds 留空）；授权或停止条件不明确时，先向我确认。",
    ].join("\n");
  }
  return [
    "请为以下任务安排 Manager 跟进。任务范围按优先级排列：",
    ...selected.map((task, index) => `${index + 1}. ${JSON.stringify({ taskId: task!.id, title: task!.title })}`),
    "",
    switches + "。",
    "我的托付要求：",
    text,
    "",
    "仅在所选任务范围和我明确授权的边界内安排跟进；授权或停止条件不明确时，先向我确认。",
  ].join("\n");
}
