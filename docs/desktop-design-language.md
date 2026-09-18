# Desktop 设计语言

安静的纸面工作台：墨色行动、点状状态、系统字体。不是 Cobalt 仪表盘，也不是营销页。

本文是后续 UI 的采用契约。视觉 token 在 [`tokens.css`](../tokens.css)，可复用零件在 [`desktop/renderer/src/primitives.css`](../desktop/renderer/src/primitives.css)，标本在 `fixtures.html#design-language`。代表落地面是 Sidebar 与 Composer。

## 审计摘要（2026-09）

现有界面已经收敛成 quiet-neutral，但实现层还停在「能看」：

- `tokens.css` 只覆盖了部分表面/文字；`app.css` 仍引用未定义的 `--accent`、`--success-soft`。
- 80+ 个一次性灰阶 hex，文字层级靠眼估而不是阶梯。
- 圆角 20 档、字重 15 档、字号从 7.5px 到 28px 散落。
- Hallmark 早期 Cobalt 残留（`#5f79df` 家族）实际只承担「进行中 / 侧线」语义，却没有 token。
- 弹出层、列表行、表单各自复制 border / shadow / hover。
- `@fontsource-variable/{inter,space-grotesk,jetbrains-mono}` 已装未用。保持系统字体，除非单独拍板改字体。

这次不重做产品。补齐语言、修未定义 token、把零件和两个代表面接到阶梯上。其余页面按下方清单逐步迁。

## 原则

1. **克制中性。** 纸白表面 + 墨色文字。语义色（成功/警告/危险/进行中）合计不超过表面积的约 10%。不要把 accent 铺成品牌色块。
2. **主行动是反色，不是蓝钮。** Primary = `--surface-inverse`。蓝色只表示 live / working / side-lane。
3. **状态是点，不是徽章农场。** 6–7px 圆点 + 文案。需要标签时用 `.chip`，不要再发明一种 pill。
4. **先 token，后色值。** 新颜色必须先进入 `tokens.css`。禁止在功能 CSS 里新写 hex / 随意 `rgba`。
5. **密度：舒适紧凑。** 侧栏行 38px，图标钮 26/32px，正文 14/1.45。Chrome 用 11–13px，不要再降到 8px 以下。
6. **动效短、少位移。** 120ms / 180ms + `--ease-out`。只做颜色、透明、1px translate。尊重 `prefers-reduced-motion`（已有全局规则）。
7. **可访问。** 交互控件 `:focus-visible` 用 2px `--focus` 环；危险操作同时改颜色和文案，不只靠红。
8. **只做浅色工作台。** 不要在没有产品决定时引入暗色主题或品牌色中性。

## Token 阶梯

| 角色 | 用这些 | 不要做 |
| --- | --- | --- |
| 表面 | `--surface-main/sidebar/subtle/hover/selected/raised/inverse` | 新灰底、玻璃拟态 |
| 文字 | `--text-primary/secondary/muted/faint/inverse/icon` | 再加一个接近的 `#4a4b4d` |
| 边框 | `--border-subtle` 分割，`--border-strong` 控件 | `#eee` / `#dedede` / `#d9d9d9` |
| 语义 | `--accent*` 进行中，`--todo` 待办，`--success*`，`--warning*`，`--danger*`，`--access-full` | 把 accent 当 primary |
| 代码 | `--syntax-comment/keyword/string/number/title/type/meta` | 在功能 CSS 中另写高亮色 |
| 圆角 | `xs 5 / sm 8 / row 10 / md 12 / panel 14 / lg 18 / xl 22 / pill` | 13、15、16、19 一次性值 |
| 阴影 | `--shadow-composer` 输入卡，`--shadow-popover` 浮层，`--shadow-sidebar` 侧栏 | 再写一套 18px 50px |
| 字号 | `2xs 10 / xs 11 / sm 12 / md 13 / base 14 / lg 15 / xl 16 / display 21` | 9px 以下的 chrome |
| 字重 | `regular 400 / medium 540 / semibold 620 / bold 680` | 520、550、560、590、640、650 混用 |
| 间距 | `--space-1`…`--space-8`（4–28） | 每块一个 7/9/11 |
| 控件高 | `--control-xs 26 / sm 30 / md 32 / lg 34`，`--row-height 38` | 新的 27、29、31 |
| 层叠 | `--z-sidebar 20 / titlebar 40 / popover 70 / modal 120` | 42、45、60、80 散落 |

