# Desktop 性能机会与可派发任务

当前版本的复查、剩余优化优先级及重新测量的数据见 [2026-11-12 性能复查](desktop-performance-audit-2026-11-12.md)。下文保留历史实施记录，其中的待办和源码位置不代表当前状态。

审查日期：2026-09-26。源码基线：`cf1d54d`。这是性能审查与待办建议，不是已验证的生产故障，也不是 accepted Context；未执行 Context 变更或交付接受。

范围：Desktop 启动、IPC、Agent 事件持久化、状态存储、工作区刷新、聊天历史及 Markdown、文件树/预览、Context 检查；另抽查 usage、语音 worker、terminal。没有运行真实 Electron 性能录制、外部模型请求或读取个人任务库，不能据此宣称全应用没有其他瓶颈。

## 第一轮实施（2026-09-26）

按用户后续指令，本任务实现了以下范围；下文原审查保留为基线和剩余待办，不代表所有 PERF 项目已经关闭。

| 范围 | 本轮实现 | 合成验证 |
| --- | --- | --- |
| PERF-02 历史合并 | record/followup/tool identity 索引；批量追加后排序；复用单事件合并规则；旧工具无 callId、乐观消息匹配、排序锚点变化保留兼容路径 | 原相同 10k 状态事件探针中位 876 ms → 2 ms |
| PERF-01 文本突发 | 每个 run 独立 RuntimeEventQueue，合并已在等待的同 session 相邻文本，合并块最大 16,384 字符；无 debounce timer；control event 保留顺序边界 | 同 tick 512 × 64-byte 分片：store append 512 → 2，累计返回正文 8,404,992 → 49,152 bytes |
| PERF-04 状态查询 | readSection 返回单个 section 的深复制，不创建可提交 baseline；项目、任务、Agent、Squad、偏好五个列表查询改用窄读 | 10k 合成任务、五次查询：整库 read 中位 375/333 ms → section read 33/27 ms（两轮运行） |
| PERF-05 检查去重 | Context snapshot 的状态与图共享这一次 inspectProject 结果 | 回归测试确认 claims 目录只扫描一次，未验证/损坏等状态仍由原 core 推导 |

计时环境仍为 Node v24.8.0 / macOS arm64，取三次样本中位数；状态查询先暖机一次，只测数据查询/复制，不含 UI 和 IPC。毫秒数字做了整数舍入，0 ms 不表示零成本。突发文本的 2 次写入只适用于这个合成 burst；缓慢独立到达的分片仍会逐次持久化。未改事件 JSONL 格式、持久化后发布的顺序、全局 sequence 或 human acceptance。

**可观察行为变化（需人工确认）**：PERF-01 的队列只合并“尚未开始处理”的文本，因此同 tick 的多个 delta 现在只发布一次累计文本，而不是每个 delta 各发布一次。发布内容仍是存储层合并后的累计正文，渲染侧取值不变（更长的正文覆盖更短的），但 `text` 事件条数会减少。既有测试 `TaskRunService does not let idle overtake in-flight streamed text` 原本依赖“每个 delta 各发布一次”的形状，已改为先等首个 delta 落定、再压入后续 delta 与 idle，从而继续验证真正的不变量：idle 必须排在该文本 append 之后；合并行为本身由新增的 burst 测试覆盖。

保留的后续工作：低速流的全文存储/IPC 放大、状态写路径、Context worker 隔离、大文件 diff 计算隔离与真实 UI profiling。旧工具无 callId/排序锚点变化的兼容路径仍可能反复排序。没有把这轮算法微基准当成整应用帧率或输入延迟收益。

已在 ctx Desktop 创建并确认由 **Forge**（`agent_10d17b1d05`）拥有的三个 queued TODO，未启动：

- `task_97415bf5d6`：复用已完成 Markdown 消息的渲染（PERF-06 小范围子任务）。
- `task_7757c62142`：并发读取文件树和摘要中的独立 Git 信息（PERF-08 小范围子任务）。
- `task_3bca630163`：避免 pair 更新触发无关工作区全量刷新（PERF-03 小范围子任务）。

三个待办均带有范围、禁区和验收条件；复杂剩余项没有伪装成“简单任务”自动派发。

验证结果（同一 worktree，Node v24.8.0 / macOS arm64）：`zsh scripts/accept-check-fast.sh` 的构建、core 19/19、desktop typecheck 均通过，桌面快测 813 项中 807 通过、6 项失败；`pnpm run test:desktop:full` 1025 项中 1019 通过、6 项失败。两处 6 项失败是同一批 `desktop/main/terminal-service.test.ts` 用例，原因均为 `posix_spawnp failed`（沙箱不允许 node-pty 创建 PTY，见 `AGENTS.md` 第 2 条），与本次改动文件无关；本轮改动不涉及 terminal-service。基准脚本复跑数值与上表一致。新增回归覆盖随机乱序/重复事件与原单事件 reducer 的等价性、工具和问答边界、异步处理期间的新文本、不同 run 隔离、状态只读副本与并发 commit、Context 单次扫描。未在这些条件下验证真实 UI 帧率或输入延迟，也未启动 Electron 做 profiling；PTY 用例需要在放开沙箱的终端里复跑才能得到全绿结果。

