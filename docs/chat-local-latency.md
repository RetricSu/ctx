# 聊天本地发送与首文本呈现

2026-11-12；优化基线 `f7614b7`；macOS arm64，Node v24.8.0。
只测可控的本地路径，远端 RPC/API 和模型等待不属于本次范围。
这是源码与本地实验记录，不是 accepted Context。

## 测量边界

主进程使用真实 ProjectService、TaskRunService、状态存储、工具适配器、事件队列和
CodexCliService。CLI 对端替换为立即回复固定文本的本地 stdio 子进程。
计时从业务服务入口到 `turn/start` 写入 stdin 队列，以及收到首文本回调到完成持久化并广播。
不把两者之间的假 RPC 往返算入这两项。

临时仓库只有 README 与初始化的 .ctx；没有读取个人任务数据库、运行真实 CLI 或请求模型。
普通任务创建（包括 worktree 创建）在计时之前完成，测的是已有 Todo 的 Start/发送，
不能把结果当成从零创建任务的总耗时。
假 CLI 只实现握手、session 与文本协议，没有真实 CLI 的插件加载、鉴权和模型准备。

前端使用完整 App、生产的 onTaskEvent 处理、timeline reducer 和聊天组件；
Desktop API 用内存夹具替代。通过仓库 `pnpm ui:perf` 在 headless Chrome 中运行，未启动 Electron。
记录同步事件处理耗时、MutationObserver 检测到首文本的 DOM 提交时间，以及随后两次
requestAnimationFrame 的绘制机会。检查文本有非零几何尺寸，并与聊天滚动区域及视口相交。
**两帧时间不是精确的 compositor 像素时间；假 Desktop API 也没有测量 Electron IPC 传输。**
前后每个前端场景丢弃一次预热、保留 30 次样本；每次在聊天底部开始，先准备一条新用户消息，
再注入首文本。旧历史由真实 App 历史加载路径读入。2000 事件是合成压力场景，不代表常见会话规模。
fixtures 是开发构建；初次页面加载与历史恢复不计入首文本样本。

## 找到并减少的成本

### 首次发送：不必要的 Git 基线搜索

原路径在任务 HEAD 等于已记录 base 时，仍依次搜索主分支、远端引用、upstream 和 reflog，
计算候选 merge-base。小仓库中这一阶段也需要秒级等待。
现在确认 `HEAD === baseHead` 后直接返回记录的 base：每个候选 merge-base 都是 HEAD 的祖先，
因此没有候选能把已等于 HEAD 的基线推进。HEAD 已改变的场景沿用原算法。
之后仍完整计算 status、diff 和未跟踪文件内容的指纹，没有缓存或省略文件内容校验。

每种冷启动去掉一次预热后采样 5 次，续聊采样 10 次；下表为中位数（ms）：

| 场景 | 发出之前：前 → 后 | 首文本回调到广播：前 → 后 |
| --- | ---: | ---: |
| 普通任务首次启动 | 2314.22 → 661.19 | 2.04 → 1.96 |
| 普通任务已存活续聊 | 4.81 → 4.78 | 0.80 → 0.82 |
| Manager 新 session | 38.26 → 38.52 | 0.47 → 0.46 |
| Manager 已存活续聊 | 2.18 → 2.44 | 0.46 → 0.45 |

普通任务 getWorktreeFingerprint 的中位耗时从 2146.63 降到 489.44 ms；
rebase 约 109 ms、假 CLI 启动约 43–44 ms，前后接近。
相位是包含子步骤的计时，不能把所有相位相加。
Manager 不经过任务 worktree 指纹路径，没有对应提速。
曾有一轮 after 与 Git 回归测试同时执行，丢弃整轮后单独重跑；此处保存的是单独重跑的完整样本。

### 首文本：旧消息子树重复渲染

