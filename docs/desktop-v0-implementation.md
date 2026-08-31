# Ctx Desktop v0 开发 Brief

- 状态：可以开工
- 日期：2026-08-23
- 首个 agent runtime：OpenCode
- 当前验证版本：OpenCode `1.17.15`
- 产品复盘点：完整跑完 5 个真实任务后
- 背景判断：[`mvp-product-plan.md`](mvp-product-plan.md)

## 1. 我们到底在做什么

Desktop v0 是一个我们愿意日常使用的本地 coding-agent 工作台：

> 选择本地仓库和 OpenCode 模型，像正常 coding agent 一样完成任务；ctx 在后台
> 提供相关项目记忆，并且只在改动可能让这些记忆失效时请求用户确认。

它首先必须是一台可用的 coding agent，然后才是 ctx 的 dogfood 入口。它要回答：

> ctx 有没有在真实编码任务中提供正确背景，或及时提醒一条项目记忆可能已经失效？

第一版只证明一条闭环：

```text
Repo → 可选的 project memory → OpenCode 实现 → 改动摘要 → 必要时确认 ctx
```

## 2. 五条核心原则

### 2.1 Desktop 是应用层，ctx core 仍是确定性的

现有 claim、anchor、graph、impact、verification 语义继续留在 headless core。
OpenCode session、模型输出和 UI 状态都不是 repo truth。

### 2.2 0 claim 是正常起点

用户不必先“初始化完整知识库”才能工作。项目可以以 0 条 claim 开始；重要
约束在真实任务中逐渐长出来。

### 2.3 Candidate 不是事实

模型在限额概览和一次项目访谈后提出带原文证据的 candidate。candidate 没有固定
数量目标，只有安全上限；没有高价值信息时返回 0 条。它在用户接受前：

- 不进入 `.ctx/claims/`；
- 不参与 relevant、impact、graph 或 CI；
- 不发送给实现任务的 agent；
- 不自动成为 blocking，也不自动产生 edge。

### 2.4 模型提议，人授权，ctx 校验

Candidate 接受、`ctx verify`、OpenCode 权限、最终交付都必须来自明确的人类
动作。绝不自动 verify、自动批准、自动 merge 或 push。

### 2.5 内部证据不能变成用户仪式

Git diff、fingerprint 和 receipt 可以作为实现细节帮助 ctx 判断影响，但不应成为
独立页面或强制步骤。用户只需看到粗粒度改动数量、ctx 影响和继续/结束任务的动作。

## 3. v0 范围

必须有：

- macOS 本地开发版；
- 一个 repo、一个 active task、一个 Git worktree；
- OpenCode 一个 runtime；
- 创建任务时选择 OpenCode 已连接的模型；
- 可选、限额的 project-memory interview；
- OpenCode 实时输出、tool 状态、权限请求与 stop；
- 粗粒度改动数量和轻量 `ctx impact` 提醒；
- 对受影响 claim 的明确人工确认；
- app 重启后的保守恢复。

明确不做：

- Codex、Claude Code 或第二个 runtime；
- 多任务并行、review agent、agent team、任意 DAG；
- 内置 IDE、完整 terminal、PTY 或解析 OpenCode TUI；
- graph visualization、云同步、账号、团队能力；
- 内置测试命令配置、完整 diff viewer 和独立 Delivery Review 页面；
- provisional decision、面向用户的 receipt 或验收状态机；
- 自动 CI 配置、自动 claim/edge、自动 verify；
- 自动 commit、merge、push 或删除 worktree；
- 安装包、签名和自动更新；
- database、daemon、插件系统和通用 provider abstraction。

未来跨 provider 是方向，但不要在只有 OpenCode 时先造一套抽象。第二个 runtime
真正接入时，再从已工作的 `OpenCodeService` 提取接口。

## 4. 用户流程

### 4.1 Project

用户选择本地 Git repo。Desktop 检查：

- repo root、branch、HEAD 与 dirty 状态；
- OpenCode binary 与版本；
- ctx 是未初始化、empty、clean 还是 needs attention；

v0 要求 repo 已有 commit 且 primary checkout clean；dirty 时解释原因，不自动
stash。OpenCode 缺失或版本不兼容时给出可执行提示。

