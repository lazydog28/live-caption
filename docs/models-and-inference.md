# 模型与推理

> 其他候选模型（HuggingFace 上的中文 ONNX ASR）的筛选与比较见 [asr-model-candidates.md](./asr-model-candidates.md)；候选 VAD（近两年 ONNX 流式 / 非流式模型）的比较见 [vad-model-candidates.md](./vad-model-candidates.md)。

## 模型 Bundle 与模型族

模型按角色分为三类：`streaming`（流式识别）、`refine`（非流式复核）、`vad`（端点检测，所有模型族共用）。
同一角色可安装多个模型并切换；流式与复核可以跨族组合。共 5 个独立 bundle，可各自安装、删除与降级：

| 模型族           | Bundle key           | 角色      | ModelScope 仓库                                                              | 仓库目录 / 必需文件                                                                         | 约体积       | 说明                                    |
| ---------------- | -------------------- | --------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------ | --------------------------------------- |
| VoxNexus（推荐） | `voxnexus-streaming` | streaming | `hedonist/VoxNexus-ASR-zh-28M-v1`（公开镜像）                                | `int8/`：`encoder.onnx`、`decoder.onnx`、`joiner.onnx`、`tokens.txt`（3000 条）             | 约 28.25 MiB | Streaming Zipformer2 + RNN-T，int8      |
| VoxNexus（推荐） | `voxnexus-offline`   | refine    | `hedonist/VoxNexus-ASR-zh-28M-v1`（公开镜像）                                | `offline-int8/`：`encoder.onnx`、`decoder.onnx`、`joiner.onnx`、`tokens.txt`                | 约 31.88 MiB | 同族 full-context 导出，int8；依赖 VAD  |
| FunASR 经典      | `streaming`          | streaming | `iic/speech_paraformer-large_asr_nat-zh-cn-16k-common-vocab8404-online-onnx` | `model_quant.onnx`、`decoder_quant.onnx`、`tokens.json`（8404 条）、`am.mvn`、`config.yaml` | 约 227.3 MiB | Paraformer 流式（encoder + decoder）    |
| FunASR 经典      | `sensevoice`         | refine    | `iic/SenseVoiceSmall-onnx`                                                   | `model_quant.onnx`、`config.yaml`、`am.mvn`、`tokens.json`（约 352KB）                      | 约 230 MiB   | 整段复核，自带标点与 ITN；依赖 VAD      |
| 通用             | `vad`                | vad       | `iic/speech_fsmn_vad_zh-cn-16k-common-onnx`                                  | `model_quant.onnx`、`config.yaml`、`am.mvn`                                                 | 约 0.5 MiB   | FSMN-VAD 端点检测与切句，所有模型族共用 |

固定事实：

- VoxNexus 使用公开镜像仓库 `hedonist/VoxNexus-ASR-zh-28M-v1`（来源 `voxnexusai/VoxNexus-ASR-zh-28M-v1` commit
  `99550627df0e9ec343914bf922612a6c3043180e`），revision 固定为 `df89e1a3d5b276e82655cff57055ac285a605811`（`int8/` 与
  `offline-int8/` 共用 decoder / joiner / tokens 字节）；文件大小与 sha256 以 manifest 为准。
- VoxNexus 两个 bundle 在镜像仓库内分别位于 `int8/` 与 `offline-int8/` 子目录；OPFS 按 bundle 的 `dir` 分目录存放，互不覆盖。
- VoxNexus 使用 **VoxNexus ASR Community License 1.0**：非商用免费；商用需在 `voxnexus.ai/community-license/register` 注册并署名。
  模型详情对话框展示许可信息与注册链接。
- 镜像仓库随附 `LICENSE`、`NOTICE`、`SHA256SUMS` 与来源/许可说明 `README.md`，满足社区许可第 4.1 条的随附义务；
  `NOTICE` 保持原样不得修改。更新镜像时须同步更新 `revision` 与 manifest 中的文件大小/sha256。
