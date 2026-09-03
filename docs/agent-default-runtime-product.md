# Agent 默认 Runtime：产品功能与交互定调

- 角色：产品与交互定调，不是实现规格
- 日期：2026-09-03
- 依据：当前 Desktop 的 Agent / Composer / Runtime 实现，以及
  [`agent-team-product-principles.md`](agent-team-product-principles.md)、
  [`agent-team-implementation-design.md`](agent-team-implementation-design.md)
- 参考：Linear、Multica、Raft 的「身份默认 / 这一次覆盖」
- 状态：讨论材料。不写入 accepted ctx claims，也不在本轮改代码

这一刀只定一件事：

> Agent 是谁在干活。Runtime 是这次用哪套引擎。
> Agent 可以有一个默认 Runtime；Composer 里人手动选了，就只覆盖这一次。

它是后面「Agent 管 Agent、Agent 建 Task」的第一块砖，但那些能力不在这一刀里做。

## 1. 为什么现在定这个

后面要让 Agent 给别的 Agent 派活。派活时必须有一个不需要人每次点选的执行默认值，否则：

- 人会把 Runtime 当成 Agent 的一部分，换模型等于换同事；
- Agent 创建任务时不知道该用谁的引擎；
- Composer 的 last-used 会压过「这个人通常用什么」，身份形同虚设。

所以先把 **谁** 和 **怎么跑** 的关系说清楚，再谈编排。

域模型其实已经有了：`AgentDefinition.runtimeDefaults`、`TaskRecord.runtimeSelection.inherit | override`、解析顺序 `task override > agent default > workspace default`。缺的不是字段，是产品规则和 Composer 交互——现在跑起来更像 Cursor 的「记住上次模型」，不像一个有默认工具的团队。

## 2. 从参考产品借什么

三家都把「默认」放在身份或模板上，把「这一次」放在创建入口。都不把 last-used 做成压过身份的全局状态。

### Linear：默认是静默的，改字段就是覆盖

- 人（Assignee）和执行属性分开。Issue 创建时，Team / Template 的默认值直接填进字段，看起来就是普通已填项，没有 `INHERITED` 横幅。
- 用户改一个字段，只改这一条 Issue。改 Team 默认，不会回头改写已有 Issue。
- 回到默认是次要动作，不是模式切换。
- Agent 在 Linear 里也是可指派的身份；Issue 不负责挑模型。

要借的：Composer 不教用户 inherit/override；换谁、在还没碰 Runtime 时，跟着新的谁走；改过之后就钉住这一次。

### Multica：Who 和 How 是两枚 chip

- 会话上同时能看到 Agent 和模型 / runtime。
- 换 Agent，通常换到这个人常用的后端；用户在这条会话里另选，只钉这一条。
- 并行会话各自有执行目标，不共用一个全局 last-used。

要借的：Composer 上谁和怎么跑并排、互不吞并。换 Runtime 永远不换 Agent。

### Raft：派给谁，就用谁的默认工具

- Agent 绑一套常用后端。给某人开工，默认用 *他的* 工具，不是沿用当前会话的工具。
- 会话级覆盖是显式的、可还原的。

要借的：咨询、交接、以后的「给 B 建任务」，默认都落在 *目标 Agent* 的 Runtime 上，而不是当前任务的 Runtime。

### 明确不借

- **Cursor**：全局记住上次模型。这是当前 Composer 的实际行为，也是这次要拆掉的。
- 把 Runtime 写进 Agent 名字或把 Agent 菜单和模型菜单合成一个。
- 在 Chip 上标注 `Agent default · …`。Linear 不会在 Assignee 旁边写 `Default assignee`。

## 3. 一句话规则

**没碰过 Runtime，就用这个 Agent 的默认；碰过，就只对这一次生效。换 Agent 时，没碰过就跟着走，碰过就钉住。**

用户语言里不要出现 inherit、override、workspace default。内部可以继续用这些词。

## 4. 对象怎么切

继续沿用已有分层，不新造概念：

| 问题 | 对象 | 用户看见的 |
| --- | --- | --- |
| 谁在干活 | Agent | Composer 左侧 Agent chip |
| 这次用哪套引擎 | RuntimeTarget（runtime + 可选 profile / model / reasoning） | Composer 右侧 Runtime chip |
| 这个人通常用什么 | `agent.runtimeDefaults` | 只在 Agent 管理里编辑 |
| 这一次是否不用他的默认 | `task.runtimeSelection` | 不写字；用「是否改过 chip」表达 |

「默认 Runtime」在产品上 **以 Runtime（harness）打头**：Codex / OpenCode / Pi / Dsh。这是贵的选择，也是用户说的「runtime provider」。Model / reasoning 可以一起记在 Agent 上，但不是这一刀的主角；只设 Runtime、model 留空，是常见情况，表示「用该 Runtime 自己的默认模型」。

