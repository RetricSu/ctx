# Runtime 开放与本地环境假设排查方案

> 调研日期：2026-10-01
> 范围：五方合议（原始审计、CTO、产品经理、Reviewer、技术调研专家），基于 worktree 快照 `d0688a11`。
> 本文是排查结论与整改方案，不改变当前 v0 的产品范围；所有 file:line 均已在源码核实。

## 结论先行

**当前 tree 不可直接对外开放（conditional no-go）。** 五方结论一致，无实质分歧。

两个问题的答案：

1. **Runtime 版本绑定：是，但集中在一点。** OpenCode 被精确锁死在 1.18.32，是发布级阻塞；其余四个 runtime 用 semver 地板，方向正确但字段语义混杂。真正结构性的问题不是 pin 本身，而是**零能力协商**——CLI flag 形状、工具注入机制、只读工具清单全硬编码，且上游漂移已实际发生。
2. **本地强假设：存在三类「别人机器必爆」项**（麦克风 TCC、sherpa 原生 ABI、git identity 分裂），外加一批次级假设（代理/TLS、私有端点、字体、mac-only 打包等）。

分歧仅在两处待拍板决策：OpenCode 解法 A/B 二选一、发布目标 A/B。

## Q1 — Runtime 版本绑定审计

### 各 runtime 现状

| Runtime | 绑定形态 | 关键位置 | 判定 |
| --- | --- | --- | --- |
| **OpenCode** | **精确锁 1.18.32**（install + health + SDK 三重） | `desktop/shared/ipc.ts:1`、`opencode-service.ts:217,509,591`、`package.json:39`（`@opencode-ai/sdk` 无范围符） | 🔴 发布级阻塞 |
| Codex | semver 地板 ≥0.149.0 | `codex-cli-service.ts:34,646` | 🟡 方向对 |
| Pi | semver 地板 ≥0.70.0 + 行为嗅探 | `pi-cli-service.ts:29,31,147-149` | 🟡 方向对 |
| OMP | semver 地板 ≥18.0.0 | 同上体系 | 🟡 方向对 |
| DSH | semver 地板 ≥0.1.1-rc.2（prerelease） | `dsh-web-service.ts:25,833` | 🟡 地板是 prerelease |

**OpenCode 精确锁为什么是阻塞项**（Reviewer 判定 Request Changes）：

- 用户升级 opencode（含 patch 版本）即全应用 blocked，UI 无应用内安装/升级路径（`App.tsx:749-755`、`RuntimeTargetPicker.tsx:146`）；
- 应用发布节奏被外包给上游发版频率；
- `expectedVersion` 一字段同时承载「精确等于」与「最低版本」两种语义，调用方无法区分。

### 结构性问题：零能力协商

没有 capability/protocol negotiation，适配层假设 CLI 形状不变：

- **三种工具注入机制并存**：OpenCode 走 `OPENCODE_CONFIG_DIR` 插件目录（`opencode-service.ts:253`）、Pi 走 `-e ext`（`pi-cli-service.ts:758`）、DSH 走 `--patch`（`dsh-web-service.ts:240`）；
- **只读工具名清单硬编码**（`PI_READ_ONLY_TOOLS` / `OMP_READ_ONLY_TOOLS`，`pi-cli-service.ts:50-51`）：PI 与 OMP 清单差异（`find,ls` vs `glob`）证明上游漂移已发生；
- **会话 resume 解析其他工具的私有存储**（`run-conversation.ts:160,178,194-208` 按日期目录扫描 codex session），失败模式是「卡片静默消失」，无告警、无契约测试。

### 附带发现（Reviewer）

- **semver 函数逐字拷贝三份**：`codex-cli-service.ts:673-711`、`pi-cli-service.ts:873-902`、`dsh-web-service.ts:916-944`；
- **能力声明三通道矛盾**：`runtime-registry.ts:61-63` 无条件 true / `run-service.ts:3697-3699` codex 特判兜底（被工厂方法遮蔽，生产是死代码）/ `dsh-web-service.ts:844` descriptor 字段——三处对同一问题给出不同答案。

