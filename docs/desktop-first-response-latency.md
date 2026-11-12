# Desktop 首条回复延迟排查

后续完整本地发送与浏览器首文本测量见 [聊天本地延迟记录](chat-local-latency.md)。

日期：2026-11-12。本次结论来自当前源码和本地 CLI 探针，不是生产端到端录制，也不是 accepted Context。

## 找到并减少的等待

`TaskRunService.startTaskRun` 在选定运行时之前调用 `RuntimeRegistry.inspectAll`。
Manager desk、side chat、成员启动和部分恢复流程也使用这个入口。
旧实现每次都会启动全部五种 CLI 的 `--version`，等待其中最慢的一个；
即使只使用 Codex，也会等待 Pi、Oh My Pi、OpenCode 和 DSH。
界面启动时已经检查过一遍，随后发送首条消息仍会重复检查。

按用户确认的乐观策略，主进程就绪时后台检查一次，不阻塞窗口初始化。
这一次检查的 Promise 和结果保留整个 App 会话；所有后续读取和会话启动复用同一个结果。
移除了 30 秒新鲜期、过期后台刷新、强制刷新参数和检查重试逻辑。
返回值深复制，防止调用方修改共享 inventory。

RuntimeRegistry 把已缓存的安装结果传给选中 CLI 的 `service.start`，
因此实际启动前也不再重复执行 `--version`。独立使用 service、未提供缓存时仍执行原检查。
真实进程启动、协议握手、任务 worktree、权限配置和 profile 读取照常执行。
没有改动 Context 校验、交付接受或 prompt。
若用户在首次预检尚未完成时立即发送，仍会共享并等待这一次冷检查。

接受的取舍：App 运行期间安装、升级或删除 CLI，不主动更新版本和可用性快照；
版本对应的兼容性/能力判断也沿用启动结果。重新打开 App 后才重新检查。
若缓存中的 CLI 路径已失效，实际启动会报告错误，而不是触发重检。
五种运行时的失效路径测试均确认 `start` 拒绝：四种报告 `ENOENT`，OpenCode 报告服务未就绪即退出；
TaskRunService 的启动失败测试确认对话收到并持久化 error 事件、run 标记 failed、
runtime 释放且不会继续发送 prompt。没有为此新增恢复或重试分支。

预建 session 未纳入本次范围：它绑定任务 worktree、权限和工具，不能当作全应用共享的预加载。

## 本地测量

Node v24.8.0、macOS arm64，当前机器五种 CLI 均已安装。
没有请求模型，没有启动 Electron，没有读取个人任务数据库。
命令：`node --import tsx scripts/runtime-inspection-bench.ts`。
下表保留首次优化时的测量；当前脚本用独立 Registry 模拟每次 App 打开，再读取同一会话缓存。

| 轮次 | 重新检查五种 CLI | 紧接着模拟发送时读取缓存 |
| --- | ---: | ---: |
| 0 | 1833.40 ms | 0.04 ms |
| 1 | 479.25 ms | 0.04 ms |
| 2 | 447.14 ms | 0.03 ms |

另一轮逐 CLI 探针中，首次总等待约 1424 ms，再次约 369 ms。
首次检查包含登录 shell 环境加载和进程冷启动；不同机器、shell 配置和 CLI 版本会改变结果。
这些数字只对应 inventory 阶段，不能据此声称首 token 提速了相同数量，或认定这是主要瓶颈。

## 尚未测定的成本

源码中的新任务路径仍依次包含 worktree rebase、运行时 inventory、Agent 准备、
worktree fingerprint、run/状态持久化、briefing、工具服务与适配文件、
CLI 启动、session 创建及 prompt 发送，然后才是运行时和模型返回事件。
工具适配器目前还会生成各运行时的文件；这里只确认存在准备工作，没有证明它耗时显著。
已有 live session 的普通 followup 直接复用 session，不能把新任务的全部准备成本归到每一轮回复。

若仍有数秒以上的明显延迟，下一步应对真实发送链路记录四个边界：
人类提交、调用 `service.prompt`、运行时收到首个 text/tool 事件、renderer 展示首个事件。
再细分 CLI 启动/session、worktree、状态 I/O 和工具初始化。
prompt 之后仍可能包含运行时准备、网络、供应商排队与模型处理，不能全部记为模型计算。
本次没有真实供应商 TTFT 或 renderer 展示延迟数据，未量化这些部分，也未做提前启动或进程池改造。

## Manager 专项源码复查

