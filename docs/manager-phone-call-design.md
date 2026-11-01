# Manager 电话模式与远程语音呼叫方案设计 (Manager Phone Call & Remote Voice Bridge Design)

- 状态：方案设计与技术规范（RFC / Architecture Spec）；非受信任 ctx 声明
- 日期：2026-09-28
- 关联文档：[`manager-auto-delivery-acceptance-design.md`](manager-auto-delivery-acceptance-design.md), [`stt-model-research.md`](stt-model-research.md), [`agent-team-implementation-design.md`](agent-team-implementation-design.md)
- 对应代码：`desktop/main/run-service.ts`, `desktop/main/speech-service.ts`, `desktop/main/agent-prompt-builder.ts`, `desktop/shared/ipc.ts`

---

## 一、背景与问题定义

### 1.1 场景与痛点：从“终端操作员”到“CEO 模式”
在日常高强度的工程与 Agent 协同开发中，用户在经历了长时间的代码编写、任务拆解与上下文调试后，经常处于**高认知负荷与视觉疲劳**状态。
此时用户往往不在电脑前（在路上、散步、抽烟、通勤、或是躺在沙发上），但心里仍牵挂着当前项目的进展：
- 看板上有哪些任务完成了？
- 哪个 Agent 卡住了、需要拍板决策？
- 当前总体进度推进到了哪一步？

在传统的桌面交互模式下，用户必须打开电脑，坐在屏幕前，用眼睛扫描数十行的任务列表、Markdown 报告、diff 视图和错误日志。
然而在真实的高层管理场景中，**CEO 并不去机房盯日志，而是给他的 Project Manager 打一通 2 分钟的电话**：
> **用户**：“喂，现在项目进展怎么样了？”  
> **Manager**：“老板，目前看板上 3 个活。Builder 的重构已经跑通全部单测，随时可以交付；但是 Reviewer 发现了一个权限漏洞被阻塞了，等待你定夺。你想先听哪一个？”  
> **用户**：“权限那个先挂起，你先把 Builder 的交付给验收了，然后让 QA 跑一轮回归。”  
> **Manager**：“明白，Builder 任务已通过门禁并合并，QA 已就位开始回归，大约 10 分钟后出报告。还有其他指示吗？”  
> **用户**：“没有了，挂了。”

**核心需求**：
1. **纯语音闭环（Voice-In, Voice-Out）**：无需读屏、无需打字，模拟最纯粹的打电话沟通体验。
2. **远程直连（Remote Access）**：用户在室外通过简单手机操作即可穿透内网，直接连回家里电脑上常驻的 ctx Manager。
3. **CEO 汇报语气与口语约束**：严禁 Markdown、列表符与代码块，Bottom-line up front（先报结论），干练清晰。
4. **实时打断（Barge-in）**：用户随时开口插话，Manager 必须在 300ms 内闭嘴并转入倾听。

---

## 二、总体架构与技术选型

结合用户对于**体验质感、手机端贴耳防误触、免额外话费成本与安全直连**的偏好，系统采用 **「手机专属 PWA 电话呼叫 + Cloudflare Tunnel 内网穿透 + 本地 Phone Bridge 守护进程」** 的组合架构。当前保留 WSS 的原因、公开竞品选型与 WebRTC 重评条件见 [ADR 0010](adr/0010-phone-transport-and-recovery.md)。

