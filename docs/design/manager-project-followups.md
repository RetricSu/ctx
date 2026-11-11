# Manager 项目托管：首个闭环提案

状态：用户已确认首片方案，已实现；实测及限制见 [验证记录](manager-project-followups-validation.md)。不是 accepted Context，也不授予任何执行权限。

源码基线：`7a3770e`。本提案以当前任务 worktree 为准。历史提交仅用于比较旧方案，不代表已接受的产品决策。

## 1. 用一个具体流程对齐体验

用户在 Manager 说：

> 盯住 A、B、C，按这个顺序推进。A 的 Gemini 限流时安排检查，B 能做就先做；卡住先排查，需要产品决定、授权或验收再找我。

Manager 确认任务身份后保存安排，并回应：

> 我会跟进 A、B、C，按这个顺序启动已授权且可运行的任务。失败先检查记录；同一任务累计最多两次自动动作，包含启动与明确授权的原会话修正。Gemini 限流会保存检查时间；当前自动续跑尚未验证，观察不会偷偷重试。任务交付、权限问题和产品决定会交给你。你可随时查看、修改、暂停或取消。

已确认的首片边界：

- 托管绑定当前明确列出的任务；“整个项目”先展开成当前任务清单，新任务不自动纳入。已有任务的需求和执行授权仍独立校验。
- 按用户指定优先级选取可推进的任务；等待中的 A 不阻塞可执行的 B。默认项目并发 1，不替用户改变已有并发限制。
- 一般失败可读证据、向仍可安全复用的 owner 会话发送一次有界修正；不把任何 `needs_attention` 都当成可以直接重试。
- 达到交付待审后通知人验收，Manager 不自动调用 `accept_task`，也不验证 Context。
- “持续”指 Desktop 进程运行期间执行、退出后下次启动恢复。电脑休眠期间不执行，唤醒后先对账。不承诺关机后运行。

任务标题有歧义、没有明确优先级且顺序会影响产品结果、授权无法确定时才问人。无歧义的托付无需进入配置向导。

## 2. 当前证据与可复用能力

| 当前源码 | 可复用之处 | 必须调整之处 |
| --- | --- | --- |
| `desktop/main/board-supervisor.ts` | 项目内 single-flight、事件合并、忙时等待、按动作限制工具 | `handledRevisions` / `inFlight` 易失；发送前即标记已处理，catch 不留结果；旧 delivery 自动 accept 必须收回 |
| `desktop/main/run-service.ts` | workflow 事件、任务启动、owner 跟进、Desk idle 通知、启动恢复 | 自动回合目前只按工具名限制，未绑定确切任务；普通跟进在 resume 失败后可 fresh execution，不能当作安全恢复入口 |
| `desktop/main/desktop-state-store.ts` | 串行 `update`、原子落盘、应用本地状态与 schema 迁移 | 当前 schema v7 没有持久跟进集合；需要行为验证与旧状态兼容 |
| `desktop/main/run-event-store.ts` | 现成运行审计与证据引用 | 日志有裁剪边界，不能把它作为唯一失败预算或去重来源 |
| `desktop/main/usage-service.ts` | `onEvent`、`refreshProvider`、Gemini 用量读取 | 本地文件可反复读到同一事实；`fetchedAt` 不能证明新的容量或 runtime 身份 |
| `desktop/main/agent-runtime.ts` | 结构化错误、`retrying`、可选 `resumeSession` | 当前错误分类无专用 `rate_limit`；没有已验证的 Gemini 任务恢复契约 |
| `desktop/renderer/src/App.tsx`、`components/TaskFloor.tsx` | 项目入口、Manager 会话、任务详情和现有 Supervisor 控件 | 首页需要先说明托管进展；不能再堆叠容量恢复开关 |

accepted Context 的确定性 core 边界保持不变：持久跟进与 LLM 调度只在 Desktop 层实现，不进入 `src/core.ts`。本次 `list_context` 显示 8 条 active claim、0 impacted；`list_candidates` 无候选。

## 3. 保存什么：一个集合，内含逐任务进展

向应用本地 DesktopState 增加 `managerFollowups` 集合。一条记录对应一次托付，内部按任务保存独立进展，避免 A 等待时整条托付停住。首片不另造全局 Mandate、CapacityPolicy、Watch 插件或规则引擎。

记录保存以下信息：

