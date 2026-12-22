# 架构

## 技术栈选型

- **应用框架**：Astro + React island（仅交互区域挂载 React，其余为静态页面）。
- **样式与组件**：Tailwind 4 + 引入 `shadcn`（Base UI 原语，不用 Radix）；界面中文，暗色优先 + 跟随系统，最新字幕行琥珀高亮。
- **包管理器**：pnpm（不混用 npm/yarn）。
- **推理运行时**：`onnxruntime-web`（WASM），在 Web Worker 内建 session 并推理。
- **状态与路由**：不引路由库/状态库；单页实时字幕工作区，模型管理与设置以 shadcn Dialog 浮层呈现，不切页。

## 前端工程约定

- **UI 原语**：`shadcn` 固定使用 Base UI（`@base-ui/react`），不使用 Radix；预设为 `base-nova` + Neutral、CSS 变量主题、lucide 图标。组件源码由 CLI 添加到 `src/components/ui`，通过 `@/*` 引用，不手写替代。
- **主题**：全局样式入口为 `src/styles/global.css`（Tailwind 4 + shadcn token）；`Layout.astro` 在 `<head>` 用内联脚本首屏初始化 `.dark` 与 `colorScheme`，读取 `localStorage['theme']`（`light` / `dark` / `system`，默认 `system`）。暗色为视觉设计主轴，运行时跟随系统并支持三态切换。
- **React island**：只有交互区域挂 React 并通过 `client:load` 等指令水合；静态内容和纯展示 shadcn 组件由 Astro 直接 SSR，不在每个 UI 原语上单独加 `client:*`。
- **Base UI 组合**：使用 `render` prop 而非 Radix 的 `asChild`；链接样式按钮用 `buttonVariants` 包普通 `<a>`，不要用 `Button render={<a />}`（会保留 `role="button"` 覆盖链接语义）。
- **用户引导**：使用 `driver.js` 做两段式说明型引导（未装任何流式模型时在引导面板一键安装 VoxNexus 流式/非流式/VAD 三件套；引擎就绪后引导选声音来源 → 开始字幕 → 字幕区 → 设置 → 导出），不跨页。每段首次满足条件时自动展示一次，关闭/完成记入 `localStorage`（`live-caption:guided-tour`）；字幕页控制栏提供「使用引导」重看入口。`driver.js` JS 懒加载，CSS 映射到现有 shadcn 暗色/琥珀 token；步骤锚点统一用 `data-tour`，尊重 `prefers-reduced-motion`。
- **界面结构**：单页工作区；模型管理与设置均为 shadcn Dialog 浮层。模型安装 / 下载 / 导出状态挂在应用根部，关闭浮层不中断传输；界面文案以简洁操作为主，解释性内容收进详情或 tooltip。
- **画中画字幕窗口**：字幕区右上角提供「画中画」入口；窗口申请优先桌面 Chromium 的 Document Picture-in-Picture（约 1.5s 未响应视为失败并关闭迟到窗口），其次普通独立弹窗，两级都失败时回退页内可调整大小的悬浮小窗并展示原因，也允许在页内小窗重试独立窗口。窗口只镜像主页面同一份字幕状态，不复制字幕、不持久化：当前实时文本大字琥珀高亮，上方显示最近 2 条已提交 / 定稿字幕；实时文本为空时最近一条升为当前大字。窗口展示收音状态并提供停止 / 取消收音与返回主页面 / 收起小窗；关闭窗口不影响采音，关闭主页面时一并关闭窗口。窗口样式自包含并按需注入主文档或独立窗口文档，独立窗口不依赖外链样式表加载；窗口使用固定的暗色暖调主题保证跨应用叠加时字幕可读。窗口打开期间由窗口内日志区负责 `aria-live` 播报，主字幕区关闭重复朗读。
- **设置项**：设置对话框分组为字幕显示（行宽、字号、每条行数、自动跟随、纯流式单行最长时长）、模型选择与默认折叠的高级区（VAD 句末静音 / 灵敏度 / 最长单段、VoxNexus 解码 beam / blank penalty、复核宽限）；每项给出推荐默认值并标记当前值，偏离时提示推荐值，底部「恢复推荐默认」只还原可调参数（保留声音来源、软件 AEC 与模型选择）。显示类即时生效；引擎类在收音 / 收尾期间禁用、非会话期间自动重载引擎生效；仅需要重建对应 Worker 的模型 / 参数才纳入重载判定（复核宽限只影响收尾等待，修改不触发重载），无关参数变化不触发重载。
- **离线约束**：字体、图标与样式自托管或使用系统字体栈，不引 Google Fonts/CDN 外链；应用壳由 Service Worker 预缓存（见 [offline.md](./offline.md)），模型由 OPFS/IndexedDB 保存。
- **PWA**：`@vite-pwa/astro` 生成 Service Worker 与 manifest；`Layout.astro` 通过 `virtual:pwa-assets/head` 注入生成的图标链接与 `theme-color`，并声明 manifest link，不手写具体图标路径。
- **代码风格与静态检查**：唯一 lint / format 方案为 `oxlint`（开启 type-aware，后端 `oxlint-tsgolint`）与 `oxfmt`，不并存 ESLint / Prettier / Biome。格式化基线为双引号、tab 缩进、分号，启用 import 排序与 Tailwind 类名排序（`cn` / `cva`）。`any`、`as` 类型断言、非空断言 `!` 由 lint 强制禁止；`pnpm lint` / `pnpm lint:fix` / `pnpm format` / `pnpm format:check` 为统一入口。