```
 ┌────────────────────────────────────────────────────────┐
 │                   用户手机 (外出在路上)                   │
 │                                                        │
 │ 📱 PWA 应用 ("Manager 专线" 添加至主屏幕)                  │
 │    ├─ 拟物电话通话 UI (绿色接听/红色挂断/波形动画/计时器)  │
 │    ├─ 贴耳息屏 / OLED 全黑防误触模式 (Proximity / Touch) │
 │    ├─ Web Audio API 16kHz PCM 音频采集与播放           │
 │    └─ 轻点开始 / 轻点发送的显式轮次与随时打断          │
 └───────────────────────────┬────────────────────────────┘
                             │  WSS (双向流式安全 WebSocket, 经 TLS)
                             ▼
 ┌────────────────────────────────────────────────────────┐
 │           Cloudflare 边缘网络 (全球 Anycast 节点)          │
 │                                                        │
 │  - 访问入口: https://call.yourdomain.com               │
 │  - 自动管理与终止 SSL/TLS 证书 (手机端麦克风必须 HTTPS) │
 │  - 可选: Cloudflare Zero Trust Access 邮箱验证码拦截     │
 └───────────────────────────┬────────────────────────────┘
                             │  Cloudflare Tunnel 加密长连接 (cloudflared)
                             ▼
 ┌────────────────────────────────────────────────────────┐
 │          家里电脑 (Mac / PC, ctx Desktop 常驻托盘)      │
 │                                                        │
 │  [Phone Bridge 服务模块] (嵌入 Electron Main，端口 4100)│
 │    ├─ 1. HTTP 静态托管 (轻量 PWA 资产与 Web App Manifest)│
 │    ├─ 2. WS 网关与安全鉴权 (PIN 码 / Bearer Token)     │
 │    │                                                   │
 │    ├─ 3. 语音输入流处理 (Audio In)                      │
 │    │       └─ 接入 sherpa-onnx (流式 zipformer + SenseVoice)
 │    │                                                   │
 │    ├─ 4. Manager 业务核心 (Manager Desk)                │
 │    │       ├─ 注入「CEO 电话专属」口头汇报 System Prompt │
 │    │       ├─ 调用看板管理工具 (inspect_floor/task, etc.)│
 │    │       └─ 分句流式吐出回复文本                       │
 │    │                                                   │
 │    └─ 5. 语音输出流合成 (Audio Out)                     │
 │            ├─ 英文 Pocket TTS（sherpa-onnx 原生运行）   │
 │            └─ 响应客户端打断 (清空待播音频队列)           │
 └────────────────────────────────────────────────────────┘
```

---

## 三、关键交互与声学体验设计

### 3.1 手机端 PWA 与打电话仪式感
1. **添加到主屏幕（Add to Home Screen）**：
   - 提供标准的 `manifest.json`，配置 `display: "standalone"`、`theme_color: "#0a0a0c"` 以及高清电话图标。
   - iPhone / Android 用户在 Safari / Chrome 中打开一次后，点击“添加到主屏幕”，即可拥有一个名为 **「Manager」** 的独立 App 图标，打开无浏览器地址栏，宛如原生电话 App。
2. **呼叫接通仪式（AudioContext 解锁）**：
   - 现代移动端浏览器（尤其 iOS Safari）强制要求播放音频必须有明确的用户手势交互。
   - 界面中央设计绿色大圆按钮 **「呼叫 Manager」**。
   - 用户点击后立即解锁 `AudioContext`，同时手机端播放一段逼真的电话回铃音（*“嘟……嘟……”*），2 秒内建立 WebSocket 并接通，平滑过渡到通话中。
3. **听筒模式与贴耳黑屏防误触（OLED Blanking）**：
   - **通信音频会话**：在获取录音权限（`getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })`）后，iOS 和 Android 系统会自动将底层声卡切换到**语音通话模式（Voice Communication Mode）**，声音默认优先走听筒（Receiver）而非公放扬声器，保护汇报隐私。
   - **贴耳防误触**：支持调用现代移动端的 Screen Wake Lock 保持连接；同时提供**「贴耳/防误触全黑模式」**——用户将手机拿到耳边或轻点屏幕空白处，界面立即变为纯黑 OLED 像素（#000000），仅保留极细微的心跳震动反馈，防止脸颊碰到屏幕误触发挂断。

### 3.2 极速响应：分句流式 TTS 管道（首字延迟压缩至 1 秒内）
如果等待 LLM 生成完一整段 100 字的回复再去合成音频，手机端将经历 4~6 秒的漫长死寂，完全丧失打电话的即时感。
因此必须采用**分句流式管道（Sentence-chunked Pipeline）**：

