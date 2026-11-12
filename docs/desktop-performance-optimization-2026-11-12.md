# Desktop 消息传输与状态读写优化

对应 [当前版本性能复查](desktop-performance-audit-2026-11-12.md) 的前两项。基线为 `f7f3632`；本轮没有修改磁盘格式、持久化时机、任务接受或 Context。

## 对比结果

| 合成场景 | 优化前 | 优化后 |
| --- | ---: | ---: |
| 400 KB 回答，4,000 个 100-byte 分片，序列化事件累计大小 | 801.54 MB | 1.66 MB（减少 99.79%） |
| 20 KB 回答，200 个分片，序列化事件累计大小 | 2.08 MB | 0.083 MB（减少 96.01%） |
| 1,000 个任务，单字段 commit 中位 | 21 ms | 8 ms |
| 10,000 个任务，单字段 commit 中位 | 249 ms | 100 ms（减少约 60%） |
| 10,000 个任务，只需一个任务记录的缓存读取 | 整库 read：27 ms | selector：0.003 ms |

MB 按十进制计算。序列化对比使用相同的实际存储返回事件，优化后包含订阅 envelope 和 36 字符 ID；并非压缩率或真实 IPC 抓包。单字段 commit 是状态层测试，不包含 ProjectService 的 read/业务逻辑；selector 只读取一个记录，与仍需读取所有任务的列表查询不同。

状态写计时去掉一次预热后取三次中位；selector 去掉五次预热后取二十次中位。`update()` 仍需整库 draft，10k 任务从 101 ms 到 94 ms 的变化不视为本轮收益；整库 read 也仍约 27–28 ms。正文数据和状态 JSON 大小没有因优化被缩减或丢弃。

原始数据：[状态优化前](benchmarks/desktop-state-optimization-before.jsonl)、[状态优化后](benchmarks/desktop-state-optimization-after.jsonl)、[传输对比](benchmarks/desktop-text-transport-optimized.jsonl)。优化后在待提交工作区测量，所以环境记录的 HEAD 仍是基线；同时记录了生产源码 SHA-256，避免将 HEAD 误读成已包含改动的提交。

## 流式消息

在 `ipc.ts` 与 preload 之间增加 `task-event-transport.ts`：

- 每个 preload 有一个带独立 ID 的实时流。preload 先安装接收器、激活订阅，再暴露 API；`listRunEvents` 等待激活成功才读取历史，避免快照之后出现订阅空档。
- 每条消息第一次发送完整文本，随后发送 delta、原消息身份和 UTF-16 offset；只有与上次实际发送的消息及长度匹配时才走增量路径。新订阅、记录变化、过滤期间漏过中间分片等情形回退为完整快照。
- preload 持续解码，多个 `onTaskEvent` 监听器共享同一个流。监听器卸载/重新挂载不需要 IPC 握手，也不丢失增量的基底；旧 preload 的订阅 ID 被忽略。
- 发送与接收缓存各保留最多 128 个 run 的最新文本，idle/error 后释放；主进程使用 WeakMap 按 WebContents 隔离，导航重新加载清除旧订阅。
- `TaskRunService.recordAndEmit` 仍先持久化再发布。renderer、托盘、电话端看到的 `TaskRunEvent` 仍是累计正文；工具、问答、idle、错误等控制事件不合并、不重排。

这里优化的是 main → preload 的传输量。preload 拼接正文及 contextBridge 向 renderer 回调传递完整消息的成本仍存在，没有宣称已消除所有累计全文处理或改善真实帧率。

## 状态读写

`DesktopStateStore.query` 在串行队列中执行同步只读 selector，只复制选出的结果；selector 的输入类型为递归 readonly，返回值不具有 commit 权限。工作流的单 run、任务 runs、floor runs、assignments 和最新 handoff 查询使用这个入口，保留原过滤、排序、缺失对象校验与 sidecar 读取。

`commit` 的三方合并改为复用内部缓存中未变化的分支，仅复制调用方实际更改的数据；合并 baseline 复用内部不可变快照。提交完成后，只将并发修改等差异复制回调用方快照，不再整体深复制所有未改动的记录。调用方快照仍与内部缓存隔离，可继续修改并多次 commit。

持久化继续执行完整状态校验、sidecar 处理及原子 rename；没有增加 debounce 或丢失窗口。`update()` 的整库 draft clone、完整 JSON 序列化和磁盘写入仍然存在，本轮没有将状态库迁移到数据库。

## 验证与测量边界

合成探针使用临时目录，结束后删除，不读取个人任务库、不请求模型。Node v24.8.0 / macOS arm64。基准应单独、顺序运行，避免与测试套件争抢资源：

```sh
node --import tsx scripts/desktop-text-transport-bench.ts
node --import tsx scripts/state-write-bench.ts
```

传输探针对同一批真实 RunEventStore 返回值分别计算原事件与生产 codec 包的 JSON 字节数，并逐事件断言解码后与原事件相等、最终文本与重读磁盘一致。这是序列化大小比较，不是 Electron IPC 抓包或端到端延迟测量。状态写基准与之前相同，额外记录只选一个任务的查询耗时。

新增行为覆盖包括：长文本逐字恢复、Unicode offset、交错 run、控制事件顺序、新订阅完整快照、托盘跳过中间更新、缓存淘汰、错误 offset 拒绝、历史/实时去重、多个监听器共享流、真实 preload 入口的激活/历史顺序与失败传播；状态侧覆盖查询副本隔离、并发/重复 commit、调用方后续修改、原子写失败后并发重试。

preload 测试执行实际入口代码，以内存对象替代 Electron 边界。真实 Electron IPC 吞吐、主世界 contextBridge 复制与生产 UI 输入延迟仍需实际应用 profiling；本轮没有将协议测试视为这些指标的证明。

检查结果：

- `scripts/accept-check-fast.sh` 通过：core 22/22、desktop typecheck、桌面快测 955/955；随后新增的 preload 入口测试单独 2/2 通过。
- 最终 `pnpm run check:desktop` 通过：desktop typecheck、完整桌面套件 1272/1272、主进程/preload/renderer 构建全部通过，包含这两个新增 preload 测试。使用此前已确认的沙箱外权限运行 IPC/PTY 测试。
- 两个基准脚本的独立严格 TypeScript 检查通过；最终基准在完整套件和构建结束后顺序执行，通过文本/身份逐事件等价与磁盘重读断言。
- `git diff --check` 通过。未启动 Electron、连接供应商或执行真实交付接受。
