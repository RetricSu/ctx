# 本地流式语音模型调研：电话 STT / TTS

> 调研日期：2026-09-01
> 范围：当前 ctx Desktop 语音链路代码（`desktop/main/speech-*.ts`、
> `desktop/renderer/src/hooks/useVoiceInput.ts`、ADR 0007），以及 Hugging
> Face、sherpa-onnx、whisper.cpp、transcribe.cpp、各模型官方页面。
> 本文是研究和替换建议，不改动代码；文中数字均来自当日抓取的官方资料，
> 来源见文末附录。未经实测的结论都标注为"待验证"。

> **2026-09-01 更新：P1 已落地。** 默认 STT 已换成本文首选方案：sherpa-onnx
> 流式 zipformer 中英双语模型出实时部分 + SenseVoice 整段精修出终稿，经
> `speech-worker.ts` 的新流式消息族（stream-prepare/start/chunk/end/cancel）
> 驱动；渲染进程用 16 kHz AudioContext + ScriptProcessor 以 int16 PCM 块推送，
> 输入框下方实时显示灰色 partial。`CTX_STT_ENDPOINT`（whisper.cpp）与
> `CTX_STT_PROVIDER=transformers`（旧 whisper-small 批式）仍保留为备选。
> 质量验收：`pnpm run build:desktop && pnpm exec tsx desktop/main/speech-quality-smoke.ts`——
> 驱动真实构建产物，8 条样本（5 条真人录音含中英混说 + 3 条 Kokoro 合成语音）
> 双层 CER 全过；三次连跑结果稳定。实测发现两点已处理：greedy_search 对部分
> 合成英语音频会锁死在全 blank（换 modified_beam_search 修复）；Kokoro 输出为
> 24 kHz（验收脚本内重采样到 16 kHz 再喂流）。

## 2026-09-29 电话链路复核：Pocket TTS 与 Qwen3

前一版结论过度偏向“项目里已经接好的 sherpa/Kokoro”，没有把 Apple Silicon
上已经成熟的新 runtime 和这台目标机器的真实表现摆在首位。本节覆盖旧结论；
旧章节保留用于解释现有实现的演进。

目标机器是 **MacBook Air M1、8 核、16 GB**。以下数字分为两类：标为“本机”
的是在该机器上、使用已经缓存的模型实测；其余明确标为上游数据。

| 用途 | 候选 | 流式形态 | M1 / 16 GB 结论 | 决策 |
| --- | --- | --- | --- | --- |
| 英文 TTS | **Pocket TTS 100M** | 原生逐块输出 | **产品路径实测**：缓存模型后 worker 准备 0.50s，首包 0.60s；生成 3.44s 音频耗时 0.73s，RTF 0.21。独立 Rust/Candle 冷进程基准首包 0.50s、RTF 0.62、峰值 RSS 约 0.75GB | **英文电话默认**。通过项目已有 `sherpa-onnx-node` worker 运行官方 int8 包，不增加 sidecar |
| 多语 TTS | Qwen3-TTS 0.6B | 原生双轨流式 | 本机 MLX 8-bit：加载 4.73s；热态首包 0.74s，RTF 1.19。上游纯 C/Metal 在同款 M1 报告热态首包 0.469s、RTF 约 0.60 | 质量/风格上限更高，但当前 MLX runtime 不够快；若以后恢复中文，优先验证纯 C/Metal，不直接带 Python/MLX 进安装包 |
| 实时 STT | 当前中英 Zipformer int8 | 真流式 Transducer | 已在产品运行，低资源、增量稳定；精度有限 | 继续负责讲话中的即时反馈，不承担最终文本质量 |
| 终稿 STT | **Qwen3-ASR 0.6B** | 官方模型支持流式；Apple MLX 社区 runtime 有增量实现 | **本机 MLX**：10.05s 中英混说离线热态 2.85s，RTF 0.283，文本完全命中参考；实验流式首结果 1.21s，但尾部精修出现重复/改错，不能替换实时层 | **高质量终稿首选**；先作为松手后的第二遍识别，保留 Zipformer partial。正式接入要做 sidecar 打包和真实电话语料 CER 验收 |
| 终稿 STT | SenseVoice int8（当前） | 非流式，整段快速识别 | 已随产品交付，约 166MB；电话旧代码却显式跳过了它 | 立即恢复电话终稿精修，作为 Qwen3-ASR sidecar 落地前的稳定默认 |