```text
Manager LLM Token 输出:
"The project is on track." ──► [分句检测: 遇句号截断] ──► 送入流式 TTS
                                                    │
                                                    ▼
                                          立即推向手机播放第 1 句音频
"Builder's refactor has passed every test..." ────────► 送入流式 TTS
                                                    │
                                                    ▼
                                          手机无缝排队播放第 2 句音频
```
- **体感效果**：用户说完话后，Manager 在 1 秒左右即开口回应第一句话；在手机端播放第一句时，后台并发合成第二句，整体听觉如同真实对话般流畅。

### 3.3 半双工录音与播放锁定
电话不再让振幅 VAD 猜测用户何时说完。噪声环境和短停顿会让 VAD 误启动、吞掉
句首或把一句话切成两轮；这个判断在目标手机环境里不可靠。

1. **客户端判定**：用户轻点话筒开始录音，再轻点发送。录音期间所有 PCM 都会
   上送，未录音时环境噪声不会触发识别。Manager 正在生成、播放或重播语音时，
   话筒保持禁用并明确提示“请先听完”，避免双方语音重叠。
2. **服务端动作**：
   - Manager 文本流结束后，等待当前轮所有 TTS 切片生成完毕；
   - 向客户端发送 `listening`，客户端仍会等待本地 Web Audio 播放队列清空；
   - 播放真正结束后才重新启用话筒，进入下一轮输入。

### 3.4 专属口头汇报人设（CEO Phone Persona）
在电话通道中，Manager Desk 会被注入专门的阶段指令（Stage Instructions），约束其言语行为：
```text
You are giving the CEO a spoken project update over a phone call.
Always reply in English. Sound like a real person: lead with the conclusion or
exception without announcing that you are doing so, and never use Markdown,
lists, code, or formatting. Use one or two complete, natural sentences under
45 words. If a decision is needed, end with one short question. The transcript
may mix Chinese and English; if a term is unclear, ask one brief clarifying
question instead of guessing.
```

---

## 四、网络通信与安全性设计 (Cloudflare Tunnel)

### 4.1 为什么选 Cloudflare Tunnel？
1. **零公网 IP 要求**：无需向运营商申请公网 IPv4，也不受光猫多层 NAT 限制，家里只要能上网即可。
2. **免费自动 SSL 证书**：iOS Safari 和 Chrome 严格规定：**必须在 HTTPS/WSS（安全上下文 Secure Context）下才允许调用麦克风采集音频**。Cloudflare Tunnel 自动颁发受信任的泛域名 TLS 证书，省去自签证书或 Let's Encrypt 续期的麻烦。
3. **低延迟边缘中继**：客户端直连就近的 Cloudflare Anycast CDN 节点，再由 Cloudflare 骨干内网穿透回 Mac 上的 `cloudflared` 守护进程。

### 4.2 安全防护策略（三道防线）
由于电话模式具备直接查看工程看板甚至调度 Agent 的权限，暴露在公网上必须具备坚固的安全防线：

1. **第一道防线：Cloudflare Zero Trust (可选推荐)**：
   - 在 Cloudflare 控制台配置 Access Policy，访问 `call.yourdomain.com` 时必须输入向管理员邮箱发送的 One-Time PIN 验证码，非本人无法看到任何网页。
2. **第二道防线：ctx 专属 PIN 码鉴权（内置必选）**：
   - 手机首次打开页面时，弹出数字键盘要求输入 6 位个人 PIN 码（在 ctx Desktop 设置中生成）。
   - 验证成功后，服务端下发带有加密签名的 Session Token（存储在手机 localStorage），后续 WebSocket 握手时通过 `?token=...` 验证。
3. **第三道防线：限流与失败锁定**：
   - 连续输入错误 PIN 码 5 次，锁定 IP 15 分钟，防止暴力破解。

---

## 五、WebSocket 双向通信协议规范

通信端点：`wss://call.yourdomain.com/ws/call?token=<SESSION_TOKEN>&callSessionId=<CALL_SESSION_ID>`

`callSessionId` 在一次主动呼叫期间保持稳定。弱网重连使用相同标识时可以立即接管自己的旧 socket，不必等待旧连接的心跳超时；其他通话标识仍受单路通话互斥约束。

