# Agent 默认 Runtime：产品与交互定调

- 状态：讨论材料，不是实现规格，不写入 claims
- 粒度：和现在一样，一整份 `RuntimeTarget`（runtime + profile + model + reasoning），不拆开

## 现在其实已经有了

Agent 可以存一份默认 Runtime。任务可以 inherit（跟 Agent）或 override（这一次手选）。解析顺序也有：手选 > Agent 默认 > 应用默认。

Composer 上已经是两枚 chip：左边选谁，右边选怎么跑。

## 实际坏在三件事

1. **新任务会记住你上次手选的 Runtime**，即使已经换了 Agent。所以「Agent 的默认」经常用不上。
2. **Agent 管理页只能选 runtime（Codex / OpenCode / …）**，选不了和 Composer 里一样的 profile / model / reasoning。默认的粒度和覆盖的粒度不一致。
3. **Side chat / Hand off 用的是当前任务的 Runtime**，不是对方 Agent 的默认。给谁派活，没有用谁的默认工具。

字段是对的。要改的是这三处行为，不是新模型。

## 改完应该怎样

和 Linear / Multica / Raft 同一条：默认跟在人身上；这一次手选只覆盖这一次。

- 新任务打开 = 当前 Agent 的默认 Runtime（完整 target）。
- Composer 里改了 Runtime / 模型 = 只钉住这一条任务。下一条新任务回到该 Agent 的默认。
- 新任务还没改 Runtime 就换 Agent = 右边 chip 跟着新 Agent 的默认走。已经改过再换人 = 钉住不动。
- Agent 管理页用和 Composer 同一套选择器，能设完整默认，也能设「没有偏好」。
- 改 Agent 的默认，不回头改已经存在的任务。
- Side chat / Hand off 选中某人，Runtime 落到 *他的* 默认，人仍可再改。

Chip 继续显示 `Codex · gpt-5.5` 这种解析结果。不要在 chip 上写 inherit / override。点开以后，若已经手选过，给一个「用 Builder 的默认」把这一次清掉即可。

## 以后 Agent 建任务，也走这套

```text
create_task({ ownerAgentId, title, runtimeTarget? })
```

省略 Runtime = 用那个 Agent 的默认；传入 = 这一次覆盖。本轮不实现这个工具。

## 不做什么

不改数据模型，不做 CreateTask / 管 Agent 界面，不把 Runtime 写进 Agent 身份，不记跨任务的 Runtime last-used（Access mode 仍可记上次）。