### 为什么现在选 Pocket TTS

- 用户已决定电话回复统一使用英文。Pocket TTS 当前官方语言包括英语、法语、
  德语、葡萄牙语、意大利语和西班牙语，仍不含中文；这个限制不再阻塞电话场景。
- 官方实现是 100M、CPU 优先、真流式，官方给出的首包约 200ms；本机现有
  Rust/Candle 端口实测也达到 0.50s 冷首包和 0.62 RTF，说明不是纸面候选。
- 相比 Qwen3-TTS，Pocket 的体积、常驻内存和运行时复杂度都更适合电话专线。
  Qwen3-TTS 保留为更自然、更可控但更重的“高质量声音”选项。

实际接入没有引用开发机上的 `/Users/.../Desktop/pocket-tts-rust`。项目已有的
`sherpa-onnx-node@1.13.6` 原生支持 Pocket，speech worker 复用既有的受限下载、
解包和目录校验流程获取约 98 MB 的官方 int8 模型，并读取模型包内的 `bria.wav`
作为参考音色。电话专线显式选择 Pocket provider；Kokoro 只保留给桌面端原有
朗读能力，不在电话链路静默回退。首次实测下载并准备共 20.9s；缓存后新 worker
准备 0.50s。WebSocket PCM 协议无需改变。

### STT 的正确组合不是“让一个大模型包办一切”

本机测试说明 Qwen3-ASR 0.6B 的**离线终稿**已经很强，但 Apple MLX 的实验
流式解码还会在收尾时重复和改错；而 Zipformer 的优势正是持续增量、资源小。
因此电话链路采用两遍结构：

1. 录音期间由 Zipformer 处理 PCM，保留未来实时字幕能力；
2. 用户轻点发送后，由终稿模型重跑整段；当前启用 SenseVoice，下一阶段换成
   常驻 Qwen3-ASR 0.6B sidecar；
3. 前端不再用振幅 VAD 猜测轮次。用户轻点开始、轻点发送，环境噪声不会自行
   开启一次错误识别，短停顿也不会把一句话切碎。

### 本次本机基准的可复现口径

- Pocket TTS 基准：本机已有 `pocket-tts-cli` Rust/Candle release，CPU、Alba
  voice、raw PCM streaming；首包以 stdout 第一块到达时间计，RTF 包含冷模型
  加载。产品接入则使用 `sherpa-onnx-node` 与官方 int8 模型包。
- Qwen3-TTS：`mlx-audio 0.4.2`，`Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit`，
  Vivian、Chinese、0.5s streaming interval；同一进程连续两次，以第二次为热态。
- Qwen3-ASR：`mlx-qwen3-asr 0.3.2`，官方 0.6B 权重，10.05s 的 sherpa 中英
  混说测试音频；同一 session 连续两次，以第二次为热态。

主要新来源：

- Pocket TTS 官方仓库：`https://github.com/kyutai-labs/pocket-tts`
- Qwen3-ASR 官方仓库：`https://github.com/QwenLM/Qwen3-ASR`
- Qwen3-TTS 官方仓库：`https://github.com/QwenLM/Qwen3-TTS`
- Qwen3-TTS 纯 C/Metal runtime 与 M1 benchmark：
  `https://github.com/gabriele-mastrapasqua/qwen3-tts`
- sherpa-onnx 两遍识别官方示例：
  `https://github.com/k2-fsa/sherpa-onnx/blob/master/python-api-examples/two-pass-speech-recognition-from-microphone.py`

## 结论先行

直接回答"哪个模型质量好、能流式、普通机器跑得动"：