### 5.1 客户端 -> 服务端 (Upstream)
| 消息类型 | 格式 | 说明 |
| :--- | :--- | :--- |
| `call:start` | JSON | `{ type: "call:start", repoId?: string }` 呼叫建立或同会话恢复握手 |
| `audio:chunk` | Binary | 原始 16kHz 16-bit 单声道 PCM 裸音频块（每 100ms 一包） |
| `audio:turn_start` | JSON | `{ type: "audio:turn_start" }` 用户轻点话筒，开始一个明确的发言轮次并打断当前播放 |
| `audio:turn_end` | JSON | `{ type: "audio:turn_end" }` 用户轻点发送，服务端开始高质量终稿识别 |
| `audio:vad_end` | JSON | 仅为已缓存的旧版 PWA 保留兼容，不再由新版页面发送 |
| `call:interrupt` | JSON | 旧版独立打断消息，服务端继续兼容 |
| `call:new_chat` | JSON | `{ type: "call:new_chat" }` 释放当前项目的在线 Manager 会话，下一次发言开启全新对话，后续轮次照常复用新会话 |
| `call:end` | JSON | `{ type: "call:end" }` 挂断电话 |

### 5.2 服务端 -> 客户端 (Downstream)
| 消息类型 | 格式 | 说明 |
| :--- | :--- | :--- |
| `call:status` | JSON | `{ type: "call:status", state: "ringing" \| "connected" \| "listening" \| "thinking" \| "speaking" }` 状态流转 |
| `transcript:user` | JSON | `{ type: "transcript:user", text: string, isFinal: boolean }` 实时识别出的用户发言文本（用于屏幕回显） |
| `transcript:agent` | JSON | `{ type: "transcript:agent", textChunk: string }` Manager 回复的文字分句（备查） |
| `audio:start` | JSON | `{ type: "audio:start", sampleRate: number }` 声明随后 PCM 流的采样率 |
| 音频数据 | Binary | TTS runtime 生成回调产出的 16-bit 单声道 PCM 块，手机收到后立即送入 Web Audio 播放队列 |
| `audio:end` | JSON | `{ type: "audio:end" }` 当前分句的音频流结束 |
| `call:interrupted` | JSON | `{ type: "call:interrupted" }` 确认服务端已丢弃播放队列 |
| `call:new_chat` | JSON | `{ type: "call:new_chat", ok: true }` 确认已释放旧会话，下一次发言将开启全新对话 |

---

## 六、工程落地实施规划

### 阶段一：Phone Bridge 服务与桌面生命周期（后端基础）
- **核心文件**：`desktop/main/phone-bridge-service.ts`
- **职责**：
  1. 使用轻量原生 `node:http` + `ws` 启动本地监听（默认端口 `4100`）；
  2. 集成 PIN 码认证与 Token 校验机制；
  3. 与 `TaskRunService.sendManagerDesk` 对接，管理后台 Desk 会话；
  4. 与 `LocalSpeechService` 对接，将前端上送的 PCM 流送入 `SherpaStreamingSpeechProvider`，将 Manager 生成的英文分句送入流式 TTS provider；
  5. 在 `desktop/main/index.ts` 中注册启动与随应用托盘退出的完整生命周期。

#### 已实现的电话时序优化

