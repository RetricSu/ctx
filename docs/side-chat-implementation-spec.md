# Side chat 实现规格（由产品评审导出）

- 上游评审：[`side-chat-product-review.md`](side-chat-product-review.md)（问题与理由见评审，本文件只写"做什么、做成什么样"）
- 目标执行者：熟悉该仓库 Desktop renderer/main 结构、遵守 `AGENTS.md` 约定的实现 agent
- 状态：规格（产品决策已确认，见 §8）；可交付实现
- 范围：评审"两件最值得做的事"中保留的两项 → 见 §2。原"转发预览 + 人工编辑把关"方案**已取消**（见 §7 不做清单），不在范围内

## 1. 本规格对应的产品结论

1. **累积优先，并行不做**：多次咨询的价值在"记录与对照"，不在"同时进行"。保持"每任务一路咨询、一路占用、信息仅经人转发"的现状约束。
2. **转发保持一键，不加把关弹窗**：Send to main 维持现有"自动摘要 → 直接注入主线"的流畅路径；不引入预览/编辑模态（操作摩擦大于收益）。但转发内容在主线**可见、可溯源**（见 §5.3），并修掉"关闭 ≠ 结束"造成的兜圈。

## 2. 交付范围

| 批次 | 内容 | 说明 |
|---|---|---|
| **P0**（一批交付） | A. 关闭≠结束：收起抽屉后横幅直接提供 End / Send | 见 §4 |
| **P1**（独立一批） | C. 咨询资产化：side run 并入 RunHistory 区（同区两段），可回看/续聊/发送；转发带出处 | 见 §5 |

P0 与 P1 改动面独立，可分别验收与 commit；P1 的横幅/动作会复用 P0 抽取的同一组 handler，故顺序执行 P0 → P1。

## 3. 全局约定（所有批次共同遵守）

- **不改架构**：不新增并行会话槽、不改 `lane`/会话模型、不改事件落盘 schema（§5.3 的"出处"用渲染层推导实现，见 5.3）。
- **语义优先于行号**：评审中的 file:line 会漂移；以函数/组件名与行为为准。
- **改动以 renderer 为主**；主进程仅当 §4-§5 需要时做最小新增（见各节"涉及文件"）。
- 状态文案规则：用户可见状态收敛为三种——**进行中 / 已回复待你决定 / 已过期**；`idle/stopped/needs_attention/stale` 等引擎态只进详情/工具提示，不进标题。
- 每批完成标准：`pnpm run test:desktop` 绿；相关静态测试更新；fixtures 新增/更新；工作区干净；按 repo 风格 commit。

## 4. P0-A：拆开"隐藏"与"结束"

### 4.1 现状（问题）
- 抽屉 X / Escape 只是收起（`App.tsx` 中 `setSideChatByTask(… null)`），会话仍在，主 composer 仍被锁；
- 收起后出现横幅 "Side chat with X is still open"，**唯一动作是 Reopen** → 用户必须先开抽屉再 End/Send，兜圈。

### 4.2 目标行为
1. 收起抽屉 ≠ 结束会话（保留：会话继续、指纹语义不变）。
2. 横幅（`hiddenLiveSideRun`，`App.tsx:2296-2311` 一带）在保留 Reopen 之外，**直接提供 End chat 与 Send to main 两个动作**（可用性判断与抽屉页脚完全一致，抽取共享的 `sideChatUiState`，勿复制逻辑）。
3. 横幅动作不要求抽屉先打开：End → `stopRun(runId)`；Send → 复用现有 `sendSideChatToMain`（一键转发，无预览模态，保持现状的摘要→注入路径）。
4. 主 composer 锁定逻辑与占位文案不变，但占位文案与横幅动作指向一致（不出现"去 Reopen 才能结束"的语义）。

### 4.3 验收标准
- [ ] 会话 live 时收起抽屉 → 横幅出现，且横幅上可直接 End；End 后横幅消失、composer 解锁。
- [ ] 会话 live 且已答完（run idle、会话未释放）时，横幅上 Send to main 可用；End 亦可用。
- [ ] 会话正在回复时，横幅上 Send 不可用（与"Waiting for reply"一致），End 可用。
- [ ] 横幅 Send 走与抽屉页脚 Send 完全相同的转发路径，无任何新增弹窗/确认。
- [ ] Escape 只收起、不结束（回归现有行为）。
- [ ] 抽屉内页脚与横幅动作的可用性来自同一状态函数，不各自维护。