本节对应“Manager 为什么响应慢”的排查，基线为 `13e9135`。
这里只确认等待的结构，没有真实发送计时，也没有 Grok 的实现或对照实验；
不能据此认定某一段是主要瓶颈，或声称与 Grok 的差距来自模型本身。

### 文字消息

- 新对话：`sendManagerDesk` → inventory → `prepareDeskRun` → 创建 run →
  `executeDeskRun` → 工具 session → runtime 启动 → 创建模型 session → `service.prompt`。
  Manager 使用仓库根目录，不创建施工 worktree，也不走施工任务的 briefing 路径。
- 已有 live session：`sendDeskFollowup` → 排队及持久化 → `dispatchNextFollowup` →
  同一 session 的 `service.prompt`。前一轮未 idle 时会等待；不会每条消息重启 CLI。
  切换会话、runtime 或恢复已释放的 session 是另一条路径，不能当作普通续聊。
- 模型选择来自显式 runtime override、Manager 默认值或应用 fallback；
  没有从源码证明用户当前使用哪个模型或推理强度。
  以 Codex 适配器为例，所选 `reasoningEffort` 会传给 `turn/start`；
  未指定时不能假定运行时默认低推理。
- Codex 的 `item/agentMessage/delta` 会立即发出 text 事件；
  `RuntimeEventQueue` 只合并已经积压的文本，没有 debounce 定时器。
  `handleServiceEvent` / `recordAndEmit` 等待事件存储追加后才广播；
  renderer 的 `onTaskEvent` 随事件更新 timeline，没有主动等待整段回答结束。
  这不等于已证明磁盘排队或渲染耗时可忽略。
- Manager prompt 允许按需查项目和调用管理工具，没有强制每轮先扫任务板。
  工具轮次是否导致本次慢，需要实际事件证据，不能仅看工具列表推断。

### 如果指的是电话语音

`PhoneBridgeService` 当前不是直接音频进、音频出的链路，而是：
结束说话 → 流式 ASR 收尾 → 离线精修 → Manager 文字响应 → 文本分段 → TTS → 手机播放。

`phone-bridge-service.ts` 明确调用 `endStream({ refine: true })`；
`speech-worker.ts` 在流式结果之后尝试对整段录音做 SenseVoice 离线识别，完成或回退后才提交给 Manager。
这是一段确定存在的串行工作，但没有测定其耗时。
首个 TTS 片段通常等待至少 10 个字符后的标点，或达到 32 字符的切分窗口；
不足的尾段在 idle 时发送。语音合成分段串行执行，PCM 就绪后流式发送。
另外，在 `sendManagerDesk` 返回 run id 之前，电话端暂存 Manager 事件；
此处边界应单独测量，不能把所有首音等待都算作模型 TTFT。

### 下一次测量应如何判因

分别录制新对话、空闲续聊、忙碌排队三种文字情况，并保留 runtime、model、
reasoning effort、首次工具事件和首次文本事件；首工具不等于首条人类可读回答。
用单调时钟记录提交、实际 prompt 调用、runtime 首文本、持久化完成和 renderer 首次展示。
电话再加说话结束、ASR 收尾完成、精修完成、首段 TTS 提交、首 PCM 和客户端开始播放。
应比较同一模型和配置下的多轮分布，不能把一次冷启动与一次热会话直接对比。

若主要成本在精修，可评估现有 `refine: false` 路径，但先比较转写质量，
尤其是项目名和任务名；若在 prompt 后，则再拆运行时、网络、供应商和工具轮次。
本次只补充诊断记录，未改变模型、精修策略、权限或 Context 流程。

## 先前启动优化的检查记录

- `zsh scripts/accept-check-fast.sh`：core 22/22、desktop typecheck、桌面快测 919/919 通过。
- `pnpm run build:desktop`：通过。
- `node --import tsx --test desktop/main/runtime-registry.test.ts`：5/5 通过。
- 单独筛选 `TaskRunService surfaces CLI startup failure`：1/1 通过。
- `git diff --check`：通过。

曾启动未筛选的 run-service 补充套件，随后主动中断以收敛到相关启动用例；
该次中断不计为完整套件通过。未执行 `test:desktop:full`，发布前仍需补跑。

## 聊天准备开销优化与测量

基线：`5c2ca7c`，2026-11-12，Node v24.8.0 / macOS arm64。
本节是本地性能实验记录，不是 accepted Context，也不是供应商首 token 测量。

### 改动

- 普通任务、Manager、direct 和 pair 的工具 session 都传入当前 runtime，
  只生成它需要的适配文件。Side chat 原本不挂载 ctx 工具，无需改变。
  OpenCode 的独立工具文件并行写入；Codex 的自动批准与询问批准 MCP 分组保持原有策略。
  未指定 runtime 的独立调用仍可生成完整适配包。
