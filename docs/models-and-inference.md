# 模型与推理

## 模型 Bundle

三个独立 bundle，可各自安装、删除与降级：

| Bundle       | ModelScope 仓库                                                              | 必需文件                                                                                                               | 约体积     | 角色                           |
| ------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------ |
| 实时基础包   | `iic/speech_paraformer-large_asr_nat-zh-cn-16k-common-vocab8404-online-onnx` | `model_quant.onnx`（约 158.6MB）、`decoder_quant.onnx`（约 68.5MB）、`tokens.json`（8404 条）、`am.mvn`、`config.yaml` | 约 227.3MB | 流式识别（encoder + decoder）  |
| VAD 包       | `iic/speech_fsmn_vad_zh-cn-16k-common-onnx`                                  | `model_quant.onnx`、`config.yaml`、`am.mvn`                                                                            | 约 0.5MB   | 端点检测与切句，产出语音段边界 |
| 非流式复核包 | `iic/SenseVoiceSmall-onnx`                                                   | `model_quant.onnx`、`config.yaml`、`am.mvn`、`tokens.json`（约 352KB）                                                 | 约 230MB   | 整段复核，自带标点与 ITN       |

补充事实：

- 不需要 sentencepiece `.bpe.model`：ONNX 仓库自带 `tokens.json`。
- 基础包**没有** `tokens.txt`、**没有** `decoding.yaml`（`configuration.json` 里的引用不可用）。
- SenseVoice 自带标点与 ITN（图内 `language` / `textnorm` 条件化），因此**不引入独立标点模型**。

## 安装与降级关系

| 已安装          | 运行模式                                                          |
| --------------- | ----------------------------------------------------------------- |
| 三包全装        | 完整双轨：流式临时字 + VAD 真实切段 + SenseVoice 复核（标点/ITN） |
| 基础包 + VAD 包 | 按真实端点切句，但无标点、无复核                                  |
| 仅基础包        | 单流式降级：按 7s / final 硬切，无 VAD、无标点、无复核            |
| 未装基础包      | 不可开始录音，引导安装                                            |

- 复核包前置依赖 VAD 包（没有 VAD 段就没有复核窗口）。
- 未安装复核包属于**正常降级**；已安装但精修 Worker 崩溃或 session 建不起来属于**引擎故障**（整体 error 并停采）。
- 首次进入**不自动下载**模型，由用户选择「从 ModelScope 下载」或「从本地目录导入」。

## 推理链路关键约束

### 流式主链路（秒级增量）

- `chunk_size` 固定 `[5, 10, 5]`（单位 60ms 帧：左 300ms + 当前 600ms + 右 300ms）；stride = 10 帧 = 600ms = 9600 采样，与 worklet 分块（6 × 1600）对齐。模型配置、Web 前端、解码假设三处必须一致。
- **encoder 图内无 cache**，所有跨块状态保存在 JS 侧。
- `is_final` 不是图输入，由 JS 表达：特征缓存 flush、final 块的 overlap 拆分、CIF 补 tail 三处。
- 特征前端纯 TS 重写，语义对齐 `funasr_onnx`（Kaldi fbank → 在线缓存 → LFR → CMVN → 缩放 → 正弦位置编码），跨块位置编码起点递增。
- **CIF**：predictor 卷积已导出进 encoder 图（`alphas` 是 encoder 输出之一），JS 只做纯累积/发射/残差携带；跨块保留 `cif_hidden` / `cif_alphas`；每帧至多 fire 一次；本块无 token（U==0）时跳过 decoder 但照常更新状态。
- **decoder**：非自回归，一次前向出全部 token；直接消费图内 `sample_ids`（跳过 `logits` fetches）；跨块 cache 布局由 decoder 配置推导（宽度 = kernel_size − 1）；初始化全零，回灌**收养引擎输出数组**（零拷贝）；不传预分配输出 Tensor（ort-web WASM 不写入预分配输出）。
- **解码**：`sample_ids` 滤除 `0(blank)` / `2(eos)` → `tokens.json` id→token → 截 `valid_token_num` → `sentence_postprocess`（全中文 / 全字母 / 混合三分支，处理 `@@` BPE 续词、缩写合并、尾随残词）。跨块文本直接拼接无分隔符；Worker 对外只发增量文本，主线程累计。

### VAD（同流式 Worker）

- FSMN-VAD 在线前端 + 图内多层 cache + 端点判定状态机；输出确认语音段 `{segmentId, startMs, endMs}`（stop 时含未闭合尾段）。
- VAD 跑在流式 Worker 内，与流式推理共用消息循环，避免长段复核阻塞端点检测。

### 非流式复核（精修 Worker）

- SenseVoice 整段前端与流式特征同源；CTC 贪心解码；图内前置固定 query，输出长度相对输入有固定偏移，超出有效帧的直接截断。
- 图内条件固定 `language = zh`、`textnorm = withitn`（中文 + ITN）。
- 词表拼接规则：跳过 `<|...|>` 特殊标记、`▁` 转空格、整序列拼接后 trim。
- 精修 Worker 按绝对采样偏移保留最近 60s 段 PCM 窗口，供迟到/重叠段切片。
- 复核结果携带段边界回主线程，由字幕状态机按「覆盖不变式」改写 `committed` 行（见 [architecture.md](./architecture.md)）。

## 关键风险与兜底

- **量化算子覆盖**：int8 图个别算子可能 WASM 缺失；建立 session 失败时错误信息带算子/阶段细节，并预留 fp32 导出兜底路径。
- **性能**：int8 在 WASM 上不一定比 fp32 快，以 Bench 页实测为准；不达标优先优化 JS 侧分配/解码频次，最后才考虑降级阶梯（半实时 → 小模型 → 可选后端）。
- **图签名来源**：实现第一步需用真实模型校验输入/输出签名与配置（不凭模板臆测）。
- **双 Worker 内存**：三包全装 + 两份 ort 线性内存 + 段 PCM 窗口，需实测峰值内存。
- **行为正确性**：只做端到端手测（不维护自动化测试），特征/解码改动需以真实语音听感验收兜底。