1. **首选落地：sherpa-onnx 在线识别（流式 zipformer 中英双语）做实时部分，可选
   SenseVoice 做停止后的终稿润色。**
   - `sherpa-onnx-node@1.13.6` 已经是项目依赖（Kokoro TTS 在用它），同一个包
     自带 `OnlineRecognizer` 真流式 API 和 `OfflineRecognizer`，npm 上 1.13.6
     就是最新版，零新增运行时依赖。
   - 流式模型 `sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20`
     int8 全套约 190 MB，CPU 上数倍于实时，中英混说不用切模型。
   - SenseVoice-small int8 约 166 MB，中/英/日/韩/粤，非自回归架构延迟极低，
     官方 benchmark 中文明显优于 Whisper 系列——适合做"边说边出字（zipformer）
     + 松手出一版高质量终稿（SenseVoice）"的双层结构。
   - 模型分发可以直接复用 speech-worker.ts 里 Kokoro 的 tar.bz2 下载/解压/校验
     模式。

2. **质量天花板（中期方向）：Qwen3-ASR-0.6B，经 transcribe.cpp 跑 GGUF。**
   - 当前开源 ASR 质量第一梯队：LibriSpeech test-clean WER 2.11%（Q8_0），
     30 种语言自动检测、外加 22 种中文方言，中文是原生强项。
   - 普通机器可跑：transcribe.cpp 官方实测 M4 Max CPU 16.5 倍实时、老机器
     Ryzen 4750U CPU 4.3 倍实时；Q8_0 模型 811 MB。
   - 短板：transcribe.cpp 里目前只有批式（模型卡标注 `streaming: false`），
     官方流式推理走 vLLM。适合先做"松手后高质量转写"或本地 sidecar 服务，
     等 transcribe.cpp 的流式支持落地。

3. **流式体验天花板（观察项）：Voxtral Mini 4B Realtime 2602。**
   - Mistral 2026-02 发布，原生流式架构（因果音频编码器 + LLM），延迟可在
     240 ms–2.4 s 之间配置，480 ms 延迟下质量对齐一流离线模型，13 种语言含
     中文；transcribe.cpp 已支持它的流式推理且流式下内存恒定。
   - 但 4B 参数对"普通机器"的纯 CPU 太重，M 系列 Mac + 量化版可用。作为未来
     升级路线关注，不作为本期替换目标。

4. **一票否决清单**：NVIDIA Parakeet v3（25 种欧洲语言，无中文）、Moonshine
   （英语）、Kyutai STT（英/法）、Nemotron 3.5 ASR Streaming（中文只在第二
   梯队"broad-coverage"，非最高精度档）、Dolphin（多语言但是批式 CTC）。
   它们不满足"中英双语 + 流式"的交集。

5. **一行止血（如果这周就要改善）：把 Transformers.js 的模型 id 从
   `onnx-community/whisper-small` 换成 `onnx-community/whisper-large-v3-turbo`
   （有现成 ONNX），质量立刻上一档；但它仍是批式、约 1.6 GB 量化体积，治标不治本。**

## 现状盘点：为什么现在效果差

当前链路（见 ADR 0007 与代码）：

- 默认 STT 是 `onnx-community/whisper-small`，Transformers.js q8/CPU，在
  `desktop/main/speech-worker.ts` 的 worker 线程里跑；首次使用下载约 260 MB。
- 工作方式是**纯批式**：`useVoiceInput.ts` 用 MediaRecorder 录完（上限
  120 秒），转成 16 kHz 单声道 PCM WAV，整个 buffer 一次性过 IPC 交给主
  进程，模型跑完才返回全文。用户说话期间没有任何中间反馈。
- 语言检测靠向 Whisper 生成器里手抠 language token（`detectSpeechLanguage`），
  再做繁转简。
- 备选路径是 `CTX_STT_ENDPOINT` 指向用户自架的 whisper.cpp `/inference`。

体验差的三个结构性原因：

1. **模型小且旧**。whisper-small 只有 244M 参数，再叠 q8 量化，中文识别率
   与 2024 年后的中英专精模型（SenseVoice、zipformer-zh、Qwen3-ASR）差距
   明显；专有名词、中英混说、短句指令尤其容易错。
2. **批式无流式**。说完要等整段推理完，短语音也要经历"录音→转码→整段推理"
   的全链路延迟。
3. **CPU 上的 Whisper 自回归解码本身就慢**，chunk_length_s=30 + stride 的
   长音频切块策略对几分钟内的语音指令是过剩设计。