## 第二轮实施（2026-09-26）

继续处理第一轮保留项中的两条请求调度问题。两条都只改变“何时发起请求”，不改变持久化格式、事件语义或 Context 校验。

| 范围 | 实现 | 验证 |
| --- | --- | --- |
| PERF-02 hydration 去重 | 新增 `desktop/renderer/src/run-hydration.ts`：按当前选择记录已恢复的 run，依赖 `[selectedTask?.id, selectedRunIds]` 的 effect 只拉取尚未恢复的 run。main lane 的 item 不随切换任务被清空，因此跨任务保留；side/member/direct/pair 的 timeline 在选择变化时被清空，对应 run 会重新拉取。抓取失败会 forget 这些 run，使下一次工作区更新重试 | `run-hydration.test.ts` 3 项；`App.static.test.ts` 静态断言只按 pending 子集发请求 |
| PERF-03 渲染侧刷新合并 | 新增 `desktop/shared/single-flight.ts`：一次在途 + 最多一次排队；在途期间到达的调用等待“在其自身调用之后开始”的那一轮，因此不会拿到比自身调用更旧的数据；被后续轮次取代的失败不再上报。`refreshWorkspace` 经该 gate 调度，`workspaceRequestRef` 的作废语义保留 | `single-flight.test.ts` 6 项 |
| PERF-03 主进程 badge 合并 | `updateTrayBadge` 拆为 `runTrayBadgeUpdate` + single-flight gate：status/workflow 事件突发不再每个事件读一次任务列表 | `index.static.test.ts` 断言该 gate 存在 |

两轮合计新增 11 项测试（桌面快测 813 → 824）。本轮未做端到端请求计数：`App.tsx` 的接线只有 typecheck 与静态断言，仓库没有 DOM/React 渲染测试，所以“突发折叠为有界轮数”是在模块层证明的，PERF-03 原定的“人为发 100 个事件统计刷新轮数”仍需真实 Electron 或注入式计数才能完成。桌面 desk 分支的 hydration（`deskRunIds` 变化时重拉全部 desk runs）本轮未动。Forge 的 `task_3bca630163`（pair 事件跳过刷新）仍未实现，本轮刻意不改 `App.tsx:2777` 的跳过条件以避免与该待办冲突；两处代码位于不同函数，合并无冲突。

## 第三轮实施（2026-09-26）：先量后改，判定不做 worker

**先纠正了一个测量陷阱**：未验证的 claim 在 `projectImpacts` 的影响计算里直接落到 `unverified` 并 `continue`，根本不会重新哈希锚点（`src/core.ts:509-521`）。第一版探针用的是未验证 fixture，于是整条热点路径没被走到，读出 11 ms 的假结果。探针改为先 `verifyClaims` 写入验证锁后再测量——这也是真实仓库的常态。

修正后的实测（`pnpm exec tsx scripts/context-check-bench.ts`，Node v24.8.0 / macOS arm64，单次同步调用的阻塞时间）：

| 场景 | inspectProject | projectContextSnapshot |
| --- | --- | --- |
| 50 claims，锚点都是小文件 | 3 ms | 5–6 ms |
| 1 claim，16 MB 文件的第 1–5 行 | **175 ms** | **172 ms** |
| 1 claim，整文件锚点指向 16 MB 文件 | 30 ms | 32 ms |
| 200 claims，16 MB 文件的行锚点 | 165 ms | **217 ms** |
| 200 claims，16 MB 文件的整文件锚点 | 39 ms | 45 ms |

结论：阻塞几乎全部来自行范围读取，而它只需要 5 行却把整个 16 MB 文件读进内存并按行切分（`split(/\r?\n/)` 生成数百万个字符串）。整文件锚点的 30–46 ms 是 sha256 全面哈希的固有成本，没有算法层面的捷径。

**改动**：`src/core.ts` 的 `readLineRange` 改为只读取到最后一个所需行为止（64 KiB 分块 + `StringDecoder` 处理跨块多字节字符），输出语义与原实现逐字节相同。没有引入 worker/子进程：实测表明不需要线程生命周期管理，避免了新增 worker 入口、消息协议与失效策略的复杂度。

**改善**：同样场景下 1 claim 行锚点 172 ms → 2 ms；200 claims 行锚点 217 ms → 18 ms；整文件锚点不变（32–46 ms）。`src/core.test.ts` 新增 2 项测试：10 种换行/边界形态（LF、CRLF、无尾换行、越界范围、空文件、跨块多字节、跨块范围、行内单独 `\r`）下验证锁里的 hash 与原实现逐字节相同，且用 `fs.readSync` 计数证明行锚点对 1 MB 文件只读取不超过 64 KiB（core 测试 19 → 21）。

**残留**：整文件锚点对超大文件仍是整文件读取 + 哈希（16 MB 约 32–46 ms，且峰值内存为一个 16 MB 字符串）。若后续要再降，可改为流式 `hash.update`（用 `StringDecoder` 分块解码，哈希值与现在相同），收益主要是峰值内存而非 CPU；本轮未做，因为改动会触及验证哈希语义，收益不足。