| 层级 | 必要字段与用途 |
| --- | --- |
| 托付 | id、repoId、目标、排序后的 taskIds、绑定 Manager 会话、创建/更新时间 |
| 边界 | 用户来源消息的可持久引用及必要原文、允许动作的上限、约束、停止条件、修订号、active/paused/cancelled/completed |
| 各任务 | pending/acting/waiting/needs_human/done、最近事实指纹、等待原因/条件、nextCheckAt、最近动作与下一步 |
| 各任务失败预算 | 稳定 incidentId、累计派发/失败次数、截止时间、是否存在未知副作用；跨 run、事实版本和重启保留 |
| 当前动作 | actionId、动作类型、目标任务/事实版本/边界版本、预期 session/target（需要时）、prepared/dispatched/succeeded/failed/uncertain、run/message 回执引用 |

授权字段只记录人类原始授权的来源和上限，不能把 Manager 写入的自然语言当作新授权。每次执行取“原始人类指令 ∩ 当前任务权限/状态 ∩ 最新约束 ∩ 本轮允许动作”。缺少来源、来源不可恢复或边界不清时停止自动执行。后台回合不能创建或扩大自己的托管范围。

近期结果保存在跟进记录中，详细日志沿用现有运行事件。失败预算和未决动作凭据不能随日志裁剪丢失。取消和完成的历史可有界保留，未结事项不因超过 128 条而被淘汰。

任务状态描述交付流程；run 状态描述一次执行；跟进状态描述 Manager 的承诺、等待与下次检查。跟进状态不反写“任务成功”，也不覆盖 `needs_permission` / `needs_input`。

## 4. 什么会唤醒，醒来做什么

复用并改造 BoardSupervisor，作为唯一自动派发器：

1. 用户托付保存、修改或恢复；任务状态/权限/运行终态改变；Manager 空闲；应用启动/系统唤醒；最近一个到期时间到达时，触发 reconcile。
2. 在 DesktopStateStore 原子保存后提供窄的任务/跟进变更通知，替代继续散加 `notifyRepoChanged`；保留 workflow 的运行事件。只合并待检查项目，不持久化所有原始事件，不建事件平台。
3. reconcile 读取当前事实与最新边界，先对账未决动作，再挑选一个目标。用户决策先显露，但某任务等待决策不全局阻塞其他已授权工作。
4. 已知的“仍在运行/仍等待/没有变化”只更新确定性状态。确实需要理解失败原因或决定修正时才唤醒一轮 Manager；定时等待不持续调用 LLM。
5. 派发前原子预留 actionId 和预算；发出后保存回执。开始任务复用 `start_task`；排查复用 `inspect_task` / `read_task_transcript`；修正复用受限的 `message_task_owner`。
6. owner 跟进必须支持 actionId 去重，且自动来源只能用仍在的会话或严格恢复原会话。原会话不可用则转人工，禁止走普通 `sendFollowup` 的 fresh fallback。手动消息行为不受此限制。
7. 回合结束重新读取工具结果和任务事实；一次“发出修正”只代表已发送，不能当作任务完成。无动作、出错或未能收口必须写明等待、退避或具体人工请求。

每个项目只运行一个自动 Manager 回合；同一 task 同时只允许一条未结束托付，重复创建需更新既有安排。到期集合按优先级稳定排序。全应用只设置最近到期 timer；到期后算出严格在未来的检查时间，无到期事项就不设 timer。首片在已有 Gemini 等待事项到期时读取 Usage；不订阅全局额度事件，重复快照不生成新动作。

首片采用保守预算：同一任务累计最多两次自动动作（包括启动与原会话修正），跨 run 和重启不重置。无法确认派发结果、原会话不可用或 Manager 无可核验动作时找人；已确认派发但无动作回执也在约定时间检查并撤销旧工具执行权。此类不确定动作不重放，不自动重试未知副作用。Gemini 观察默认 15 分钟一次、最长 24 小时；运行任务也在约定时间读取最近 text/tool 活动，长期没有可确认活动时提供检查/等待/停止的人工路径，不持续调用 LLM。短文本、tool pending、新 run 或重启都不能释放动作预算。

## 5. 取消、收窄、崩溃与会话隔离

