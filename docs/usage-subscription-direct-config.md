# Usage 订阅直连配置梳理

> 日期：2026-09-01
> 范围：当前 worktree 代码 + [agent-runtime-usage-research.md](agent-runtime-usage-research.md) 的调研结论。
> 本文是问题梳理和接入方案，不改代码；所有代码事实均标注文件位置，未经真实凭据验证的外部 endpoint 一律标为"待验证"。

## 结论先行

用户反馈的三个现象指向同一个结构性缺口：**ctx Desktop 没有"用户在应用内配置订阅凭据"这一层**。

- `UsageService` 只在 app 启动时构造一次（[desktop/main/index.ts:123](../desktop/main/index.ts)），凭据来源只有两种：启动时的环境变量、磁盘上 CLI 自己写入的登录文件。
- renderer 到 main 只有一条只读 IPC：`inspectUsage`（[desktop/shared/ipc.ts](../desktop/shared/ipc.ts)、[desktop/preload/index.ts:48](../desktop/preload/index.ts)），没有任何写入凭据的通道。
- UsagePanel 是纯展示组件，没有任何输入控件。

所以"不配 CLI 就看不了"和"提示要 API key 但没处填"不是两个 bug，而是同一层的缺失。补上这一层之后，DeepSeek 立即可用，Kimi 可以新增，Grok 可以脱离 CLI。

## 现状：五个 provider 的凭据从哪来

| Provider | experimental | 凭据来源（现状唯一路径） | 数据端点 | 端点性质 | 用户断点 |
| --- | --- | --- | --- | --- | --- |
| Codex | 否（fallback 是） | Codex CLI app-server（`account/rateLimits/read`）；experimental fallback 读 `~/.codex/auth.json` | app-server RPC / `chatgpt.com/backend-api/wham/usage` | 协议公开 / fallback 私有 | 必须装并登录 Codex CLI |
| Claude | 是 | `~/.claude/.credentials.json` 或 macOS Keychain | `api.anthropic.com/api/oauth/usage` | 私有（逆向） | 必须装并登录 Claude Code |
| Grok | 是 | `~/.grok/auth.json` | `cli-chat-proxy.grok.com/v1/billing` | 私有（逆向） | 必须装并登录 Grok CLI |
| DeepSeek | 否 | **仅** 启动时 `process.env.DEEPSEEK_API_KEY` | `api.deepseek.com/user/balance` | **官方** | 没有任何填写入口（见下） |
| OpenCode | 否 | — | — | — | 固定 unsupported 占位 |

代码证据：

- provider 注册表：[desktop/main/usage-service.ts](../desktop/main/usage-service.ts) `PROVIDERS`。
- Codex 双路径：`readCodex()`（app-server 优先，experimental 时才走 wham fallback）。
- Claude：`readClaudeToken()`（凭据文件 + `security find-generic-password`）。
- Grok：`readGrok()` 只读 `~/.grok/auth.json`。
- DeepSeek：构造函数里 `options.deepSeekApiKey ?? process.env.DEEPSEEK_API_KEY`，`readDeepSeek()` 无 key 直接返回 `no-credentials`，提示文案为 "Set DEEPSEEK_API_KEY to read DeepSeek balance."。

## 断点一：DeepSeek 为什么"提示要 API key 但操作不了"

这是一条完全走不通的路，四层全断：

1. **唯一入口是启动时的环境变量**。`UsageService` 在 `app.whenReady()` 里 `new UsageService()` 一次定型，之后没有任何重读机制。
2. **GUI 启动的 Electron 应用拿不到 shell 环境变量**。从 Finder / Dock / Spotlight 启动时进程由 launchd 拉起，`.zshrc` 里的 `export DEEPSEEK_API_KEY=...` 不可见；用户只能 `launchctl setenv` 或从终端启动——对普通桌面用户等于没有这条路。
3. **UI 上没有输入入口**。面板只渲染 `provider.message`，那句 "Set DEEPSEEK_API_KEY…" 是给开发者的提示，用户无处可填。
4. **就算 env 设上了，也要重启 app 才生效**，且 key 变化无感知。

## 断点二：Grok / Claude 离开 CLI 就没有凭据