## 第四轮实施（2026-09-26）：预览大文件的计算预算

`scripts/file-preview-bench.ts` 用与主进程上限一致的 512 KB 合成输入测量生产路径：

| 场景（512 KB 两侧） | 无预算 | 加预算后（本轮） |
| --- | --- | --- |
| 200 处散点改动 | 21 ms | 22 ms，完整 13,000 行 |
| 整文件重写（每行都改） | **16,201 ms** | **255 ms，明确降级** |
| 大量重复行 + 1 处改动 | 5 ms | 5 ms，完整 |
| 单行 512 KB 被替换 | 1 ms | 1 ms |
| 整文件高亮（单侧） | 163 ms | 超过 192,000 字符直接跳过 |
| 行内 `diffWords`（2 × 512 KB 行） | 1 ms | 1 ms（不是瓶颈） |

**改动**（`desktop/renderer/src/components/FilePreview.tsx`）：

- `buildFileDiff` 走 jsdiff 自带的 `timeout` 预算（`DIFF_BUDGET_MS = 250`），超预算即返回 `undefined`，转成 `{ hunks: [], lines: [], truncated: true }`。选择超时而非固定 `maxEditLength`，是因为它直接限制冻结时长并随机器速度自适应；`maxEditLength` 也验证可用，但静态阈值在快慢机器上要么过松要么过严。
- 超预算时不再显示“No textual changes to show.”（那会把“算不动”说成“没改动”），改为一条说明 + 回退显示文件本体（`FilePane`）。
- 高亮加 192,000 字符上限（`shouldHighlightText`）：超过就跳过 highlight.js，退回纯文本。512 KB 那一档省掉 163 ms/侧，100 KB 仍照常高亮（41 ms）。
- `buildFileDiffHunks` / `buildFullFileDiff` 保留为薄封装，普通改动行为不变。

**测试**：`FilePreview.test.ts` 新增 3 项（预算内完整、超预算降级且不阻塞、`fullDiffContext` 与高亮上限边界），`App.static.test.ts` 的 FilePreview 断言从“存在 `buildFullFileDiff`”改为断言预算调用、降级分支与高亮门控（桌面快测 824 → 827）。

**视觉/行为验证**：`pnpm ui:shot` 一开始被环境挡住——5173 端口被一个非 fixtures 服务占用，而 fixtures 服务端口是硬编码 `strictPort`。已让端口可由 `CTX_FIXTURES_PORT` 覆盖（默认仍是 5173，行为不变），随后在真实 Chrome 里验证了降级态：没有 diff 面板、回退为纯文本代码面板，并显示说明文案；对照的普通 diff 仍渲染 diff 面板。第五轮又用 `pnpm ui:perf` 量到了冻结时长的前后对比，详见下节。

## 第五轮实施（2026-09-26）：真实浏览器测量与工具修复

**真实 Electron profiling 在本环境不可行**：沙箱内 Chrome 无法初始化自己的 sandbox（`sandbox initialization failed: Operation not permitted`，进程随即 `Trace/BPT trap`）。目标里预判的这条成立了，因此改用真实浏览器 + fixtures 的可执行替代方案：新增 `scripts/ui-perf.mjs`（`pnpm ui:perf <section/id>`），它复用 fixtures 服务，用 headless Chrome + CDP 注入 rAF 采样器，报告「ready 时间、最长帧间隔、≥50 ms 的冻结帧数与总时长、DOM 元素数、渲染出的面板形态」。它测的是真实渲染管线（Vite + React + 浏览器布局），不是 Electron 主进程与真实任务数据；这层差异必须在引用数字时说明。

**前后对比（同一 fixture、同一浏览器、生产代码路径）**：把 `DIFF_BUDGET_MS` 临时调到 600,000 复现修复前行为，测完立即还原（`DIFF_BUDGET_MS = 250`，工作区干净）：

| file-preview/oversized-change | 修复前 | 修复后 |
| --- | --- | --- |
| ready（导航起算） | 18,641 ms | 679 ms |
| 最长帧间隔 | **17,488 ms** | **274 ms** |
| DOM 元素 | 128,372 | 354 |
| 渲染形态 | 25,600 个 diff 行节点 | 无 diff 面板，纯文本面板 + 说明 |

对照 `file-preview/changes`（普通改动）：ready 338 ms、最长帧 57 ms、5 个 diff 行节点——说明预算没有伤到常规 diff。修复前的 17.5 s 冻结与 128,372 个 DOM 元素也补充了 Node 探针看不到的第二个成本：病态 diff 不只算得慢，还会一次性把整份 diff 铺进 DOM。

**工具修复**（`scripts/ui-fixtures-lib.mjs`）：fixtures 端口改为 `CTX_FIXTURES_PORT` 可覆盖（默认 5173 不变），并把 `--port` 传给 vite；冲突报错改为提示这个逃生口。此前任何 `ui:shot` / `ui:fixtures:*` 在 5173 被 dev server 占用时都会直接失败，而不只是本任务受影响。`AGENTS.md` 与 `package.json` 已同步记录端口逃生口和 `pnpm ui:perf`。

