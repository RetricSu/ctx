# Manager 持久跟进：实现与验证记录

本记录对应 [已确认方案](manager-project-followups.md)，用于代码验收，不是 accepted Context 或最终交付接受。

## 已实现的首片

- `ManagerFollowup` 一条对应一次托付，保存明确的任务顺序、目标、原始人类消息引用与文本、当前边界、停止条件及逐任务进展。来源不依赖有界聊天日志；记录不能成为新授权。
- DesktopState v9 原子保存；v7/v8 升级不继承旧 Supervisor/容量恢复的执行权，保留历史容量证据并显示迁移提示。
- 改造现有 BoardSupervisor 为唯一派发器，删除易失 handled 集合和自动验收逻辑。复用现有 workflow 事件、状态存储变更、Manager idle 和系统 resume；一个最近到期 timer 处理观察/运行检查。
- 每个自动动作持久预留 actionId、目标和边界版本；取消、新人类消息、任务需求/权限/runtime 变化后旧动作失效。异步读取、运行准备、创建 session/发首条 prompt 前均重验。
- 同任务累计最多两次自动动作，包含启动与有界修正；新 run、文本、tool pending、重启均不重置预算。没有可靠回执时转人工，不超时重放未知副作用。runtime 派发确认与 reconcile 分离，慢 RPC 不阻止定时核对。已确认派发但未形成动作回执的 Manager 回合也按约定到期检查；任务到达人工边界时旧待发动作失效，不永久占据其他执行槽的派发权。
- 复用 `inspect_task`、`read_task_transcript`、`start_task`、`message_task_owner`；自动工具绑定确切任务，不能操作别的任务、扩大托管、接受交付或修改 Context。
- 修正仅进入现存 idle owner 会话，不能经普通 follow-up 的 fresh fallback 绕过恢复失败。严格恢复 Manager 原会话失败也不会创建替代 session。
- Gemini 终态限流进入持久观察，不误转交付；到点读取任务和既有 Usage 来源，不用额度读数授权续跑。新鲜非本地窗口读数可能恢复时转为明确人工决定，不宣称已恢复；等待不占新的建设槽位，B 可继续推进。
- 运行中的任务到期检查最近 text/tool 活动，15 分钟无可确认新活动时给出证据和检查/等待/停止选项；不把“安静”当作一定卡死，也不盲目重放。
- 项目入口与 Floor 显示推进、等待、需要你、最近动作和下一步；可查看授权、修改/收窄、暂停、恢复、取消。暂停托管与已有任务仍在运行分别显示，人工边界不消音。

## 主要改动文件

| 范围 | 文件 |
| --- | --- |
| 跟进模型与迁移 | `desktop/shared/manager-followups.ts`、`desktop/main/desktop-state-store.ts` |
| 唯一派发器与既有执行入口 | `desktop/main/board-supervisor.ts`、`run-service.ts`、`manager-followup-tools.ts`、`agent-tools.ts`、`agent-prompt-builder.ts`、`pi-cli-service.ts` |
| 应用事件与 IPC | `desktop/main/ipc.ts`、`index.ts`、`project-service.ts`、`desktop/preload/index.ts`、`desktop/shared/ipc.ts` |
| 概览和视觉验证 | `desktop/renderer/src/components/ManagerFollowups.tsx`、`App.tsx`、`app.css`、`fixtures/sections/manager-followups.tsx` |
| 行为验证与真实操作 | `board-supervisor.test.ts`、`manager-supervisor.integration.test.ts`、持久化/IPC/工具/提示契约回归、`manager-followup-smoke.ts`；运行服务测试仅调整等待预算与诊断 |

## 真实 Runtime 演示

命令：`pnpm exec tsx desktop/main/manager-followup-smoke.ts`。

脚本创建独立临时 Git 仓库和应用状态，使用本机既有 Codex 配置，不切账户或模型，不操作当前项目任务，不自动接受/合并交付。Manager 及两个 construction Agent 都是真实 Runtime，不是 Fake Runtime。

演示步骤：

1. 创建两项已授权任务，将完整需求保存为 initialMessage；短标题只用于导航。
2. 一条自然语言托付发送到 Manager，不在消息里指定工具名/工具参数。
3. Manager 自己调用跟进工具保存承诺；人类回合结束后，Supervisor 事件唤醒 Manager，检查并按顺序启动任务。
4. 两个 Agent 各自写出 alpha.txt / beta.txt，脚本独立读取文件并核对精确内容。单纯进入 delivery_review 不算通过。
5. 两个交付保持待人工验收，逐任务回执各有不同 actionId，自动动作均为 1/2。
6. 通过同一个应用更新入口暂停；重启式恢复后仍为 paused，没有新增 Manager run 或重复派发。

最终纯自然语言演示通过。托付为 `followup_fd0233c4-8090-4470-b698-eece70835330`，任务为 `task_1792c5cbc0`、`task_5f7755dbba`，两个动作均 succeeded、attempts=1。脱敏证据及实际文件内容见 [真实运行证据](manager-followup-real-evidence.json)；原始应用状态/运行事件保留于本机临时目录 `ctx-manager-real-cFHanV`。

真实演示曾发现首次启动遗漏完整 initialMessage，已修复并增加协议回归测试。最终代码重新完成纯自然语言托付，并按含换行的精确文件内容断言，暂停及重载后无重复派发；未把零 diff、单纯状态就绪或此前失败误报成功。

## 自动化证据