### 4.2 Prepare task / Optional project memory

用户输入任务后：

1. 以当前 HEAD 创建 `ctx/task-<id>` branch 和 app-local worktree；
2. 即使 repo 未启用 ctx，也允许用户直接开始 OpenCode 任务；
3. 用户可随时点击 `Let ctx learn this project`，已有 memory 时文案变为
   `Improve project memory`；
4. Desktop 本地生成浅层目录概览，并确定性发现少量高信号文档；
5. UI 在调用 provider 前展示准确的目录概览和 bounded excerpts；
6. 用户可为 project memory 单独选择 OpenCode 模型；默认继承当前任务模型；
7. OpenCode 先生成最多 5 个“不确定主题”的启动会提纲，同时只提出当前一个问题；
8. 用户每次回答后，OpenCode 基于受限资料、提纲和已有 transcript 决定追问、换主题或结束；本地硬限制最多 8 轮；
9. 有非空回答时，Desktop 在 task worktree 写入可审查的 `.ctx/meetings/<task-id>-kickoff.md`，再整理 candidate claims；
10. 用户对每个建议选择：
   - `Protect & establish baseline`
   - `Use for this task`
   - `Ignore`
11. 用户也可以跳题、提前收束或完全跳过启动会，直接开始任务。

不存在“先初始化 ctx 才能编码”的 gate。只有用户第一次选择跨任务 Remember 时，
Desktop 才在 task worktree 中创建 `.ctx`、写入接受的 claim 并建立 baseline。

首批来源只看浅层目录名称，以及 `AGENTS.md`、`CLAUDE.md`、ADR/RFC、architecture/design 文档、
README/CONTRIBUTING 中明确的项目规则，以及用户主动选择的文档。不要扫描全量
源码内容后从“当前实现”推断“长期意图”。默认限制为最多 10 个文档、每个最多
2400 个字符、浅层目录最多 80 个名称、提纲最多 5 个主题、会议最多 8 轮。限制的是读取成本和问题数，
不是为了凑数而固定 claim 数量。

问题必须满足：答案会改变一个可能长期保存的 decision、constraint 或 architecture
boundary；已有 excerpt 能回答的问题不再问；禁止“介绍一下项目”这类宽泛问题。
用户回答既可用于消除 repo evidence 的歧义，也可作为 human evidence。后者必须先原样写入本次启动会记录，candidate 再锚定到其中的 exact quote，不能把模型总结本身当证据。

每个 candidate 必须展示 claim、why（若来源有写）、违反后的风险、path、line
range 和 exact quote。本地代码重新校验 path、文件 hash、lines 与 quote；校验
失败就丢弃，不能模糊接受。

接受后的 claim 固定从 `active + advisory + 无 edges` 开始。接受动作先验证完整
prospective graph，再写 claim，最后建立当前 verification baseline。写失败时
不能破坏已有 graph；崩溃的最坏结果是一个 `unverified` claim，不能是不存在的
claim 却已经 verified。

Candidate 与 ignore 记录存在 Electron user data，不使用 `.ctx/candidates/` 作为
canonical 状态。

### 4.3 Run

实现 session 收到：

- 用户任务；
- 与任务相关的 accepted claims 及证据；
- 用户明确选择的 task-only context。

未接受的 candidates 永远不进 prompt。OpenCode 只在 task worktree 中工作。
Desktop 展示 assistant text、tool 状态、错误和 permission request；权限只提供
`Allow once` 与 `Reject`，`Stop` 始终可见。

### 4.4 Result / ctx maintenance

OpenCode idle 后，Desktop 在后台读取同一 task worktree/base 的改动证据。正常界面只展示：

- 大概有多少文件发生变化；
- 是否有 protected ctx memory 受到影响；
- 受影响时，claim、原因以及 `Confirm still true` 动作。

用户可以：

- 把问题发回同一 OpenCode session 修改；
- 确认 claim 仍成立并显式 verify；
- 在没有 unresolved blocking impact 时结束任务。

完整文件列表、diff 文本、check runner、fingerprint 和 receipt 不进入正常产品流程。
Desktop 仍不负责 commit、merge 或删除 worktree。