**仍未做**：真实 Electron 进程内的 profiling（主进程 IPC、真实任务数据、React Profiler 提交耗时）在本沙箱下无法执行，也没有注入式请求计数的端到端验证；这些留待用户在正常终端里跑。

## 第六轮实施（2026-09-26）：两个开放项的实测与决策

### PERF-04 写路径：实测后判定不做小粒度存储

先确认写频率——`desktop/main/run-service.ts` 里没有任何 `.update(` / `.commit(`，runs 走 JSONL 事件文件（`run-event-store.ts`），所以状态写是用户级/生命周期级事件，**不是每个 runtime 事件写一次**。但 `desktop/main/project-service.ts:2175` 的 `saveState` → `store.commit()` 仍是任务变更的常客，而它比 `update()` 贵得多。`scripts/state-write-bench.ts`：

| 状态规模 | `read()` | `update()`（含一次写入） | `commit()`（含读取） | 单次 structuredClone | 单次校验 | 美化序列化 |
| --- | --- | --- | --- | --- | --- | --- |
| 100 tasks | 0 ms | 1 ms | 3 ms | 0 ms | 0 ms | 0 ms |
| 1,000 tasks | 4 ms | 6 ms | 21 ms | 2 ms | 0 ms | 1 ms |
| 10,000 tasks | 58 ms | 83 ms | **251 ms** | 32 ms | 5 ms | 14 ms |

（10k tasks 的状态文件：美化 10.4 MB / 紧凑 8.1 MB。）成本构成全是 O(状态规模)：`read()` 两次整库深复制（快照 + baseline）、`commit()` 额外做整库深度比较并再克隆一次回写调用方快照、`write()` 做 strip + sort + **三次**整库校验 + 美化 `JSON.stringify` + 原子 rename。

**决策：不上小粒度存储。** 1,000 tasks 以内各路径都是个位数毫秒；10k 量级 251 ms 的成因是「单 JSON 文档」这个设计本身。`write()` 里那两次校验是刻意的（一次在写 sidecar 之前、一次在序列化之前），有 6% 左右的量级收益但会削弱持久化路径的安全网，本轮**没有**动。真正的解法（按 section 分文件、runs/reviews 外置、把 `commit()` 调用点迁到 `update()`）是架构改动，应当单独立项并单独验证。

### PERF-01 低速流残余：确认放大，但修复是协议级改动

`scripts/stream-amplification-bench.ts` 用 100 字节分片、逐个 `await` 的方式模拟慢速流（分片间隔大于处理时间，队列没有可合并的等待事件）：

| 分片数 | 最终正文 | 累计重写正文 | 放大倍数 | 总耗时 | 首/末十分位单次 | 最大单次 |
| --- | --- | --- | --- | --- | --- | --- |
| 200 | 20 KB | 2.0 MB | 101× | 41 ms | 0.17 / 0.16 ms | 3.3 ms |
| 1,000 | 100 KB | 50 MB | 501× | 245 ms | 0.16 / 0.28 ms | 4.3 ms |
| 4,000 | 400 KB | **800 MB** | 2,001× | 2,362 ms | 0.16 / 0.88 ms | 13.6 ms |

即：一段 400 KB 的回复若以 4,000 个分片陆续到达，磁盘上会累计重写 800 MB 正文，IPC 也会把同样体量的累计正文推给渲染进程。这与第一轮的 burst 优化不冲突——队列只合并「已在等待」的事件，慢速流根本没有等待窗口。单次追加始终是亚毫秒到十几毫秒，所以它不是「冻结」形态，而是持续开销 + 磁盘/传输放大。

**为什么本轮没修**：唯一真正的解法是 delta 传输（存分片、由渲染侧按 run/session 连续性合并成一条消息），它会同时改动事件存储格式与渲染协议；或加有界等待窗口，那会引入延迟与崩溃丢失窗口。文档在 PERF-01 里已经写明「不要一次同时重构磁盘格式与 renderer 协议」，而且合并规则一旦出错会静默截断消息，属于必须单独设计与验证的改动。故本轮只给规格，不动代码。

### 建议单独立项的两个任务（本轮未做，供派发）

任务 A 拆成 A1/A2 两半，因为现有实现里有两条**刻意设计**的保证，A2 会动到它们：

- `fc8ea76`「coalesce streamed run text on write」：连续同 session 的文本合并进最后一条 JSONL 记录，界面按 recordId 原地增长——这是「一条回复 = 一条记录 = 一个气泡」的来源。
- `0fe7c7d`「keep Pi assistant replies from splitting across idle」：串行化 run 事件，idle 不得超越在途文本，静默事件不得新开气泡。回复被拆成多条正是当初修掉的问题。
- `45aee7e`「refuse torn or stale tails before coalescing run text」：尾部重写只在最后一行仍能解析成缓存记录且文件大小一致时才做，否则另起记录，避免崩溃后拼接出重复 id 或错位分片。

还有一条不显眼但很值钱的性质：**每次发布的都是「到目前为止的整段正文」**，所以丢一段/乱序/重复会被下一次发布的全文覆盖而**自愈**。A2 放弃的正是这个性质，代价是「丢片段 = 静默截断」，这就是"消息错乱"最现实的形态。