| 检查 | 结果与边界 |
| --- | --- |
| 定向 Supervisor + Manager 工具集成 | Supervisor 单元 18 项、状态存储 16 项通过；Manager 工具集成 13 项、原有 Manager 会话回归 17 项通过，IPC 安全守卫 37 项通过。UI 控制优先级与干预来源守卫已补测。服务集成使用真实 Git/worktree、Fake Runtime，持久化单元使用真实状态文件。覆盖持久化、真实 timer 回调唤醒（模拟时钟，不手动 reconcile）、同到期去重、并发、原会话修正、异步取消、运行准备期间取消、权限/需求变化、跨任务拒绝、原会话丢失、重启、连续预算和终态限流。它们不证明真实 Gemini 恢复。 |
| `scripts/accept-check-fast.sh` | 通过：核心 22 项、桌面类型检查、最终桌面快测 902 项。 |
| 完整桌面文件集合 | 分组全部通过：1194/1194，0 失败。其余 84 文件 961 项，运行服务四组共 132 项，项目服务三组共 101 项；不跳过项目/运行服务集成。最终派发增量另通过 Supervisor 18 项、Manager 集成 13 项和快测 902 项。 |
| `pnpm run build:desktop` | main、preload、renderer 构建通过。 |
| Context | `ctx impact` / `ctx check --ci` 无未解决影响；未执行 Context mutation 或 verify。 |
| `git diff --check` | 通过。 |

早期完整运行被中断，不作为通过证据。后续发现两类测试问题并单独复现：IPC 安全断言需纳入新增暂停步骤；运行服务状态等待原为约 8 秒，真实 Git 检查在本机超过该预算。普通 idle 在保留全部行为断言、最多等待 60 秒后实测通过（约 24 秒总时长）。因此将运行服务测试的状态/条件等待改为 60 秒实际截止时间，失败时输出当前状态与 issue，未修改产品行为或跳过断言。

最终完整文件清单与 `desktop/**/*.test.ts` glob 逐项相等（86 文件）。其中运行服务 132 个唯一用例按测试名轮转分四组，项目服务 101 个唯一用例分三组，其余 84 文件完整执行；每组校验 exit code、实际用例数与通过数，不允许遗漏、重复或失败。最多四个批次并行，每个普通文件批次内部并发为 2。分组只缩短真实 Git 集成的串行等待；标准复现入口仍为 `pnpm run check:desktop`。

全量批次启动后又补充了无动作回执和慢 RPC 两个行为用例，因此全量批次计数为 1194，最终快测从 900 增至 902。这两项均包含在冻结代码的 Supervisor 18 项和快测中；最终 Manager 集成 13 项及真实 Codex 演示也在派发改造后重新通过。早期失败或取消未计为最终通过。

## UI 证据

通过仓库 `pnpm ui:shot` 生成并读取 PNG，独立 fixtures 端口为 43127，未启动 Electron 做截图，也未影响已有 5173/5187 进程。

已目视核对：`manager-followups/mixed`、`mixed-dark`、`narrow`、`paused`、`cancelled`、`needs-human-dark`，另有 `empty` 和 `needs-human` fixtures。PNG 位于本任务 `.ctx-ui-shots/`，通过任务图片工具展示。

复查修正：提高任务标题可读性；暂停/取消后不把旧观察安排显示为仍在执行，也不隐藏已有待人工验收事项。布局、控件、状态点、浅暗主题均沿用仓库设计语言。

CUA 浏览器不可用，系统 Chrome 控制未获批准，因此没有把 GUI 自动点击当作实测证据。视觉证据来自仓库截图脚本；状态转换与真实执行证据来自应用服务/工具入口。

## 尚未验证与产品限制

- **真实 Gemini 429 → 原 session 自动恢复未验证，功能保持观察，不开放自动续跑。** 没有故意消耗真实额度制造限流；结构化限流故障注入仅证明观察/调度边界。
- 需要可靠的 runtime/账户/配额窗口新鲜证据、原 session 与副作用守卫才能扩展恢复。Usage 本地文件重读、月度剩余额度或 mock 通过都不能替代。
- 真实 Runtime 演示覆盖现有 Codex 配置的自然语言托付、当前会话内派发及暂停后重载。包括 Codex 在内的重启后原 session 自动恢复均未逐通道实测；OpenCode、Pi、OMP、DSH 的自然语言闭环也未实测。
- 限流观察针对终态已释放的失败运行；Runtime 自己重试期间不重复接管，也不宣称自动释放其执行槽。
- Desktop 退出/休眠时不执行，下次启动/唤醒先对账；没有云端常驻。应用正常运行时才持续跟进。
- 新的人类 Manager 消息先暂停旧安排，Manager 必须处理最新边界后通过工具恢复；若该回合未恢复，概览保持明确的 paused，不猜测授权。
- 观察/动作预算在暂停、恢复及重启后保留，不提供自动延期。任务需求/权限/runtime 变化、会话丢失、不确定动作或预算到顶需要人工核对；暂停/取消不回滚已经执行的副作用，不终止已开始的 construction run。
- 当前明确任务范围之外的新任务不会自动纳入。首片不自动拆新任务，不建通用规则/事件/多 Agent 编排平台，不推广跨项目容量协调、Phone 或云端控制面。
- 原始停止条件/复杂产品约束会注入 Manager 判断；确定性门禁覆盖任务、动作、版本、权限与生命周期，不声称能形式化理解任意自然语言约束。
- 最终交付接受与 Context 验证仍由人授权。