## 运行时架构

```
麦克风（可选 + 系统音频参考 → WASM AEC3）/ 标签页或屏幕音频 → AudioWorklet（100ms/块，Int16）
        → 主线程路由（所有权转移 / 副本分发 + 背压门控）
        → 流式 Worker（按 arch 分派：Paraformer 或 VoxNexus Zipformer2 + 共用 FSMN-VAD）
        → 精修 Worker（按 arch 分派：SenseVoice CTC 或 VoxNexus offline transducer 整段复核）
        → 主线程字幕状态机（三态行）→ UI / 导出 / 草稿
```

关键约束：

- **采音**：两种**单路**声音来源，开始前在控制栏选择，运行中不可热切换（先停再开始）：
  - **麦克风**：`getUserMedia`，约束见「采音与回声消除」。
  - **麦克风 + 系统音频参考（软件 AEC3，可选开关）**：先调用 `getDisplayMedia` 获取标签页或屏幕音频作为参考（必须勾选共享音频，视频轨立即停止），再 `getUserMedia` 采麦克风（`echoCancellation: false`）；两条流接入同一 16kHz `AudioContext` 的双输入 AudioWorklet（`aec-capture`）运行 WebRTC AEC3（webrtc-audio-processing 2.1 WASM，16k 输出相对输入固定延迟约 18ms）。参考音频只用于回声消除，不进入字幕；`getDisplayMedia` 在用户手势同步栈内发起；参考或麦克风音轨 `ended` 即停止采音；未共享音频或 AEC 初始化/运行失败时报错停止并提示切换来源，不静默退回无 AEC 麦克风；用户取消共享回到未开始。构建产物：`/aec-capture.js`、`/aec/webrtc-audio-processing.wasm`（含上游许可证文件，BSD-3-Clause AND Apache-2.0；许可证与第三方声明随资产一同发布）。
  - **标签页 / 屏幕音频（数字音源）**：`getDisplayMedia`，必须带 `video: true`（取得流后立即 `stop()` 视频轨，音频轨独立存活）。`audio` 请求关闭 `echoCancellation` / `noiseSuppression` / `autoGainControl` 并保留本地播放声（`suppressLocalAudioPlayback: false`）；以 `systemAudio: "include"` / `windowAudio: "system"` 提示浏览器提供系统音频。每次开始都需要用户手势与浏览器选择器（权限不可持久化）；用户未勾选共享音频时返回流可能没有音轨，应用报可读错误并提示重新勾选；共享被浏览器或用户停止（音轨 `ended`）时自动停采。
  - 公共链路：`AudioContext({ sampleRate: 16000 })`，校验实际采样率与运行状态，不满足直接报错（不做 JS 重采样）。AudioWorklet 把多声道求均值、clamp 到 ±1 后转 Int16；按 1600 采样（100ms）分块，满块即 transfer 给主线程；停止时先 flush 尾块并在帧上带 `final` 标记。
