# Manager 项目级长期托管（Standing Entrustment）设计

状态：与用户讨论定稿的提案，未实现；不是 accepted Context，不授予任何执行权限。
前置文档：[Manager 持久跟进](manager-project-followups.md)（已实现的首片）、[验证记录](manager-project-followups-validation.md)。本设计在其之上演进，不推翻其确定性派发与持久化基础。

## 1. 要解决的问题

用户的核心诉求：**向 Manager 交代一次，它就持续值守项目**——自动纳入新任务、按目标推进、能验收的验收、只在真正需要人时攒批汇报；同时自己盯着 token 额度调节奏，绝不把用户额度烧穿。没有启动托付时零托管、零 token。

现有首片（manager-project-followups）不满足该诉求的三个结构性原因：

1. **托管绑定显式任务清单**：`create_manager_followup` 要求明确 taskIds，"整个项目"只展开为当前任务快照，新任务永不自动纳入；清单跑完 loop 即终止。
2. **自治粒度为旧场景校准**：每任务终身 2 次动作上限、交付必须人工验收，导致"推一两步就敲门"，体感不像托管。
3. **无资源自我调节**：固定 15 分钟检查间隔，不感知 provider 配额消耗与重置，用户担心"直接没 token"。

非目标：云端常驻（Desktop 退出/休眠即停维持不变）；修改 deterministic core；自动 verify/protect Context；check 失败时验收。

## 2. 设计哲学：赌 LLM 的判断力，不赌无限资源和权力下放

确定性层与 LLM 层的分工重新划定：

- **LLM 负责判断**：任务归不归托管、优先级、该不该修、该不该拆新任务——范围内的判断自由充分下放。
- **确定性层只管资源与权力上限**：授权开关（用户定义的权责）、token 节流器（资源物理约束）、不可逾越的人类边界（check 失败不验收、权限/输入/Context 归人）。这三道闸不是不信任 LLM 的判断，而是授权边界与资源约束，与判断力无关。

由此推论：**让 LLM 判断 ≠ 每次派发都问 LLM**。清单的维护交给 LLM（例行唤醒时批量判断并写回），清单的执行保持确定性（派发器读持久化清单，不召唤 LLM）。token 成本因此有界。

## 3. 托付模型

托付（沿用 `ManagerFollowup` 记录结构演进，不造新概念）：

| 字段 | 语义 |
| --- | --- |
| goal | 人话目标原文（“盯住这个项目，优先语音方向”），范围的表达力就是自然语言的表达力，不设预设规则（不做标签过滤 DSL） |
| standing | 创建时未给显式清单即项目级长期托管：新任务进入分诊，清单永不自动完成，只能由人取消或命中停止条件 |
| taskIds | 当前托管清单，standing 托付由 Manager 维护（见 §4），显式清单托付只随人类指令变化；派发器只读 |
| 授权开关 | 四个独立布尔：**start**（启动任务）、**repair**（原会话有界修正）、**autoAccept**（自动验收）、**createTasks**（拆解并创建新任务）。用户设置，按托付持久化，工具层确定性执行 |
| budgetShare | 内侧预算份额：本托付最多消耗 provider 窗口的百分比（见 §6） |
| stallLimit | 每任务停滞阈值，默认 10，托付时可用自然语言调整（见 §7） |
| 边界/停止条件/来源 | 沿用现有字段与守卫：记录不是新授权、来源必须可恢复、后台回合不得修改开关与预算 |

多托付并存沿用现有规则：同一任务同时只属于一个活跃托付；新任务分诊时由 Manager 判断归属哪一个托付（或不归属）。

## 4. 清单维护：LLM 判断，批量、写回、可翻账

- **新任务触发待分诊（仅 standing 托付）**：项目级（standing）托付存在时，项目内新任务不立即召唤 LLM，只把托付标记为 needs-triage；下一次 Manager 唤醒（例行或事件触发）时批量判断：纳入、排优先级、或明确排除（记入 declinedTaskIds，不再重诊）。一次唤醒处理一批，不按事件逐个烧回合。显式清单托付不自动分诊——它的清单只随人类指令变化，避免为无关任务意外烧 token。
- **Manager 自建任务**：`createTasks` 开关开启时，Manager 可在推进目标中拆解创建任务；自建任务自动进入本托付清单、计入同一节流器与 digest。开关关闭时工具层确定性拒绝。
- **写回即真相**：Manager 对清单的任何修改通过持久化工具落盘（复用 `update_manager_followup` 演进，放开"不能加任务"限制，但**不允许**修改授权开关、预算与 stallLimit——这些只能来自人类消息）。
- **可纠正**：一切纳入/排除/新建进 digest；UI 提供一键排除任务、暂停托付。用户接受 LLM 分诊可能误判的代价（bet），纠正路径必须顺手。