- FunASR 不需要 sentencepiece `.bpe.model`（ONNX 仓库自带词表）；基础包**没有** `tokens.txt`、**没有** `decoding.yaml`。
- SenseVoice 自带标点与 ITN（图内 `language` / `textnorm` 条件化），因此**不引入独立标点模型**。
- VoxNexus 流式/非流式无独立 ITN 保证，文本来自 byte-BPE 词表与图内输出。

## 模型选择、安装与降级

- **按角色选择**：当前流式模型与当前复核模型分别选择，VAD 共用；允许跨族组合（如 VoxNexus 流式 + SenseVoice 复核）。
  - 选择保存在 localStorage；用户在模型管理对话框或设置对话框的模型列表区显式选择后记住该选择。
  - 未显式选择或所选模型被删除时按默认偏好回退：流式 `voxnexus-streaming` > `streaming`；复核 `voxnexus-offline` > `sensevoice`。
  - 收音 / 收尾期间禁止切换当前模型或删除模型（模型管理与设置对话框同步禁用），避免热切换会话或截断复核宽限；会话结束后按新选择自动重载。
  - 没有任何流式模型已安装 → 不可开始录音，引导安装。
- **默认推荐 VoxNexus**：首次安装引导提供一键安装 VoxNexus 流式 + 非流式 + 共用 VAD（合计约 61 MiB），装完即可直接开始字幕；FunASR 作为可选经典方案。
- 所有下载源均为 ModelScope 公开仓库；下载与错误归一规则见 [model-storage.md](./model-storage.md)。
- 首次进入**不自动下载**模型；引导面板提供「一键安装推荐模型」，也可打开模型管理从公开仓库下载其他模型或从本地目录导入。

| 已安装（按当前选择）           | 运行模式                                                                  |
| ------------------------------ | ------------------------------------------------------------------------- |
| 流式 + VAD + 复核              | 完整双轨：流式临时字 + VAD 真实切段 + 复核定稿（标点/规整取决于复核模型） |
| 流式 + VAD（无复核或关闭复核） | 按真实端点切句，但无复核                                                  |
| 仅流式                         | 单流式降级：按单行最长时长（默认 7s）/ final 硬切，无 VAD、无复核         |
| 无流式                         | 不可开始录音，引导安装                                                    |

- 复核模型前置依赖 VAD 包（没有 VAD 段就没有复核窗口）；从 ModelScope 下载复核 bundles 时自动带上 VAD 包，本地目录导入需先单独导入 VAD 包。
- 未安装复核包属于**正常降级**；已安装但精修 Worker 崩溃或 session 建不起来属于**引擎故障**（整体 error 并停采）。

## 推理链路关键约束

### FunASR 流式主链路（Paraformer，秒级增量）

- `chunk_size` 固定 `[5, 10, 5]`（单位 60ms 帧：左 300ms + 当前 600ms + 右 300ms）；stride = 10 帧 = 600ms = 9600 采样，与 worklet 分块（6 × 1600）对齐。模型配置、Web 前端、解码假设三处必须一致。
- **encoder 图内无 cache**，所有跨块状态保存在 JS 侧。
- `is_final` 不是图输入，由 JS 表达：特征缓存 flush、final 块的 overlap 拆分、CIF 补 tail 三处。
- 特征前端纯 TS 重写，语义对齐 `funasr_onnx`（Kaldi fbank → 在线缓存 → LFR → CMVN → 缩放 → 正弦位置编码），跨块位置编码起点递增。
- **CIF**：predictor 卷积已导出进 encoder 图（`alphas` 是 encoder 输出之一），JS 只做纯累积/发射/残差携带；跨块保留 `cif_hidden` / `cif_alphas`；每帧至多 fire 一次；本块无 token（U==0）时跳过 decoder 但照常更新状态。
- **decoder**：非自回归，一次前向出全部 token；直接消费图内 `sample_ids`（跳过 `logits` fetches）；跨块 cache 布局由 decoder 配置推导（宽度 = kernel_size − 1）；初始化全零，回灌**收养引擎输出数组**（零拷贝）；不传预分配输出 Tensor（ort-web WASM 不写入预分配输出）。
- **解码**：`sample_ids` 滤除 `0(blank)` / `2(eos)` → `tokens.json` id→token → 截 `valid_token_num` → `sentence_postprocess`（全中文 / 全字母 / 混合三分支，处理 `@@` BPE 续词、缩写合并、尾随残词）。跨块文本直接拼接无分隔符；Worker 对外只发增量文本（`append`）并携带该块覆盖的音频区间。
- **段提交同步**：每个 600ms 中心块覆盖到「已处理音频 − 300ms 右上下文」；VAD 段确认后延迟到流式结果覆盖到段末 `endMs` 才发出 `segment`，避免右上下文与块量化造成的尾字滞后落入下一行。

