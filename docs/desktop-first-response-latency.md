# Desktop 首条回复延迟排查

日期：2026-11-12。本次结论来自当前源码和本地 CLI 探针，不是生产端到端录制，也不是 accepted Context。

## 找到并减少的等待

`TaskRunService.startTaskRun` 在选定运行时之前调用 `RuntimeRegistry.inspectAll`。
Manager desk、side chat、成员启动和部分恢复流程也使用这个入口。
旧实现每次都会启动全部五种 CLI 的 `--version`，等待其中最慢的一个；
即使只使用 Codex，也会等待 Pi、Oh My Pi、OpenCode 和 DSH。
界面启动时已经检查过一遍，随后发送首条消息仍会重复检查。

本次对这个 inventory 加入 30 秒新鲜期（从检查完成起算），合并并发检查。
后续按用户要求，主进程就绪时即后台预检，不阻塞窗口初始化；
界面启动读取这份结果或共享未完成的预检，不再强制重复探测。
界面的手动运行时检查使用 `refresh: true`，绕过已完成缓存，仍共享正在进行的检查。
返回值深复制，防止调用方修改共享 inventory。
选中 CLI 在 `service.start` 中的版本、可用性校验继续执行，实际进程照常启动。
没有改动 Context 校验、权限、交付接受或 prompt。

已有缓存即使超过 30 秒，发送也直接复用旧结果，同时发起一次后台刷新，
不再等待全部 CLI 检查。刷新失败保留旧结果，下次读取会重试；手动刷新会等待并报告错误。
没有定时轮询或常驻 Agent 进程，闲置时不会每 30 秒启动五个 CLI。
若用户在首次预检尚未完成时立即发送，仍会共享并等待这一次冷检查。

运行时安装、删除或 profile 变动在后台刷新完成前可能尚未反映到路由 inventory，
刷新失败时旧 inventory 可保留超过 30 秒。可通过界面的运行时刷新立即重新检查。
这意味着刚安装的运行时或新 profile 可能需要刷新后才能选择；
实际启动仍会读取并校验选中运行时及其配置，不以缓存代替执行校验。
预建 session 未纳入本次范围：它绑定任务 worktree、权限和工具，不能当作全应用共享的预加载。

## 本地测量

Node v24.8.0、macOS arm64，当前机器五种 CLI 均已安装。
没有请求模型，没有启动 Electron，没有读取个人任务数据库。
命令：`node --import tsx scripts/runtime-inspection-bench.ts`。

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

## 检查

- `zsh scripts/accept-check-fast.sh`：core 22/22、desktop typecheck、桌面快测 921/921 通过。
- `pnpm run build:desktop`：通过。
- `node --import tsx --test desktop/main/runtime-registry.test.ts`：7/7 通过。
- 单独筛选 `TaskRunService starts a main-lane Agent, handles permissions, follow-up, and stop`：1/1 通过。
- `git diff --check`：通过。

曾启动未筛选的 run-service 补充套件，随后主动中断以收敛到相关启动用例；
该次中断不计为完整套件通过。未执行 `test:desktop:full`，发布前仍需补跑。
