# Manager 自动验收与交付管理方案设计 (Manager Auto Delivery Acceptance Design)

- 状态：方案设计与架构评审（RFC / Discussion Spec）；非受信任 ctx 声明
- 日期：2026-09-28
- 关联文档：[`agent-team-product-principles.md`](agent-team-product-principles.md), [`agent-team-implementation-design.md`](agent-team-implementation-design.md), [`agent-squad-implementation-design.md`](agent-squad-implementation-design.md)
- 对应代码：`desktop/main/project-service.ts`, `desktop/main/run-service.ts`, `desktop/main/agent-prompt-builder.ts`, `desktop/main/agent-tool-commands.ts`, `desktop/shared/ipc.ts`, `desktop/renderer/src/delivery-check.ts`

---

## 一、背景与问题定义

### 1.1 现状与痛点：人类沦为“人肉验收点击器”
在当前的 ctx Desktop 架构中，一个建设型任务（Task）的生命周期如下：
```text
ready_to_run (Todo)
       │
       ▼
running (Agent 编码、调试、提交)
       │
       ▼
delivery_review (交付审查中) ──[阻塞停滞]──► 等待人类在 UI 手动点击 "Accept delivery"
                                                    │
                                                    ▼
                                            执行 acceptCheck
                                                    │
                                          ┌─────────┴─────────┐
                                          ▼                   ▼
                                      通过 (0)            失败 (非0)
                                          │                   │
                                          ▼                   ▼
                                       accepted          留在 review，
                                  (合并分支/清worktree)   需人肉点 Feedback
```

当开发者单人协同多个 Agent、多个 Squad 并发推进项目时，任务看板（Floor）上往往同时有数个到数十个任务在流转。
即使项目已经配置了高度可信、全自动化的项目级验收检查脚本（`project.acceptCheck`，例如包含自动化单测、类型检查、构建及 `merge-and-accept.sh` 脚本）：
1. **人工瓶颈**：每一个小任务（哪怕只是小 bugfix、文档调整或局部重构）完成后，都必须停滞在 `delivery_review` 状态，等待人类手动去打开抽屉点击“Accept delivery”；
2. **闭环割裂**：验收测试若失败，人类还需要手动点击“Send delivery feedback”，将错误日志喂回给 Agent；
3. **Manager 束手无策**：看板上的 Manager Desk（项目经理角色）虽然负责监视全场（`inspect_floor`、`inspect_task`），但在现有系统设定中被明确剥夺了验收权（System Prompt 明确写着 `"Do not write code or accept delivery"`），也没有 `accept_task` 工具，无法帮助用户完成管理收尾。

### 1.2 诉求核心与轻量落地取向
用户明确指出：**“我不需要自动触发，只要让 manager 有能力去 accept 就行。”**
这明确了落地的边界取向：
- **不搞复杂的后台隐式守护进程与静默自动触发**：避免在用户毫不知情的情况下偷偷合并代码，或者在测试抖动时引入不确定性；
- **聚焦 Manager 的工具化能力（Tool Empowerment）**：让 Manager Desk 具备 `accept_task` 工具，使 Manager 能够响应用户的自然语言指令（如“验收一下 task_xxx”、“把已做好的任务验收了”），调用确定性的验收门禁完成交付收口并向用户清晰汇报结果。

---

## 二、核心哲学辩析：人类主权与自动化验收的统一

在 [`agent-team-product-principles.md`](agent-team-product-principles.md) 中，曾确立了一条核心防线：
> *"Only the human may authorize Context verification and final delivery acceptance."*
> *"No model is trusted to declare accepted context valid."*

引入 Manager 自动验收是否违反了这一产品原则？

### 2.1 区分“语义主权”与“机械确定性门禁”
必须严格分清两类完全不同的“验收”概念：
1. **Context Verification（语义上下文裁决）**：
   - 当某个阻塞性 Claim 的源码锚点被改变时，声明“该 Claim 依然成立”属于**主观语义认定**。
   - **大模型绝不能擅自验证 Claim**。这部分权力始终严格保留给人类。
