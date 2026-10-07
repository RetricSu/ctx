# Agent Guidelines

涉及设计原则的任务时，可以参考 `.ctx/` 中已有的项目上下文。

1. UI 观感：`pnpm ui:shot <section/state>` 写 PNG 后 `read` 该文件；给用户看用 `show_image`（聊天里贴路径不是截图）。不知道状态时先 `pnpm ui:fixtures:list`。不要为了看 UI 启动 Electron / `pnpm dev:desktop`，也不要手写截图脚本。人眼浏览用 `pnpm ui:fixtures:bg`。视觉遵循 `docs/desktop-design-language.md`；标本 `#design-language`。fixtures 服务默认占 5173，被别的进程占住时用 `CTX_FIXTURES_PORT=<port>` 换端口。要量 UI 卡顿（最长帧、冻结时长、DOM 规模）而不是看外观时用 `pnpm ui:perf <section/state>`；它需要 Chrome 能启动，受限沙箱下会直接报错，就别硬试。
2. 在 worktree 中测试时，沙箱有时不允许创建 IPC。遇到权限限制时，注意向用户请求所需权限后再运行。
3. 任务完成、准备交给用户验收时，先 commit 所有改动，确保工作区干净。
4. 测试分层：日常开发直接使用 `pnpm run test:desktop`（快测，不包含 `project-service.test.ts` 和 `run-service.test.ts`）；完整桌面套件使用 `pnpm run test:desktop:full`，`check:desktop` 也保持完整测试并追加桌面构建，发布前由 `scripts/pre-release-check.sh` 调用。任务验收使用 `scripts/accept-check-fast.sh` 配合 Desktop 预置的 `scripts/merge-and-accept.sh`（可选 merge / squash），发布前必须补跑完整套件。
5. 测试价值：自动化测试应验证可观察的行为、状态转换、权限边界、输入校验或协议契约；不要为纯 UI 文案、CSS 数值、布局类名、图标选择或仅复写这些展示实现的源码新增/保留断言，也不要为这类改动新增测试。外观按第 1 条用 fixtures 和截图验收。可访问性语义、内容是否完整/正确转义、动态格式化与必要的安全边界守卫仍属于有效测试；不要为了减少测试量删除这些行为覆盖。