- **主线程路由**：PCM 帧所有权交给流式轨（直接 transfer），有精修轨时复制一份给精修轨；**精修轨只接收流式引擎也接收了的帧**，保证两 Worker 采样时钟同原点（段边界与毫秒↔样本换算一致）。
- **背压**：同一时刻只允许一帧在飞（`inFlight`）；积压超过上限（约 30s 音频）自动停采并提示。放行信号是独立的 `ack`（每 PCM 帧恰 1 个），不复用推理结果事件。
- **流式 Worker**：按当前流式模型 `arch` 分派到不同 Worker 入口：
  - Paraformer：内部攒 6 块 = 9600 采样（600ms，对应 `chunk_size [5,10,5]`）喂 encoder；
  - VoxNexus：100ms 帧直接喂在线 fbank，按 `T=109` 帧窗口 / 前进 96 帧（0.96s）调度 encoder，EOF 补 1.5s 静音冲尾；
  - VAD 与流式推理同 Worker，避免长段复核阻塞端点检测。
- **精修 Worker**：独立 Worker，按当前复核模型 `arch` 分派 runner（SenseVoice 或 VoxNexus offline），按 VAD 确认的段整段复核；
  崩溃或 session 建不起来视为引擎故障（与「未安装复核包」的正常降级不同）。
- **多模型选择**：模型清单按角色（streaming / refine / vad）注册；当前流式/复核模型分别选择并存入 localStorage，未显式选择或所选被删时默认优先 VoxNexus；模型管理对话框按模型族分组（VoxNexus 推荐、FunASR 经典、通用 VAD），列表只保留主操作，文件清单、许可、引擎校验与危险操作收进模型详情。
- **ORT 运行时**：`ort-wasm*.wasm` 自托管（不走 CDN）；Worker 内运行时动态 import extern 变体并设置 `wasmPaths`，npm 包仅提供类型与拷贝源。多线程 WASM 依赖跨源隔离（COOP/COEP，见 [deployment.md](./deployment.md)）；非隔离环境回退单线程。离线时 Service Worker 返回缓存的 `index.html` 响应，响应头保留在线时的 COOP/COEP，跨源隔离可延续。
- **纯 TS 实现**：特征前端（Paraformer：fbank/LFR/CMVN/PE；VoxNexus：povey 窗 fbank + `snip_edges=false` 居中帧）、CIF 累积发射、decoder cache 管理、VoxNexus Zipformer2 cache 状态与 modified beam search、文本解码（含 byte-BPE）、VAD 状态机、SenseVoice CTC 解码均用 TypeScript 重写，不依赖 Python 或服务端。

### 采音与回声消除