2. **Deterministic Delivery Acceptance（确定性交付门禁）**：
   - 当任务的 Context 变更**没有触碰任何阻塞性 Claim**、**0 个 ctx 诊断错误**，且**项目验收脚本（`acceptCheck`）在独立隔离 worktree 中以 exit code 0 跑通**时，该任务的合格性是由**确定性的代码、类型系统与测试用例机器证明**的。
   - 此时让人类逐个点击“Accept”，人类并非在做真正的代码审查，而是在扮演一个机械继电器。

### 2.2 人类主权的“升维”而非“丧失”
自动化管理并不是把决定权交给不可控的 LLM 幻觉，而是**将人类的主权从“操作级（每次点按钮）”升维到“策略级（定义门禁规则与仲裁异常）”**：
- **前置授权**：由人类在项目设置中显式配置 `acceptCheck` 并开启 `autoAcceptMode`（默认关闭）；
- **确定性执行**：只要满足所有硬性门禁（0 ctx impacts, exit 0, worktree 干净），系统自动执行交付合并；
- **异常兜底**：一旦出现测试失败、Git 冲突、或存在未解析的 Context impacts，自动验收立即熔断，升级由人类介入。

---

## 三、双轨执行架构设计 (Dual-Track Architecture)

结合 `task_fcf0767774`（“又要考虑不消耗太多token和确定性，所以不能让llm来做，而是需要程序脚本化外挂”），自动验收不能简单地让 Manager LLM 没完没了地轮询看板，否则会造成极大的 Token 浪费与不可预测性。

因此，采用**“程序化监督外挂（底层守护进程） + Manager 意图工具（上层交互能力）”**的双轨架构：

```text
 ┌────────────────────────────────────────────────────────────────────────┐
 │                      用户交互层 (Human & Manager)                       │
 │                                                                        │
 │  用户在 Manager Desk 下达口令: "把交付列表里测试通过的任务验收了"             │
 │                                                                        │
 │  Manager Agent 调用新增工具:                                            │
 │    - inspect_delivery_review(taskId)                                   │
 │    - accept_task(taskId)  [禁止 skipCheck]                             │
 └───────────────────────────────────┬────────────────────────────────────┘
                                     │ 统一底层接口
                                     ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │            项目服务门禁与执行引擎 (ProjectService & RunService)           │
 │                                                                        │
 │   acceptDelivery(taskId, { actor: "human" | "manager" | "supervisor" })│
 │   ┌──────────────────────────────────────────────────────────────────┐ │
 │   │ 确定性准入检查 (Deterministic Gate):                              │ │
 │   │  1. 必须有配置 acceptCheck，且不为空                                │ │
 │   │  2. 0 个未解决的 blocking claim impacts                          │ │
 │   │  3. 0 个 ctx 诊断错误                                             │ │
 │   │  4. Worktree 状态干净且指纹与 review 一致                          │ │
 │   │  5. 串行验收锁 (Repo-level Acceptance Mutex)                      │ │
 │   └────────────────────────────────┬─────────────────────────────────┘ │
 │                                    │                                   │
 │                                    ▼                                   │
 │                           执行 runConfiguredProjectCheck               │
 └────────────────────────────────────┬───────────────────────────────────┘
                                      ▲
                                      │ 事件驱动自动触发
 ┌────────────────────────────────────┴───────────────────────────────────┐
 │               程序化监管守护进程 (Programmatic Supervisor)               │
 │                                                                        │
 │   当任务状态流转为 delivery_review 时:                                   │
 │     IF project.autoAcceptMode === "on_check_pass":                     │
 │       自动推入验收队列 ──► 执行检查                                      │
 │         ├─► [成功 exit 0] ──► 自动 accept ──► 记录审计事件               │
 │         └─► [失败 exit != 0] ──► 自动生成反馈 ──► sendTaskFollowup (返工) │
 │                                 (超最大返工次数则升级为 needs_attention) │
 └────────────────────────────────────────────────────────────────────────┘
```

---

## 四、核心机制与安全护栏 (Guardrails & Invariants)

