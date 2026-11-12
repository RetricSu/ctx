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

## 检查

- `zsh scripts/accept-check-fast.sh`：core 22/22、desktop typecheck、桌面快测 919/919 通过。
- `pnpm run build:desktop`：通过。
- `node --import tsx --test desktop/main/runtime-registry.test.ts`：5/5 通过。
- 单独筛选 `TaskRunService surfaces CLI startup failure`：1/1 通过。
- `git diff --check`：通过。

曾启动未筛选的 run-service 补充套件，随后主动中断以收敛到相关启动用例；
该次中断不计为完整套件通过。未执行 `test:desktop:full`，发布前仍需补跑。
