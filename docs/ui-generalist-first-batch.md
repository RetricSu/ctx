# UI 首批任务草案：延续近期局部调整

状态：待用户审阅，未创建子任务、未派实现、未获设计确认。本文是本次协作的提案，不是已接受 Context 或新设计契约。

## 依据与理解边界

探索基线：`d69176b`，2026-10-07，当前任务 worktree。探索开始时工作区干净。只读过本 worktree 的源码、Git 历史、设计规范和任务列表，没有读取其他 checkout。

历史工具只能提供任务标题，不能读取这些旧任务的完整指挥对话。因此下面对“指挥方式”的总结是由提交差异和任务标题推断，不声称复现了逐轮反馈。

任务标题也提供了直接的指挥片段：`task_07aee9b855` 明确指出 header 的 CTX 要大写、去掉没用的下拉图标、搜索与提醒按钮变小秀气；`task_4b8482a473` 把侧栏收起图标与右上角图标作比较，同时指出过渡不流畅。可以借鉴的是“具体位置 + 可对照的既有部位 + 明确问题”，不能由截断标题推断完整验收过程。

| 证据 | 已落地的具体做法 | 可借鉴的判断 |
| --- | --- | --- |
| `d1ff73d` | 任务行更紧凑，标题 14→13px，分类标签去框、缩小圆角和底色面积 | 辅助导航让出空间，标签不要抢任务标题 |
| `be128c3` | 项目图标 19→16px，描边 1.55，图标栏与文字起点同步对齐 | “秀气”包含尺寸、线重、对齐，不是只缩图标 |
| `48aa5f5` | 项目行从 38→32px，同时补浅暗 fixture、更新密度规范 | 先改具体区域，用同状态标本验收 |
| `5e5dc14` | 项目名 secondary→primary，空项目提示保留 muted 和 regular | 紧凑之后，主要对象仍要清楚；无需把所有文字都变淡 |
| `9138303` | Agent dock 头像 32→28px、glyph 20→16px，收紧高度与行距，名称提亮，去 footer 分隔线 | 减轻辅助 chrome，保留名称与操作的可辨认性 |
| `22ee122` | tray 两层头部合为一条，项目仍可通过 tooltip 获取 | 删除重复层级时保留必要信息的获取路径 |

共同意图的当前判断：收紧导航与辅助控件、减轻框和底块、让标签与状态退后，同时保住主要名称的对比度和完整内容。不是统一把所有字号、颜色或点击区域缩小。

采用约束：`docs/desktop-design-language.md`，参考已落地 Sidebar/Composer 和 `#design-language` 标本。系统字体、语义 token、浅暗主题共用结构；不新写功能 CSS 色值，不新造控件系统。

## 首批顺序与交付方式

| 顺序 | 候选任务 | 交付物 | 依赖与并行 |
| --- | --- | --- | --- |
| 1 | Worktree 管理面板收成紧凑列表 | 局部样式/必要 markup、前后截图、行为检查记录、独立 commit | 推荐先做，校准用户认可的尺度 |
| 2 | 文件审阅头部与内容框减重 | 局部样式/必要 markup、浅暗与长路径截图、独立 commit | 技术上独立；等第一项反馈后再派 |
| 3 | 聊天成员卡头部紧凑化 | 局部样式/必要 markup、成员/direct/Pair 状态截图、独立 commit | 技术上独立；等前项反馈后再派 |

三项均写 `app.css`，不并行写入。用户确认某项后再派给 roster `agent_generalist`；交回后由 `agent_c462fdaa29`（Sentinel）做只读审查，Maestro 对照目标做 Pass/打回判断。技术审查不等于人类最终交付接受，不调用 `accept_task` 或 Context 验证工具代替人类确认。

每项分派都必须附该节九项交接及下方共用验证要求。一次只派一个明确区域；发现行为问题先报告，不能借样式任务扩成重构。只允许编辑指定组件、该区域 CSS 选择器和必要 fixtures。禁止全局替换共享选择器。

## 候选 1：Worktree 管理面板收成紧凑列表