自动化交付直接涉及代码合并与分支删除，必须设立不可突破的**五大硬核安全防线**：

### 4.1 防线一：无脚本绝不自动 (No AcceptCheck, No Auto-Accept)
- 若项目的 `ProjectRecord.acceptCheck` 为空，或任务未指定 `checkCommand`，**严格禁止自动验收**。
- 只有经过人类在项目中白名单写入的检查命令（如 `pnpm test`），才具备自动通过的资格。

### 4.2 防线二：Context 变更零容忍 (Zero Blocking Context Impacts)
- 若交付审查中包含任何 `impacts`（即某个 active blocking claim 被触碰），或存在任何 `ctxDiagnostics` 错误：
- **自动验收立即拒绝**，不得强行跳过，必须留在 `delivery_review` 并标注 issue，提示用户人工审查架构事实。

### 4.3 防线三：绝对禁止跳过测试 (Strictly No Skip-Check)
- 人类在 UI 上拥有一项紧急逃生通道：“Skip check & accept”（跳过测试直接交付）。
- **Manager Agent 和程序化外挂绝对不允许传入 `skipCheck: true`**。任何非人类 actor 调用的 `acceptDelivery` 若尝试 skipCheck，直接抛出权限异常。

### 4.4 防线四：仓库级验收串行排队锁 (Serialized Acceptance Queue)
- **并发冲突隐患**：如果两个任务（Task A、Task B）几乎同时完成，如果并发执行 `acceptDelivery`，其内置的 `merge-and-accept.sh` 会同时尝试更新主分支（master / main），导致其中一个报 Git fast-forward 失败或产生冲突。
- **解法**：在 `ProjectService` 中针对每个 `repoId` 维护一个 `AsyncQueue` 或互斥锁（Mutex）。同一仓库的验收测试与合并操作必须**严格排队串行化执行**。

### 4.5 防线五：自动返工熔断机制 (Repair Circuit Breaker)
- 当验收脚本挂掉（exit code != 0）时，系统支持自动将报错日志（`deliveryCheckFeedback`）包装成 follow-up 消息唤醒该任务的主 Agent 修复。
- 但必须引入 **最大返工计数器 `autoRepairAttempts`**（默认上限 2 次）：
  ```ts
  if (task.autoRepairAttempts >= maxAttempts) {
    // 熔断：不再自动发 follow-up，防止无限消耗 API token
    setTaskStatus(taskId, "needs_attention", "Auto-repair exceeded maximum attempts. Human inspection required.");
    notifyManagerOrDesk("Task X failed acceptance check 2 times and needs human intervention.");
  }
  ```

### 4.6 防线六：Worktree 假性删除防护 (Worktree Pruning Safety)
- 若全局设置开启了 `deleteWorktreeOnAccept`：
  系统在清理 worktree 之前，必须断言：
  1. 该任务已成功合并至主分支，或交付凭证 `DeliveryReceipt` 已完整落盘；
  2. 若 `acceptCheck` 未包含 merge 脚本（仅做了 test），则发出警告并不删除 worktree，或由配置明确指导。

---

## 五、详细规格设计

### 5.1 数据结构与状态扩展 (`desktop/shared/ipc.ts` & `desktop-state-store.ts`)

#### 1. 项目级配置扩展 (`ProjectRecord`)
```ts
export type AutoAcceptMode = "off" | "on_check_pass";

export interface ProjectRecord {
  ...
  acceptCheck?: string;
  acceptCheckTimeoutMs?: number;
  /** 自动验收策略：默认 "off"，可开启 "on_check_pass" */
  autoAcceptMode?: AutoAcceptMode;
  /** 验收检查失败时，自动给 Agent 发送报错返工的最大尝试次数，默认 2，设为 0 表示不自动返工 */
  autoRepairMaxAttempts?: number;
}
```

#### 2. 任务记录字段扩展 (`TaskRecord`)
```ts
export interface TaskRecord {
  ...
  /** 当前任务已进行的自动返工重试次数 */
  autoRepairAttempts?: number;
  /** 验收裁决主体 */
  acceptedBy?: "human" | "manager" | "supervisor";
}
```