Markdown 解析本来已有缓存，但每个新文本仍使已完成消息的头像、工具栏与计时子树重新渲染。
引入共享的 memoized AssistantTextMessage，使用稳定的文本、Agent、回调及计时基本字段作为 props。
普通任务与 Manager 都使用它。没有改变 DOM 结构，没有忽略 props 的自定义比较器；
文本、Agent、模型、计时或回调变化仍会使消息更新，子组件自身的计时和复制状态也照常更新。

首文本到 DOM 提交（ms）：

| 已有历史事件 | 中位数：前 → 后 | p95：前 → 后 | 两帧绘制机会中位数：前 → 后 |
| --- | ---: | ---: | ---: |
| 0 | 8.25 → 6.75 | 26.40 → 19.50 | 33.20 → 33.20 |
| 400 | 34.20 → 12.35 | 37.50 → 52.00 | 39.60 → 33.20 |
| 2000 | 150.55 → 37.75 | 287.10 → 48.90 | 170.55 → 51.85 |

400 事件批次的 p95 没有改善，不能声称所有尾延迟都变好了。
主收益在长历史的典型更新成本；30 次样本和开发构建不足以证明普遍的生产 p95。
三个场景前后 DOM 元素数分别仍为 2185、10585、44185，所有首文本样本均在可视区域。
最长帧间隔仍分别约 61–77、141–143、465–473 ms，其中包含初次载入和历史恢复，
不是单条首文本的延迟。减少更新计算没有解决大 DOM 的加载成本。

另用真实 textarea 和 Send 按钮测一次提交到假 Desktop API 入口：三个场景均不到 1 ms。
这是单次辅助检查，不是分布结论；没有把浏览器和 Node 的不同单调时钟相加。

## 复现与原始数据

```sh
node --import tsx scripts/chat-local-latency-bench.ts > /tmp/chat-local.jsonl
CTX_FIXTURES_PORT=52973 pnpm ui:perf chat-latency/short --json
CTX_FIXTURES_PORT=52973 pnpm ui:perf chat-latency/history-400 --json
CTX_FIXTURES_PORT=52973 pnpm ui:perf chat-latency/history-2000 --json
```

若端口已被其他 worktree 使用，换一个空闲 CTX_FIXTURES_PORT。Chrome 需要正常的本地进程权限。
前后数据分别来自基线源码与本批修改后的工作区；基准中的 revision 是测量时 HEAD。

- [发送与持久化：优化前](benchmarks/chat-local-latency-before.jsonl)、[优化后](benchmarks/chat-local-latency-after.jsonl)
- [前端：优化前](benchmarks/chat-render-before.json)、[优化后](benchmarks/chat-render-after.json)
- [主进程基准脚本](../scripts/chat-local-latency-bench.ts)
- [完整 App 夹具](../desktop/renderer/src/fixtures/sections/chat-latency.tsx)

## 检查与剩余范围

- 基线/指纹回归 9/9 通过：HEAD 未改时主分支继续前进、tracked/untracked 内容变化、rebase 和交付边界。
- 前端相关测试 149/149 通过，含实际渲染的 Markdown 转义、模型归属和动态计时。
- Git 图基线集成用例 4/4 通过：本地 rebase、远端 tracking rebase、主分支继续前进与 squash。
- `scripts/accept-check-fast.sh`：core 22/22、desktop typecheck、桌面快测 929/929 通过。
- `pnpm run build:desktop` 与独立基准脚本的严格 TypeScript 检查通过。
- `node dist/cli.js check --ci`：8 条 claim，无错误、警告或未解决影响；未修改 Context。
- 浏览器行为探针通过：已有消息继续接收流式增量、复制入口存在、引用填入 Composer、Send 到达假 API。
- 移除了两个绑定 JSX 写法的源码断言；保留内容、转义、协议和动态格式化的行为覆盖。
- 本次不覆盖真实 CLI 初始化、模型等待、Electron IPC、全新任务创建、后台并发负载或真实大仓库。
- 长历史仍有大 DOM 和 O(n) 的 timeline 遍历，尚未引入分页或虚拟列表。
- 未执行完整桌面套件，发布前仍需补跑。