- **软件 AEC3（麦克风 + 系统音频参考，可选）**：麦克风设备下方的开关「消除外放回声（软件 AEC）」默认关闭。开启后先共享正在播放声音的标签页或整个屏幕并勾选共享音频（仅作回声参考，不进入字幕），再采集麦克风；麦克风约束关闭浏览器 `echoCancellation` 并保留 `noiseSuppression` / `autoGainControl`，回声消除由 AEC3（WASM，关闭内置 NS/VAD，16kHz，固定约 18ms 延迟）完成。系统音频可用性取决于操作系统与浏览器，需桌面 Chrome / Edge；每次开始都需要共享选择器与用户手势，无参考音轨或 AEC3 初始化/运行失败时报错停止并提示改用普通麦克风或数字音源。运行中徽标显示「软件 AEC3」（收敛后 title 展示 `delayMs` / `erleDb`）。
- **数字音源（推荐用于线上网课 / 会议 / 视频）**：`getDisplayMedia` 直接采集标签页或系统播放的数字音频，从源头不存在麦克风回声；需在共享选择器中勾选「分享标签页音频」或「分享系统音频」。`audio` 关闭 `echoCancellation` / `noiseSuppression` / `autoGainControl`，不请求 `sampleRate` / `latency`（16k 由 `AudioContext` 重采样）；支持桌面 Chrome / Edge，每次开始都需要用户手势与选择器，系统音频可用性取决于浏览器与操作系统（Chrome 141+ 在支持的 macOS 上提供系统音频；Windows 需共享整个屏幕时勾选系统音频）。
- **麦克风（浏览器 AEC，默认）**：约束请求 `echoCancellation: { ideal: "all" }`、`noiseSuppression: true`、`autoGainControl: true`、`channelCount: 1`。`"all"` 是 W3C `EchoCancellationModeEnum` 的取值，Chrome/Edge 141+ 支持，Firefox/Safari 只认布尔值并回退。不使用 `exact`，避免 `OverconstrainedError` 阻断采音。
- **麦克风 AEC 回读与边界**：`track.getSettings().echoCancellation` 返回的是目标值，规范明确可能偏离实测效果，不能当作效果诊断：`"all"` 记为 `loopback`（系统 loopback 作参考 + 浏览器软件 AEC3），`true` 记为 `browser`，`false` 记为 `off`，其余为 `unknown`；状态徽标展示，`unknown` 也显示为中性状态。系统 loopback 参考仅桌面 Windows 11+ 与支持系统音频录制的 macOS 可用（Linux、Android、iOS 无系统 loopback；Chrome-wide AEC 仅抵消浏览器自身播放的音频，其他应用外放仍会被录入；播放走非默认输出设备或系统权限被拒时可能失配）。Safari 仅支持 `echoCancellation` 布尔值（VPIO），忽略 `noiseSuppression` / `autoGainControl`。应用只回读浏览器报告的模式并展示，不做自定义降级或重试。
- `noiseSuppression` / `autoGainControl` 仅对麦克风开启，数字音源关闭。不启用 `voiceIsolation`：桌面仅 ChromeOS 有系统级支持，且语义是压制非主说话人，会损害多人/课堂转写。

## 模块边界

| 模块       | 职责                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 采音       | `getUserMedia` / `getDisplayMedia` 来源获取与权限、AEC 模式请求与回读、软件 AEC3 WASM worklet（系统音频参考）、AudioWorklet 注册、PCM 100ms 分块、尾块 flush、来源停止       |
| 引擎客户端 | Worker adapter、typed postMessage、按模型 arch 分派 Worker、会话代际、背压状态机、双轨协调与停止时序                                                                         |
| 特征前端   | Paraformer：fbank → LFR → CMVN → 缩放 → 位置编码 → encoder 输入；VoxNexus：Kaldi fbank（povey/居中帧）→ encoder 窗口                                                         |
| 推理       | 按 arch 的流式 pipeline：Paraformer encoder/CIF/decoder 与 VoxNexus Zipformer2 encoder 状态 + modified beam search；增量或快照文本输出                                       |
| VAD        | FSMN-VAD 在线前端与端点判定，输出确认语音段（`startMs/endMs`）；所有模型族共用                                                                                               |
| 复核       | 按 arch 的整段复核 runner：SenseVoice CTC 贪心解码 / VoxNexus offline transducer，按段回传定稿文本                                                                           |
| 字幕       | 三态行模型、切句（单行最长时长 / 可见宽度 / 词边界）、段↔行覆盖、时间戳分配、SRT/VTT/TXT 导出                                                                                |
| 模型       | 多模型注册表、ModelScope 公开仓库分片下载（VoxNexus 使用公开镜像）、校验、staging 落位、OPFS 存取、本地目录导入/导出、删除、当前模型选择                                     |
| 存储       | IndexedDB（模型安装记录、目录 handle、最近会话草稿）、localStorage（设置、模型选择、引导已读状态）                                                                           |
| 离线       | Service Worker 预缓存应用壳、manifest/PWA 安装、离线就绪与更新提示、持久化存储状态                                                                                           |
| UI         | 实时字幕工作区、模型管理 Dialog（模型族列表 / 模型详情 / 下载进度 / 离线与配额）、设置 Dialog、首次引导（含 driver.js 分步引导）、降级/错误提示、全局 toast（shadcn sonner） |
| 画中画     | 独立字幕窗口获取与回退（Document PiP / 普通弹窗 / 页内悬浮小窗）、窗口生命周期状态机、字幕展示同步与无障碍播报切换                                                           |

