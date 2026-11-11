# Manager Supervisor Mode — rebase 后的设计

> 历史方案：已由 [Manager 持久跟进](manager-project-followups.md) 替换。当前 Supervisor 不自动验收，旧开关只保留停用兼容入口；执行范围来自明确托付并在每次动作前重验。以下保留作实现演变记录。

- 状态：实现前设计；不是 accepted ctx claim
- 基线：`e72f0cc`
- 范围：ctx Desktop；不修改、也不让 `ctx` deterministic core 调用 LLM

## 目标

用户对某个项目显式打开 Supervisor 后，Manager 可以在用户离开时继续看管任务链：

1. 建设任务进入 `delivery_review`；
2. 程序唤醒 Manager 做一次有边界的验收回合；
3. Manager 通过现有工具 `inspect_task`，然后 `accept_task`，或用 `message_task_owner` 退回修复；
4. Manager 回到 idle 后，程序重新读取 board；
5. 若交付已接受且有空闲槽位，再唤醒 Manager 用 `start_task` 启动最早的 Todo；
6. 重复，直到没有可处理事项，或出现必须由人处理的状态。

Supervisor 本身是纯 TypeScript 状态机。它不理解代码、不判断交付质量、不验证 Context，也不直接接受任务；它只确定“什么时候需要 Manager 处理哪一个明确事件”。

## rebase 后已经存在的能力

旧方案的两个前置条件已经在 `master` 实现，不应重复建设：

- `accept_task`：Manager 可对 `delivery_review` 任务执行不可跳过的项目验收检查；
- `read_task_transcript`：Manager 可读取目标任务有界的主会话；
- `message_task_owner`：Manager 可把纠偏作为显式的 Manager intervention 送给任务 owner；
- `start_task`：Manager 可启动 `ready_to_run` Todo；
- Manager desk 在一次回复后保留 live idle session，后续 follow-up 可以复用。

因此本任务不再新增 `accept_delivery` 或 `send_followup` 工具。

## 旧方案中不成立的假设

### 1. `WorkflowEvent` 不是完整的任务状态事件总线

`WorkflowService` 会发出 Agent Run、handoff、assignment 等事件。`accept_task` 最终通过 `ProjectService.acceptDelivery()` 直接持久化任务为 `accepted`，没有对应的通用 task-status workflow event。

所以不能只写：

```text
task accepted event -> start next
```

正确闭环是：

```text
construction Agent Run changes
  -> reconcile board
  -> poke Manager
  -> Manager tool call mutates board
  -> Manager Agent Run becomes idle
  -> reconcile board again
```

Manager idle 是一次自动管理回合的确定性边界，也能捕捉该回合中 `accept_task` 或 `start_task` 造成的 ProjectService 状态变化。

### 2. Manager 不是全局单 session

desk task id 是 `desk:<repoId>`；隔离边界是项目。Supervisor 应按 repo 串行，而不是用一个全局 `managerBusy` 阻塞所有项目。

### 3. 固定 60 秒 cooldown 会丢事件

任务被退回后可能在 60 秒内再次交付。按 task id 限流会把这次新交付误判为旧事件。

去重应该使用状态 revision，例如：

```text
delivery:<taskId>:<latest-main-run-id>:<latest-main-run-updatedAt>
attention:<taskId>:<task-updatedAt>
start:<taskId>:<task-updatedAt>
```

同一 revision 最多处理一次；出现新 run 或状态更新时间后可以立即处理，不依赖墙上时间。

### 4. Supervisor 消息不能伪装成用户消息

当前 `sendManagerDesk()` 把 desk follow-up 记录成普通 `followup`。自动 poke 若沿用这个来源，时间线会看起来像用户亲自发了命令。

实现时必须增加内部来源 `manager-supervisor`，在 UI 中显示为 “Supervisor”，并由 IPC 校验阻止 renderer 冒充该来源。

## 权责边界

```text
┌──────────────────────────────────────────────┐
│ BoardSupervisor（程序，确定性）               │
│                                              │
│ 读 task/run 状态                              │
│ 选择一个 action class                         │
│ 去重、串行、生成窄 prompt                      │
│ 不读代码语义，不验收，不改 Context             │
└───────────────────┬──────────────────────────┘
                    │ manager-supervisor message
                    ▼
┌──────────────────────────────────────────────┐
│ Manager（LLM，有边界判断）                    │
│                                              │
│ inspect_task / read_task_transcript           │
│ accept_task / message_task_owner / start_task │
└───────────────────┬──────────────────────────┘
                    │ guarded tool call
                    ▼
┌──────────────────────────────────────────────┐
│ ProjectService / TaskRunService（确定性门禁）  │
│                                              │
│ 状态校验、Context blocker、fingerprint、check  │
│ 以及现有 accept/start/follow-up 审计轨迹       │
└──────────────────────────────────────────────┘
```

这不改变 `product.deterministic-core`：Supervisor 位于 Desktop orchestration 层；`src/core.ts` 和 CLI 的 Context 判定仍然零 LLM、可在 CI 重现。

