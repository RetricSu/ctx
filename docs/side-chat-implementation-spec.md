# Side chat 实现规格（由产品评审导出）

- 上游评审：[`side-chat-product-review.md`](side-chat-product-review.md)（问题与理由见评审，本文件只写"做什么、做成什么样"）
- 目标执行者：熟悉该仓库 Desktop renderer/main 结构、遵守 `AGENTS.md` 约定的实现 agent
- 状态：规格（产品决策 D1–D5 已全部确认，见 §9）；可交付实现
- 范围：评审"两件最值得做的事"→ 见 §2；不在范围内的明确列入 §8 不做清单

## 1. 本规格对应的产品结论

1. **累积优先，并行不做**：多次咨询的价值在"记录与对照"，不在"同时进行"。保持"每任务一路咨询、一路占用、信息仅经人转发"的现状约束。
2. **把"转发到主 Agent"还给人**：转发前人工把关；转发后在主线程可见、可溯源；修掉"关闭 ≠ 结束"造成的兜圈。

## 2. 交付范围

| 批次 | 内容 | 说明 |
|---|---|---|
| **P0**（一批交付） | A. 关闭≠结束：收起抽屉后横幅直接提供 End / Send | 见 §4 |
| | B. 转发把关：Send to main 前出现可编辑预览，确认后才注入主线 | 见 §5 |
| **P1**（独立一批） | C. 咨询资产化：任务内可回看/续问全部 side chat，转发带出处 | 见 §6 |

P1 依赖 P0 的 §4 动作重构（banner 动作复用同一组 handler），故顺序执行；但两者改动面独立，可分别验收与 commit。

## 3. 全局约定（所有批次共同遵守）

- **不改架构**：不新增并行会话槽、不改 `lane`/会话模型、不改事件落盘 schema（§6 的"出处"用渲染层推导实现，见 6.3）。
- **语义优先于行号**：评审中的 file:line 会漂移；以函数/组件名与行为为准。
- **改动以 renderer 为主**；主进程仅当 §4-§6 需要时做最小新增（见各节"涉及文件"）。
- 状态文案规则：用户可见状态收敛为三种——**进行中 / 已回复待你决定 / 已过期**；`idle/stopped/needs_attention/stale` 等引擎态只进详情/工具提示，不进标题。
- 每批完成标准：`pnpm run test:desktop` 绿；相关静态测试更新；fixtures 新增/更新；工作区干净；按 repo 风格 commit。

## 4. P0-A：拆开"隐藏"与"结束"

### 4.1 现状（问题）
- 抽屉 X / Escape 只是收起（`App.tsx` 中 `setSideChatByTask(… null)`），会话仍在，主 composer 仍被锁；
- 收起后出现横幅 "Side chat with X is still open"，**唯一动作是 Reopen** → 用户必须先开抽屉再 End/Send，兜圈。

### 4.2 目标行为
1. 收起抽屉 ≠ 结束会话（保留：会话继续、指纹语义不变）。
2. 横幅（`hiddenLiveSideRun`，`App.tsx:2296-2311` 一带）在保留 Reopen 之外，**直接提供 End chat 与 Send to main 两个动作**（可用性判断与抽屉页脚完全一致，抽取共享的 `sideChatUiState`，勿复制逻辑）。
3. 横幅动作不要求抽屉先打开：End → `stopRun(runId)`；Send → 进入 §5 预览流程（可复用一个模态，与抽屉开合无关）。
4. 主 composer 锁定逻辑与占位文案不变，但占位文案与横幅动作指向一致（不出现"去 Reopen 才能结束"的语义）。

### 4.3 验收标准
- [ ] 会话 live 时收起抽屉 → 横幅出现，且横幅上可直接 End；End 后横幅消失、composer 解锁。
- [ ] 会话 live 且已答完（run idle、会话未释放）时，横幅上 Send to main 可用；End 亦可用。
- [ ] 会话正在回复时，横幅上 Send 不可用（与"Waiting for reply"一致），End 可用。
- [ ] Escape 只收起、不结束（回归现有行为）。
- [ ] 抽屉内页脚与横幅动作的可用性来自同一状态函数，不各自维护。

### 4.4 涉及文件（预期，以实际为准）
- `desktop/renderer/src/App.tsx`（横幅渲染与动作、抽公共 handler）
- `desktop/renderer/src/components/SideChatDrawer.tsx`（若 `sideChatUiState` 需导出供横幅复用）
- `desktop/renderer/src/App.static.test.ts` / 相关组件测试（新增横幅动作用例）
- `desktop/renderer/src/fixtures.tsx`（横幅 + 动作态）

## 5. P0-B：转发把关（Send to main 预览）