## 双轨三态字幕行为基线

### 三态行模型

- `streaming`：当前正在说的行，琥珀色高亮，未锁定。FunASR 流式按增量追加；VoxNexus 流式按窗口输出最优假设的未提交文本快照，允许在提交前修订（不保证单调追加）。
- `committed`：已提交但未复核的行。提交触发 = VAD 确认段末且流式文本已覆盖到段末，或「超过单行最长时长」（默认 7s，无 VAD 降级模式）；VAD 段事件会延迟到流式文本覆盖段末后才提交，避免模型尾部延迟把末字切到下一行。
- `finalized`：非流式复核完成的行。文本来自当前复核模型（SenseVoice 自带标点与 ITN，或 VoxNexus offline），时间取 VAD 段真实边界；复核失败/超时保留 `committed` 文本并标记「未复核」。

### 切句与布局

- 可见宽度默认 30（中日韩字符记 1、拉丁/数字记 0.5；设置可调 10–100）；字号、每条行数与自动跟随可在设置中调整；单条最长时长默认 7s（设置可调 3–15s，仅无 VAD 纯流式模式生效），不拆英文单词。
- `committed` 切分依据只有单行最长时长 + 可见宽度 + 词边界；`finalized` 切分依据「句末 > 子句 > 词边界」。
- 无 VAD 降级模式下，快照语义引擎按已提交前缀长度做单行最长时长硬切，后续快照只显示未提交后缀。
- `replace` 语义段文本若以标点开头（上一段句末标点在静音期才输出），主线程把前导标点回挂到上一行并避免重复；上一行已 `finalized` 时不改写该行（直接丢弃前导标点）。
- 滚动列表（`role="log"`），每条最多两行（设置可调 1–3 行）；sticky-bottom 自动跟随（可在设置中关闭）：距底 <80px 视为跟随并滚到底，用户上滚读历史时任何变化不拉回，回底恢复跟随。最早的行不丢弃。
- 无障碍：新行 `aria-live="polite"`；被改写的行 `aria-live="off"`，避免屏幕阅读器重复朗读；画中画窗口打开时由窗口内日志区播报，主字幕区关闭 `aria-live`。

### 覆盖不变式与时间戳

- VAD 段确认后，找出该段覆盖的所有 `committed` 行（按行样本区间中点是否落在段内，配合单调水位线避免边界重复消费），**整批删除**，用复核文本按标点 + 行宽重新切分后插入；行数可变。
- 未命中任何 `committed` 行的落单段直接追加。
- **改写时容器不滚动**（不把用户正在读的位置拉走），新行插入后恢复滚底。
- 复核失败/超时的段保留其 `committed` 行并标「未复核」，不阻塞后续。
- 时间戳：`committed` 行按流式结果携带的音频覆盖区间估算，行内多条按可见字符比例切分；快照语义引擎按 VAD 段边界直接分配；`finalized` 行改用 VAD 段真实边界（段内多条仍按可见字符比例分配）。导出 SRT/VTT 前强制复核所有未复核段。

### 停止时序