- Pause / Cancel / 修改边界直接落盘，无需等待 LLM。每次工具调用前及真正发送前，重验记录状态、任务、actionId、事实和边界版本。异步读取返回后也必须重验。
- 新的人类 Manager 消息先阻止相关后台新动作；任务新的人类消息使该任务旧自动意图失效。处理完新指令才可按最新边界恢复，不能让排队的暂停指令落后于自动工具。
- 暂停/取消停止尚未执行的动作并移除带 actionId 的待发消息。已开始的 construction run 是否终止由用户另行明确决定；已执行副作用不承诺回滚。
- 正在与 Manager 对话时只保留待检查记录，不排队过期 prompt、不切换用户当前会话。自动活动单独显示来源、目标和结果，人工请求进入待决定列表；不会把后台文字混入当前用户回合。
- 绑定 Manager 会话丢失或不支持恢复时，显示“需重新绑定会话”，不隐式创建替代执行会话或切换模型/账户/权限。重绑定由用户明确操作。
- 启动顺序是恢复 interrupted runs，再恢复跟进并对账，最后启用派发。prepared/dispatched 动作先查现存 run、任务状态和 actionId 回执；已启动的任务不再启动，已投递消息不再发送。
- “动作可能执行但回执未写”的情况标为 uncertain；若不能证明未执行，转人工。首片不声称 exactly-once，也不靠租约超时自动重放未知副作用。
- Manager 自己失败也写入同一事故预算。已到上限就停，提供原因、证据和可选下一步；不能不停唤醒另一个 Manager。

## 6. Gemini 是首批等待场景，不是实施前置平台

终态错误若明确指向 Gemini 429/资源耗尽，记录原始 run、脱敏错误与识别可信度，并安排检查。结构化分类优先；只有文本证据时标为“疑似限流”，不能据此执行恢复。runtime 仍在 `retrying` 时只观察，不重复接管。

等待展示必须分清：

- **正在观察**：显示原因、下次检查时间、最近检查结果；不占建设执行槽。到期读任务与可用 Usage，重复本地快照只表示证据未更新。
- **自动续跑可用**：只有具体 runtime + 账户 + 模型/配额窗口 + 原 session 的真实验证成立，才允许展示。首片默认不可用，不能让配置开关伪装成能力验证。
- **需要你**：观察到可能恢复但无法证明安全续跑、会话丢失、预算耗尽或新权限要求时，提供“检查原会话后手动继续 / 继续观察 / 取消”的选项及证据。

自动续跑的后续门禁：真实限流来源、同一账户和适用窗口的新鲜证据、原 session 可恢复、同 target/权限/worktree、未知副作用守卫、发送前授权重验、取消有效和失败后零 fresh execution。单纯 `resumeSession` API 存在或 mock 通过不算通过。不得为了演示故意耗尽真实额度。

本轮未发出真实 Gemini 执行请求，也未验证其账户与原会话恢复能力。历史文档称其当时通道未通过；这只能证明历史自述，不能证明今天的配置或恢复能力。

## 7. 旧容量恢复实现逐项取舍

比较对象：历史 `1e74554`（31 文件，+2588/-60）及 `f691cf3`，前者不在当前 HEAD 的祖先链上。当前没有这些专用文件，因此本任务不 cherry-pick 再删除，也不声称已经移除了当前不存在的代码。

| 旧部分 | 决定 | 理由与替代 |
| --- | --- | --- |
| `capacity-recovery.ts`、独立 RecoveryPolicy/Record、claiming/settled/resuming 协调 | 不引入 | 先用统一跟进集合承载承诺、等待、预算与动作对账；失败发布后观察已稳定事实，不争夺失败聚合所有权 |
| `capacity-evidence.ts` 的账户/窗口/观测时间检查 | 调整 | 保留安全要求；首片只显示证据强度，不把模型字符串推测或 secret hash 当成已验证账户身份 |
| `agent-runtime.ts`、`pi-cli-service.ts` 的结构化 rate_limit | 按需移植 | 在实际 adapter 终态错误处分类并保留脱敏证据，不要求限流观察必须先证明精确账户和窗口 |
| `run-service.ts` 的严格 resumeOnly、发送前重验 | 保留原则、暂不启用 Gemini 自动续跑 | 普通跟进会 fresh fallback；先为已有会话的有界跟进建立严格守卫。真实恢复验证后再开放对应能力 |
| `markHealthyProgress` 在 text/tool 事件即 resolved | 移除该规则 | 少量输出不能结束同一事故或释放预算；以可核验阶段成功/人工结案为准 |
| stop/retry/delete/runtime-change 等处散落 `invalidateTask` | 调整 | 最新事实/边界版本与统一 mutation 通知失效；最终发送守卫仍必需，不能只靠通知 |
| Usage 的 account/window/observedAt/readAt 扩展 | 按需保留证据语义 | 读取时间和原始观测时间必须分开；不复制第二套 Usage 刷新、全账户协调或容量 epoch |
| `board-supervisor.ts` 的 `isCapacityManaged` 特例 | 不引入 | 唯一派发器直接处理跟进等待，不让两个自动状态机互相屏蔽 |
| schema v8 专用容量集合、index/ipc/preload/transport 接线 | 替换 | 从当前 v7 迁移到统一跟进集合与一组 CRUD/事件接口；迁移测试同时处理历史容量字段，未验证的旧安排保留可读但暂停，不继承为新授权 |
| Floor 的 Quota recovery 开关、App 独立 snapshot | 替换 | 项目托管概览和逐事项控制，单一状态投影；不同时保留两套自治开关 |
| `shared/capacity-recovery.ts`、Reminders/Tray/Sidebar 消音 | 调整 | 等待可以汇总，但新权限/输入/交付待审始终可见；首片不为未验证恢复消音真实人工边界 |
| 容量专用测试和旧 RFC 的“先恢复再推广”顺序 | 替换 | 把有效边界案例移到统一持久化/调度/运行测试；首片先证明托付闭环，真实 Gemini 恢复单列验证，后续 Phone/云端/跨项目容量协调不进入首片 |