1. **目标 / 当前判断**：让记录更好扫读。截图中设置套框、设置区底部分隔线、独立记录底块和较大留白形成多段卡片感。源码证据是 `.worktree-setting-row` 自带 border/background，`.worktree-modal-settings` 自带分隔，`.worktree-row` 自带 margin/padding/background。视觉减重方向待用户确认，未发现数据功能缺陷。
2. **具体文件 / 状态**：`desktop/renderer/src/components/WorktreeManager.tsx` 的设置区、`WorktreeRow`；`desktop/renderer/src/app.css` 的 `.worktree-modal-*`、`.worktree-setting-*`、`.worktree-row*`；`fixtures.tsx` 的 `WorktreeManagerFixture`。状态包含 primary/active/merged/stale/prunable、可删除/不可删除、busy、无项目、设置开/关。
3. **数据流**：所选项目 → `reload` → `listProjectWorktrees` → snapshot → `WorktreeRow`。删除走 `removeOne`/`removeStale` 后更新 snapshot；设置通过 `onUpdateAppSettings`。这些流程保持现有实现。
4. **已排除方向**：不改 worktree 判定、删除策略或 IPC，现有证据指向呈现层；不把列表改为全新表格，现有数据和动作无需新交互；不全局改 `.context-control-*`，它被其他面板复用。
5. **建议编辑点 / 方案**：设置项变成面板内普通紧凑行，去独立套框与大面积底色；顶部、设置、项目选择区域收紧，保留外层浮层边界。记录改为同一列表内的中性行，标题 primary，分支/大小/状态次要，reason 仍完整保留并允许换行。删除按钮保持至少 compact 控件点击面积；hover/focus 可辨认。仅在 `.worktree-modal` 内覆盖共享头部样式。
6. **范围外**：后端、自动删除、force 条件、全局 Settings/Context 面板、面板开关方式、数据字段与文案语义。
7. **成功 / 验收标准**：前后同状态截图能看见内层卡片减少、空白收紧；名称最清楚，说明可读，busy/disabled/focus 不丢；长分支与 reason 不挤掉删除按钮；所有原有字段和危险操作提示保留。切项目、开关设置、刷新、删除、Escape/遮罩关闭行为一致。
8. **验证方法**：共用检查；截图 `worktree-manager/open`、`settings-worktree-on`、`no-projects`。本节尚缺暗色、长标题/长 reason fixture，应局部补充，再 `pnpm ui:fixtures:list` 确认 ID。fixture 中验证删除只使用模拟 API，不能实际删除项目 worktree。
9. **未确认 / 风险**：用户尚未确认去内层卡片的尺度；暗色和长内容未做此轮视觉验证；共享 context 选择器存在影响其他面的风险，所以必须局部限定；reason 可能含必要安全说明，不能因简洁删掉。

## 候选 2：文件审阅头部与内容框减重

1. **目标 / 当前判断**：让打开审阅后更快看到文件与代码。浅暗截图都显示头部包含 `Preview`、文件名、路径三层，大图标有独立底框；代码区还有内框、圆角和四周留白。`.file-preview-header` 上下 padding 为 `--space-6`，`.file-preview-body` 又增加 margin/border/radius，是目前最可信的呈现层判断。
2. **具体文件 / 状态**：`components/FilePreview.tsx` 的 header、标题、meta、body；`app.css` 的 `.file-preview-header/title/icon/path/header-meta/status/body`；`fixtures.tsx`。`FileTree.tsx` 和 `FilePreview.tsx` 的数据/算法代码只读。覆盖 clean/modified/added/deleted/conflict、loading、binary、长路径、宽侧栏预览及暗色。
3. **数据流**：`FileTree.openPreview` → `previewProjectFile` → preview → `FilePreview`；status/additions/deletions 进入 header，文本进入 diff/highlighting。previewRequest 防陈旧结果，差异预算、高亮门限、展开上下文均保持。
4. **已排除方向**：不改 diff 算法或语法高亮，已有视觉证据与计算性能无关；不统一删除边界，树/代码之间的功能分区仍必要；不把窗口头部高度强行套到导航行。
5. **建议编辑点 / 方案**：去重复 `Preview` 小标题；文件名 primary，路径作为第二行，长路径继续省略且完整值可获取。图标变为较小无底框 glyph；状态降为小点加文案或既有紧凑状态样式，保留增删计数。收紧头部留白，代码区去独立卡片框与大圆角，融入主内容面，保留代码表面、行号、diff 色和必要阅读间距。保留 tree 与代码区分隔。限定该预览区域，不改通用 `.segmented`/`.icon-button`。
6. **范围外**：行点按问 Agent（已有 queued `task_73ac1e92ec`）、代码内容、文件树行为、差异算法、性能优化、IPC、截图外的编辑器功能。
7. **成功 / 验收标准**：同视口前后比较头部更短、代码区域更直接、状态不抢文件名；名称/路径/状态/计数仍可获取，长名称不挤掉关闭按钮；浅暗结构一致；横纵滚动、文件选择、过滤切换、关闭、diff 上下文展开与内容转义保持。
8. **验证方法**：共用检查；截图 `file-tree/preview-open`、`preview-open-dark`、`preview-open-all`，以及 `file-preview/clean`、`long-line`、`changes-context`、`binary`、`loading`。长路径可补局部 fixture；手动验证预览及上下文展开，保留既有 `FilePreview.test.ts` / `FileTree.test.ts` 行为覆盖。
9. **未确认 / 风险**：是否保留 Preview 标签与内部框，等待用户确认；此轮只查看宽侧栏预览浅暗状态，独立/窄屏与各异常态尚未视觉验证；内框移除不得改 overflow/min-height，避免滚动回归。

## 候选 3：聊天成员卡头部紧凑化