用户打开模式是 standing authorization，但授权范围必须很窄：

- Manager 可以尝试 `accept_task`，但不能 `skipCheck`；
- Supervisor 回合在工具执行层只能使用该 action class 的 allowlist，不能仅依赖 prompt 自律；
- Manager 不能在 Supervisor 回合 verify/protect/save/delete Context；存在 blocking impact 时停下并交给人；
- Supervisor 不替用户回答 `needs_permission` 或 `needs_input`；
- 关闭模式后不再派发新回合；已经开始的 Manager 回合不被粗暴中断。

## 配置应是项目级，而不是全局 AppSettings

Manager desk 和 task floor 都按项目隔离。全局开关会在用户只想托管当前项目时意外启动其他项目，因此建议持久化在 `ProjectRecord`：

```typescript
export type ManagerSupervisorMode = "off" | "review_and_continue";

export interface ProjectRecord {
  // ...
  managerSupervisorMode?: ManagerSupervisorMode;
  managerSupervisorMaxConcurrent?: number; // v1 固定/默认 1
}
```

旧数据缺省为 `off`。首版 UI 只提供当前项目的 toggle，放在 Manager / floor 控制区；不放进全局 Settings。

## BoardSupervisor 状态机

### 输入

Supervisor 不轮询，只有以下信号会触发 reconcile：

1. 非 desk 的 `agent-run` workflow event；
2. desk 的 `agent-run` 进入 `idle`、`failed`、`stopped` 或 `needs_attention`；
3. 用户把当前项目的 Supervisor 从 off 切到 on；
4. Desktop 中没有 workflow event 的相关显式动作完成后，调用一次 `notifyRepoChanged(repoId)`。

第 4 项是窄接口，不把 `ProjectService` 改造成庞大的通用事件系统。至少应从接受交付、创建/删除/更新 Todo 等已有 Desktop mutation 边界调用。

### 每项目运行状态

```typescript
interface RepoSupervisorState {
  reconciling: boolean;
  rerunRequested: boolean;
  inFlight: null | {
    revision: string;
    deskRunId: string;
  };
  handledRevisions: Set<string>;
}
```

- `reconciling + rerunRequested` 实现 single-flight：事件暴发最多保留一次尾随 reconcile；
- `inFlight` 保证一个项目同时只有一个自动 Manager 回合；
- `handledRevisions` 防重复，不使用 cooldown；
- 集合有上限（例如每 repo 128 条），避免长期开着后无限增长；重启后清空，未解决状态最多重新提醒一次。

### 动作优先级

每次 reconcile 重新读取任务，严格只选一个动作：

1. **Review delivery**：最早的未处理 `delivery_review`；
2. **Triage attention**：最早的未处理 `needs_attention`；
3. **Start next**：没有 review/attention，且运行槽位未满时，最早的手动 `ready_to_run` Todo；
4. 否则静默。

`context_review`、`needs_permission`、`needs_input` 是人类边界；它们不会被自动越过。`startMode === "scheduled"` 的 Todo 仍由现有 scheduler 管理，Supervisor 不抢跑。

运行槽位按项目计算，首版默认 1；`running`、`checking`、`needs_permission` 和 `needs_input` 占槽。review/attention 的优先级高于启动新任务，避免为了“保持繁忙”绕过未收口的交付。

### 窄 prompt

交付回合：

```text
[Manager Supervisor]
Project supervision is enabled by the user.
Task "<title>" (<id>) entered delivery_review at revision <revision>.
Inspect only this task. If its evidence is sufficient, call accept_task.
If acceptance fails or correction is needed, send one bounded message_task_owner intervention.
Never verify or mutate Context. Do not inspect unrelated tasks. Stop after this action.
```

启动回合：

```text
[Manager Supervisor]
Project supervision is enabled by the user.
Task "<title>" (<id>) is the oldest manual Todo and one slot is free.
Inspect this task, then call start_task if it is still ready_to_run.
Do not start another task. Stop after this action.
```

注意事项回合：

```text
[Manager Supervisor]
Project supervision is enabled by the user.
Task "<title>" (<id>) needs_attention: <bounded issue>.
Inspect this task and, only if the next correction is clear, send one message_task_owner intervention.
Otherwise report that human attention is required. Stop after this action.
```

prompt 已经给出 task id、状态、revision 和允许的动作，不要求 Manager 先 `inspect_floor` 或遍历任务。

## Manager session 与 token 策略

首版应复用该项目的 idle Manager session；`sendManagerDesk()` 已能把 follow-up 排到安全边界。但 Supervisor 在 desk 正忙于人类回合时不得插队，也不得切换/中止用户正在看的 conversation：

1. desk 无 live session：创建 Supervisor 回合；
2. desk live 且 idle：发送窄 follow-up；
3. desk live 且 busy：只记录 `rerunRequested`，等 desk idle 后重新读取 board，再决定是否仍需发送；
4. 不预先堆积多条 prompt，因为排队期间 board 可能已经变化。