## 5. 派发：确定性执行不变

BoardSupervisor 的 reconcile、single-flight、actionId 预留、回执对账、发送前重验、崩溃恢复全部沿用。变化只有：

- reconcile 的目标选择从"清单内确定性优先级"改为"清单 + Manager 写回的优先级"，派发本身仍不召唤 LLM；
- 新增触发源：needs-triage 标记、节流器档位变化；
- 自动回合的 per-turn 工具 allowlist 按托付的四个开关动态生成，开关外工具确定性拒绝（复用现有 per-turn gate）。

## 6. Token 节流器（governor）：确定性算术，不靠 LLM 自觉

数据基础已存在：每 run 实际 token（`run-conversation.ts` 解析 `totalTokens`）、provider 窗口（`UsageWindow.usedPercent / resetsAt / windowDurationMinutes`）、可信度（`confidence: reported | estimated | unavailable`）。

**成本账本**：不采集逐 run 原始 token（各 runtime 会话文件口径不一、配额窗口本身以百分比计），而是直接以 provider 窗口百分比的观测增量归因：每次观测比较 usedPercent 变化与期间派发的动作数，滚动平均得出"每个动作大约多少个百分点"。这是"学会调节"的全部含义——滚动统计，不是模型智能。

**配速**：派发任何动作前，预估成本（滚动均值，无数据时按 1 个百分点保守估计），对目标 provider 窗口计算配速线 = 基线 + (上限 − 基线) × 窗口经过比例（起步至少留一个动作余量）。注意 construction run 才是消耗大头（一次启动可能数十万 token，Manager 回合仅数千），闸门必须卡在**动作派发**上，不只是检查频率。

**三档**：

| 档位 | 条件 | 行为 |
| --- | --- | --- |
| 正常 | 预估成本在配速内 | 15 分钟基准检查间隔，正常派发 |
| 节流 | 按当前速率将在 reset 前耗尽 | 检查间隔拉长到 60 分钟；先砍贵的：暂停 start 与修正派发（create_task 已被强制 autostart=false，建任务本身不产生运行，不另禁）；验收等便宜回合保留；转 digest-only |
| 停摆 | 窗口剩余低于硬底线（默认 10%）或内侧预算耗尽 | 零自动动作，纯观察与记录，显示"额度保护中 · {resetsAt} 重置后恢复" |

窗口重置（resetsAt 经过或 usedPercent 回落）自动回补恢复正常档。`budgetShare` 是账户级 usedPercent 之内更内侧的一层：托管永远给用户手动使用留余量。

**兜底**：`confidence: unavailable` 或仅本地快照的 provider 退回保守计数预算（每日动作数上限）；运行目标无法映射到任何已知 provider 时同样按计数兜底（metering key `unknown`）。读不到额度绝不视为额度无限，不可映射绝不等于不可计量。

## 7. 停滞检测（取代"每任务 2 次动作上限"）

旧规则数动作总数，会拦住正常攻坚克难。新语义：

- 计数对象：**连续无可观察进展的动作**。进展 = 任务状态变化、新提交/diff、失败指纹变化、owner 会话产生新的可核验输出。任一进展即清零。
- 阈值：默认 10（stallLimit，托付可调）。触发后该任务转 needs_human，附完整尝试历史；不影响其他任务。
- 与节流器分层：节流器防"烧钱太快"（资源），停滞检测防"原地空转"（循环）。Manager 只要还在推进，计数器恒为 0，等于不存在。

## 8. 自动验收（opt-in）

- `autoAccept` 开关开启时，托付内任务进入 delivery_review 且**项目验收 check 通过、无 blocking Context** → Manager 可直接 `accept_task`，来源标记为托管动作，记录进逐任务时间线（"已自动验收，check 通过"）。仅开 autoAccept 未开 repair 时，交付回合不能 message_task_owner——每个开关只扩自己的权。
- 不可协商的硬门禁：check 不可用或失败**永远**不自动验收（等于没有验收）；blocking Context 照旧拒绝。这两条无开关。
- `accept_task` 现有确定性门禁（不可 skipCheck、fingerprint、Context blocker）原样保留；本设计只新增来源授权。