## 候选模型全景（2026-09-01 时点）

按"普通机器本地可跑"过滤后的全量对比：

| 模型 | 量化体积 | 真流式 | 中文 | 质量定位 | 普通 CPU | 集成路径 |
| --- | --- | --- | --- | --- | --- | --- |
| whisper-small q8（现状） | ~260 MB | 否 | 弱 | 基线：差 | 轻松 | 现状 |
| streaming zipformer 中英双语 2023-02-20（sherpa） | ~190 MB int8 | **是** | 好 | 日常听写够用 | 数倍实时 | sherpa-onnx-node（已在依赖里） |
| streaming zipformer zh int8 2025-06-30（sherpa） | ~132 MB 包 | **是** | 仅中文（多中文语料训练） | 中文好于 2023 双语版（待验证） | 轻松 | 同上 |
| streaming paraformer 中英双语（sherpa） | int8 模型在约 1 GB 合集包内 | **是** | 好（带标点/ITN） | 日常听写够用 | 轻松 | 同上 |
| SenseVoice-small int8（2024-07 / 2025-09 刷新版） | ~166 MB 包 | 否（但非自回归、可切块伪流式） | **强**（中/英/日/韩/粤） | 远超 whisper-small | 数倍实时 | sherpa-onnx-node OfflineRecognizer |
| Qwen3-ASR-0.6B | 811 MB Q8_0 | transcribe.cpp 里暂无；官方 vLLM 有 | **强**（30 语言 + 22 中文方言） | 开源第一梯队，WER 2.11%* | M4 Max 16.5x RT；Ryzen 4750U 4.3x RT | transcribe.cpp sidecar |
| Qwen3-ASR-1.7B | 2.08 GB Q8_0 | 同上 | 强 | WER 1.61%*，开源 SOTA | 轻负载可跑，偏重 | 同上 |
| Voxtral Mini 4B Realtime 2602 | BF16 ~8 GB；GGUF 量化可降 | **是**，原生架构，延迟 240 ms–2.4 s 可配 | 支持（13 语言之一） | 流式里质量天花板，WER 2.08%* | 纯 CPU 吃力；M 系列可 | transcribe.cpp / vLLM |
| Nemotron 3.5 ASR Streaming 0.6B | 0.6B，有 GGUF/ONNX int4 | **是**，块长 80–1120 ms 可配 | 有但属第二精度梯队 | 英语很强，中文一般 | 可跑 | transcribe.cpp |
| whisper large-v3-turbo | ~1.6 GB q8 | 否 | 中等 | 比 small 明显好 | 批式可接受 | 改一个模型 id 即可 |
| Parakeet v3 / Moonshine / Kyutai / Dolphin | — | 部分 | **无中文或中文不达要求** | — | — | 排除 |

\* WER 均为 LibriSpeech test-clean、各官方发布的口径，用于横向粗排，不代表
中文听写准确率排序（中文上 Qwen3-ASR / SenseVoice 的相对优势比在英文 WER
上体现得更大）。

## 重点候选详评

### A. sherpa-onnx 流式 zipformer（推荐本期落地）

- `sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20`：社区贡献的
  中英双语流式 transducer，数万小时内部语料训练。int8 后 encoder 174 MB +
  decoder 13 MB + joiner 3.1 MB。真流式：音频块进、增量文本出，天然支持
  中英混说，不需要语言检测那一层 hack。
- 更新的 `sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30`（132 MB 包）
  来自 icefall multi_zh-hans 多中文数据集训练的 large 模型，中文更好但是
  **仅中文**——如果听写里英文占比高，仍选双语版。
- `sherpa-onnx-streaming-paraformer-bilingual-zh-en`：中英双语流式
  paraformer，自带标点和逆文本规整（ITN），正式文本观感更好。
- 工程优势是决定性的：`sherpa-onnx-node@1.13.6`（项目现有依赖，npm 最新版
  即 1.13.6）官方 examples 里就有 `test-online-transducer.js`、
  `test-online-paraformer.js` 等 Node 流式用法；worker 里已有 Kokoro 的
  tar.bz2 下载/解压/原子落盘代码可以原样复用做模型分发。