- 电话专属口语规则只拼进一次通话的首轮用户消息，后续轮次沿用同一个 Manager Desk 会话，只发送本轮转写，避免规则文字反复出现在对话里。
- 口语规则明确允许中英混合转写；术语不确定时先简短确认，不让 Agent 猜测。
- 接通状态只在流式识别与当前 TTS 都完成预热后出现。用户轻点发送后恢复 SenseVoice 整句终稿精修；Zipformer 继续承担实时层，避免把它的 partial 当最终指令发给 Manager。
- 回复首段在 10 字以上的自然标点或 32 字硬上限处尽快开口；后续段尽量保留完整句子，达到句末或 64 字才切分，减少逐逗号重置韵律造成的“播报腔”。
- 电话通道的人设与语音输出统一为英文，并显式使用 Pocket TTS。它由已有的 `sherpa-onnx-node` worker 原生运行，首次通话下载约 98 MB 的官方 int8 模型；Kokoro 仅服务桌面端原有朗读，不是电话回退。PCM 仍由原生异步回调边生成边下发，手机端用 Web Audio 连续排队。
- 手机端改为“轻点开始、轻点发送”，不再根据音量门槛自动开关发言。小于 350ms 的误触不会提交，单轮最长 120 秒；上行降采样继续采用分桶平均，播放保持设备原生采样率。
- Manager 生成、播放或重播时，手机端显示明确状态并锁定话筒；服务端回复结束与本地播放队列清空两个条件同时满足后才允许下一轮发言。
- 手机端保留整次通话的完整滚动字幕，不再截断为两行；最近一条 Manager 语音播放完成后可直接重听。
- PWA service worker 使用 network-first 更新策略，并在激活时删除旧版本缓存；否则手机可能长期执行旧版录音与协议代码，看不到桌面端已经发布的通话修复。
- PIN 验证后，移动端通过鉴权接口读取可用仓库，并在呼叫前选择目标项目；列表包含桌面端固定的默认 Inbox，与桌面侧边栏顺序一致，未携带 `repoId` 的呼叫也回落到该 Inbox。选择会保存在手机本地，二维码携带的 `repoId` 仍可作为初始预选。通话建立后锁定选择，避免中途把同一段会话切到另一个项目。
- 电脑端防休眠保护：Phone Bridge 服务在桌面端处于启用并监听状态时，通过 Electron `powerSaveBlocker.start('prevent-app-suspension')` 阻止整机系统休眠，保持网络通信与隧道常驻存活；同时允许屏幕正常熄屏省电。专线关闭或应用退出时自动释放锁定。
- 未主动挂断时，手机端以最高 10 秒的退避间隔持续重连，不再于 6 次后放弃；回到前台或网络恢复时立即重试。每次呼叫生成独立 `callSessionId`，重连可立即接管同会话的旧 socket，保留所选项目、确切的 `managerRunId`、Manager 对话上下文、手机字幕和累计计时；事件订阅同时按 run 过滤，避免接入断线期间新打开的 Desk。PIN 轮换无条件撤销在线和离线恢复快照。断线时未完成的录音与正在播放的音频会取消，不把残缺轮次补发为有效指令。
- Desktop 托管的 `cloudflared` 意外退出后以 1–30 秒指数退避自动重启，主动停止远程访问则取消待执行的重启。**Quick Tunnel 重启后属于新的配对入口**：如果 hostname 改变，旧手机页面无法透明恢复，设置页会提示重新扫码。需要跨 Tunnel 重启保持固定入口时必须使用固定 Hostname 的命名 Tunnel。

#### 本地语音模型复核（M1 / 16 GB 基线）