## 9. Digest 与心跳

- **攒批不敲门**：交付待审、权限请求、停滞上报、新建任务记录都进"等你处理"digest，用户打开面板批量处理；托管期间不主动打断，除非整个队列被堵死且只有人能解。自动验收记录保留在逐任务时间线（"已自动验收（项目检查通过）"+ 回执），不进 digest——digest 只聚合待人工事项。
- **心跳行**：面板常驻一行——"值守中/节流中/停摆 · 下次检查 {time} · 窗口 {resetsAt} 重置 · 今日托管消耗 ~N tokens（预算 X%）· M 件等你"。loop 可感知但不打扰。
- sleep 时长成为节流器算出的自适应变量，不再是写死的 15 分钟。

## 10. 不变边界

- Desktop 退出/休眠即停，启动/唤醒先对账（沿用现有恢复逻辑）；tray 常驻可保证关窗不停，云端常驻不做。
- 权限、输入、Context verify/protect 永远归人；后台回合不得修改授权开关、预算、stallLimit，不得扩大托付目标本身（目标变更只能来自人类消息）。
- 原会话不可用转人工、未知副作用不重放、无可靠回执不重试——沿用首片全部守卫。
- 多个自动 Manager 回合仍按项目串行；节流器不豁免 human 回合。

## 11. 相对现有实现的改动清单

| 范围 | 改动 |
| --- | --- |
| `desktop/shared/manager-followups.ts` | 记录增加授权开关、budgetShare、stallLimit、needs-triage 标记、成本账本引用；schema 迁移 |
| `desktop/main/manager-followup-tools.ts` | `update_manager_followup` 放开清单维护（限 Manager 来源、限开关内）；新增分诊写回路径 |
| `desktop/main/board-supervisor.ts` | 新任务 → needs-triage 触发；节流器三档接入 reconcile 与检查间隔；自动验收来源授权；停滞检测取代固定 2 次上限 |
| 新增 `desktop/main/entrustment-governor.ts`（暂名） | 成本账本滚动统计、配速计算、档位状态机、每日计数兜底；纯确定性，可单测 |
| `desktop/main/run-service.ts` / 工具门 | per-turn allowlist 按托付开关生成；create_task 在 createTasks 开关下对自动回合开放 |
| `desktop/main/usage-service.ts` | 只读复用，不改动采集；节流器消费其快照 |
| renderer | 心跳行、digest 队列、一键排除/暂停、节流档位展示；fixtures 覆盖三档与 digest 状态 |

## 12. 实施切片

1. **Slice 1 — 托付模型与清单维护**：记录演进 + 迁移、四开关工具门、needs-triage 触发与批量分诊写回、自建任务开关。行为测试覆盖开关拒绝、分诊批量去重、目标不可后台变更。
2. **Slice 2 — 节流器**：成本账本、配速三档、重置回补、计数兜底、心跳数据源。单测用可控 usage 快照与模拟时钟；不调用真实 LLM。
3. **Slice 3 — 自动验收与 digest**：autoAccept 来源授权、硬门禁回归、digest 聚合与 UI、心跳行。fixtures + `pnpm ui:shot` 验证。
4. 每片独立可交付；Slice 2 不阻塞 Slice 1 的手工验证（无节流器时用保守计数兜底）。

## 13. 验证要求

- 行为测试：开关外工具确定性拒绝、分诊不召唤 LLM 的派发路径、节流三档转换与重置回补、unavailable 兜底、停滞清零语义、自动验收在 check 失败/blocking Context 下的拒绝、暂停/取消/收窄在异步边界生效。
- 真实演示：真实 runtime 完成"托付整个项目 → 新建任务被分诊纳入 → 推进 → 自动验收（check 真实通过）→ digest 呈现"；节流用脱敏的 usage 快照注入演示档位切换，但必须标注为注入，只有自然发生的额度消耗与重置才能证明配速正确。
- 沿用仓库规则：`pnpm run test:desktop` 日常、`scripts/accept-check-fast.sh` 验收、发布前 `check:desktop`；UI 用 fixtures 截图；不以 mock 冒充真实额度或真实恢复。