现有 Supervisor 的 UI toggle 与 `set_supervisor_mode` 只保留兼容的停用/查看入口，不再启动另一套扫描。旧启用项目停用并显示迁移说明；保留历史容量记录供核对，但没有可证明来源的旧开关不会变成新授权或可恢复的有效托付，也不保留自动验收权限。用户用一次明确托付即可激活新流程。

## 8. UI 提案与首片演示

沿用仓库 `docs/desktop-design-language.md`、`#design-language`、Sidebar/Composer/TaskFloor 的密度与浅暗主题。使用场景是开发者在工作电脑上短暂打开项目确认进度，先读懂情况再返回工作；保留现有主题设置、中性表面、状态点和反色主行动，不另造品牌视觉。布局提案待场景对齐后做 fixtures，不生成栅格视觉方向稿，因为当前任务已有明确的仓库界面契约。

项目入口先呈现“Manager 正在推进”“等待与下次检查”“需要你”，最近动作和下一步紧邻目标。用紧凑列表和逐条详情，不用一排自治开关。任务看板保留为详情入口。托管范围、修改、暂停/恢复、取消始终可达；首次为空时展示可直接发送给 Manager 的托付示例。

首片真实操作演示步骤：

1. 在实际 Manager 会话交代 A/B/C，工具持久保存记录并回读，展示接管说明。
2. A 的实际状态变化触发重新检查；对可核验且在授权内的修正发送有界跟进，记录真实 actionId 和 owner 回执。
3. A 等待时自动启动授权内的 B；B 交付后进入“需要你验收”，不自动接受。
4. 暂停后触发状态变化，证明不再派发；重启后证明记录与失败预算存在且已执行动作不重发。
5. Gemini 限流可用脱敏故障注入验证等待 UI 和调度，但必须标为模拟；只有自然发生的真实限流及恢复记录才能证明 Gemini 通道。

关键 fixtures：空、推进中、Gemini 观察等待、到期证据未更新、需要人工、暂停、取消、重启对账、派发失败，以及多任务混合；关键状态浅暗各验。截图使用 `pnpm ui:shot <section/state>` 并读 PNG，不启动 Electron 取图。

## 9. 实施顺序、检查与验收证据

1. 对齐第 1 节具体场景；确认首片只纳入当前明确任务、自动验收禁用、Gemini 先观察。
2. 增加持久记录、Manager 会话工具、目标/边界/actionId 守卫；替换 Supervisor 的内存 handled 与旧自动验收路径。
3. 接入事件、一个到期 timer、动作回执、启动对账；完成“托付 → 保存 → 唤醒 → 动作 → 结果 → 必要时找人”。
4. 做概览与控制 fixtures，跑上述操作演示，再评估是否扩展真实 Gemini 恢复。

行为测试必须覆盖：旧 schema/记录迁移、损坏输入、跨项目与跨目标拒绝、过期边界、异步读取/发送前取消、暂停队列撤销、Manager 忙/人类新指令优先、多个事项同时到期去重、相同事故跨 run/重启预算连续、崩溃前后动作对账、未知副作用不重放、等待不占槽、不调用 LLM 空转、权限/输入/验收不消音、原 session 不可用时零 fresh execution。旧的 prompt/文案镜像测试按仓库规则调整，不新增 CSS/文字断言。

开发检查用 `pnpm run test:desktop`；任务验收用 `scripts/accept-check-fast.sh`，配合 Desktop 预置的 merge-and-accept 流程，最终接受仍由人执行。发布前补 `pnpm run check:desktop`。变更后运行 ctx impact/check --ci；任何 Context mutation 或 verify 仍需人授权。最后提交所有改动并保持工作区干净。

交付报告分开列出：行为测试已验证、实际 Manager/owner 操作已演示、真实 Gemini 自动恢复已验证或未验证。不能用 fixture、mock 或 API 存在替代实际能力证明。当前实现与真实/模拟证据分别列于验证记录。