### 5.1 现状（问题）
`sendSideChatToMain`（`App.tsx:1417-1460`）一键完成：让 side Agent 自摘要 → 直接以用户消息注入主线 → 唤醒主 Agent。人没有预览/删改机会；主线里是一条无归属的普通文本。

### 5.2 目标流程
1. 点 Send to main（抽屉页脚或 §4 横幅）→ 进入 **"获取摘要"阶段**（复用现有 summarize 逻辑与转场提示 "Summarizing the side chat for the main Agent…"）。
2. 摘要就绪后弹 **转发预览模态**，内容：
   - 来源 Agent（名称 + 角色色点）；
   - 可编辑摘要正文（textarea，预填摘要；空正文禁止确认）；
   - 可选"你想补充的话"输入（置于正文**最前**作意图引导，D2 已确认；见 5.4）；
   - 取消 / 确认发送。
3. 确认后按现有路径注入主线并唤醒主 Agent；取消则不注入、不改变 side run 状态（`completed` 仅在确认后发生）。
4. 摘要获取失败（stale、无回复等）时回到现有错误提示，不弹空预览。

### 5.3 产品取舍（均已确认，见 §9）
- **D1（已确认）转发后主线程的呈现**：保留现有纯文本用户消息，但在可归属时渲染一个轻量来源标记（见 6.3 的推导机制），**不**引入新的事件类型、不改变主会话语义。
- **D2（已确认）补充的话放在正文前还是后**：放在**最前**，作为给主 Agent 的意图引导，再进入归属行与摘要正文（见 5.4）。
- **D3（已确认）摘要编辑是否允许**：允许编辑；空正文禁止发送；确认内容即最终注入文本。注入文本的固定外壳（如 "Side chat from X: …"）仅在用户未提供补充话时作为兜底保留，避免双重身份行；具体拼接规则见 5.4 示例。

### 5.4 注入文本拼接（确认后）
```text
[补充的话（若有）]

—— 来自 <Agent 名> 的咨询摘要，由我转发 ——

<编辑后的摘要正文>
```
实现时若与既有测试/提示语强耦合，允许保留原外壳但必须以预览为准；**最终注入的文本 = 用户在预览里看到并确认的文本**。

### 5.5 验收标准
- [ ] 抽屉与横幅两处 Send 都先进预览，取消不产生任何主线消息、不把 side run 置 completed。
- [ ] 预览正文可编辑；空正文禁止发送；补充的话可空。
- [ ] 摘要阶段、注入阶段的转场/忙碌状态与现有行为一致，主线程无重复乐观消息（回归 `task-timeline` 去重逻辑）。
- [ ] 确认后主线出现用户消息，文本与预览一致；主 Agent 被唤醒（现有 followup 路径）。
- [ ] stale / 无摘要场景：提示与现状一致，无空预览。

### 5.6 涉及文件
- `App.tsx`（把 `sendSideChatToMain` 拆为 fetchSummary / preview / confirm 三阶段；新增模态状态）
- 新增模态组件或并入现有 dialog 用法（跟随仓库现有模态样式，如 `AcceptanceCheckDialog` 的 dialog 惯例）
- `App.static.test.ts` / 组件测试；`fixtures.tsx`（预览模态态）

## 6. P1-C：咨询资产化（可回看 / 续问 / 对照）

### 6.1 现状（问题）
- RunHistory 传入 `runs.filter(run => run.lane !== "side")`（`WorkflowRail.tsx:283`），side run 不进历史；
- 顶栏 Agent 控制面板只有"最新一次"side chat 的 chip；更早的咨询无 UI 入口；重启后抽屉选择态清空，旧咨询不可达；
- side run 事件与摘要已全部落盘，缺的只是 UI 的门。

### 6.2 目标行为
1. 在顶栏 Agent 控制面板增加 **"Side chats" 列表区**（替换/扩展现有单 chip）：列出**该任务全部** side run，倒序：
   - 每行：Agent 名（角色色点）· 状态（见 §3 三种状态 + "已转发"）· 一句首问（截断）· 时间；
   - 动作：**打开/续聊**（复用 `onOpenSideChat(runId)`，打开抽屉即恢复该 run 时间线，可继续输入）；**End**（对 live 会话）；**Send to main**（进入 §5 预览；已转发的不再提供）。
   - 已过期（stale）行明确标注"已过期 · 快照已变"，可打开查看但不可续聊（保持主进程守卫不变）。
2. 状态映射（对外文案）：
   - `stale` → 已过期；
   - `completed` → 已转发（附摘要已进主线的说明）；
   - `idle`（会话 live 且已答完）→ 已回复待你决定；
   - `running/starting/pending/needs_*` → 进行中；
   - `stopped/failed/needs_attention` → 已结束（可续聊/可重看；failed 显示原因）。