### 方案 Q1

**共识：不捆绑五个 CLI。** 凭证、包管理器冲突、签名/ToS/体积都会变成分发问题（CTO）。走**版本地板 + 能力探测**：

1. **P0 — 解决 OpenCode 精确锁（二选一，需拍板）**
   - **方案 A：自带已知良好二进制**（electron-builder `extraResources`）——Reviewer 首选；CTO 提醒这接近「另一个产品」，需先过 ToS/签名/体积评估；
   - **方案 B：版本区间 + health 探测**——CTO 首选；前提是先建 CI 上游版本矩阵，否则区间是盲信。
   - 无论 A/B，UI 的 blocked 状态必须给出可操作修复指引（提示用户如何安装/升级到兼容版本），而不是死路。
2. **P1（约 1 小时纯收益）— 合并三份 semver** 为 `runtime-version.ts`，消灭 `EXPECTED_*` 别名。
3. **P1 — 落地 RuntimeCapabilityManifest**：声明式数据统一三类易变知识——
   - `versionPolicy: exact | floor | range`（显式区分双语义）；
   - `features` 带 `since` 门槛（能力协商替代 flag 硬编码）；
   - `toolInjection` 与 `sessionStorage`（把三种注入机制和私有存储布局提为数据）；
   - 顺带删除 registry 无条件 true 与 run-service codex 兜底——**动工前先澄清 codex resume 真实语义**（三处矛盾）。
4. **P2 — 会话解析器隔离** + 真实 CLI 产物契约测试（接现有 smoke 设施）；`project-helpers.ts:271` shell 兜底一行修复（对比 `terminal-service.ts:49`、`runtime-binary.ts:104` 已有兜底）。

## Q2 — 本地环境强假设清单

### 三大「别人机器必爆」项（技术调研专家补扫，前两轮全漏）

1. 🔴 **麦克风 TCC**：`build.mac` 无 `extendInfo` / `NSMicrophoneUsageDescription`（`package.json:92-97`），启动不调 `askForMediaAccess`（`index.ts:302-316` 只有 Chromium handler）；ADR 0007:89 明确要求过该 plist 键。dev 靠 Electron.app 自带 plist 掩盖——外部机器上语音直接失败。
2. 🔴 **sherpa-onnx 原生 ABI**：asarUnpack 只盖 `**/*.node` + `node-pty/**`（`package.json:70-73`），无 `@electron/rebuild`，`engines` 只写 node≥22；作者 Node 24 与 Electron 43 ABI 碰巧对齐。speech worker 里 `require sherpa-onnx-node`（`speech-worker.ts:534-537`）在打包后可能加载失败。
3. 🔴 **git identity 分裂**：Inbox commit 注入 `user.name` + `gpgsign=false`（`project-service.ts:2240-2246`），但 `merge-and-accept.sh:121-136` 不注入；主进程 git/tar/sqlite3 走 Finder PATH（`project-helpers.ts:669-676` 无 login env），agent 才走 login shell（`runtime-binary.ts:103-110`）。无全局 git config / 开了 gpgsign 的机器上 Accept 必爆。

### 次级发现

| 假设 | 位置 | 影响 |
| --- | --- | --- |
| `package:mac` 用 pgrep+ditto 到 `/Applications/Ctx.app` 当发布通道 | `package.json:23` | 不是发布流程，外部用户不可用 |
| Node fetch 无视系统代理 / 企业 CA | `speech-models.ts:108`、`usage-service.ts:882` | 代理/企业网模型下载失败 |
| Cursor 用量依赖 `sqlite3` CLI | `usage-service.ts:640-647` | 未装 CLT/SQLite 的机器降级 |
| Claude 凭证走 `security find-generic-password` | `usage-service.ts:848-861` | 钥匙串 TCC 弹窗/拒绝 |
| Gemini 伪装 Antigravity User-Agent | `usage-service.ts:662-675` | 逆向私有端点，随时失效 |
| 用量面依赖 8 个逆向私有端点 | `usage-service.ts` | 只能文档化，无法根治 |
| 终端字体绑 Meslo/Nerd（Powerline） | `terminal-font.ts:7-21` | 未装字体时字形缺失 |
| 凭证明文存储 0o600 | `usage-helpers.ts:1046-1055` | 安全边界需文档化 |
| 无 `minimumSystemVersion`、无单例锁 | `package.json` build.mac | 旧系统/双开行为未定义 |
| shell 处理宽严不一（`/bin/zsh` 一处无兜底、两处有） | `project-helpers.ts:271` vs `terminal-service.ts:49` | 跨平台时暴雷 |
| mac-only 打包假设未成文 | 全局 | 跨平台时集中暴雷 |