- **任务 A1（PERF-01 磁盘侧，中，建议先做，UI 零风险）**：分片直接追加，读取时再拼回整段。范围：`run-event-store.ts` 以 O(1) 追加分片记录替代「截断 + 重写整段尾记录」，`list()` 读取时按 `runId + sessionId + 序号` 把分片拼回一条累计正文记录；`run-service.ts` 的发布保持**累计正文不变**，渲染协议、气泡合并规则、自愈性全部不动。验收：慢速流累计重写正文从 `n(n+1)/2` 降到 `O(n)`（基准：`scripts/stream-amplification-bench.ts`，4,000 × 100 B 场景 800 MB → 约 0.4 MB）；4,000 分片总耗时从 2.4 s 降到几十毫秒量级；`listRunEvents` 返回的正文与旧实现逐字节相同；旧文件（累计形态）仍可正确读取；崩溃后最多丢失正在到达的那一片，且不产生重复 id 或错位分片；`compactIfNeeded` 仍能把分片整理掉。**不得**改动渲染侧任何 text 合并逻辑。
- **任务 A2（PERF-01 IPC 侧，大，需单独评估后再决定是否做）**：发布增量而非累计正文 + 渲染侧按连续性合并。范围：`run-service.ts` 发布片段（带分组标识），`task-timeline.ts` 的 text 合并从「同 recordId 取更长」改为「按 `runId + sessionId` 连续性追加」。**这是放弃自愈性的改动**：必须先用机制替代它（例如分片序号链，检测到缺口就重建整段），否则丢一段会静默少一句话。验收：乱序、丢事件、重复事件、控制事件插在分片之间、断线重连、重启后 hydration 六类场景下正文逐字正确；`run-service.test.ts` 的 `does not let idle overtake in-flight streamed text` 与 `692e28d`「chat events in canonical order」两条既有不变量必须保持通过；一条回复仍只显示一个气泡。前置条件：A1 已落地并给出实测收益。
- **任务 B（PERF-04 写路径，中，10k 量级才有意义）**：把 `ProjectService` 的高频变更从 `read()`+`commit()` 迁到 `update()`，或按 section 分文件。前置条件：先确认用户侧真实状态规模（当前 21 个任务时写路径约 1 ms，收益不可见）。验收：同一变更路径的耗时不高于 `update()` 基线；`commit()` 的并发合并语义不得回退（需并发写测试）。

### 本 PR 的停止点

用户决定此 PR（分支 `ctx/task-aef39b968f`）在此停止，不再继续实现。PERF-01 残余与 PERF-04 写路径以 A1/A2/B 三条待办形式交接（见上），实现在后续任务里进行，本 PR 不包含其代码改动。

任务 A（A1 + A2）已建为 queued TODO `task_d8d1d4f2fd`（负责人 Forge `agent_10d17b1d05`，未启动）。任务 B 仍只在本文件里，尚未建任务。

### 评审跟进

Reviewer 指出 hydration 去重引入取消竞态，**已核实为真实回归并修复**：`pendingFor` 在 effect 同步阶段就把 run 标记为已恢复，而 `.then` 的 `cancelled` 分支只 `return` 不释放，于是被 supersede（切换任务、或在途期间该任务有新 run 启动）的那批 main lane run 永不再拉取——旧实现每次全量重拉可以自愈，去重把自愈切断了。现改为预留语义 `claim()` / `release()`：取消与失败两条路径都归还预留；新增模块测试（释放后可重新认领）与静态断言（`cancelled` 分支必须 `claim.release()`）。

同一份 review 的另一条（「旧实现有 `console.error("Failed to handle runtime event")` 被一并移除」）**经核实不成立**：全库与所有分支都搜不到该字符串，`5880622` 的旧实现本身就是 `chain.then(() => this.handleServiceEvent(active, event).catch(() => undefined))`，改动前后 `console.` 出现次数一致（各 4 处）。静默吞掉失败是既有设计而非本次引入；加诊断属于新增功能，未纳入本 PR。

Reviewer 的 nit 1（`readLineRange` 未 `decoder.end()`）也修了：文件尾部为不完整 UTF-8 时，分块解码会丢字符，hash 与整文件读取不一致、导致验证锁假失配。新增测试在移除该行时失败、加回后通过。nit 2 顺带消除：`run-hydration` 只保留实际使用的 `claim()`，测试专用成员已删除。

**验证**：在放开沙箱的终端里跑通——`scripts/accept-check-fast.sh` 全绿（core 22/22、桌面 typecheck、桌面快测 827/827），`pnpm run test:desktop:full` 1039/1039 通过、0 失败，桌面生产构建通过。此前 6 项 `terminal-service.test.ts` 失败确认纯属沙箱：同一文件放开沙箱后 8/8 通过。

## 优先级总览

P1 表示建议首先投入；P2 表示值得排队或先测量，不表示已经测得用户卡顿。成本是相对实现范围，不是工时承诺。