#### 3. 交付凭据扩展 (`DeliveryReceipt`)
```ts
export interface DeliveryReceipt {
  ...
  actor: "human" | "manager" | "supervisor";
}
```

---

### 5.2 Manager 工具扩展 (`desktop/main/agent-tool-commands.ts`)

为 Manager Desk 新增两个专有工具：

#### 1. `inspect_delivery_review` 工具
- **功能**：查看指定任务当前的交付审查详情（修改的文件数、是否有 Context Blocker、最新一次的测试结果输出）。
- **参数**：`{ taskId: string }`。
- **返回**：格式化摘要，如：
  `Task task_123 in delivery_review. Changed: 4 files. Context: 0 blockers. Check: passed (0s). Can accept: true.`

#### 2. `accept_task` 工具
- **功能**：对处于 `delivery_review` 且符合准入条件的任务执行验收检查与交付。
- **参数**：`{ taskId: string }`。
- **Policy**：
  - `approval: "auto"`（在 Manager Desk 下无需每步向用户弹窗，但如果项目禁止则报错）；
  - `lanes: ["main"]`（仅在 Manager Desk / 主会话可用，禁止 side/pair/member 调用）；
- **执行逻辑**：
  1. 校验任务所属仓库与当前仓库一致；
  2. 校验任务状态为 `delivery_review`；
  3. 校验该项目已配置 `acceptCheck`；
  4. 调用 `projectService.acceptDelivery(taskId, { skipCheck: false, actor: "manager" })`；
  5. 若成功，返回：`Delivery accepted for task_123. Receipt: receipt_xxx. Branch merged to master.`
  6. 若失败，返回明确错误原因：`Delivery rejected: Acceptance check failed with exit code 1. [error excerpt]`。

---

### 5.3 提示词更新 (`desktop/main/agent-prompt-builder.ts`)

当前 Manager 的 Prompt 包含：
`"Do not write code or accept delivery. You may create construction work with create_task..."`

需修订为支持自动化管理的权威表述：
```text
This is the project Manager desk, not a construction task.
There is no isolated worktree. Stay read-only on the repository root.
Approach the conversation from the perspective of managing the whole project: understand the user's question, inspect project state when useful, surface risks, coordinate tasks, and keep the board clean.

You do not write code. For task deliveries in the delivery band:
- You may inspect task readiness using inspect_task or inspect_delivery_review.
- When requested by the user, or when automated management is active, you may accept verified deliveries using accept_task.
- accept_task will strictly run the project's configured acceptance check. Never attempt to skip checks or force deliveries that have unresolved blocking Context claims or failing tests.
- When an acceptance check fails, explain the exact blocker to the user or trigger a repair follow-up.
```

---

### 5.4 程序化监管模式的工作流与状态迁移 (Supervisor State Machine)

当 `autoAcceptMode === "on_check_pass"` 激活时的自动化事件流：

```text
               ┌────────────────────────────────────────┐
               │ Task enters "delivery_review"          │
               │ (agent finishes turn with code commit) │
               └───────────────────┬────────────────────┘
                                   │
                                   ▼
              ┌──────────────────────────────────────────┐
              │ Pre-check Invariants:                    │
              │ 1. Has acceptCheck?                      │
              │ 2. reviewBlockers.length === 0?          │
              │ 3. Not currently busy or locked?         │
              └───────────────────┬──────────────────────┘
                     │                           │
                   [YES]                        [NO]
                     │                           │
                     ▼                           ▼
        ┌─────────────────────────┐   ┌───────────────────────────┐
        │ Enqueue into serialized │   │ Stop auto-acceptance;     │
        │ Acceptance Queue        │   │ Leave in delivery_review; │
        └────────────┬────────────┘   │ Flag issue on Task board  │
                     │                └───────────────────────────┘
                     ▼
        ┌─────────────────────────┐
        │ Run acceptDelivery      │
        │ (executes acceptCheck)  │
        └────────────┬────────────┘
                     │
           ┌─────────┴─────────┐
         [PASS]              [FAIL]
           │                   │
           ▼                   ▼
┌────────────────────┐ ┌──────────────────────────────────────┐
│ Status -> accepted │ │ Check autoRepairAttempts:            │
│ Diff captured      │ │   IF < autoRepairMaxAttempts:        │
│ Worktree cleaned   │ │     autoRepairAttempts++             │
│ (if configured)    │ │     sendTaskFollowup(feedback)       │
│ Notify Desk/UI     │ │     Status -> running                │
└────────────────────┘ │   ELSE:                              │
                       │     Status -> needs_attention        │
                       │     Issue: "Repeated check failures" │
                       │     Notify human                     │
                       └──────────────────────────────────────┘
```

