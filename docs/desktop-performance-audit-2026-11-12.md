# 当前 Desktop 性能复查

后续已实现前两项优化，范围与对比数据见 [消息传输与状态读写优化](desktop-performance-optimization-2026-11-12.md)。下文保留修改前的审查结论。

2026-11-12，源码基线 `798c1df3d2c95ba338282804e4d4556eddbee722`。
范围为当前桌面消息、状态存储、历史恢复和工作区刷新路径；这是审查记录，不是 accepted Context。
本轮只增加基准与报告，没有改变应用行为、持久化格式或交付接受流程。

## 建议顺序

| 优先级 | 优化点 | 当前证据 | 建议范围 |
| --- | --- | --- | --- |
| 1 | 流式文本跨进程传输改为增量 | 400 KB 最终正文，4,000 个独立分片累计返回 800.2 MB 全文；源码把累计全文广播到 renderer | 保留落盘后发布；为 renderer 增加带身份/顺序的 delta，初次恢复仍用完整快照 |
| 2 | 缩小状态查询和更新范围 | 10k 合成任务下单字段 `commit` 中位 249 ms、`update` 99 ms、`read` 27 ms；1k 时分别 21/8/2 ms | 先把工作流只读查询改成 selector；再减少热写路径整库 clone/merge，暂不迁移数据库 |
| 3，需 UI 实测后决定 | 按任务隔离消息订阅及长历史 DOM | 后台文本仍更新 App 全局 timeline；10k 事件的 reducer + 当前任务过滤中位仅 0.17 ms，尚不足以证明算法本身是主要卡顿源 | 先测真实长会话加载和后台输出时 React commit、输入延迟、DOM；确有瓶颈再窗口化 |
| 小范围候选 | Manager 历史按未恢复 run 增量加载 | `deskRunIds` 或 `floorOpen` 变化后重新读取所有 desk runs；普通任务已有 hydration 去重 | 复用去重思路，处理取消、切项目和失败重试，不缓存丢失的结果 |

如果日常只有几百个任务、回答也很短，前两项的实际收益会小很多。没有读取个人数据库，不能断言当前使用已触发这些规模。

## 1. 传输放大仍存在，磁盘重写已解决

源码依据：

- `desktop/main/run-event-store.ts` 的 `mergeConsecutiveText` 追加带 `streamId/partIndex` 的 JSONL 分片，并返回累计正文。
- `desktop/main/run-service.ts` 的 `recordAndEmit` 等待 append 后，发布 `text: record.payload.text`，同时附带本次 `delta`。
- `desktop/main/ipc.ts` 的 `unsubscribeRunEvents` 把事件经 `webContents.send` 发往桌面窗口。
- `desktop/renderer/src/task-timeline.ts` 的 `appendRunEvent` 仍按累计 `event.text` 覆盖已有消息。

按次 await append，模拟无法被 RuntimeEventQueue 同 tick 合并的独立到达，不插入真实网络等待：

| 100-byte 分片数 | 最终正文 | 累计返回正文 | 放大倍数 | 最终磁盘文件 |
| --- | ---: | ---: | ---: | ---: |
| 200 | 20,000 B | 2,010,000 B | 100.5× | 68,890 B |
| 1,000 | 100,000 B | 50,050,000 B | 500.5× | 344,890 B |
| 4,000 | 400,000 B | 800,200,000 B | 2000.5× | 1,382,890 B |

累计正文量由实际 append 返回值计数，并断言为 `100 × n(n+1)/2`，**不是 IPC 抓包或实际分配量**；源码说明相同累计正文会进入 IPC。每次 append 中位 0.07–0.13 ms，4,000 次共约 297 ms，不含 renderer。因此不能把 800 MB 直接换算成用户等待时间，也不能再声称磁盘仍逐分片重写全文。

建议独立做 IPC 增量协议：初次恢复/重新订阅用完整快照，后续发布 delta，明确消息身份、分片顺序和快照覆盖边界。现有 `delta` 字段可复用，但不能只删除 `text`：renderer、托盘、电话端等消费者与历史/实时竞态都需要核对。保留 tool/idle/stop 边界、重放去重、跨 run 隔离、重启恢复及先持久化后发布的顺序。

## 2. 状态库的规模成本

复跑现有 `scripts/state-write-bench.ts`，每个任务含 256 字符初始消息；只含合成任务，无真实 runs/交付数据。update/commit/read 各去掉一次预热后取三次中位：

| 任务数 | 状态 JSON | 单字段 update | 单字段 commit | read |
| --- | ---: | ---: | ---: | ---: |
| 100 | 107 KB | 1 ms | 3 ms | <1 ms（舍入为 0） |
| 1,000 | 1.04 MB | 8 ms | 21 ms | 2 ms |
| 10,000 | 10.40 MB | 99 ms | 249 ms | 27 ms |

这些是异步方法的墙钟耗时，不等于全程冻结主线程。10k 时单次同步 `structuredClone` 中位 28 ms、美化 JSON 序列化 13 ms、校验 5 ms，说明确有同步主线程成本；整个方法还含多次遍历、复制和磁盘等待。