Agent 没有偏好时（`runtimeDefaults = null`），落到应用的 workspace default。Composer 仍然显示解析后的名字（`Codex · Default`），不显示「Workspace default」。

种子 Agent（Generalist / Builder / Reviewer / QA）保持 `runtimeDefaults = null`。产品能力是「Agent *可以* 有默认」，不是我们替用户假装已经选好了。

## 5. 优先级（给人和给未来的 Agent 工具同一套）

解析一次执行目标：

```text
这一次显式指定的 Runtime
  > 这个 Agent 的默认 Runtime
  > 应用 workspace default
```

以后 `create_task` 也走这套：省略 Runtime 就是继承目标 Agent 的默认；传入 Runtime 就是这一次覆盖。人在 Composer 里点选，和 Agent 在工具参数里传入，是同一条合同。

约束：

1. **换 Runtime 不换 Agent。** 身份和引擎分开。
2. **改 Agent 默认，不改写已有任务。** 和 Linear 改 Team 默认一样。已创建任务保持当时的选择；用户可以在该任务上点「用 Builder 的 Runtime」重新绑定。
3. **第一次 Agent Run 冻结这次用的目标。** 历史 run 不随以后的 Agent 编辑而变。
4. **不可用就不默默换。** Agent 默认的 Runtime 没装、不兼容，停在待选 / needs attention，不偷偷落到别的 harness。
5. **Last-used 不能压过身份。** 上一条任务改过 Runtime，下一条新任务仍从当前 Agent 的默认开始。Access mode 可以继续记上次——那是人的安全习惯，不是 Agent 的属性。

## 6. 交互定调

### 6.1 Composer：默认静默，改即覆盖

新任务和已有任务共用同一套 chip，谁 / 怎么跑继续并排：

```text
[+]  [Ask ▾]  [● Builder ▾]                 [Codex · Default ▾]  [mic] [↑]
```

**继承中（没碰过）：**

- Chip 只显示解析后的 `Codex · Default`，**不要**前缀 `Agent default ·`。
- 打开菜单就是 Runtime / Model / Reasoning，不要再挂一条「正在使用 Agent 或 workspace 默认」的说明。
- 改其中任一字段 → 这一次变成覆盖。Chip 文案仍是解析结果，不换一种「覆盖皮肤」。

**覆盖中（碰过）：**

```text
┌─────────────────────────────┐
│ Runtime     Pi            ▾ │
│ Model       k3-256k       ▾ │
│                             │
│ 用 Builder 的 Runtime        │
└─────────────────────────────┘
```

- 「用 Builder 的 Runtime」是次要动作，用人名，不用「Use Agent default」。
- 点它：清掉这一次覆盖，chip 回到该 Agent 当前的默认。

**换 Agent（仅新任务；已有任务的负责人不能从 Composer 换，交接走 Hand off）：**

| 这一次的 Runtime | 换到 Reviewer 之后 |
| --- | --- |
| 没碰过 | chip 跟着 Reviewer 的默认走 |
| 已经改过 | chip 钉住，仍是覆盖 |

这就是 Linear 的「没改过的字段跟着模板，改过的字段不跟着换」。

**已有任务：**

- Agent chip 锁定。
- Runtime 仍可在允许的状态里改；改了就是该任务的覆盖。
- 会话中途换 harness，保持现有「下次发送才切、带 handoff brief」的行为，文案继续讲切换，不要借机讲 inherit。

### 6.2 Agent 管理：默认只在这里编辑

Composer 不负责教用户「默认是什么」。默认只出现在 Agent 编辑页。

不要再用单独的 Runtime `<select>`。用和 Composer 同一套 Runtime 选择器，外加明确的「没有偏好」：

```text
Default runtime
[ Codex · Default                    ▾ ]
New tasks for Builder start here.
You can still pick another runtime in the composer.

○ No preference — use app default
```

这一页才允许出现 default 这个词。辅助句要写清两件事：新任务从这里开始；Composer 仍能覆盖一次。

常见操作是只选 Runtime、模型留空。不要强迫人在管理页把模型也定死。

### 6.3 咨询和交接：用 *对方* 的默认

Side chat / Hand off 选中 Agent B 时，Runtime 选择器应落到 **B 的默认**，而不是当前任务的 Runtime。用户可以再改，那是这一次咨询或新任务的覆盖。

否则「问问 Reviewer」会继续跑在 Builder 的 Codex 上——和 Raft「派给谁就用谁的工具」相反，后面 Agent 给别人派活也会学错。