## 5. 技术路线

### 5.1 框架

使用 Electron + React + TypeScript + electron-vite。原因很简单：当前 core 已是
Node/TypeScript，Electron main 可以直接复用；Tauri 会在 v0 引入 sidecar 和双
runtime，没有产品收益。

保持当前 `src/` CLI/core 不动，在根目录增加：

```text
desktop/
  main/       # Git、ctx、OpenCode、checks、state
  preload/    # 很窄的 typed IPC
  renderer/   # React 三个页面
  shared/     # DTO/events
electron.vite.config.ts
```

不需要 monorepo 改造、router、状态库、CSS framework、组件库或数据库。本地状态
用 Electron `userData` 下的 JSON/JSONL，写入采用 temp + rename。

### 5.2 安全边界

- renderer 不接触 `fs`、shell、Git、ctx core 或 OpenCode SDK；
- `nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`；
- preload 只暴露具体操作，不暴露任意 IPC、`runShell`、`readFile`、`git(args)`；
- main 根据 task id 从本地状态取 repo/worktree，不相信 renderer 传来的路径；
- 不加载 remote page，不渲染未净化 HTML；
- repo path 含空格必须工作，所有 Git 内部调用使用参数数组。

### 5.3 OpenCode

使用 `@opencode-ai/sdk@1.17.15` 和官方 headless server，不模拟 terminal：

- main 以 task worktree 为 cwd 启动 `opencode serve`；
- 只绑定 `127.0.0.1`，使用随机 port 与内存中的随机 server password；
- SDK 负责 health、session、messages、SSE events、permission 与 abort；
- 使用用户已有的 OpenCode 登录、provider 和默认模型；Desktop 不管理 key；
- 不使用 `--auto`；
- 不调用 `session.init`，因为它会额外生成 `AGENTS.md`；
- renderer 不知道 server URL 或 password；
- app 退出或 server crash 时，running task 进入 `needs_attention`。

Candidate generation 使用独立的短命只读 server/session，明确 deny edit、bash、
task 与 external-directory，只允许 OpenCode 内部 `StructuredOutput` 工具，并通过
SDK `json_schema` 优先取得已校验对象。若所选模型不兼容 schema tool（例如 thinking
模型拒绝 required tool choice），则读取 SDK 返回的最终 assistant 文本并严格解析、
校验；不得拼接 SSE 增量。Implementation session 允许 worktree 内 edit，bash
设为 ask，external-directory 与 subagent task 设为 deny。

OpenCode `1.17.15` 是本机已验证目标；SDK 也精确 pin 同版本。版本不一致先报错，
不要默默放宽 semver。后续升级应把 binary + SDK + integration smoke 一起升级。

### 5.4 最小状态机

```text
draft
→ preparing
→ context_review
→ ready_to_run
→ running ↔ needs_permission
→ checking
→ delivery_review
→ accepted | abandoned
```

实现任务失败后仍做 delivery review，由人选择 accept / retry / abandon，不自动
restart 或 merge。Abort、不确定恢复与 workflow 阶段失败进入 `needs_attention`。
App 重启时，原先的 running/permission/checking 不得自动继续；先验证 worktree 与
session，由用户点击恢复或重跑。已进入 delivery_review 的 idle session 保持可 accept。

## 6. 开发顺序

### M0：Desktop skeleton

搭起 Electron main/preload/React renderer、typed IPC、Project 空页面和 build/
typecheck scripts。现有 CLI 与全部测试必须保持通过。

### M1：OpenCode 技术 spike

只验证最危险的集成：发现 binary、精确版本、启动受保护的 loopback server、
health、创建 session、SSE 流、一次真实 permission 的 allow/reject、abort 与退出
清理。

**M1 完成必须停下找我检查。** 要带上测试输出、真实 smoke 证据和遇到的 SDK
差异。在 permission 回复和停止行为被证实可靠前，不进入 M2。

### M2：Project / task / worktree

完成 repo preflight、本地 task state、基于精确 HEAD 的 worktree、无 ctx 时也能直接
运行任务、首次 Remember 时延迟初始化、restart 后重新列出 task。不要实现自动
worktree cleanup。

