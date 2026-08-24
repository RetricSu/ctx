# Ctx Desktop v0 开发 Brief

- 状态：可以开工
- 日期：2026-08-23
- 首个 agent runtime：OpenCode
- 当前验证版本：OpenCode `1.17.15`
- 产品复盘点：完整跑完 5 个真实任务后
- 背景判断：[`mvp-product-plan.md`](mvp-product-plan.md)

## 1. 我们到底在做什么

Desktop v0 不是通用多 agent 平台，而是一个让我们愿意真实使用 ctx 的本地
工作台：

> 选择一个本地仓库，把任务交给 OpenCode；开始前给 agent 一份经过人确认的
> 项目 context，结束后把 diff、测试和 `ctx impact` 放到一起，让人决定返工、
> 更新意图还是交付。

它首先是一台 dogfood 仪器。它要回答的不是“桌面 agent 好不好用”，而是：

> ctx 有没有在真实交付时，提醒过一个仅靠测试和普通 diff 容易漏掉的重要事实？

第一版只证明一条闭环：

```text
Repo → Context checkpoint → OpenCode 实现 → Checks → Ctx impact → 人类交付决定
```

## 2. 五条核心原则

### 2.1 Desktop 是应用层，ctx core 仍是确定性的

现有 claim、anchor、graph、impact、verification 语义继续留在 headless core。
OpenCode session、模型输出和 UI 状态都不是 repo truth。

### 2.2 0 claim 是正常起点

用户不必先“初始化完整知识库”才能工作。项目可以以 0 条 claim 开始；重要
约束在真实任务中逐渐长出来。

### 2.3 Candidate 不是事实

模型最多提出 3 个带原文证据的 candidate。它在用户接受前：

- 不进入 `.ctx/claims/`；
- 不参与 relevant、impact、graph 或 CI；
- 不发送给实现任务的 agent；
- 不自动成为 blocking，也不自动产生 edge。

### 2.4 模型提议，人授权，ctx 校验

Candidate 接受、`ctx verify`、OpenCode 权限、最终交付都必须来自明确的人类
动作。绝不自动 verify、自动批准、自动 merge 或 push。

### 2.5 Agent 完成不等于任务完成

任务状态由 OpenCode session、Git diff、项目 checks 与 ctx impacts 决定，不能
因为模型说了 “done” 就变成 ready。

## 3. v0 范围

必须有：

- macOS 本地开发版；
- 一个 repo、一个 active task、一个 Git worktree；
- OpenCode 一个 runtime；
- 最多 3 个 cold-start candidates；
- 一条用户配置的 check command；
- OpenCode 实时输出、tool 状态、权限请求与 stop；
- changed files、diff、check result、`ctx impact`；
- 人工 resolution 与本地 delivery receipt；
- app 重启后的保守恢复。

明确不做：

- Codex、Claude Code 或第二个 runtime；
- 多任务并行、review agent、agent team、任意 DAG；
- 内置 IDE、完整 terminal、PTY 或解析 OpenCode TUI；
- graph visualization、云同步、账号、团队能力；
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
- 用户要运行的 check command。

v0 要求 repo 已有 commit 且 primary checkout clean；dirty 时解释原因，不自动
stash。OpenCode 缺失或版本不兼容时给出可执行提示。

### 4.2 Prepare task / Context checkpoint

用户输入任务后：

1. 以当前 HEAD 创建 `ctx/task-<id>` branch 和 app-local worktree；
2. repo 未启用 ctx 时，预览 `.ctx` 变更，用户确认后只在 worktree 中 init；
3. 确定性发现少量高信号文档；
4. OpenCode 的只读 candidate session 生成 `0..3` 个建议；
5. 用户对每个建议选择：
   - `Protect & establish baseline`
   - `Use for this task`
   - `Ignore`
6. 用户也可以全部跳过，直接开始任务。

首批来源只看 `AGENTS.md`、`CLAUDE.md`、ADR/RFC、architecture/design 文档、
README/CONTRIBUTING 中明确的项目规则，以及用户主动选择的文档。不要扫描全量
源码后从“当前实现”推断“长期意图”。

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

### 4.4 Delivery review

OpenCode idle 后运行用户保存的 check command。Delivery 页面展示：

- changed files 与 diff；
- untracked/binary/大文件的安全摘要；
- check command、exit code 与输出；
- ctx impacted claims、why、impact reason 与 anchor。

为了知道 ctx 是否提供增量价值，在揭示 ctx impacts 前先记录一个单击答案：

> 暂时不看 ctx，你现在会 Deliver、Send back，还是 Unsure？

看完 impacts 后，用户可以：

- 把问题发回同一 OpenCode session 修改；
- 确认 claim 仍成立并显式 verify；
- 标记项目意图已改变，去外部编辑 claim 后刷新；
- 暂留 advisory impact；
- 在 checks 成功且无 unresolved blocking impact 时接受 delivery。

Desktop 不负责 commit、merge 或删除 worktree。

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
- check runner 只能执行用户已经保存的那一条命令，cwd 固定为 worktree；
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
task 与 external-directory。Implementation session 允许 worktree 内 edit，bash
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

错误、abort、server crash 与不确定恢复统一进入 `needs_attention`。App 重启时，
原先的 running/permission/checking 不得自动继续；先验证 worktree 与 session，由
用户点击恢复或重跑。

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

完成 repo preflight、本地 task state、基于精确 HEAD 的 worktree、ctx init 预览
与确认、restart 后重新列出 task。不要实现自动 worktree cleanup。

### M3：Cold start / briefing

完成高信号 source discovery、candidate structured output 与证据校验、三种人类
决策、安全接受与 baseline、只包含 accepted/task-only 内容的 briefing。

需要重点测试：0 candidates 能继续；非法 candidate 对 repo 零修改；未接受
candidate 不影响 core；接受后的 anchor 变化能产生 impact。

### M4：真实任务执行

接入 implementation session、live event feed、permission cards、stop、同 session
follow-up 和保守恢复。不要做 terminal emulator 或 review agent。

### M5：Delivery review

完成 check runner、Git diff/untracked、暂定决定、ctx impact cards、人类 resolution、
accept gate 与本地 receipt。

**M5 完成再次停下找我检查。** 提供一个完整 happy path，以及 0-claim、candidate
拒绝、permission、check 失败、impact 处理这几种证据。检查后再真实使用。

### M6：5 个真实任务

连续跑 5 个真实任务，期间只修阻塞性问题，不加第二 provider 和新编排。任务后
从本地 receipt 看：

- 从打开 repo 到 agent 开始工作的时间；
- candidate 的 protect/task-only/ignore；
- impact 是有用、重复还是噪音；
- ctx 是否改变了暂定交付决定；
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
- check 非 0、running session 或 unresolved blocking impact 不能接受 delivery；
- diff、untracked、checks 与 impacts 都来自同一个 task worktree/base；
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