## 第二轮：被动读取、Git 并行与历史消息更新

基线：`59f75f3`，同日、同一台机器。仍使用上述假 CLI 与完整 App 夹具，未请求模型。
本轮 `chat-local-latency-after.jsonl` 和 `chat-render-after.json` 已被第二轮新样本覆盖；
下表的“上一版”指上一轮文档中的优化后数值，不是 `chat-render-before.json` 的最初基线。

### 改动

- 工作树指纹的 status、diff、untracked 查询及未跟踪文件读取改为只读并行；
  首次任务启动的 Agent 准备与指纹计算并行，重复的空附件状态写入被省略。
  交付快照的 changed-files/stat/diff/content-fingerprint 并行，HEAD 与快照的先后一致性检查保持原顺序。
- 文件树的 ledger 与 tree 查询、文件预览的独立 Git 查询、worktree 列表的独立查询并行；
  单文件 diff 查询限定到该 path，不再扫描全仓库。worktree 与任务的 realpath 匹配预先建表。
- `DesktopStateStore.read()` 不再为 merge baseline 再复制一次完整状态；无实际变化的 update 不写盘。
  任务被选择时，先检查是否存在可能 stale 的 run/assignment；普通 main run 不再为被动历史读取
  无条件计算 Git 指纹。确有候选但指纹未变时也不重写 desktop-state.json。
- 流式文本从尾部查找当前 record，已排序的 timeline 不再每个 token 全量排序。
  空 queued-followups 保持稳定引用，任务/Agent 控制回调保持稳定，Sidebar 与 AgentControlPanel 可跳过无关渲染。
  用户消息和工具卡按内容 memo；工具详情在第一次展开时才挂载，之后保留展开状态。
  这些修改不减少历史消息，未引入虚拟列表或改变交付/权限边界。

### 第二轮测量

主进程本地发送准备（中位数，ms）：

| 场景/相位 | 上一版 | 第二轮 |
| --- | ---: | ---: |
| 普通任务首次启动 beforeSend | 661.19 | 109.94 |
| rebaseTaskWorktree | 约 109 | 22.64 |
| getWorktreeFingerprint | 489.44 | 49.76 |
| 普通任务热续聊 beforeSend | 4.78 | 2.70 |
| Manager 新 session beforeSend | 38.52 | 37.58 |

首文本到 DOM 提交（中位数，ms）：

| 历史事件 | 上一版 | 第二轮 | 第二轮 p95 |
| --- | ---: | ---: | ---: |
| 0 | 6.75 | 13.70 | 17.80 |
| 400 | 12.35 | 7.90 | 35.50 |
| 2000 | 37.75 | 16.60 | 87.10 |

第二轮主要收益在长历史的更新路径；短会话本轮没有变快，2000 事件 p95 也没有优于上一版，
不能据此声称所有尾延迟都改善。三个场景 DOM 数仍为 2185、10585、44185，初次载入大 DOM 的成本仍在。
流式更新、复制、引用、Send 和可视区域行为探针均通过。

### 第二轮检查

- `pnpm run test:desktop`：930/930 通过，含工具卡首次展开才挂载详情的覆盖。
- `node --import tsx --test desktop/main/run-service.test.ts`：148/148 通过。
- `pnpm run typecheck:desktop`：通过。
- `zsh scripts/accept-check-fast.sh`：通过（core 与桌面快测 930/930）。
- `pnpm run build:desktop`：通过；`node dist/cli.js check --ci`：8 条 claim，无错误、警告或未解决影响。
- 项目/工作流/文件树/时间线等定向回归曾运行 306 项；两条仅绑定 JSX 写法的断言按新稳定回调更新，
  其余 304 项通过。托盘工具详情改为显式展开验证，未删除内容完整性覆盖。
- 本轮仍不覆盖真实供应商 TTFT、Electron IPC、真实大仓库与初次加载虚拟化；未运行完整桌面套件，发布前仍需补跑。