- 风险：2023 双语版是社区模型，官方页面没有公布权威 WER/CER，**中文实际
  效果需要拿 10–20 条真实听写样本先验证**；不达标就换 zh-2025-06-30（仅
  中文）或 paraformer 双语。

### B. SenseVoice-small（推荐作为终稿润色层）

- 阿里 FunAudioLLM 的非自回归模型，中/英/日/韩/粤，官方在 AISHELL-1/2、
  Wenetspeech、LibriSpeech、Common Voice 上与 Whisper 系列对比，中文和粤语
  有明确优势，且延迟"exceptionally low"（非自回归一次出整段）。
- sherpa-onnx 有现成 int8 包（`sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8`，
  2024-07-17 与 2025-09-09 两个版本，约 166 MB）。
- 它不是真流式；但因为单段推理极快，也可以按 VAD 切块做"伪流式"。本方案
  里它的最佳位置是**松手后的精修**：流式 zipformer 负责边说边出字，
  SenseVoice 对整段音频再出一版高质终稿替换，两步都在同一 worker 内完成。
- 附赠能力：情感与音频事件标签（笑声、掌声等），对未来的语音面试/会议
  场景是加分项。

### C. Qwen3-ASR（中期质量天花板）

- Qwen 2025 年下半年发布的 ASR 家族，0.6B / 1.7B 两档，30 种语言自动检测
  + 22 种中文方言，官方宣称开源 ASR SOTA、可与最强商用 API 竞争。架构上
  "流式/离线统一"，但开源推理栈里真流式目前只有 vLLM 后端。
- CPU 可行性已被 transcribe.cpp（llama.cpp 思路的 ASR 专用 ggml 推理引擎，
  开发活跃，2026-08-30 仍有提交）验证：0.6B Q8_0 在 M4 Max CPU 16.5 倍
  实时、Ryzen 4750U CPU 4.3 倍实时，WER 2.11%（LS test-clean）。
- 集成形态建议：不作为 in-process 依赖，而是作为**本地 sidecar 二进制**
  （类似现在 `CTX_STT_ENDPOINT` 外挂 whisper.cpp 的模式），先把"松手后的
  高质量终稿"替换掉，等 transcribe.cpp 流式支持落地再接管实时层。
- 顺带观察：同生态还有 Fun-ASR-Nano-2512（GGUF，中英优先），也可经
  transcribe.cpp / audio.cpp 跑，中文场景值得一并试。

### D. Voxtral Mini 4B Realtime 2602（流式天花板，观察）

- 目前开源里唯一"原生流式 + 质量对齐一流离线模型"的选择：因果音频编码器，
  延迟 240 ms–2.4 s 可配，480 ms 延迟时 WER 2.08%（LS test-clean），13 种
  语言含中文，滑动窗口注意力支持无限长流。
- 4B 参数决定了它在普通轻薄本纯 CPU 上不现实；M 系列 Mac 用 GGUF 量化 +
  transcribe.cpp（已支持其流式、流式下内存恒定）可以跑。适合作为未来
  "高配模式"，不进本期替换范围。

### E. Nemotron 3.5 ASR Streaming 0.6B（备查）

- NVIDIA 的 cache-aware FastConformer-RNNT，40 个语言 locale、块长
  80–1120 ms 可配、自动语言检测、GGUF 已有。英语是第一精度梯队，但
  **中文（zh-CN）在"broad-coverage"第二梯队**，不是最高精度档——对我们
  中英并重的要求不够好，暂不选。

## 落地建议（映射到现有代码）

分三档，按投入从小到大：

**P0 · 止血（半天）**：`speech-worker.ts` 的 `MODEL_ID` 换成
`onnx-community/whisper-large-v3-turbo`，顺手把下载体积提示从 260 MB 改掉。
质量立刻提升，架构零变化，但仍是批式。

**P1 · 本期替换（推荐，约 1 个迭代）**：sherpa 双层结构。