### 两轮审计已覆盖（各方确认）

OpenCode 精确锁、semver 地板、零能力协商、`/bin/zsh` 硬编码、mac-only 打包、Homebrew 风味 PATH 探测、预装 agent CLI 无安装指引、私有凭证/session 布局、500–650MB GitHub Releases 模型下载、pnpm+zsh+git≥2.38 accept 流程、unsigned/dir-only/无 auto-updater/无 LICENSE/arm64 非 universal、renderer sandbox 已开但 macOS hardened runtime 缺失（CTO）。

### 已核实干净

- `ELECTRON_RENDERER_URL` 有 `isPackaged` 守卫，打包不会 fetch localhost；
- 生产代码无 `/Users/ctx-user` 硬编码；
- 无 `fs.watch`；无相机/录屏/自动化 TCC；无遥测 SDK；无 better-sqlite3；
- renderer sandbox 已开启。

### 方案 Q2（按 blocker 顺序）

1. **P0-①** `build.mac.extendInfo` 加 `NSMicrophoneUsageDescription` + 启动时 `askForMediaAccess`，并加 static test 防回归；
2. **P0-②** asarUnpack sherpa 平台包 + 对 Electron 43 显式 `@electron/rebuild`，`engines` 对齐 ABI；
3. **P0-③** `merge-and-accept.sh` 与 Inbox 统一 git identity/gpgsign 策略；主进程 git 走 `runtimeProcessEnvironment`（login shell PATH）；
4. **P1** 停止把 `package:mac` ditto `/Applications` 当发布通道，改为正式打包流程；
5. **P2** docs 沉淀《平台与外部依赖清单》（mac-only、私有端点、模型下载源、flag 假设、字体、代理/TLS）；
6. **修复后验收**：必须在 Finder 启动的打包 Ctx.app（干净 TCC、无全局 user.name）上测麦克风、模型下载、Accept。

## 待拍板（需产品/负责人决策）

1. **发布目标**：A = 可信 macOS 测试者（已装 CLI）还是 B = 官网 GA——CTO 指出 P0 清单随此大幅收缩；
2. **OpenCode 解法**：A 自带二进制 vs B 版本区间+探测（Reviewer 偏 A，CTO 偏 B）；
3. **codex resume 真实语义**：registry 无条件 true / descriptor 未声明 / run-service 兜底 false 三处矛盾，manifest 动工前必须澄清；
4. **用量面**：8 个逆向私有端点是文档化保留还是砍范围。

## 整改优先级总表

| 优先级 | 项 | 归属 |
| --- | --- | --- |
| P0 | OpenCode 精确锁（A/B 拍板后实施） | Q1 |
| P0 | 麦克风 TCC plist + askForMediaAccess | Q2 |
| P0 | sherpa ABI（asarUnpack + rebuild） | Q2 |
| P0 | git identity/gpgsign 统一 + 主进程 PATH | Q2 |
| P1 | semver 三份合一（~1h 纯收益） | Q1 |
| P1 | RuntimeCapabilityManifest（先澄清 codex resume） | Q1 |
| P1 | 停用 ditto /Applications 发布通道 | Q2 |
| P2 | 会话解析器隔离 + 契约测试；`/bin/zsh` 兜底；《平台与外部依赖清单》文档 | Q1/Q2 |
