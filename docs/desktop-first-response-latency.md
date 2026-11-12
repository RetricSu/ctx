# Desktop 首条回复延迟排查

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