- Grok 的 token 只能从 `~/.grok/auth.json` 读，这是 Grok CLI 登录后写的文件。用户想"不走 CLI 直接看"，现状没有粘贴 token 的路径。
- Claude 同理（凭据文件 / Keychain 条目都归 Claude Code 管）。
- 注意：这两个 endpoint 本身是私有逆向接口（调研文档已标注），"脱离 CLI"改变的只是**凭据来源**（用户粘贴 vs CLI 文件），endpoint 的 experimental 属性不变。

Codex 是例外：app-server 账户方法是公开协议能力，而且 Codex CLI 本身就是 runtime，对它保持 CLI 依赖是合理的。

## 断点三：Kimi 根本不在 provider 列表里

代码里 Kimi 只作为 OpenCode 的一个模型出现（`kimi-for-coding` / `k2p7`，见 opencode-candidate-generator.ts），不是 usage provider。接入前先分清两个不同的东西：

| 目标 | 含义 | 数据源 | 性质 |
| --- | --- | --- | --- |
| Moonshot 开放平台余额 | API 按量账户还剩多少钱 | `GET api.moonshot.cn/v1/users/me/balance`（Bearer API key） | **官方**，待真实 key 验证响应结构 |
| Kimi 订阅配额（k2p7 编程套餐） | 订阅窗口还剩多少 | 无公开 API；社区走 kimi 网页 session | 私有，experimental，稳定性待验证 |

前者和 DeepSeek 余额完全同构，接入成本最低；后者才对应"订阅窗口"，但需要用户确认并接受 private endpoint。

## 各 provider 直连可行性矩阵

| Provider | 官方可读端点 | 脱离 CLI 的凭据形态 | 判断 |
| --- | --- | --- | --- |
| DeepSeek | ✅ `/user/balance` | API key | 只差配置入口，一期解锁 |
| Kimi（Moonshot 余额） | ✅ `/v1/users/me/balance`（待验证） | API key | 新增 provider，与 DeepSeek 同构 |
| Kimi（订阅配额） | ❌ 无公开 API | 网页 session token | 仅 experimental，先验证再定 |
| Grok | ⚠️ xAI 官方是否有公开 usage/billing 端点待验证；现用 `cli-chat-proxy` 为私有 | 粘贴 token | 凭据来源可改，endpoint 保持 experimental |
| Claude | ❌ 无官方订阅用量 API | 粘贴 OAuth token | 同上，experimental |
| Codex | ✅ app-server 账户方法 | CLI 即 runtime | 维持现状，不列入直连配置 |

## 建议方案：分三期

### 一期：应用内凭据配置（解锁 DeepSeek，打通主干）

1. **IPC**：新增 `usage:setCredential(providerId, secret)` / `usage:clearCredential(providerId)`；renderer 只能拿到"已配置"布尔值和掩码尾号，**永远拿不回明文**。
2. **存储**：Electron `safeStorage`（macOS 上走 Keychain 加密）加密后落 `userData/usage-credentials.json`。不进 repo、不进 `.ctx`、不进日志——沿用调研文档的安全清单（main 进程专用、endpoint allowlist、脱敏）。
3. **解析顺序**：用户配置的凭据 > 环境变量 > CLI 文件（现状）。Codex / Claude 现有路径不动。
4. **热更新**：`UsageService` 增加运行时更新凭据的能力（现在只在启动时构造一次），保存后立即触发一次该 provider 的刷新。
5. **UI**：UsagePanel 对可配置 provider（一期先 DeepSeek）在 `no-credentials` 状态给出 "Connect API key" 输入，替换掉现在那句死路提示。

### 二期：新增 Kimi provider（官方余额 API）

- `PROVIDERS` 加 `kimi`，非 experimental，与 DeepSeek 同级；复用一期的凭据配置通道。
- `normalizeKimiBalance()` + 脱敏 fixture 测试（现有 usage-service.test.ts 的模式）。
- 若用户实际要的是 k2p7 **订阅配额**而非平台余额，单列为 experimental provider，验证私有端点后再定。

### 三期：Grok 粘贴 token（脱离 CLI）

- 复用现有 `normalizeGrokUsage()`，只换凭据来源（用户粘贴 > `~/.grok/auth.json`）。
- 保持 experimental 标签，UI 明示"兼容性来源，可能随 provider 变更失效"（现有 `private-api` 提示文案已承载这个语义）。
- 若验证到 xAI 官方端点，优先官方、降级私有。

### 各期测试约定

沿用 usage-service.test.ts 的注入模式（`fetchImpl` / `homeDir` / `deepSeekApiKey` 都是构造参数）：凭据存取用临时目录 fixture，`safeStorage` 在测试中注入假实现，覆盖 配置→读取→清除→降级回 CLI 文件 的完整链路。