已有 token 的**值冻结**。缺档就加新名字（如 `--radius-row`），不要改 `--radius-sm` 去迁就新组件。

## 零件

现成、优先复用：

| 零件 | 类名 | 用途 |
| --- | --- | --- |
| 主/次/静钮 | `.button-primary` `.button-secondary` `.button-quiet` | 表单和对话框。危险：`.button-quiet.is-danger` |
| 图标钮 | `.icon-button`（`.compact` = 26px） | 工具条、侧栏 |
| 字段 | `.field` + `.field-input` | 输入、textarea、select |
| 菜单 | `.menu-panel` `.menu-item` `.menu-separator` | 弹出层。项目菜单、composer 菜单应对齐这个外形 |
| 状态点 | `.status-dot` + `is-ready/live/todo/attention/danger/idle` | 运行时、任务、提醒 |
| 芯片 | `.chip` + `is-live` | 侧线、过滤、轻标签 |

Composer 是唯一「升起的大圆角输入卡」（`--radius-xl` + `--shadow-composer`）。侧栏行、列表、表单不要复制这张卡。

## 落地规则

写新 UI 或改旧 UI 时按这次序：

1. 看 `fixtures.html#design-language` 和相邻已有状态，确认不是新物种。
2. 用 token，不要新 hex。缺语义就加 token 并在本文件登记。
3. 能用上表零件就用；需要密度微调时在功能类里覆盖 padding/font-size，不要另起一套颜色。
4. 弹出层：`--border-strong` + `--radius-panel` + `--surface-popover` + `--shadow-popover`。
5. Hover = `--surface-hover`，选中 = `--surface-selected`，不要第三个灰。
6. 焦点：全局 `:focus-visible` 已够；自定义焦点用 `--focus` / `--focus-ring`。
7. 一次只改当前功能面。禁止顺手重刷无关页面。
8. 用 fixtures 的 `#组件/状态` 或 `?shot=` 看效果，不要截整页目录。

## 代表面

- **Sidebar** — 导航密度、选中行、状态点、dock 弹出层。侧栏是安静索引，不是彩色卡片墙。
- **Composer** — 主输入、附件、权限/所有者菜单、发送钮。它定义「升起的控件」；侧聊输入应对齐它的边框和占位色，而不是再发明一张卡。

## 采用清单

后续改到某块界面时勾：

- [ ] 该文件不再引入新的 hex / 裸 `rgba`（可用 `color-mix(..., var(--token))`）
- [ ] 圆角、字号、字重、间距落在阶梯上
- [ ] 按钮/菜单/字段/状态点复用零件类
- [ ] 进行中/侧线走 `--accent*`，成功/警告/危险走对应语义 token
- [ ] 焦点可见，危险操作有文案
- [ ] 只打开相关 fixture 状态做目视，不为这次改动截整页
- [ ] 未改字体栈、未引入暗色、未把 accent 当 primary

仍待迁（有意留下，避免无边界重做）：对话气泡与 markdown、交付审查、Agent Manager、Task floor、文件树。下次改这些文件时按本清单收口。

## 明确不做

- 把 Inter / Space Grotesk 接进产品（依赖可留，决策未做）
- 暗色主题、品牌色中性、大面积 Cobalt
- 为「设计系统」建组件库或 Storybook
- 改 token 已发布的值来迁就一个新控件
