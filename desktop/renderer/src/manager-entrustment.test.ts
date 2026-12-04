import assert from "node:assert/strict";
import test from "node:test";
import type { TaskRecord } from "../../shared/ipc.js";
import { buildManagerEntrustment } from "./manager-entrustment.js";

const observe = { startTasks: false, repairTasks: false, autoAccept: false, createTasks: false };
const task = (id: string, status: TaskRecord["status"] = "ready_to_run"): TaskRecord => ({
  id, title: `Task ${id}`, status,
} as TaskRecord);

test("entrustment sends only explicitly selected task ids in human priority order and preserves the instruction", () => {
  const instruction = "只观察 B，再看 A。\n不要启动任务；遇到权限问题就停。";
  const message = buildManagerEntrustment([task("a"), task("b"), task("c")], ["b", "a"], instruction, observe);
  const scope = message.split("\n").filter((line) => /^\d+\./.test(line)).map((line) => JSON.parse(line.slice(line.indexOf("{")).trim()));
  assert.deepEqual(scope, [{ taskId: "b", title: "Task b" }, { taskId: "a", title: "Task a" }]);
  assert.ok(message.includes(instruction));
});

test("entrustment rejects empty instructions, invalid scopes and tasks that ended since selection", () => {
  const tasks = [task("a"), task("accepted", "accepted"), task("abandoned", "abandoned")];
  for (const ids of [["missing"], ["accepted"], ["abandoned"], ["a", "a"]]) {
    assert.throws(() => buildManagerEntrustment(tasks, ids, "观察任务", observe));
  }
  assert.throws(() => buildManagerEntrustment(tasks, ["a"], " \n ", observe));
  assert.throws(() => buildManagerEntrustment(tasks, ["a"], "x".repeat(8001), observe));
  const many = Array.from({ length: 33 }, (_, i) => task(String(i)));
  assert.throws(() => buildManagerEntrustment(many, many.map((t) => t.id), "观察任务", observe));
  assert.doesNotThrow(() => buildManagerEntrustment(many, many.slice(0, 32).map((t) => t.id), "观察任务", observe));
});

test("entrustment without selected tasks builds a project-wide standing entrustment message", () => {
  const message = buildManagerEntrustment([task("a")], [], "盯住整个项目，能推进就推进。", { ...observe, startTasks: true, autoAccept: true });
  assert.ok(message.includes("整个项目"));
  assert.ok(message.includes("允许自动验收（项目检查通过时）：是"));
  assert.ok(message.includes("taskIds 留空"));
});