- worklet flush 尾块 → 流式 Worker `is_final` 补尾 → 固定最后一行。
- `stop()` 挂 60s 长兜底（安全网，不开放设置；引擎可能一直不 stopped）；引擎 `stopped` 到达后取代它，改挂复核宽限（默认 5s，设置可调 1–15s，仅双轨生效；宽限从 `stopped` 起算）；同一时刻只有一个未到期定时器。
- 宽限到期 → 先停精修 Worker，再把仍未复核的段标「未复核」（保留流式文本）+ 提交剩余流式文本 + 落盘，随后立即允许导出。
- 补尾逻辑只有一处且幂等；双轨停止/宽限/故障收尾与路由门控收敛在单一协调器（框架无关）。

### 导出与草稿

- 前端生成 `SRT / VTT / TXT` + 「复制全文」；文件名用会话开始时间戳（恢复草稿导出用草稿保存时间）。
- IndexedDB 保存「最近一次会话」草稿，加载时提示恢复。
- `beforeunload`：正在录音，或存在可导出行且未导出/未复制时提示。
- 失败/断线时保留已显示的字幕，仍可导出。

## 协议与状态机要点

- 主线程 ↔ Worker 使用 typed `postMessage`；协议类型为单一真源，编译期擦除，运行期仅在 dev 做守卫校验。
- 流式引擎命令：`init | start | pcm | stop | dispose`；事件：`ready | started | ack | result | segment | stopped | error | disposed`。
  - `init` 按 `arch` 判别：`paraformer`（encoder/decoder + config/tokens/am.mvn）或 `voxnexus-streaming`（encoder/decoder/joiner + tokens.txt）；`ready` 携带 encoder/decoder/joiner/vad 签名。
  - `start` 携带单调递增会话代际（`session`），`started / ack / result / segment / stopped / error` 原样回带；客户端只接受当前会话事件，旧会话迟到事件直接丢弃。
  - `ack` = 纯流控信号（每个 pcm 恰 1 个，恒在该帧全部 segment/result 之后）；`result` = 流式文本结果（`kind: "inference"` 对应每个 encoder 输入，`kind: "text"` 为段提交 / EOF 排空时的纯文本快照帧，`frames = 0`、`ms = 0`）；`segment` = VAD 确认的完整语音段。
  - `result` 携带 `textMode`（`append` = 增量追加；`replace` = 当前未提交流式文本全文快照）与 `coveredStartMs / coveredEndMs`（该文本覆盖的音频区间）；`segment` 在 `replace` 语义引擎下携带段内精确流式文本 `text`。
  - VAD 段事件只在流式文本覆盖到段末 `endMs` 后发出（VoxNexus 额外等待 500ms 静音尾窗以纳入句末标点，停止时强制排空），主线程据此提交 `committed` 行；VoxNexus 用 token 时间戳切分快照文本：`endMs` 内必提交，尾窗只收早于下一段 VAD 起点且仅含标点/空白的 token，避免吞掉相邻段开头。
- 精修 Worker 独立协议：命令 `init | start | pcm | segment | stop | dispose`；事件 `ready | started | finalized | stopped | error | disposed`；`init` 按 `arch` 判别（`sensevoice` / `voxnexus-offline`），`ready` 携带 `arch` 与线程/隔离状态；`finalized` 携带段边界与复核文本。
- 采音 worklet 协议单一真源（纯类型，编译后无 import/export，保证 `addModule()` 可作为普通脚本加载）。
- 背压状态机、双轨停止/宽限协调器保持框架无关的纯逻辑，React hook 与页面只做接线。

## 质量策略

- **只做端到端手测**，不引入自动化测试体系（不维护 golden 张量、单测或 CI 流水线）。
- 手工验收以真实浏览器流程为主：模型安装（首次引导一键安装三件套 / 模型管理公开仓库下载 / 本地导入）→ 选择当前流式与复核模型 → 采音 → 字幕三态与复核 → 停止 → 导出/草稿恢复；覆盖降级模式（只装流式模型、无 VAD、未启用复核模型）与跨模型族组合。
- 特征前端 / CIF / VoxNexus 解码等纯 TS 模块在开发期可借助临时脚本自检，但不作为仓库测试资产维护。