### 4.4 涉及文件（预期，以实际为准）
- `desktop/renderer/src/App.tsx`（横幅渲染与动作、抽公共 handler）
- `desktop/renderer/src/components/SideChatDrawer.tsx`（若 `sideChatUiState` 需导出供横幅复用）
- `desktop/renderer/src/App.static.test.ts` / 相关组件测试（新增横幅动作用例）
- `desktop/renderer/src/fixtures.tsx`（横幅 + 动作态）

## 5. P1-C：咨询资产化（可回看 / 续问 / 对照）

### 5.1 现状（问题）
- RunHistory 传入 `runs.filter(run => run.lane !== "side")`（`WorkflowRail.tsx:283`），side run 不进历史；
- 顶栏 Agent 控制面板只给"最新一次"side chat 留了一个 chip（`WorkflowRail.tsx:245-250`），更早的咨询无 UI 入口；重启后抽屉选择态清空，旧咨询不可达；
- side run 事件与摘要已全部落盘，缺的只是 UI 的门。

### 5.2 目标行为
**合并方式（已确认，方式 B）**：side run 并入 **RunHistory 区**，同区分为两段呈现，不新增独立面板区：

```
[Run history]（原主 run 部分，交互完全不变）
  …主 run tab + inspector…

  [Side chats (k)]（同一区内追加一段，仅当存在 side run 时出现）
  · Reviewer · 已转发 · 开头问了句什么… · 时间   [打开]
  · Builder · 已回复待你决定 · …                [打开] [End] [Send to main]
  · Reviewer · 已过期 · 快照已变 · …            [查看]
```

1. **主 run 段**：现状完全保留（tab + inspector + RunHistory 的表头语义不变）；仍不混排，避免把"主 run = 推进任务的尝试"与"侧聊 = 咨询"塞进同一可选 tab 流。
2. **Side chats 段**：列出该任务全部 side run，行按 run 顺序（旧→新，与主 run 段一致的日志观感），每行：
   - 内容：Agent 名（角色色点）· 状态（见下）· 一句首问（截断）· 时间；
   - 动作（行内小按钮，可用性判断与抽屉页脚共享同一状态函数）：
     - **打开/续聊**：`onOpenSideChat(runId)`，打开抽屉恢复该 run 时间线，可继续输入；
     - **End**：仅对 live 会话（同 P0 横幅/页脚语义）；
     - **Send to main**：沿用一键转发流程；已转发（completed）与已过期（stale）的不提供。
   - 已过期（stale）行明确标注"已过期 · 快照已变"，仅提供"查看"（打开抽屉可见历史、不可续聊，保持主进程守卫不变）。
3. 状态映射（对外文案）：
   - `stale` → 已过期；
   - `completed` → 已转发（附摘要已进主线的说明）；
   - `idle`（会话 live 且已答完）→ 已回复待你决定；
   - `running/starting/pending/needs_*` → 进行中；
   - `stopped/failed/needs_attention` → 已结束（可续聊/可重看；failed 显示原因）。
4. 顶栏动作区原有的"最新一次 side chat"chip **移除**（其打开入口已由 Side chats 段覆盖；live 会话的提醒/快捷动作由 P0 的 composer 上方横幅承担）。
5. **对照能力（最小实现）**：仅提供逐条打开，不做分屏对照（见 §8 D4 已确认）；对照诉求先靠"打开旧咨询 + 复制要点"满足，确有高频再议。此条属克制范围，勿自作主张加双栏。

### 5.3 转发出处（在主线可见、可溯源）
- **机制（已确认 D1，渲染层推导，无预览方案下同样成立）**：主线渲染用户消息时，若该消息文本与某条 side run 已记录的 `side-chat-summary` 匹配（转发文本由 App 固定拼接，见下），则在该用户气泡上叠加轻量来源标记，如 `咨询自 <Agent 名> · 打开`；点击 = `openSideChat(runId)`。
- 匹配规则：转发文本 = App 侧固定外壳 + summary（现状为 `Side chat from <Agent 名>:\n\n<summary>\n\nTreat this as advisory…`，实现时以实际拼接为准）。匹配 `text` 以该外壳开头且剩余部分等于某 side run 最新 summary 即可归属；事件落盘后重启仍可推导（side run 的 summary 文本持久在事件存储里）。
- 无预览意味着转发文本不会被人工改写，归属匹配强于有预览方案；若未来文本格式变更导致无法匹配，退化为普通消息（**出处是 best-effort，不阻塞转发功能**，D5 已确认）。

