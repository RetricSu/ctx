# Agent 默认 Runtime：产品与交互定调

- 状态：讨论材料，不是实现规格，不写入 claims
- 粒度：和现在一样，一整份 `RuntimeTarget`（runtime + profile + model + reasoning）

## 优先级

```text
用户在 Composer 里选的 Runtime（会记住，最强）
  > 当前 Agent 的默认 Runtime
  > 应用默认
```

用户手选过，就一直用用户的，直到用户自己改或点回 Agent 默认。Agent 默认只在「用户还没选」时出场。换 Agent 不改用户已经选好的 Runtime。

## 现在缺什么

这套优先级大体现有 Composer 已经在做。真正不一致的是：

- Agent 管理页只能选 runtime 名字，不能设和 Composer 一样完整的默认（profile / model / reasoning）。
- 种子 Agent 都没有默认，所以「用户还没选」时落到的是应用默认，不是某个 Agent 的默认。

## 改完

- Agent 管理页用和 Composer 同一套选择器设完整默认，也可以「没有偏好」。
- 新任务：有用户上次的选择 → 用用户的；没有 → 用当前 Agent 的默认。
- Composer 里再改，只是更新用户选择（仍然最强），并钉在这一条任务上。
- 点「用这个 Agent 的默认」才清掉用户选择，回到 inherit。
- 改 Agent 的默认，不回头改已经存在的任务。

## 这一刀不改 Side chat / Hand off

「问别人、交给别人」在现有产品里只有两处：任务顶栏 Agent 面板里的 Side chat，以及同一处的 Hand off。它们今天默认跟当前任务的 Runtime，也就是用户这边已经选好的——和「用户选择最强」一致。

给对方用对方的默认，留给以后 Agent 给别人建任务。本轮不改这两处。

## Agent 建任务

```text
create_task({ title, accessMode?, ownerType?, ownerId?, placement?, runtimeTarget? })
```

字段对齐人类 New Task Composer。当前仓库；创建后启动首个 run。省略 Runtime = 用 owner 的默认；传入 = 这一次覆盖（squad 不能覆盖）。省略 owner = 当前 Agent。placement 默认 isolated，accessMode 默认 ask。