| ID | 可直接派发的任务标题 | 优先级 / 成本 | 触发场景 | 证据强度 |
| --- | --- | --- | --- | --- |
| PERF-01 | 降低流式文本持久化与 IPC 的累计全文放大 | P1 / 中 | 长回答、高频分片、多 Agent 并行 | 源码 + 合成探针 |
| PERF-02 | 批量恢复历史消息，避免逐条全量扫描和排序 | P1 / 中 | 多轮任务、重新打开长会话 | 源码 + 合成计时 |
| PERF-03 | 合并工作区刷新与托盘刷新请求 | P1 / 小至中 | 状态/工作流事件密集到达 | 源码，待端到端计数 |
| PERF-04 | 为状态存储增加窄范围只读查询 | P2 / 中 | 历史任务和 runs 累积 | 源码，待规模基准 |
| PERF-05 | 复用 Context 检查结果并隔离主进程同步计算 | P1 / 中至大 | 大仓库打开 Context、检查交付 | 明确重复调用 + 同步路径 |
| PERF-06 | 隔离聊天流式更新，复用已完成消息渲染 | P2 / 中 | 长聊天同时输入、后台 Agent 输出 | 源码，需 React Profiler |
| PERF-07 | 限制大文件 diff 和高亮的主线程计算 | P2 / 中 | 大文件、压缩文本、整文件重写 | 源码，需最坏输入录制 |
| PERF-08 | 合并重复 Git 读取并减少串行等待 | P2 / 小至中 | 文件树/摘要切换和窗口唤醒 | 源码，需 Git 调用计数 |

建议顺序：先 02、03，再 01；05 的“去重”可独立先做，worker 隔离另立小任务。04、06、07、08 先补基准，按真实 p95 排序。01/02/06 同属消息链路，分别负责存储传输、数据合并、视图渲染，避免三个 Agent 同时修改 App 协议。

## 实测与复现边界

运行 `pnpm exec tsx scripts/perf-opportunities-bench.ts`。脚本直接调用当前实现，使用合成数据，临时事件目录在结束后清理；不启动 Electron。环境：Node v24.8.0，macOS arm64。下表是本次运行数据，不是固定 CI 门槛。

| 历史事件数 | 三次恢复耗时（ms，升序） | 中位数（ms） |
| --- | --- | --- |
| 1,000 | 13 / 15 / 18 | 15 |
| 5,000 | 220 / 241 / 286 | 241 |
| 10,000 | 874 / 876 / 905 | 876 |

历史探针按每个 run 1,000 条、多个 run 构造状态事件，测 `appendRunEventRecords([], records)`，包含合并和排序，不包含 IPC/React/磁盘；真实事件混合可能有不同开销。10,000 条不是单个 run 的默认存储上限。5,000→10,000 条中位耗时约 3.6 倍，符合反复扫描/排序的放大风险。

| 连续 64-byte 文本分片数 | 最终正文 bytes | 返回的累计正文 bytes | 正文放大倍数 | append 总耗时 ms |
| --- | --- | --- | --- | --- |
| 128 | 8,192 | 528,384 | 64.5 | 25 |
| 256 | 16,384 | 2,105,344 | 128.5 | 43 |
| 512 | 32,768 | 8,404,992 | 256.5 | 96 |

累计正文量是逐次返回的 `record.payload.text` 长度之和，不是系统级磁盘写入或真实 IPC 抓包。源码显示同一正文被用于 JSONL 尾记录重写和 IPC 发布；不计 JSON 字段开销，n 个等长分片的正文处理量为 `chunkBytes × n(n+1)/2`。因此最终仅 32 KiB 的消息会累计返回约 8.0 MiB 正文。耗时只做单次观察，不据此推算生产延迟。

## PERF-01：降低流式文本持久化与 IPC 放大

- **证据**：`desktop/main/run-service.ts:2698` 按 run 串行处理 runtime 事件；`:2708` 每个文本事件调用 `recordAndEmit`；`:5492` 等待落盘后发出合并后的完整文本。`desktop/main/run-event-store.ts:157` 拼接旧正文，`:217` truncate + append 重写尾记录；`:288` 使用 store 级串行队列，历史读取也走此队列。一个 run 的大量 I/O 会与其他 run 竞争同一队列。
- **已有边界**：已有连续文本合并、tail cache、按事件数/字节压缩，不能再提“加一个尾缓存”作为修复。合并减少记录数量，但没有减少每个分片的全文重写。
- **任务范围**：先计数 append 次数、排队时间、发布字节；选择有界短窗口合并，或独立的 delta 传输。不要一次同时重构磁盘格式与 renderer 协议。若增加缓冲，明确确认持久化的时机及崩溃丢失窗口。
- **验收**：同一 512 分片输入的累计正文处理量明显下降；文本最终逐字一致；tool/permission/question/idle/stop 前正确 flush；交错 runs 不串消息；重启、破损尾行、全局 sequence 和重放去重仍正确。必须保留现有事件存储测试，并补有界延迟及顺序测试。

## PERF-02：批量恢复历史消息