### VoxNexus 流式主链路（Zipformer2 + RNN-T）

- 架构：Streaming Zipformer2 encoder + stateless decoder（`context_size=2`）+ joiner（`vocab_size=3000`）；
  `blank=0`，`<unk>`(2) 按 blank 处理；无 CIF。
- 特征前端（纯 TS，流式与非流式共用）：16k、80 维 Kaldi fbank，`povey` 窗、`low=20Hz`、`high=7600Hz`（Nyquist−400）、
  `dither=0`、`snip_edges=false`、`remove_dc_offset=true`、`preemph=0.97`、无 CMVN / LFR / PE；
  输入 [-1,1] 浮点直接计算（不乘 32768）。`snip_edges=false` 采用居中帧：第 f 帧起点 `f*160-120`，
  在线只产出右边界完整的帧，起止越界按镜像反射填充。
- 图签名（以真实 ONNX 为准，init 时校验）：
  - 流式 encoder：`x [N,109,80]` + 12 层 × 6 个 cache（`cached_key/nonlin_attn/val1/val2/conv1/conv2_<i>`）+
    `embed_states [N,128,3,19]` + `processed_lens int64 [N]` → `encoder_out [N,T',512]` + `new_cached_*` / `new_embed_states` / `new_processed_lens`。
  - decoder：`y [N,2]` int64 → `decoder_out [N,512]`；joiner：`encoder_out` + `decoder_out` → `logit [N,3000]`。
  - 非流式 encoder：`x [N,T,80]` + `x_lens int64 [N]` → `encoder_out [N,T,512]` + `encoder_out_lens int64 [N]`。
- **窗口调度**：固定 `T=109` 帧窗口、每次前进 `decode_chunk_len=96` 帧（0.96s）；可用帧满足
  `offset + T < readyFrames` 时触发；encoder 输出约 24 帧（子采样后），对应窗口前 96 帧（0.96s），其余 13 帧是右侧前瞻上下文。
- **跨块状态**：encoder 全部 cache + `embed_states` + `processed_lens` 初始全零；每轮输出直接回灌下一轮（零拷贝收养），
  其中 `processed_lens` 由模型图内自增，JS 不得自行改写。
- **EOF 补静音**：流式导出使用分块前瞻，结束前必须追加 **1.5s 静音**（24000 采样 @16k）再 `inputFinished`，
  按同一条件排空剩余窗口，避免尾字被扣留。VAD 只接收真实 PCM 帧与 final 标记，不接收合成静音；最终快照覆盖到真实音频终点。
- **解码**：`modified_beam_search`，默认 `max_active_paths=4`、`blank_penalty=0.6`（设置可调，范围 1–8 / 0–2；流式与离线复核共用，Worker init 时钳制兜底）；初始假设 `ys=[-1,0]`；
  decoder 无状态，输出按 context 跨帧缓存（流式与离线 runner 共用同一 transducer 实例）；每帧对全部假设批量执行 joiner，对 `beam × vocab` 取 top-k，相同 token 序列按 log-add-exp 合并；
  最终择优按长度归一化 `log_prob / ys.length`，输出时剥离前缀 context_size 个 token。
  流式每窗口输出当前最优假设的未提交文本**快照**（`replace` 语义，允许在流式行修订）；
  每个 token 记录解码输出帧对应的近似音频时间，VAD 段确认后按段末时间切分并提交对应文本；EOF 排空后 flush 输出最终快照。
