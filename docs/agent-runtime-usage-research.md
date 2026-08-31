# Agent Runtime 订阅用量监控调研

> 调研日期：2026-08-31
> 范围：codex-host、CodexBar、ManaBar、各 runtime 的公开文档，以及当前 ctx Desktop 代码。
> 本文是研究和接入建议，不改变当前 v0 的产品范围，也不把未验证的候选 Context 当作项目事实。

## 结论先行

这类托盘应用并没有接入一个“所有 agent runtime 共用的 usage 协议”。它们做的是一个本地聚合器：

1. 每个 provider 单独寻找数据源；
2. 按 provider 实现认证读取、请求、解析和降级；
3. 把不同含义的数字统一成带来源、时间和可信度的快照；
4. 在主进程后台刷新，最后投影到托盘、菜单或面板。

最重要的产品边界是：下面三类数据不能混成一个“总用量”。

| 数据 | 回答的问题 | 典型来源 | 是否等于账单 |
| --- | --- | --- | --- |
| 账户配额 / rate limit | 这个账户在当前窗口还剩多少？何时重置？ | runtime RPC、官方账户 API、网页或私有接口 | 通常是 provider 的账户级限制；不是本地消费记录 |
| 单次运行 usage | 这次 turn/session 消耗了多少 token、花费或上下文？ | runtime event、SDK response、CLI JSON | 取决于 runtime；有时是估算值 |
| 本地历史 / cost estimate | 这台机器上记录的历史调用大约值多少钱？ | 本地 JSONL、session 日志、模型价格表 | 不是 provider 发出的发票，也可能漏记或重复 |

因此，统一界面应该展示“账户配额”“运行记录”“本地估算”三个区块或三种明确标签，而不是把它们相加成一个百分比。

对 ctx 的建议是：本轮只落研究结论；如果后续验证需求成立，先做 Codex-only 的小范围 spike，使用官方 app-server 的账户方法，再决定是否加入第二个 provider。当前 v0 明确把 token、cost、quota analytics 排除在范围外，且现有 Desktop 没有 Tray；现在直接引入跨 provider 抽象会扩大产品和安全边界。

## 同类产品实际怎么做

### codex-host：重点是 native harness/session 投影，不是 usage 聚合