### 5.4 数据来源（不改 schema）
- 列表数据：App 已持有该任务全部 side runs（`agentRuns` 过滤 lane）；首问/摘要可从全局 `sideTimeline` 按 runId 提取首条用户消息与最新 summary——在 App 内派生后作为 prop 传给 `WorkflowRail`，**不新增 IPC**；如需首问文本且 App 侧缺失（如尚未 hydrate），允许调用现有 `listRunEvents(runId)` 补取（主进程只读，无 schema 变化）。
- Side chats 段的转发动作需要**按 runId 的参数化转发**：现有 `sendSideChatToMain` 依赖抽屉选中的 `sideChatRun`，需抽成 `sendSideChatToMain(runId)`（history 行与横幅/P0 共用同一实现，状态/转场提示一致）。

### 5.5 验收标准
- [ ] 任务做过 2+ 次串行 side chat 后，RunHistory 区出现 Side chats 段，多条都在、状态正确；旧咨询可从该段打开并看到完整历史。
- [ ] 从未发送过的旧咨询可从 Side chats 段直接 Send to main，转发成功、行状态变为"已转发"、主线程出现带来源标记的消息（同会话与重启后均成立）。
- [ ] 打开已 stale 咨询：可见历史，输入区按主进程守卫给出"快照已变，请新开"的提示（复用现有 stale 文案），不产生非法 resume 调用。
- [ ] 主 run 段的 tab/inspector 行为与现状完全一致；side run 不进入主 run 段。
- [ ] 顶栏动作区的旧"最新 side chat"chip 已移除；live 会话的提醒与 End/Send 由 composer 上方横幅承担（P0）。
- [ ] 不新增任何 IPC / 事件类型 / 状态字段（除非 5.4 补取路径需要只读 API 且它已存在）。

### 5.6 涉及文件（预期）
- `desktop/renderer/src/components/WorkflowRail.tsx`（RunHistory 区拆两段、移除 chip、Side chats 行组件与行内动作）
- `App.tsx`（派生 per-task side-run 摘要列表、`sendSideChatToMain(runId)` 参数化、来源标记渲染与点击、传入 props）
- `desktop/renderer/src/components/SideChatDrawer.tsx`（若 `sideChatUiState` 需导出供行内动作复用）
- `WorkflowRail` 相关组件测试 / `SideChatDrawer.test.ts`（若有共享逻辑）
- `fixtures.tsx`（RunHistory 区含 Side chats 段：多条、已转发、已过期、live）

## 6. 测试与验收约定（遵循 AGENTS.md）

- 日常：`pnpm run test:desktop`；涉及 UI 观感改动：`pnpm ui:fixtures:bg` 启动后仅打开改动组件/状态核对，必要时 `?shot=组件/状态` 截图给用户。
- 每批结束时：相关测试补齐 → 全量快测绿 → commit（消息沿用 repo 风格，如 `fix(desktop): …` / `feat(desktop): …`）→ 工作区干净 → 交用户验收（`scripts/accept-check-fast.sh` 流程由用户执行）。

## 7. 不做清单（Non-goals）

- 并行 side chat / 多会话槽 / 同任务多路同时咨询；
- **Send to main 的预览 + 人工编辑把关（已决定不做）**：转发保持一键；若未来确有"把关"需求，重开此项产品评审，勿在实现中自行加回弹窗；
- 新增事件类型或落盘 schema 变更（D1 方案下不需要）；
- "发起变轻"（消息上"问另一个 Agent"入口、主 Agent 忙时排队咨询）——评审 P1-5，留待使用证据；
- 状态文案全面收敛、排队可见性（评审 P2）——留待后续；
- side run 删除 / 归档 / 跨设备同步；
- 分屏对照两条咨询。

## 8. 产品决策（已确认，实现时勿再征询）

| 编号 | 问题 | 结论（已确认） |
|---|---|---|
| D1 | 转发后在主线程如何呈现出处 | 保留文本消息 + 渲染层来源标记（不加新事件类型，见 5.3） |
| D4 | 是否做两条咨询分屏对照 | 不做（先逐条打开，见 5.2.3） |
| D5 | 出处匹配失败是否允许退化 | 允许退化（best-effort） |

> 原 D2（补充的话位置）、D3（预览是否可编辑）随"转发预览 + 人工把关"方案一并取消，不再适用。