1. **目标 / 当前判断**：让成员卡作为会话中的辅助信息更安静。折叠长目标截图中名称、状态、目标分三行；成功状态染整圈边框。源码 `.squad-member-card-copy` 为 grid，状态独占行，`.is-working/success/danger` 使用全卡语义边框。这里的方案是延续 dock 处理的候选，不是已确认设计。
2. **具体文件 / 状态**：`components/SquadMemberCard.tsx` header 展示；`app.css` 的 `.squad-member-card*`；`fixtures.tsx`。`TaskThread.renderTimeline`、tone/label/open 推导只读。覆盖 member/direct/Pair、working/returned/failed/needs permission、长名字/goal、自定义头像与无头像。
3. **数据流**：`TaskThread.renderTimeline` 汇集 member/direct/pair run 和 timeline → `SquadMemberCard` → 现有 tone/label/open/forwardDisabled。卡内包含权限、问题、Pair nails、跟进和向 owner 转发入口，不能更改其状态判断与回调。
4. **已排除方向**：不直接复用 dock 组件，两者行为和信息密度不同；不删状态/goal，用户仍需知道谁在做什么；不做全局 Avatar/状态组件重构，否则会波及主会话与 roster。
5. **建议编辑点 / 方案**：名称与小点/状态文案同一行，目标保留第二行省略与完整 tooltip；短名字状态就近跟随，长名字优先可读且状态不消失。头像保留现有 28px 为起点，缩小视觉 glyph/线重，收紧 header 上下空白和展开正文间距。工作/成功用中性卡边界加状态点，危险与权限提示保留明确文案和必要语义色；保留 header focus 和展开箭头。使用既有状态点样式，局部限定，不改通用 `.run-status-icon`。
6. **范围外**：默认展开规则、Pair 通信/nails、权限/问题回复、followup 发送锁、Stop/forward 状态机、结果卡与整个聊天瀑布流。
7. **成功 / 验收标准**：折叠长目标从三层信息收为名称/状态一行、goal 一行；名称不变淡，普通状态无需染整圈；needs permission/failed 能被明确识别。展开后完整 goal/timeline/问题/权限/操作全部保留；键盘切换、跟进、Stop 和转发条件一致，浅暗/窄宽状态不溢出。
8. **验证方法**：共用检查；截图 `squad-member/collapsed-long-goal`、`working-long-goal`、`direct-returned`、`direct-working`、`pair-card-watching`、`pair-card-nails`、`leader-and-result`。本节需局部补暗色、长名、权限态 fixture；至少手动核对折叠/展开和可用操作。
9. **未确认 / 风险**：并行放名称和状态的方向等待用户确认；折叠浅色已查看，复杂展开/权限/暗色未在本轮验证。头像存在时可能遮蔽原状态 icon，所以新的小点必须仍由现有 tone 驱动；不得新增第二套状态判断。

## 共用验证与打回规则

1. 派前记录当前 HEAD 和工作区状态；用本任务 worktree，缺依赖就在此安装，不切 checkout。
2. 先 `pnpm ui:fixtures:list`，再 `CTX_FIXTURES_PORT=5187 pnpm ui:shot <section/state>`（端口被占时换空闲端口）。必须 read PNG；给用户用 `show_image`，不贴路径充当截图。不启动 Electron 或手写截图脚本。当前基线 PNG 在被忽略的 `.ctx-ui-shots/`，后续可按以上命令重建。
3. 行为验证与静态检查使用 `scripts/accept-check-fast.sh`。快测是 `pnpm run test:desktop`；发布前补完整套件。遇 IPC 沙箱限制按 AGENTS.md 请求所需执行权限。
4. 不新增纯文案/CSS 数值/类名/图标断言，不删除有效行为、可访问性、内容完整性与转义测试。未改行为时用现有覆盖和 fixture 验证；真有交互变更再补有回归价值的行为测试。
5. Generalist 返回独立 commit、干净工作区、改动文件、同状态浅暗前后截图、实际执行的命令与结果、未通过状态。不能以 typecheck 通过替代外观验收。
6. Sentinel 检查允许写入范围、共享选择器影响、行为/语义是否完整、是否偷改状态推导。Maestro 按每项成功标准给出 Pass/打回，说明交接关键判断被截图和实现验证还是推翻；人类保留最终接受权。
7. 打回条件：只统一 token 却没解决画面问题；压低文字/点击面积充当紧凑；移走必要信息；浅暗结构分叉；删有效测试；修改范围外逻辑；缺同状态截图；开放风险会破坏产品操作闭环。打回时指出具体允许写入组件/选择器及需修复的单一问题。

## 本轮自检

原始需求是复盘近期调整方式，提出前几个任务先给用户过目。该阶段自检 Pass：已比对提交、检查现状截图、整理三个有边界的候选，没有提前派实现。关键判断：紧凑与主要名称对比度并存已由提交差异验证；三处候选的呈现层来源已由源码和截图验证；建议方案是否符合用户尺度尚未确认，也没有实现结果可供验收。

搜索结果本轮已看，现有标题/项目/状态层次清楚，暂不列入；避免为了铺开任务制造改动。Context 查询结果为 8 条 active、0 impacted、无候选。本轮未做 Context 变更或 verification。

草案检查：`scripts/accept-check-fast.sh` 经 IPC 权限重跑通过，核心 22/22、桌面快测 854/854，桌面类型检查通过；未新增测试或改 UI 实现。该结果证明基线检查可用，不证明候选样式已实现或已被用户接受。