---

## 六、演进阶段规划 (Phased Rollout)

### Phase 1：契约与工具建设（Manager 工具化）
- **目标**：实现 Manager 在 Desk 对话中手动/口令驱动验收任务。
- **改动面**：
  1. `desktop/main/agent-tool-commands.ts`：实现 `accept_task` 工具与参数校验；
  2. `desktop/main/agent-prompt-builder.ts`：更新 Manager 系统提示词，允许 Manager 调起严格的验收门禁；
  3. `desktop/main/project-service.ts`：在 `acceptDelivery` 中增加 `actor` 审计记录；
  4. 单元测试与端到端测试保障。

### Phase 2：仓库级串行化验收队列（并发安全）
- **目标**：保证多任务并发交付时，`acceptCheck` 及 `merge-and-accept.sh` 绝对不发生 Git 冲突。
- **改动面**：
  1. 在 `ProjectService` 中为每个 `repoId` 实现排队机制；
  2. 验收失败时自动捕获 Git index / rebase 冲突并转换为清晰的可读诊断。

### Phase 3：程序化外挂监护（零 Token 自动化闭环）
- **目标**：实现无人值守的自动化验收与自动返工回路。
- **改动面**：
  1. `ProjectRecord` 增加 `autoAcceptMode` 与 `autoRepairMaxAttempts` 配置项；
  2. 在 `TaskRunService` / `WorkflowService` 建立 Task 状态流转监听器；
  3. 实现自动触发验收与自动反馈返工回路（Circuit Breaker）。

### Phase 4：UI 呈现与审计可观测性
- **目标**：在界面上提供清晰透明的自动验收指示，赋予用户充分的掌控感。
- **改动面**：
  1. Project Settings / Acceptance Check 弹窗中提供“Auto-accept on check pass”开关及说明；
  2. 任务时间线及看板明确显示徽章：`Accepted via Manager Auto-Gate`；
  3. 保留完整的运行日志，方便事后追溯与一键审查。

---

## 七、未决风险与权衡 (Risks & Trade-offs)

1. **Token 消耗风险（返工回路）**：
   - 如果某个测试失败的问题比较隐蔽，Agent 每次修一点但都没修对，可能会连续触发多次自动返工，消耗模型 Token。
   - **对策**：`autoRepairMaxAttempts` 默认严控在 1 到 2 次，一旦超过立即硬刹车转入 `needs_attention`，等待人类指导。
2. **测试脚本耗时较长时的挂起体验**：
   - 大型项目的全套测试可能需要数分钟，串行排队可能导致后续任务需要等待。
   - **对策**：在 UI 上显示清晰的排队状态（`Waiting in acceptance queue...`），并支持随时由人类停止或撤回。
3. **主分支污染防范**：
   - 必须确保 `merge-and-accept.sh` 在合并失败或产生冲突时安全退出，且绝对不以脏状态留在主工作区（已在既有脚本中通过临时分支和 reset 机制得到保障）。

---

## 八、总结

让 Manager 自动通过验收任务，是 ctx Desktop 从“辅助单任务执行”向“多 Agent 团队自主研发飞轮”跨越的必然一步。

通过将人类的职责从“机械逐一点通过”升级为“编写高可信验收脚本并在出现异常时仲裁”，同时配合严格的确定性门禁、串行排队锁以及返工熔断机制，既能彻底释放开发者的管理效率，又能保持 ctx 所坚守的上下文严谨性与软件工程质量底线。