- Pi/OMP 只在模型或推理配置需要改变时发送设置请求。
  仅缓存成功确认的设置；切换模型时重新设置推理强度，恢复 session、重新启动进程时清空缓存。
  设置失败不缓存，下次发送仍重试设置，且失败时不继续发送 prompt。
- 没有引入进程池或延长会话生命周期，没有改变模型、推理强度和事件先持久化后广播的顺序。
  会话命名仍保持原有顺序；本次未引入后台命名与切换 session 的并发行为。

### 方法与原始数据

脚本：[chat-startup-bench.ts](../scripts/chat-startup-bench.ts)。运行：

```sh
node --import tsx scripts/chat-startup-bench.ts > /tmp/chat-startup.jsonl
```

两份记录使用同一脚本；before 在当前 worktree 中临时恢复上述基线的
`agent-tools.ts`、`agent-tool-adapters.ts`、`pi-cli-service.ts` 后运行，
在 `finally` 中恢复改动，再运行 after。未切换 checkout。
记录中的 revision 都是测量时 HEAD；区别由各文件的 SHA-256 标识。

- [优化前完整样本](benchmarks/chat-startup-before.jsonl)
- [优化后完整样本](benchmarks/chat-startup-after.jsonl)

每项丢弃一次预热，保留 30 次样本；不同 runtime 交错执行。
工具夹具使用 1 个或 37 个合成工具，包含两种批准策略，模拟不同工具规模；
不是实际项目的完整工具定义。计时覆盖工具服务监听和适配文件生成，
不计文件统计、工具调用断言和清理时间，也不含真实 CLI 加载这些文件的时间。
没有启动 Electron、请求模型或读取个人任务数据库。

### 结果

37 工具 session 初始化，单位毫秒；文件数为每次生成的普通文件数量：

| Runtime | 文件数：前 → 后 | 中位数：前 → 后 | p95：前 → 后 |
| --- | ---: | ---: | ---: |
| Codex | 42 → 2 | 4.938 → 0.638 | 6.355 → 0.749 |
| Pi | 42 → 1 | 5.025 → 0.428 | 6.696 → 0.695 |
| OMP | 42 → 1 | 4.851 → 0.476 | 5.524 → 0.654 |
| OpenCode | 42 → 37 | 5.242 → 2.230 | 6.533 → 2.631 |
| DSH | 42 → 2 | 5.029 → 0.514 | 6.178 → 2.418 |

单工具 session 的中位数从约 0.93–1.02 ms 降到 0.42–0.53 ms。
初始化节省的是每次创建工具 session 的开销，不能乘到每一轮已复用 session 的续聊上。

Pi/OMP 使用本地假 RPC 子进程立即回复固定文本，测量适配层的往返开销，
不是运行真实 Pi/OMP 或测量模型速度。31 次发送（1 次预热 + 30 次样本）加启动：

| Runtime | set_model 次数 | set_thinking_level 次数 | 回合中位数（ms） |
| --- | ---: | ---: | ---: |
| Pi | 32 → 1 | 32 → 1 | 0.225 → 0.089 |
| OMP | 32 → 1 | 32 → 1 | 0.238 → 0.100 |

两边 prompt 数都为 31。配置未变的续聊从“两个配置请求 + prompt”降为只有 prompt；
真实运行时处理配置可能有额外成本，本实验没有量化它。

**结论：这一批省掉了可避免的本地毫秒级成本，尚不能解释或解决数秒的体感等待。**
没有真实供应商、CLI 冷启动或 renderer 首次展示数据，不能声称端到端响应获得同等比例提升。
下一步应测真实 CLI 的启动 / session 准备和 prompt 到首文本的边界，再决定是否需要保活、
进程复用或调整聊天与施工任务的准备流程。

### 本批检查

- `zsh scripts/accept-check-fast.sh`：core 22/22、desktop typecheck、快测 928/928 通过。
- 工具及五种运行时相关测试：171/171 通过，含 runtime 选择、批准边界、设置失败重试及模型 / session 切换。
- 普通任务、side chat、direct 和 Manager 启动集成用例：4/4 通过。
- `pnpm run build:desktop`：通过。
- 基准脚本单独执行 TypeScript 严格检查：通过。
- `node dist/cli.js check --ci`：8 条 claim，无错误、警告或未解决影响；仅检查，未修改 Context。
- 未运行完整桌面套件，发布前仍需补跑。