### M3：Cold start / briefing

完成 bounded source discovery、provider 前精确预览、一次高价值问题访谈、candidate
structured output 与证据校验、三种人类决策、安全接受与 baseline、只包含
accepted/task-only 内容的 briefing。

需要重点测试：0 candidates 能继续；非法 candidate 对 repo 零修改；未接受
candidate 不影响 core；接受后的 anchor 变化能产生 impact。

### M4：真实任务执行

接入 implementation session、live event feed、permission cards、stop、同 session
follow-up 和保守恢复。不要做 terminal emulator 或 review agent。

### M5：Result / ctx maintenance

完成粗粒度 change count、ctx impact 提醒、同 session follow-up、明确人工确认与
Finish task。底层证据不扩张成完整 diff viewer 或独立验收产品。

**M5 完成再次停下找我检查。** 提供一个完整 happy path，以及 0-claim、candidate
拒绝、permission、模型选择、change count 和 impact 处理这几种证据。检查后再真实使用。

### M6：5 个真实任务

连续跑 5 个真实任务，期间只修阻塞性问题，不加第二 provider 和新编排。任务后
从真实使用记录看：

- 从打开 repo 到 agent 开始工作的时间；
- candidate 的 protect/task-only/ignore；
- impact 是有用、重复还是噪音；
- ctx 是否改变了任务处理方式；
- 哪一步让用户想绕回 terminal；
- 下一个任务还愿不愿意从 Desktop 开始。

五个任务后再决定下一步：ctx loop 有价值才考虑 review agent；如果 Desktop
有人用但 ctx 经常被跳过，不能把编排使用量算成 ctx 的成功。

## 7. v0 完成标准

以下全部成立才算完成：

- 现有 ctx tests 全绿，Desktop typecheck/build 通过；
- clean repo 能从精确 HEAD 创建独立 worktree，dirty repo 不被偷偷处理；
- repo path 含空格可用；
- 未启用 ctx 的 repo 可在 worktree 内初始化，0 claims 可继续；
- candidate evidence 错误时不展示、不改 repo；
- 未接受 candidate 永远不进入 implementation prompt 或 ctx core；
- OpenCode 只在 worktree 中修改，权限能 allow once/reject，stop 有效；
- running session 或 unresolved blocking impact 不能结束任务；
- change count 与 impacts 都来自同一个 task worktree/base；
- verify 只能由明确的人类操作触发；
- app restart 不会自动重跑、自动批准或伪装完成；
- 没有自动 commit、merge、push、verify 或 worktree 删除。

## 8. 什么时候必须问用户

只有这些属于重大决策：

- 要改变 claim/anchor/impact/verify 的领域语义；
- OpenCode 官方 server + SDK 路线走不通，想换 TUI/PTY 或 `opencode run`；
- permission 不能可靠工作，想使用 auto approve；
- 想换 Tauri、加 daemon/database/cloud/key management；
- 想加入第二 runtime、并行任务、review agent、内置 editor；
- 想放松 candidate 证据、路径隔离或 Electron 安全边界；
- M1/M5 验收没过，想跳过继续做功能。

普通函数命名、目录微调、样式和局部实现方案由实现者自行选择，遵守原则即可。

## 9. 给实现 agent 的第一条指令

```text
完整阅读 docs/desktop-v0-implementation.md。现在只实现 M0 和 M1，保留当前
所有 ctx CLI 行为和已有改动。严格使用 OpenCode headless server +
@opencode-ai/sdk@1.17.15，不使用 TUI、PTY、--auto 或 session.init。

完成 M0/M1 验收后，汇报改动、测试、真实 permission allow/reject 和 abort 的
证据，以及 SDK 与文档的差异，然后停下等待检查。不要自行 commit、push，也
不要继续 M2。
```

## 10. 技术参考

- [OpenCode SDK](https://opencode.ai/docs/sdk/)
- [OpenCode Server](https://opencode.ai/docs/server/)
- [OpenCode Permissions](https://opencode.ai/docs/permissions/)
- [Electron security](https://www.electronjs.org/docs/latest/tutorial/security)
- [electron-vite project structure](https://electron-vite.org/guide/dev)