## 需要用户拍板的问题

1. **Kimi 要哪一个**：开放平台余额（官方、便宜、一期后马上能做）还是 k2p7 订阅配额（私有端点、experimental、需验证）？
2. **凭据存储形态**：接受 `safeStorage` 加密落盘（重启免输）吗？还是只要 session 内存态（关掉就没）？
3. **私有端点边界**：Grok / Kimi 订阅配额这类逆向接口，接受在 experimental 标签下接入吗？（调研文档的建议是可以，但必须显式 opt-in + 可降级为 schema-changed。）
4. **配置的 key 的用途边界**：本轮只服务 Usage 面板？还是将来也想喂给 runtime（dsh / opencode 的 provider key）？建议本轮只做 Usage，避免一次扩大认证面。

## 附录：Codex profile 支持矩阵（已实现，2026-09）

Usage 面板的 Codex 卡片按 `$CODEX_HOME` 里的 profile 配置分类，只展示**当前 ChatGPT 账号窗口**，不做 per-profile 额度拉取：

| 配置（config.toml / `<name>.config.toml`） | 分类 scope | 状态 | 文案 / 行为 |
| --- | --- | --- | --- |
| `config.toml` 不存在或 `model_provider` 为空 | chatgpt | ready | 走既有 app-server 路径（`account/rateLimits/read`），展示 ChatGPT 账号窗口 |
| 命名 profile 无 `model_provider` | chatgpt | ready | 提示“Shares the default ChatGPT account limits.”，**不二次拉取**、不额外起 app-server |
| 任何 profile 设了 `model_provider`（API/自定义） | api | unsupported | “No remaining-quota API for API-key models; per-profile limits are unavailable.” |
| `config.toml` 本身设了 `model_provider` | api（默认） | unsupported | 整卡不显示 ChatGPT 窗口（该默认 profile 的额度不是 ChatGPT 账号） |
| `config.toml` 存在但无法解析 | api（unknown，fail-closed） | unsupported | 卡片与 Default 均用 “Profile config could not be read…”；**不**声称 uses an API provider |
| 单个 named profile 配置无法解析 | api | unsupported | “Profile config could not be read…”（fail-closed，不冒充 ChatGPT 分享） |
| ChatGPT 账号拉取失败（无凭据/离线/schema） | chatgpt | 跟随父卡 | ChatGPT profile 降为父卡 status，文案 “ChatGPT account limits are currently unavailable.”；API profile 仍 unsupported |

实现要点（[usage-service.ts](../desktop/main/usage-service.ts)）：

- 新增 `UsageProfileSnapshot[]`（id / label / scope / status / message / providerName），挂在 Codex provider 快照上；`classifyCodexProfiles()` 只从 TOML 提取 `model_provider` 与 `model_providers.<id>.name`。
- **绝不读取 `api_key` / `env_key` / token**，也不把 `base_url` 等其余字段带进 IPC / 工具输出 / 日志；快照序列化后不含任何凭据。
- **不做新 HTTP、不起新进程**：不调 OpenAI org billing、不做 wham-per-profile、不接非官方 billing adapter；默认/ChatGPT 仍走既有 app-server，API profile 直接返回不可用。
- UI（UsagePanel）按「最小噪音」原则只渲染一条紧凑行：仅在存在命名的 API-key profile 时显示「`标签 · API key · limits unavailable`」；ChatGPT account（ready）由顶部窗口隐含、失败时由卡片状态承载，均不额外占行；`inspect_usage` 工具输出同样带 `profiles` 行。

边界与后续：如果未来 OpenAI 提供 per-profile 余额/额度的官方接口（非 org billing、非逆向），可把 api 分类从 unsupported 升级为真实读取，前提是仍遵守上面的密钥与端点约束。

## 参考资料

- [agent-runtime-usage-research.md](agent-runtime-usage-research.md) — 三类数据边界、安全清单、CodexBar/ManaBar 的 provider 策略模式。
- [Moonshot API 文档](https://platform.moonshot.cn/docs) — 余额端点归属，响应结构待真实 key 验证。
- 现状代码：[usage-service.ts](../desktop/main/usage-service.ts)、[UsagePanel.tsx](../desktop/renderer/src/components/UsagePanel.tsx)、[desktop/main/index.ts](../desktop/main/index.ts)。
