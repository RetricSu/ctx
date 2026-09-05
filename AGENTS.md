# Agent Guidelines

涉及设计原则的任务时，可以参考 `.ctx/` 中已有的项目上下文。

1. 涉及 UI 界面的工作，比较复杂的修改需要使用 fixtures 观看修改后的效果。先 `pnpm ui:fixtures:bg`（后台启动后退出），再用侧栏、filter 或 `#组件/状态` 只打开当前改动的组件，不要扫整页；前台阻塞看日志用 `pnpm ui:fixtures:sync`。从审美角度主动与 app 整体风格对齐，必要时截图给用户查看（单状态用 `?shot=组件/状态`）。视觉遵循 `docs/desktop-design-language.md`：先 token 和 primitives，再写一次性样式；标本看 `#design-language`。
2. 在 worktree 中测试时，沙箱有时不允许创建 IPC。遇到权限限制时，注意向用户请求所需权限后再运行。
3. 任务完成、准备交给用户验收时，先 commit 所有改动，确保工作区干净。
4. 测试分层：日常开发直接使用 `pnpm run test:desktop`（快测，不包含 `project-service.test.ts` 和 `run-service.test.ts`）；完整桌面套件使用 `pnpm run test:desktop:full`，`check:desktop` 也保持完整测试并追加桌面构建，发布前由 `scripts/pre-release-check.sh` 调用。任务验收使用 `scripts/accept-check-fast.sh` 配合 `scripts/accept-and-merge-master.sh`，发布前必须补跑完整套件。