这一条与 Composer 是同一条规则，定调时算在范围内；实现可以同 PR 或紧随其后，不要另起一套优先级。

### 6.4 默认 Runtime 不可用

Chip 进入待处理，而不是显示成另一个 Runtime：

```text
[Builder ▾]     [Codex unavailable ▾]
```

打开菜单：说明 Builder 的默认 Runtime 当前不可用，让人另选（另选 = 这一次覆盖）或去装 / 修该 Runtime。创建任务时不要 silently fallback。

### 6.5 不要做的视觉

- Chip 上的 `Agent default ·` 前缀
- inherit / override 当作用户能见的模式
- 把 Runtime 缩略写进 Agent 菜单的第二行（谁和怎么跑会再次粘连）
- 为覆盖态做一套高亮皮肤；内容已经是「这次用什么」，够了
- 新任务记住上次覆盖过的 Runtime

## 7. 给「Agent 建 Task」留的合同

本轮不实现工具。但交互一旦定调，工具参数就必须长这样，否则以后会把 Composer 和 Agent 工具做成两套产品：

```text
create_task({
  ownerAgentId,          // 谁负责
  title,
  runtimeTarget?: …      // 省略 = 用该 Agent 的默认；传入 = 这一次覆盖
})
```

人能看见的结果也应能区分：

- `Reviewer · Codex` — 在用 Reviewer 的默认
- `Reviewer · Pi` — 这一次不用他的默认（不必写 Override，点开能回到「用 Reviewer 的 Runtime」即可）

`CreateAgent` 同理：可以带 `runtimeDefaults`，省略就是没有偏好。权限、人审、不能提权，仍按现有工具草案，不在这一刀展开。

## 8. 现状对照（代码如此，不是感觉）

这些是当前交互和规则打架的地方，定调就是为了改它们：

1. **Last-used 压过 Agent。** 项目级 `localStorage` 记下 `runtimeOverride: true`。只要某次改过 Runtime，之后的新任务继续覆盖，即使已经换了 Agent（`App.tsx` 的 `persistProjectComposerPrefs` / `newTaskRuntimeOverride`）。
2. **换 Agent 不带动 Runtime。** `onAgentChange={setSelectedAgentId}` 只换人。覆盖开着时，选 Reviewer 仍用刚才 Builder 的引擎。
3. **Chip 在教工程词。** 继承态摘要是 `Agent default · OpenCode · Default`；菜单里是 “Using the Agent or workspace runtime default.” / “Use Agent default”。
4. **Agent 管理页的默认不完整。** 只有 runtimeId 下拉，不能表达「只定 Runtime、模型随 Runtime」，也和 Composer 不是同一套控件。
5. **咨询 / 交接从当前任务 Runtime 起。** `WorkflowRail` 的 `actionRuntimeTarget` 初始值是 `task.runtimeTarget`，换目标 Agent 也不会改。
6. **种子 Agent 全是 `runtimeDefaults: null`。** 字段在，产品意义上「这个人通常用什么」还不存在；再叠 last-used，用户更不可能形成「Agent 有默认工具」的心智。

域解析函数 `resolveRuntimeTarget` 和任务创建时的 inherit/override 写入是对的，应当保留。要改的是 Composer 的 last-used、换 Agent 的跟随、管理页和咨询入口的默认来源，以及用户看得见的词。

## 9. 这一刀不做什么

- 不实现 `CreateAgent` / `CreateTask` 工具
- 不做 Agent 管 Agent 的界面
- 不并行多 Run
- 不把 Runtime 写进 Agent 身份
- 不在这一刀做 usage / quota
- 不改像素级视觉风格；结构对了再用 fixtures 看 Composer chip
- 不把本文写成 claims

## 10. 若进入实现，应看到的行为

实现另开任务。验收只看这些用户可感知的变化：

1. 给 Builder 设默认 Codex 后，新任务 Composer 打开就是 Codex，chip 上没有 “Agent default”。
2. 在 Composer 改成 Pi 再发送，该任务钉在 Pi；下一条新任务（同一 Agent）回到 Codex。
3. 新任务还没改 Runtime 时换到 Reviewer，chip 跟着 Reviewer 的默认走；若已经改过再换人，chip 不动。
4. Agent 管理里能设「没有偏好」或一个 Runtime（模型可空），文案说明 Composer 仍可覆盖。
5. 已有任务不会因为后来改了 Agent 默认而换引擎。
6. Side chat / Hand off 选中某人时，Runtime 落到 *他的* 默认。

配套：去掉新任务对 `runtimeOverride` 的跨任务记忆；Access mode 的 last-used 可以留。加 Composer 继承 / 覆盖 / 换 Agent 跟随 的 fixtures，不要扫整页。