- **证据**：`desktop/renderer/src/task-timeline.ts:157` 的 append 包含 `findIndex`、复制和 `sortTimeline`；`:247` 对所有记录逐条重复调用。`desktop/renderer/src/App.tsx:2583` 对当前任务的全部 runs 拉历史，新的 run ID 出现时再次拉取这一组 runs，然后批量恢复到已有 timeline。
- **任务范围**：一次建立 recordId/tool call/followup 索引，批量合并后只排序一次；有序增量采用尾部快路径，保留乱序回退；记录已恢复 run，后续只读新增 run 或有明确游标的增量。分别提交算法与 hydration 调度，便于核对行为。
- **验收**：同机重复探针，建议目标 10k 条恢复中位耗时至少下降 70%（拟定目标，非当前保证）；用乱序、重复全文更新、tool detail 合并、followup 乐观消息、跨 run sequence 验证等价；新增 run 不应重新读取所有稳定历史。不要靠丢弃旧消息达标。
- **已知跟进**：快速切换任务（A → B → A）时，若在途请求尚未 settle 即切回 A，由于旧 claim 尚未 release 导致新 pass 判定 `pending.length === 0` 提前 return；随后的 cancel release 虽归还了 reservation 但未触发补取。可在独立跟进任务中引入 `hydrationRevision`（在 cancelled release 后递增）并在 deps 中监听以触发补取。

## PERF-03：合并工作区和托盘刷新

- **证据**：`desktop/renderer/src/App.tsx:669` 每次刷新发 5 个 IPC 请求；requestId 只丢弃过时结果，不阻止已发起的工作。`:2733` 附近 task 事件和 `:2739` workflow 事件均可刷新；已有 side/member/direct 的跳过逻辑，pair 未包含在同一跳过条件中。`desktop/main/index.ts:217` 更新 badge 要读取 tasks，`:411` 每个 workflow 事件都会触发它。
- **任务范围**：同一在途刷新复用 promise，期间有新失效标记时最多补一次；按事件更新/失效相应资源；tray 仅在影响 badge 的事件刷新。核对 pair 语义后再决定是否走局部更新，不能直接照抄其他 lane。
- **验收**：人为发出 100 个相关事件，记录刷新轮数、各 IPC 调用量和 `store.read` 次数；一个突发窗口应折叠成有界轮数，最后状态与全量读取一致；快速切任务、任务删除、权限问答、失败重试不丢更新；隐藏 tray 不产生无意义历史读取。

## PERF-04：缩小状态读写范围

- **证据**：`desktop/main/desktop-state-store.ts:96` 每次 read 对整个缓存做两次 `structuredClone`；`:107` update clone 整库并验证；`:122` commit 递归比较/合并；`:192` write 排序、验证并序列化完整 JSON。`desktop/main/project-service.ts:233` / `:254` 的项目、任务列表都通过 `:2170` 的整库 read；多个小查询会重复支付这笔成本。
- **已有边界**：磁盘读取已有内存 cache；大型 review diff、handoff diff 已有 sidecar 外置。不应声称“每次读都会重新读 JSON 文件”或建议重复做外置。
- **任务范围**：优先增加只读 selector，在内部缓存上选取后只 clone 返回子集，不建立可提交 baseline；保留 read/commit 的并发合并语义。实测写热点后再决定是否需要小粒度存储，暂不默认迁移数据库。
- **已量结果（第六轮）**：读侧已由 `readSection` 收窄；写侧实测 10k tasks 时 `update()` 83 ms、`commit()` 251 ms（`read()` 58 ms、单次 clone 32 ms、三次整库校验共约 15 ms、美化序列化 14 ms），1,000 tasks 以内都在个位数毫秒。结论是不做小粒度存储，理由与两个建议立项的任务见第六轮小节。
- **验收**：构造 100/1,000/10,000 tasks 与匹配 runs，量列表读取耗时、分配量、event-loop delay；修改查询结果不得污染缓存；并发提交不覆盖其他修改，原子写失败恢复及迁移测试保持通过。03 完成后再比较剩余收益。

## PERF-05：复用检查结果，隔离同步 Context 计算

- **证据**：`desktop/main/project-helpers.ts:718` 的 `projectContextSnapshot` 先 `inspectProject`，再调用 `inspectCtx`；后者在 `:701` 又 `inspectProject`。主进程入口包括 `desktop/main/project-service.ts:1951` 和 `:1320`。`src/core.ts:216` 执行验证及影响计算，`:754` 的 anchorHash 同步读取并哈希文件，`:1122` 的行范围读取也先同步读完整文件。外层声明 async 不会让这些同步操作离开主线程。
- **已量结果（第三轮）**：`scripts/context-check-bench.ts` 显示主进程阻塞几乎全部来自行范围读取，而不是整文件哈希；实测后**判定不需要 worker/子进程**，改为只读所需行即可。剩余成本是整文件锚点对超大文件做 sha256 的固有开销（16 MB 约 32–46 ms），低于启动 worker 的复杂度门槛。
- **任务范围**：第一步从同一个 ProjectState 派生状态与图，避免一次请求检查两遍。第二步量 event-loop delay 后再决定是否隔离：实测结论是不隔离，改为消除行范围读取的全文件扫描；暂不将写操作并发化。
- **验收**：同一 snapshot 请求只执行一次 inspect；与原实现的 claims、diagnostics、impacts 完全一致；行范围锚点的 hash 必须与原实现逐字节相同（否则既有验证锁会失效）；实测主进程阻塞时间下降。

## PERF-06：隔离流式更新并复用消息渲染