| 候选 | 本机可行性 | 通话适配判断 |
| :--- | :--- | :--- |
| **Pocket TTS 100M（电话默认）** | 产品路径缓存后实测：worker 准备 0.50 秒、流式首包 0.60 秒、RTF 0.21；通过已有 `sherpa-onnx-node` 运行约 98 MB 的官方 int8 包 | 用户已选择英文电话，语言限制不再是问题。无需新增二进制或 Python 环境；电话链路固定选择该 provider。 |
| Kokoro multi-lang int8（桌面朗读） | 已随应用运行，模型约 209 MB，Node worker 原生支持流式 PCM | 继续服务桌面端原有多语朗读，但不在电话链路回退，避免实际音色与产品承诺不一致。 |
| Qwen3-TTS 0.6B CustomVoice INT8 | [官方模型](https://github.com/QwenLM/Qwen3-TTS)提供 9 个预置音色；[纯 C 实现](https://github.com/gabriele-mastrapasqua/qwen3-tts)在同款 M1 / 16 GB 上报告热态流式首包约 0.46 秒、RTF 约 0.69，约 3 GB mmap 权重 | 自然度与风格控制最符合 Manager 电话，确定为替换目标；默认切换前必须补齐签名二进制、模型校验/下载、打包和冷启动验收，不能只依赖开发机上的 Python 或手工安装。 |
| CosyVoice 3 0.5B | [官方实现](https://github.com/QwenAudio/CosyVoice)支持中文、双向流式并报告最低约 150ms | 官方高性能部署栈偏 CUDA/Triton，尚无本项目 M1 安装包与持续实时数据，不作为当前默认。 |
| ZipVoice distill int8 | [sherpa-onnx 原生支持](https://k2-fsa.github.io/sherpa/onnx/tts/zipvoice.html)，可沿用现有 Node 运行时，模型约百 MB 级 | 工程切换成本最低且支持中英，但必须绑定有明确授权的参考音频/文本；在完成盲听和首包实测前不应拿示例人物音频做产品默认声线。 |

因此英文电话默认已改为 Pocket TTS，Qwen3-TTS 作为后续高质量可选项。发布验收仍要求：M1 / 16 GB 热态首包小于 600ms、连续生成 RTF 小于 1、冷启动可见且可取消、安装包无需用户手装 Python，并通过英文电话语料盲听。

### 阶段二：手机端轻量 PWA 呼叫界面（前端交互）
- **核心文件**：`desktop/main/assets/phone-pwa/`
- **职责**：
  1. 单文件纯 HTML/CSS/JS 架构，由 Phone Bridge 服务直接静态托管，零外部打包依赖；
  2. 实现拟物化的高端暗色电话 UI（接听按键、呼叫计时器、平滑音频振幅动态波纹）；
  3. 实现纯黑防误触遮罩（OLED 黑屏模式）；
  4. 实现 Web Audio API 播放队列管理与客户端打断监听器。

### 阶段三：桌面端管理面板与 Cloudflare 指引（用户体验收口）
- **职责**：
  1. 在 ctx Desktop 设置（或工具栏）增加 **「Phone Call 专线」** 配置卡片；
  2. 支持开关服务、自定义端口、一键生成/重置 PIN 码；
  3. 生成包含配置好的外网 URL 与 PIN 码的扫码直连二维码，手机相机扫一扫即可一键打开并保存至主屏幕；
  4. 内嵌简单的 `cloudflared` 一键启动脚本与配置指引。

#### 已实现的使用路径

1. 在 Desktop 左下角打开 `Settings`，启用 **Phone Call line**。
2. 若系统尚未安装 `cloudflared`，设置页会显示当前平台的安装命令；macOS 使用 `brew install cloudflared`。
3. 点击 **Create secure phone address**。Desktop 负责启动并托管 Quick Tunnel 进程，成功后实时显示 `https://*.trycloudflare.com` 地址和安装二维码。
4. 手机扫码后输入 Desktop 单独显示的六位 PIN，再从 Safari / Chrome 添加到主屏幕。二维码只包含 HTTPS 地址和当前项目标识，不包含 PIN。
5. 点击 **Stop remote access**、关闭 Phone Call line 或退出 Desktop，都会停止由 Desktop 启动的 Tunnel 进程。

Quick Tunnel 是无需 Cloudflare 账户的临时入口，重启后地址会变化，仅适合个人试用。长期使用应在 Cloudflare 控制台创建命名 Tunnel，把公开 Hostname 指向设置页显示的本地地址，并按第四章启用 Zero Trust Access。

---

## 七、验收标准与质量指标

1. **音频首字延迟**：在家庭宽带正常环境下，从用户轻点发送到手机听筒发出 Manager 第一句声音的时间控制在 **1.2 秒以内**。
2. **轮次隔离**：Manager 正在说话或重播时，话筒不可提交新语音；本地播放队列结束后 **300 毫秒内**恢复可说状态，全程无重叠轰鸣。
3. **断网重连与休眠防护**：手机在 4G/5G 弱网或切换 WiFi 时，WebSocket 具备秒级心跳与持续自动重连；网络恢复后可接管同一通话并保留会话上下文，未主动挂断不因重试次数而永久退出。通话期间不黑屏（除防误触全黑模式外）。
4. **汇报口语化达标率**：在 100 次典型询问场景中，Manager 严禁吐出任何 Markdown 格式符号，口语自然度 100%。