- `useVoiceInput.ts`：录音路径从 MediaRecorder 整段 WAV 改为 AudioWorklet
  输出 16 kHz PCM 块（约 250 ms 一块），录制期间持续经 IPC 推块；
  `shared/ipc.ts` 增加 `speechStream:start/chunk/end` 与 `speech:partial`
  通道（沿用现有 sender 校验与 16 MiB 上限的约束思路）；保留"整段 WAV 一次
  转写"作为降级路径。
- `desktop/main/speech-service.ts`：新增 sherpa 流式 provider，实现现有
  `SpeechToTextProvider` 契约 + 流式回调；`WhisperCppHttpProvider` 与
  Transformers.js provider 保留为备选。
- `desktop/main/speech-worker.ts`：用 `sherpa-onnx-node` 的
  `OnlineRecognizer` + `OnlineStream` 跑 zipformer 双语；模型下载复用
  `ensureKokoroModel` 的 tar.bz2 模式；可选地加载 SenseVoice int8 做
  `end` 之后的终稿精修（`OfflineRecognizer`）。
- UI：partial 结果实时上屏（灰字），终稿落定时替换——这正是用户要的
  "流式转写"体验。

**P2 · 质量升级（后续迭代）**：封装 transcribe.cpp sidecar（Qwen3-ASR-0.6B
起步），把终稿层从 SenseVoice 换到 Qwen3-ASR；关注 transcribe.cpp 对
Qwen3-ASR / Voxtral Realtime 的流式支持进展，成熟后统一实时层。

## 验证清单（替换前必做）

1. 用 10–20 条真实听写样本（中英混说、专有名词、短指令、带口音）对
   zipformer 双语 2023-02-20、zipformer-zh-2025-06-30、SenseVoice、
   Qwen3-ASR-0.6B 做一次离线对比，记录字错率与主观可用度。
2. 在最差的目标机器（无独显的普通笔记本）上实测 P1 全程 CPU 占用与延迟，
   确认流式层不掉字。
3. 确认 sherpa-onnx-node 1.13.6 的 `OnlineRecognizer` 在 Electron worker
   线程里的行为与现有 Kokoro 约束一致（同步 API、禁用 external buffer 的
   经验直接适用）。

## 风险与开放问题

- 2023 双语 zipformer 没有官方权威指标，中文质量为"社区口碑级"，必须实测
  （验证清单第 1 条覆盖）。
- P1 要给渲染进程加 PCM 流通道，IPC 面扩大；需沿用现有的 sender 校验与
  payload 上限，避免放宽安全边界（ADR 0007 的约束不变）。
- transcribe.cpp 是第三方新项目（非 ggml-org 官方），长期维护风险存在；
  P2 以 sidecar 形态隔离，不进主进程依赖树。
- 本文所有模型体积、WER、RTF 均来自 2026-09-01 抓取的官方资料，随版本
  演进可能变化；动手前以当时的官方页面为准。

## 附录：主要来源

- sherpa-onnx 模型目录与体积：
  `https://k2-fsa.github.io/sherpa/onnx/pretrained_models/`（online-transducer、
  online-paraformer、sense-voice、Dolphin、moonshine、NeMo 子页），
  release 资产体积取自 `k2-fsa/sherpa-onnx` 的 `asr-models` release。
- sherpa-onnx-node 流式示例：`k2-fsa/sherpa-onnx` 仓库 `nodejs-examples/`
  （test-online-transducer.js、test-online-paraformer.js 等）；npm
  `sherpa-onnx-node` 最新版 1.13.6。
- Qwen3-ASR：`huggingface.co/Qwen/Qwen3-ASR-1.7B`（语言表、流式/离线统一
  说明）、`huggingface.co/handy-computer/Qwen3-ASR-0.6B-gguf`（WER、RTF
  实测、streaming: false 标注）。
- transcribe.cpp：`github.com/handy-computer/transcribe.cpp`（README 与
  `docs/models/qwen3-asr.md`、`docs/models/voxtral-realtime.md`）。
- Voxtral Realtime：`huggingface.co/mistralai/Voxtral-Mini-4B-Realtime-2602`。
- Nemotron 3.5 ASR Streaming：`huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b`
  （40 locale 与精度分层表）。
- SenseVoice：`github.com/FunAudioLLM/SenseVoice`（与 Whisper 的 benchmark
  对比说明）。