- **段提交同步**：VAD 段事件延迟到流式结果覆盖到 `endMs + 500ms` 后发出；提交时按 token 时间戳切分：`endMs` 内的 token 必提交，尾窗 `(endMs, min(endMs + 500, 下一段 VAD 起点)]` 内只提交完整标点/空白字符 token，遇到第一个产生新字的 token 即停止（下一段起点取待提交队列下一段或 VAD 当前未闭合段起点，取不到时上界为 `endMs + 500`），避免连续语音被 VAD 切成相邻段时吞掉下一段开头；落在下一段开头的标点由主线程回挂上一行。
- **文本还原**：`tokens.txt` 为 `token id` 行格式（byte-BPE，`<0xNN>` 字节回退 + `▁` 词首）；流式快照用流式 UTF-8 解码丢弃末尾未完成字节，
  提交段按 token 时间戳切片后若停在 UTF-8 字符中间，将未完成字节 token 留给下一段（不输出替换符）；离线复核与 EOF 快照丢弃末尾不完整字节；还原后去除 CJK 之间空格与标点前空格。
- **常量与校验**：ort-web 无法读取 ONNX 自定义 metadata，因此 `T=109`、`shift=96`、`context_size=2`、`vocab_size=3000`、
  声学解码参数默认值以常量落地（可被设置覆盖），并在 init 时用图签名校验（`x` 第二维、`y` 第二维、joiner 末维与词表数等）。

### VAD（同流式 Worker）

- FSMN-VAD 在线前端 + 图内多层 cache + 端点判定状态机；输出确认语音段 `{segmentId, startMs, endMs}`（stop 时含未闭合尾段）。
- 端点参数可由设置覆盖（默认与上游 config.yaml 一致）：`max_end_silence_time` 800ms（300–3000）、`speech_noise_thres` 0.6（0.2–0.9）、`max_single_segment_time` 60s（10–60s；上限与精修复核 60s PCM 窗口绑定，不开放更大值）。
- VAD 与流式推理共用同一个 Worker 消息循环与 ort 运行时，避免长段复核阻塞端点检测；与流式模型族无关，所有族共用。

### 非流式复核（精修 Worker）

- 精修 Worker 按绝对采样偏移保留最近 60s 段 PCM 窗口，供迟到/重叠段切片；按当前选择的复核模型 arch 分派 runner。
- **SenseVoice**：整段前端与 FunASR 流式特征同源；CTC 贪心解码；图内前置固定 query，输出长度相对输入有固定偏移，超出有效帧的直接截断；
  图内条件固定 `language = zh`、`textnorm = withitn`（中文 + ITN）；词表拼接跳过 `<|...|>` 特殊标记、`▁` 转空格、整序列拼接后 trim。
- **VoxNexus 非流式**：同一 VoxNexus fbank 前端整段提取（flush=true），encoder 输入 `x` + `x_lens`，输出按 `encoder_out_lens` 截断；
  复用同一 modified beam search（`max_active_paths` / `blank_penalty` 与流式共用设置，默认 4 / 0.6）与 byte-BPE 文本还原；片段极短或 0 帧返回空串。
  它是 full-context 导出，显存/内存随段长增长；只用于 VAD 切出的短句段，不用于整段长录音重识别。
- 复核结果携带段边界回主线程，由字幕状态机按「覆盖不变式」改写 `committed` 行（见 [architecture.md](./architecture.md)）。

## 关键风险与兜底

- **量化算子覆盖**：int8 图个别算子可能 WASM 缺失；建立 session 失败时错误信息带算子/阶段细节，并预留 fp32 导出兜底路径。
- **性能**：int8 在 WASM 上不一定比 fp32 快，以目标设备实测为准；VoxNexus 流式每 0.96s 一次 encoder + 逐帧 decoder/joiner，
  首字延迟约 1.1s（受 109 帧窗口约束）。
- **图签名来源**：输入/输出与配置以真实模型校验为准（不凭模板臆测）；VoxNexus 模型 revision 固定。
- **VoxNexus 成熟度与许可**：较新的模型与社区许可（商用注册 + 署名）；标点/ITN 行为与 SenseVoice 不同，以实际听感验收。
- **双 Worker 内存**：流式 + 复核 + VAD + 段 PCM 窗口，需实测峰值内存。
- **行为正确性**：只做端到端手测（不维护自动化测试），特征/解码改动需以真实语音听感验收兜底。