[codex-host](https://github.com/BytePioneer-AI/codex-host) 的核心目标是把 Pi、Claude 等 harness 放进 Codex Desktop，同时保留 Codex 的原生交互。README 描述的实现路径包括：

- 通过 Electron Inspector/CDP 增强官方 Codex Desktop，而不是重新实现一个聊天壳；
- 用 CLI shim 透明连接官方 codex app-server，转发 Codex 请求；
- 对不同 harness 使用各自的原生接口（例如 Pi RPC、Claude Agent SDK/CLI），再投影到统一的消息、工具、diff、审批和提问 UI；
- 为 delegation 建立独立 session、thread 和关系映射。

README 的能力表把“Usage Native”列为一个界面能力，但它描述的架构仍然是“每个 harness 各自接入自己的 native 数据”。这说明它适合参考 session/harness 适配，不适合直接作为跨厂商订阅配额采集器的设计依据。

### CodexBar：provider descriptor + 多级 fetch strategy

[CodexBar](https://github.com/steipete/CodexBar) 是比较完整的 macOS menu bar 聚合器。它把 provider 当成“usage/quota/status 的来源”，核心模式是：

~~~
provider descriptor
  -> ordered fetch strategies
  -> provider-specific parser
  -> UsageStore
  -> menu / icon / widget / CLI
~~~

[Provider authoring guide](https://github.com/steipete/CodexBar/blob/main/docs/provider.md) 把数据来源拆成 CLI、浏览器 cookie、OAuth API、本地探针、API token、WebView dashboard 等策略，并要求把 Keychain、cookie、PTY、HTTP allowlist、WebView、价格计算等能力作为宿主边界显式声明。UI 不应该知道 provider 的认证和解析细节。

它的策略通常按可靠性和可用性排序。例如 Codex 文档描述的路径是 OAuth API、CLI RPC、网页 dashboard、PTY parser 和本地 session scanner；provider 文档还记录了 Claude、Cursor、Grok 等各自不同的路径。也就是说，“统一”发生在 adapter 的输出模型，不发生在底层数据源。

[Refresh loop](https://github.com/steipete/CodexBar/blob/main/docs/refresh-loop.md) 展示了另一条可复用的原则：

- 后台刷新，不阻塞 UI；
- 手动 Refresh 与定时刷新共用同一个刷新管线；
- 对 refresh 做合并，避免重复请求；
- 成功、错误、stale 在图标和菜单上可区分；
- 可按活动程度采用 1–30 分钟的自适应间隔；
- 凭据和 provider 身份不写入普通日志。

CodexBar 还把“Usage & Spend”定义成机器本地的 estimated-cost history，并明确它不是 billing receipt，也不应和 quota card 混为一谈。这正好验证了上面的三类数据拆分。

### ManaBar：只读凭据 + provider endpoint + 结构变更保护

[ManaBar](https://github.com/elvishasleft/manabar) 是 Windows/macOS tray 应用，当前聚合 Claude、Codex、Grok、DeepSeek。它的 README 直接公开了典型数据流：

| Provider | 只读凭据 | 配额来源 | 本地历史 |
| --- | --- | --- | --- |
| Claude Code | ~/.claude/.credentials.json 或 macOS Keychain | api.anthropic.com/api/oauth/usage | ~/.claude/projects/**/*.jsonl |
| Codex CLI | ~/.codex/auth.json 或 $CODEX_HOME/auth.json | chatgpt.com/backend-api/wham/usage | ~/.codex/sessions/**/*.jsonl |
| Grok CLI | ~/.grok/auth.json | cli-chat-proxy.grok.com/v1/billing | ~/.grok/sessions/**/signals.json |
| DeepSeek | API key | api.deepseek.com/user/balance | 主要是余额，不是本地订阅历史 |

这里有两个需要特别吸收的实现细节：

- Claude、Codex、Grok 的配额 endpoint 在该项目文档中被标为从 CLI 网络流量逆向得到的非官方接口；DeepSeek 的余额接口才是官方接口。私有 endpoint 可以作为实验性 provider，但不能当成稳定平台能力。
- 2xx 但结构不认识时，不要显示一个可能错误的数字，而应进入 SchemaChanged / 灰色状态；NoCredentials、TokenExpired、网络错误也要分别表达。一个 provider 失败不应让其他 provider 一起变灰。

ManaBar 的 cost 也是“本地 CLI 日志 × 静态模型价格”的 estimate，不是发票；Grok 的额度结构还经历过字段变化。这个例子说明 schema drift、状态来源和可信度必须成为数据模型的一部分。

## 各 runtime 的数据源判断

### Codex：当前最适合做第一个 spike

当前 Codex app-server 协议文档已经提供账户方法：

- account/rateLimits/read：读取 ChatGPT rate-limit 窗口、已用百分比、窗口时长、重置时间，以及可选的月度 credits/reset 信息；
- account/usage/read：读取账户 token activity 的日汇总；带 threadId 时可以返回该 thread 的 estimated credits，可能还包含 estimated cost；
- account/rateLimits/updated：rate limit 发生变化时的稀疏通知，客户端可以合并或重新读取快照；
- experimental API 需要在 initialize 时声明 capabilities.experimentalApi: true。

这比直接请求社区项目使用的 wham/usage 更适合 ctx：它和现有的 Codex app-server 生命周期一致，且是当前公开协议中的账户能力。不过仍需验证不同登录方式、Codex 版本和 API-key 模式下的返回值；API key 认证并不等价于 ChatGPT 订阅配额。

Codex 本地 session JSONL 仍可用于历史统计，但只能表示本机可见的运行记录。它不应替代账户 rate limit，也不应在没有去重、累计值校验和 schema 版本保护的情况下直接求和。

### Claude：运行成本易取，订阅配额不是同一回事

Anthropic 的 [Claude Code CLI usage 文档](https://docs.anthropic.com/en/docs/claude-code/cli-usage)公开了 claude -p --output-format json / stream-json，返回结果可以包含 total_cost_usd、turn 数和 session 信息。这适合记录一次运行的 provider-reported cost。

但这不等于 Claude 订阅剩余配额。公开 CLI 文档没有给出一个可依赖的订阅 quota API；托盘类项目通常会再尝试 OAuth 私有接口、浏览器 session 或 CLI 状态。若 ctx 将来支持 Claude，应先确定目标是“单次运行 cost”还是“账户订阅窗口”，两者应由不同的 adapter 和不同的 UI 字段承载。

### Grok：可观察到实现路径，但稳定性和授权风险最高

CodexBar 的 provider 策略表和 ManaBar 的实现都显示过类似路径：Grok CLI 的 stdio JSON-RPC / billing 能力，或者 cli-chat-proxy.grok.com/v1/billing，再以 ~/.grok/auth.json 作为只读凭据来源；本地 signals.json 可提供 context token 和模型等运行信号。

这些 endpoint 在已查阅的托盘项目中被当作逆向兼容层，而不是公开稳定 API。它们可能改域名、字段、登录流程或访问权限。因此 Grok 适合在 Codex 验证后作为 opt-in experimental provider，不适合第一版把整个 ctx 的 usage 模型建立在它上面。

### OpenCode：要区分 OpenCode 服务限制和账户 provider 配额

[OpenCode Go 文档](https://dev.opencode.ai/docs/go/)公开了 Go 订阅的价值型限制，例如 5 小时、周、月额度；这属于 OpenCode/账户服务的限制，不是 ctx 当前 OpenCodeService 自动拥有的通用 quota API。

OpenCode SDK 可以读取 session messages/parts，因而可以在 schema 稳定后提取单次运行 token 或 provider 返回的 usage。但账户级余额/额度仍取决于具体 provider 和认证方式。当前 ctx 的 OpenCode client port 只有健康检查、订阅、session、model、prompt 和交互回复等执行能力，没有 usage/quota 能力。

### Pi、Dsh 及其他 runtime：没有可继承的通用配额

Pi、DeepSeek Harness（Dsh）等 runtime 可能输出自己的 token 或状态事件，但真正的订阅限制通常由模型 provider、API key、组织账户或独立服务拥有。不能因为它们都被 RuntimeRegistry 启动，就假定可以用同一套账户查询。

## 对 ctx 当前代码的对照

当前代码边界与本调研结论是匹配的：

- [desktop/main/agent-runtime.ts](../desktop/main/agent-runtime.ts) 的 AgentRuntimeService 面向执行：session、prompt、工具/权限/问题交互、resume、abort 和事件流；事件没有统一 usage 字段。
- [desktop/main/runtime-registry.ts](../desktop/main/runtime-registry.ts) 负责 runtime 检查和执行 service 创建；它不是 provider 账户目录。
- [desktop/main/codex-cli-service.ts](../desktop/main/codex-cli-service.ts) 已经运行 codex app-server --listen stdio://，并在 initialize 中声明 experimentalApi: true，但目前没有调用 account/rateLimits/read、account/usage/read，也没有处理 rate-limit 更新通知。
- [desktop/shared/ipc.ts](../desktop/shared/ipc.ts) 目前只有 runtime inspection、model 列表和执行相关 DTO，没有 usage/quota IPC。
- [desktop/main/index.ts](../desktop/main/index.ts) 没有托盘生命周期；renderer 也没有 usage 状态。
- [docs/mvp-product-plan.md](mvp-product-plan.md) 将 token、cost、quota analytics 列为明确 out of scope。
- [docs/desktop-v0-implementation.md](desktop-v0-implementation.md) 也要求 OpenCode first、暂不做第二 runtime，并建议第二个 runtime 真正接入后再提取跨 runtime 接口。

所以当前不应该把 quota 字段塞进 AgentRuntimeEvent，也不应该因为发现了几个 provider 就马上把 RuntimeId 改造成一个泛化的计费系统。账户 usage 的生命周期是“后台、账户级、provider-specific”；agent event 的生命周期是“运行中、session/turn 级、执行相关”。

## 建议的 ctx 接入形态

### 未来的分层

~~~
provider account / runtime session / local files
                    |
                    v
          provider-specific usage adapter
                    |
                    v
  normalized snapshot + source + freshness + confidence
                    |
                    v
       main-process UsageStore / refresh loop
                    |
                    v
             typed IPC to renderer
                    |
                    v
             panel first, tray later
~~~

建议新能力位于 Desktop main，不进入 deterministic core：

- AgentRuntimeService 继续负责执行；
- 未来增加独立的 RuntimeUsageService 或 usage/ 模块；
- adapter 负责凭据定位、请求、解析、错误分类和 provider-specific fallback；
- UsageStore 只保存标准化快照和缓存，不保存 token；
- renderer 只收到脱敏后的 DTO；
- 后续有真实的第二个 provider 后，再提取最小公共接口，保持与现有 OpenCode-first 约束一致。

### 建议的最小快照语义

这是一份设计方向，不是本轮要直接加入的 TypeScript 类型：

~~~
type UsageSnapshot = {
  runtimeId: RuntimeId;
  accountScope?: "chatgpt" | "api" | "provider" | "local";
  windows: Array<{
    label: string;
    usedPercent?: number;
    remainingPercent?: number;
    resetsAt?: string;
    windowDurationMinutes?: number;
  }>;
  localEstimate?: {
    period: string;
    amount?: number;
    currency?: string;
    basis: "runtime-reported" | "log-and-price-table";
  };
  source: "app-server" | "official-api" | "cli" | "local-log" | "web" | "private-api";
  confidence: "reported" | "derived" | "estimated";
  fetchedAt?: string;
  staleAfter?: string;
  status:
    | "ready"
    | "no-credentials"
    | "auth-expired"
    | "network-error"
    | "schema-changed"
    | "unsupported";
};
~~~

要点：

- 同一 provider 的多个窗口要原样保留；“当前最紧的窗口”可以作为 UI 高亮，但不能用窗口平均值代替。
- 缺失值和零值不同；没有读取到数据不能显示成 0%。
- source、confidence、fetchedAt 和 staleAfter 要和数值一起进入 UI。
- “总用量”最多只能表示本地历史的汇总，不能把 Codex、Grok、Claude 的订阅百分比相加。
- 帐户级配额和机器级日志要展示不同的 scope，避免用户以为换一台机器后本地历史仍然完整。

### 第一阶段：Codex-only spike

如果用户确认要把功能推进到实现，建议先只做一个不改变主 UI 的验证切片：

1. 在 Codex adapter 中调用 account/rateLimits/read；
2. 在需要时调用 account/usage/read，验证账户日汇总和 thread 估算的实际返回；
3. 处理 account/rateLimits/updated，或者先用手动 Refresh；
4. 用脱敏 fixture 覆盖正常、无 ChatGPT 账户、过期认证、网络失败和 schema 改变；
5. 增加一个调试用 snapshot 入口，先验证数据语义，再决定侧边栏或托盘 UI。

实现上可选择在现有 Codex app-server 连接中增加查询方法，或建立一个短生命周期的独立 usage 连接。前者复用认证和协议通道；后者可以让无活动任务时的后台刷新不依赖某一个执行 session。无论选哪种，都不应让每次 prompt 都额外触发一次账户请求。

### 第二阶段：运行历史和 estimate

只有当账户配额读取稳定后，再添加本机历史：

- Codex：扫描允许的 $CODEX_HOME session 文件，只提取 token/时间/模型等元数据，不把 prompt transcript 送进 UI；
- OpenCode：先检查当前 @opencode-ai/sdk/v2 生成类型中 message/part 的 usage 字段，再只保留稳定字段；
- 所有价格换算标为 estimated，价格表版本和缺失模型要可见；
- 做累计值去重和异常保护，不能把日志中重复的 token snapshot 直接相加。

### 第三阶段：第二个 provider 和托盘

第二个 provider 应根据实际用户需求选择 Grok 或 Claude，并在接入前单独确认：

- endpoint 是否官方、是否允许自动化读取；
- 认证是否只能靠 private cookie/token；
- 数据是账户共享配额还是单 API key；
- 失效时能否明确变成 unsupported/schema-changed；
- 是否需要用户显式开启、重新登录或打开 provider dashboard。

等至少两个 provider 的数据源和错误模型验证过，再决定是否增加系统 Tray。当前 ctx 更适合先在已有 Desktop panel 中展示 usage 状态；托盘会带来额外的后台生命周期、开机启动、通知、权限和凭据暴露面。

## 安全和可靠性要求

1. 只读读取凭据；不刷新、不写回 auth.json、Keychain 或浏览器 cookie。认证续期由 provider CLI/runtime 自己负责。
2. 凭据只在 main process 使用；renderer 不接触 token、cookie、原始响应或完整本地 transcript。
3. HTTP 目标做 provider allowlist；本地扫描只允许明确的配置路径，不做任意 home 目录递归。
4. 日志只记录 provider、状态和耗时，必须脱敏 account/token/header。
5. stale 不是 ready；缓存可以用于避免空白，但必须显示最后成功时间。
6. 把 NoCredentials、AuthExpired、NetworkError、SchemaChanged、Unsupported 分开，避免用户把“没登录”误认为“已用完”。
7. 私有接口和网页抓取默认关闭或显式 opt-in，并在 UI 上说明可能受 provider 变更影响。
8. 不把 usage 结果写入 repo 的 .ctx 知识状态；它是本机账户/运行状态，应放在应用自己的 userData/cache 中。
9. 不让 usage 采集引入 LLM 调用；deterministic core 的边界继续保持不变。

## 暂不解决的问题

- ChatGPT/Codex 不同登录模式是否都暴露相同的 app-server 账户字段；
- Codex app-server 方法在不同版本中的 experimental 字段兼容性；
- OpenCode Go、BYOK provider、API key 与本地 session usage 如何对应到同一账户；
- Claude/Grok 私有 endpoint 的长期稳定性、服务条款和重新认证流程；
- 多账户、多 profile、团队/组织配额的展示；
- Tray 的后台刷新、通知和系统启动体验。

这些问题都需要真实凭据或后续用户选择才能验证，不应在本轮以假设代替实现。

## 参考资料

- [BytePioneer-AI/codex-host](https://github.com/BytePioneer-AI/codex-host) — Codex Desktop enhancement、harness adapter 和 native session 投影。
- [CodexBar provider authoring guide](https://github.com/steipete/CodexBar/blob/main/docs/provider.md) — provider descriptor、数据源策略和宿主能力边界。
- [CodexBar architecture](https://github.com/steipete/CodexBar/blob/main/docs/architecture.md) — provider fetch、UsageStore 和 UI 投影。
- [CodexBar refresh loop](https://github.com/steipete/CodexBar/blob/main/docs/refresh-loop.md) — 刷新节奏、stale/error 状态和合并刷新。
- [CodexBar providers](https://github.com/steipete/CodexBar/blob/main/docs/providers.md) — 各 provider 的策略矩阵及 local estimated spend 边界。
- [ManaBar](https://github.com/elvishasleft/manabar) — Claude、Codex、Grok、DeepSeek tray 聚合实现和 schema-change 处理。
- [OpenAI Codex app-server README](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) — account/rateLimits/read、account/usage/read 和 rate-limit notifications。
- [OpenAI Codex usage limits](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) — ChatGPT 计划的共享 allowance、credits 和估算说明。
- [Anthropic Claude Code CLI usage](https://docs.anthropic.com/en/docs/claude-code/cli-usage) — CLI JSON/stream JSON 运行结果及 total_cost_usd。
- [OpenCode Go](https://dev.opencode.ai/docs/go/) — OpenCode Go 的价值型窗口限制。