- **证据**：`desktop/renderer/src/App.tsx:2638` 的订阅将各任务事件写入顶层 timeline；`:537` 再筛出选中任务。`desktop/renderer/src/components/TaskThread.tsx:315` / `:477` 每次渲染遍历 timeline。`desktop/renderer/src/components/Conversation.tsx:678` 的 `MarkdownMessage` 每次调用都重新 parse blocks，未做消息级 memo。
- **已有边界**：TaskThread 已 memo；side/member/direct 文本已用 startTransition。前者挡不住当前 timeline 变化，后者改变调度优先级但不减少计算量。不能把“加 memo 到 TaskThread”列为新方案。
- **任务范围**：先用 Profiler 区分数据合并与视图成本；隔离按 task/run 的订阅，使后台输出不重绘前台历史；复用已完成消息的解析结果/组件，控制缓存生命周期。只有 DOM 数量仍是瓶颈时才引入窗口化。
- **验收**：长会话流式输出时，已完成消息不持续重新解析；后台任务输出不提交前台消息子树；记录输入延迟、commit duration、解析调用数、内存；保留滚动锚点、文本选择、复制、工具展开、引用和消息排序。用仓库 `pnpm ui:shot` 的现有 fixtures 做视觉回归，不启动 Electron 截图。

## PERF-07：大文件 diff / 高亮计算预算

- **证据**：`desktop/renderer/src/components/FilePreview.tsx:47` 同步 structuredPatch，`:116` 在 render 的 useMemo 内构建全量 diff；`:333` / `:334` 对两侧全文做高亮，再计算可见片段；`:443` 做行内 diffWords。`desktop/main/workspace-view.ts:23` 已限制单侧文本 512,000 bytes，但字节上限不等同于计算时间上限。
- **已量结果（第四轮）**：整文件重写（512 KB、每行都改）在无预算时 `structuredPatch` 耗时 **16.2 s**，足以冻住预览弹窗；散点改动 21 ms、重复行 5 ms、超长单行 1 ms、`diffWords` 对 512 KB 行只有 1 ms。因此瓶颈是行级 diff 的病态输入，不是高亮也不是行内 diff。
- **任务范围**：测接近上限的长单行、重复行、整文件替换；按耗时证据选择 worker、可取消任务、超时降级或只计算需要展示的内容。实测结论是不上 worker：jsdiff 自带预算即可（超预算返回 `undefined`），降级成本远低于线程化。保留现有 memo 和上下文折叠，避免先引入复杂虚拟列表。
- **验收**：预览计算期间输入/关闭操作保持响应；快速切换文件不会显示旧计算结果；超预算明确显示纯文本或简化 diff；普通文件的差异/复制内容不变。记录 p95 主线程长任务和峰值内存，不能只看首屏显示行数。

## PERF-08：合并重复 Git 读取

- **证据**：`desktop/main/workspace-view.ts:139` 的文件树路径串行读取 name-status、numstat、status；`:293` 的摘要再次读取重叠信息。`desktop/renderer/src/hooks/useWorktreeDiffSummary.ts:25` 的 seq 仅防过时结果落 UI，focus/visibilitychange 等触发的在途请求仍执行。
- **已有边界**：摘要不是定时轮询，document.hidden 时会跳过；已有 4,000 文件/50 worktrees 等显示边界。因此没有证据建议“停止每秒全仓扫描”。
- **任务范围**：同一 cwd/base/view 的在途只读操作合并；可独立的 Git 查询使用有界并发；树和摘要若处于同一刷新周期，可共享一次收集结果。不要用永久缓存；文件变更、commit、base 切换必须失效。
- **验收**：重复唤醒/切换时 Git 子进程数量下降；大仓库 p50/p95 读取耗时下降；rename、untracked、dirty 与 base diff 语义保持一致；记录并发进程峰值，避免一次对所有 worktrees 无界并发。交付准确性路径不得复用过时展示缓存。

## 暂不直接派修的区域

- 启动：`desktop/main/index.ts:320` 附近恢复任务、inbox、runs 在 createWindow 前执行，可能影响首窗时间；需分阶段启动计时，不能在没弄清恢复依赖前挪到后台。
- Usage：已有快照、约 10 分钟 jitter 调度和前一次完成后再调度，不符合高频忙轮询的证据特征。
- 语音：已有 worker provider 隔离；本轮没有模型下载/初始化与设备录音的真实耗时，不猜测收益。
- Terminal：pty 数据直传值得在大输出场景检查背压，但没有吞吐/内存证据，暂不排在已测得放大的消息链路之前。

## 派发与验证约定

每个任务先记录同一机器、同一输入的 baseline，再实现一个范围内的优化。性能数字与正确性检查一起报告；不要因速度优化弱化持久化、顺序、Context 校验或 human acceptance。上述建议验收阈值由后续任务结合实际硬件确认。

初始审查提交 `5880622` 只新增本文和合成探针，不改变应用行为；当时快速验收通过 core 19 tests、desktop 快测 805 tests 和 desktop typecheck，未跑完整桌面套件或桌面构建。第一轮代码实施的检查结果另记在上方实施记录。不调用 merge-and-accept，不把检查通过视为用户接受。