3. **对照能力（最小实现）**：仅提供逐条打开，不做分屏对照（见 §9 D4 已确认）；对照诉求先靠"打开旧咨询 + 复制要点"满足，确有高频再议。此条属克制范围，勿自作主张加双栏。

### 6.3 转发出处（在主线可见、可溯源）
- **机制（已确认 D1，渲染层推导）**：主线渲染用户消息时，若该消息文本与某条 side run 已记录的 `side-chat-summary`（含编辑后仍以摘要开头的情形，见下）匹配，则在该用户气泡上叠加轻量来源标记，如 `咨询自 <Agent 名> · 打开`；点击 = `openSideChat(runId)`。
- 匹配规则：`text.trim() === 固定外壳 + summary` 或 `text.startsWith(summary)` 且在本地时间顺序上紧随该 side run 的 summary 事件之后产生（主进程 followup 事件落盘后仍可推导——side run 的 summary 文本持久在事件存储里，重启后可恢复推导）。
- 用户大幅改写正文导致无法匹配时，退化为普通消息（**出处是 best-effort，不阻塞转发功能**，D5 已确认）。

### 6.4 数据来源（不改 schema）
- 列表数据：App 已持有该任务全部 side runs（`agentRuns` 过滤 lane）；首问/摘要可从全局 `sideTimeline` 按 runId 提取首条用户消息与最新 summary——在 App 内派生后作为 prop 传给 `WorkflowRail`，**不新增 IPC**；如需首问文本且 App 侧缺失（如尚未 hydrate），允许调用现有 `listRunEvents(runId)` 补取（主进程只读，无 schema 变化）。

### 6.5 验收标准
- [ ] 任务做过 2+ 次串行 side chat 后，列表中两条都在、倒序、状态正确；非最新的旧咨询可打开并看到完整历史。
- [ ] 打开已 stale 咨询：可见历史，输入区按主进程守卫给出"快照已变，请新开"的提示（复用现有 stale 文案），不产生非法 resume 调用。
- [ ] 已转发咨询在列表中标记"已转发"；主线程对应用户消息带来源标记且可点回（同会话与重启后均成立，未改写正文）。
- [ ] 列表不出现 main lane run；RunHistory 行为不变。
- [ ] 不新增任何 IPC / 事件类型 / 状态字段（除非 6.4 补取路径需要只读 API 且它已存在）。

### 6.6 涉及文件（预期）
- `desktop/renderer/src/components/WorkflowRail.tsx`（列表区与行组件）
- `App.tsx`（派生 per-task side-run 摘要列表、来源标记渲染与点击、传入 props）
- `WorkflowRail` 相关组件测试 / `SideChatDrawer.test.ts`（若有共享逻辑）
- `fixtures.tsx`（列表态：多条、已转发、已过期）

## 7. 测试与验收约定（遵循 AGENTS.md）

- 日常：`pnpm run test:desktop`；涉及 UI 观感改动：`pnpm ui:fixtures:bg` 启动后仅打开改动组件/状态核对，必要时 `?shot=组件/状态` 截图给用户。
- 每批结束时：相关测试补齐 → 全量快测绿 → commit（消息沿用 repo 风格，如 `fix(desktop): …` / `feat(desktop): …`）→ 工作区干净 → 交用户验收（`scripts/accept-check-fast.sh` 流程由用户执行）。

## 8. 不做清单（Non-goals）

- 并行 side chat / 多会话槽 / 同任务多路同时咨询；
- 新增事件类型或落盘 schema 变更（D1 被否前）；
- "发起变轻"（消息上"问另一个 Agent"入口、主 Agent 忙时排队咨询）——评审 P1-5，留待使用证据；
- 状态文案全面收敛、排队可见性（评审 P2）——留待后续；
- side run 删除 / 归档 / 跨设备同步；
- 分屏对照两条咨询。

## 9. 产品决策（D1–D5 均已确认，实现时勿再征询）

| 编号 | 问题 | 结论（已确认） |
|---|---|---|
| D1 | 转发后在主线程如何呈现 | 保留文本消息 + 渲染层来源标记（不加新事件类型） |
| D2 | 补充的话的位置 | 放在最前作意图引导（与 5.4 示例一致） |
| D3 | 预览是否允许编辑正文 | 允许；空正文禁止发送；确认文本即注入文本 |
| D4 | 是否做两条咨询分屏对照 | 不做（先逐条打开，见 6.2.3） |
| D5 | 出处匹配失败是否允许退化 | 允许退化（best-effort，仅 D1 方案下有意义） |