这使空闲时零 token、每个状态 revision 最多一个 Manager 回合。连续回合复用 session，避免重复 system prompt。未来若人类会话污染和上下文增长成为实际问题，再引入专用 Supervisor conversation；首版不先造第二套 desk 生命周期。

## Manager prompt 的必要调整

当前 Manager system prompt 写着：

- 只有用户要求时才 accept；
- 不要自主 intervention。

这与显式开启的 Supervisor 模式冲突。不能简单删掉护栏，而应改为来源限定：

```text
Do not poll tasks or act autonomously.
Exception: a manager-supervisor turn is a narrow action authorized by the user's
enabled project setting. Act only on its named task and allowed tool(s), then stop.
```

普通用户回合继续遵守原规则；只有内部 `manager-supervisor` 来源获得一次性授权。

### prompt 之外还要有 per-turn tool gate

Manager 的 tool session 会跨多个 follow-up 保持打开，而且许多工具是 `approval: "auto"`。因此 human turn 和 Supervisor turn 不能只共享一套不受约束的工具执行面。

每条 desk follow-up 都要携带内部 origin；派发该条消息时，把 active turn 设为对应来源，并在 runtime idle 时清除。工具 host 在每次 invoke（包括 auto-approved tool）前读取本回合策略：

| action class | Supervisor 回合允许的工具 |
|---|---|
| delivery | `inspect_task`, `read_task_transcript`, `accept_task`, `message_task_owner` |
| attention | `inspect_task`, `read_task_transcript`, `message_task_owner` |
| start | `inspect_task`, `start_task` |

任何不在 allowlist 的工具调用都确定性拒绝。普通用户来源的 Manager 回合不受这张表限制，仍按现有 tool policy 工作。若用户消息在 Supervisor 回合期间排队，下一条消息派发时必须先把 turn origin 切回 user，不能让一次性授权泄漏到后续回合。

## 失败与竞态

- **状态过期**：prompt 发出后 task 改变，Manager 仍须先 `inspect_task`；工具本身再次校验状态，过期动作安全失败。
- **验收失败**：`accept_task` 保留 `delivery_review` 并返回确定性错误；Manager 最多发送一次 owner intervention，不在同一回合循环重试。
- **LLM 未调用工具**：该 revision 标记已处理，不自动反复烧 token；新的 task revision、用户 toggle off/on，或人工动作可重新触发。
- **runtime/provider 失败**：本 revision 不自动无限重试；desk 状态和错误留在审计轨迹，等待下一 revision 或人工处理。
- **关闭模式**：清空尚未派发的意图；不 abort 正在执行的 Manager/tool call。
- **应用重启**：重新读取启用项目并 reconcile；未解决状态可再提醒一次，运行中的任务由现有 recovery 先转成 `needs_attention`。

## 实现切片

### Slice 1 — 确定性监督器

- 新增 `desktop/main/board-supervisor.ts`；
- 项目级 mode 持久化和校验；
- workflow + explicit mutation reconcile 信号；
- per-repo single-flight、revision 去重、优先级选择；
- 纯单元测试，不启动真实 runtime。

### Slice 2 — Manager 回合与审计来源

- Manager desk 内部消息来源 `manager-supervisor`；
- busy/idle 安全派发；
- prompt builder 的来源限定授权，以及覆盖 auto-approved tools 的 per-turn allowlist；
- fake runtime 测试：review -> accept/follow-up、accept 后 -> start next、无工具动作 -> 不自循环。

### Slice 3 — 项目 UI

- 当前 project 的 Supervisor toggle 和运行状态；
- 开启时立即 reconcile，关闭时停止派发；
- fixture / screenshot 验证；
- 端到端验收：`ready_to_run -> running -> delivery_review -> accepted -> next running`。

## 首版验收标准

1. mode 默认 off，且按项目隔离；
2. off 时任何事件都不会调用 Manager runtime；
3. on 时空闲系统不轮询、不耗 token；
4. 一个交付 revision 最多触发一个 Manager 回合；
5. 快速返工产生的新 revision 不会被 cooldown 吞掉；
6. Manager busy 时不会被 Supervisor 中断，也不会积累过期 prompt；
7. Supervisor 消息在时间线上明确标注，不伪装为用户；
8. Supervisor 回合对 allowlist 外的 auto-approved tool 也会确定性拒绝；
9. `accept_task` 仍不能跳过 check 或越过 blocking Context；
10. accepted 后可在 desk idle reconcile 中启动下一个手动 Todo；
11. 关闭 mode 后不再启动新的自动回合。

## 结论

方向仍然是“脚本负责何时叫醒，Manager 通过现有工具完成有语义的动作”，但实现边界需要比旧方案更严格：

- 不补重复工具；
- 不假设存在完整 task-status event；
- 不用时间 cooldown；
- 不用全局开关和全局 busy；
- 不把系统 poke 伪装成用户；
- 不让自动管理越过 Context 和人类输入边界。

这样才同时满足持续监管、低 token、可审计和确定性编排。