当前 `DesktopStateStore.read()` 已只 clone 一次并持有不可变 baseline，但 `commit()` 仍做整库 merge、校验/写入、回填快照和 baseline clone。`write()` 还遍历任务比较变更。不能沿用旧报告“每次 read 两次 clone”的结论。

五个工作区列表已用 `readSection`；但 `desktop/main/workflow-service.ts` 的 `getAgentRun`、`listTaskAgentRuns`、`listTaskFloorRuns` 等只读方法仍 `store.read()`，即使只取一个 run 也复制无关任务、候选等内容。

先做一个只在缓存内部选择数据、仅深复制结果的只读查询入口；不允许调用方修改内部缓存，不把结果注册成可 commit 的快照。`getAgentRun` 适合作为首个小范围优化。再根据真实库规模决定是否处理写路径；写优化必须继续保留并发提交合并、原子写失败恢复、sidecar 和变更通知语义。避免把全局 store 改成 debounce 写入而改变持久化保证。

## 3. 聊天前端：有结构性成本，先确认实际影响

当前已完成消息有 `AssistantTextMessage` 和 Markdown memo；`sortTimeline` 对有序输入也已有线性检查快路径。它们都是已经存在的优化。

剩余路径在 `App.tsx` 的 `onTaskEvent`：后台 main-lane 输出也更新全局 `taskTimeline`，使 `selectedTimeline` 重新过滤、产生新数组，再进入当前会话计算。`startTransition` 用于 side/member/direct，改变调度但不隔离状态。

合成探针测一次稳定文本消息更新及可见任务过滤，预热 50 次、保留 500 次：

| 全局事件数 | 单次中位 | 500 次累计 |
| --- | ---: | ---: |
| 100 | <0.01 ms | 1.50 ms |
| 1,000 | 0.02 ms | 9.71 ms |
| 10,000 | 0.17 ms | 88.10 ms |
| 50,000 | 0.86 ms | 441.75 ms |

这里有 10% 事件属于可见任务，其余属于后台任务；消息位于数组尾部，符合常见流式情况。没有测 React、DOM、布局、内存或事件排队，50k 也是压力输入，不是默认历史容量。因此暂不把 reducer 重写列为高收益首选。

持续变化的 Markdown 块解析：20k/100k/400k 字符中位 0.20/1.00/3.45 ms，最大样本 0.22/1.98/12.17 ms（30 次、混合段落/列表/代码块）。不含 inline、高亮和渲染；没有覆盖所有病态 Markdown。当前缓存已解决稳定消息重复解析，不能以此建议“再加 memo”。

下一步用现有 `chat-latency/history-2000` fixture 与真实会话数据量对照，测长历史加载及后台持续输出时前台输入的 p95/React commit。只有 DOM 成本显著才引入窗口化；必须核对滚动锚点、文本选择、复制、引用、工具展开与动态高度。先前 [聊天测量记录](chat-local-latency.md) 的 DOM 和帧间隔数字属于旧实验，本轮不把它当作当前版本的实测。

## 排除的重复建议与边界

- 历史批量合并、普通任务 hydration 去重、刷新 single-flight、pair 跳过无关刷新均已在当前源码中。
- 文件树/摘要中的独立 Git 查询已 `Promise.all`，不再建议把它们从串行改并行；同 cwd 请求去重仍是小范围候选，尚未量到高成本。
- Context 行范围读取、diff 预算、高亮上限已有实现；不因旧报告中的数字重复立项。
- 未测真实供应商 TTFT、CLI 冷启动、语音模型/设备、生产 Electron IPC/内存、真实启动恢复和大型仓库 Git；不能据此判断这些区域无瓶颈。

## 复现与检查

环境：Node v24.8.0、macOS arm64。两个 Node 探针顺序运行；结果是单机合成观测，不是 CI 性能门槛或优化后的提速保证。

```sh
pnpm install --frozen-lockfile
node --import tsx scripts/desktop-current-perf-bench.ts
node --import tsx scripts/state-write-bench.ts
```

新增探针包含最终正文、累计返回量、时间线长度和可见任务计数断言；临时目录在 finally 删除。
原始输出：[消息与解析](benchmarks/desktop-current-perf.jsonl)、[状态读写](benchmarks/desktop-current-state-write.jsonl)。

检查结果：

- 两个合成基准运行成功；新增脚本的独立严格 TypeScript 检查通过。
- `zsh scripts/accept-check-fast.sh` 通过：core 22/22、desktop typecheck、桌面快测 944/944。
- 单独运行事件存储、状态存储、runtime 队列和时间线测试 64/64 通过。
- `git diff --check` 通过；没有新增纯展示断言或修改应用代码。
- 初次安装因包下载 ECONNRESET 未完成，放开沙箱后安装成功；首次快速验收的桌面测试因 tsx 创建 IPC pipe 遇到 EPERM，放开沙箱重跑后通过。
- 未运行完整发布套件、桌面构建或真实浏览器/Electron profiling；本轮没有交付 UI 外观改动，也未声称已测得端到端帧率、输入延迟或 IPC 吞吐改善。
