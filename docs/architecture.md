# 架构

## 技术栈选型

- **应用框架**：Astro + React island（仅交互区域挂载 React，其余为静态页面）。
- **样式与组件**：Tailwind 4 + 引入 `shadcn`（Base UI 原语，不用 Radix）；界面中文，暗色优先 + 跟随系统，最新字幕行琥珀高亮。
- **包管理器**：pnpm（不混用 npm/yarn）。
- **推理运行时**：`onnxruntime-web`（WASM），在 Web Worker 内建 session 并推理。
- **状态与路由**：不引路由库/状态库，页面级切换即可（实时字幕 / 模型管理 / 性能 Bench）。

## 前端工程约定

- **UI 原语**：`shadcn` 固定使用 Base UI（`@base-ui/react`），不使用 Radix；预设为 `base-nova` + Neutral、CSS 变量主题、lucide 图标。组件源码由 CLI 添加到 `src/components/ui`，通过 `@/*` 引用，不手写替代。
- **主题**：全局样式入口为 `src/styles/global.css`（Tailwind 4 + shadcn token）；`Layout.astro` 在 `<head>` 用内联脚本首屏初始化 `.dark` 与 `colorScheme`，读取 `localStorage['theme']`（`light` / `dark` / `system`，默认 `system`）。暗色为视觉设计主轴，运行时跟随系统并支持三态切换。
- **React island**：只有交互区域挂 React 并通过 `client:load` 等指令水合；静态内容和纯展示 shadcn 组件由 Astro 直接 SSR，不在每个 UI 原语上单独加 `client:*`。
- **Base UI 组合**：使用 `render` prop 而非 Radix 的 `asChild`；链接样式按钮用 `buttonVariants` 包普通 `<a>`，不要用 `Button render={<a />}`（会保留 `role="button"` 覆盖链接语义）。
- **用户引导**：使用 `driver.js` 做两段式说明型引导（未装基础包时引导安装模型；引擎就绪后引导选麦克风 → 开始字幕 → 字幕区 → 设置 → 导出），不跨页。每段首次满足条件时自动展示一次，关闭/完成记入 `localStorage`（`live-caption:guided-tour`）；字幕页 header 提供「使用引导」重看入口。`driver.js` JS 懒加载，CSS 映射到现有 shadcn 暗色/琥珀 token；步骤锚点统一用 `data-tour`，尊重 `prefers-reduced-motion`。
- **离线约束**：字体、图标与样式自托管或使用系统字体栈，不引 Google Fonts/CDN 外链；应用壳由 Service Worker 预缓存（见 [offline.md](./offline.md)），模型由 OPFS/IndexedDB 保存。
- **PWA**：`@vite-pwa/astro` 生成 Service Worker 与 manifest；`Layout.astro` 通过 `virtual:pwa-assets/head` 注入生成的图标链接与 `theme-color`，并声明 manifest link，不手写具体图标路径。
- **代码风格与静态检查**：唯一 lint / format 方案为 `oxlint`（开启 type-aware，后端 `oxlint-tsgolint`）与 `oxfmt`，不并存 ESLint / Prettier / Biome。格式化基线为双引号、tab 缩进、分号，启用 import 排序与 Tailwind 类名排序（`cn` / `cva`）。`any`、`as` 类型断言、非空断言 `!` 由 lint 强制禁止；`pnpm lint` / `pnpm lint:fix` / `pnpm format` / `pnpm format:check` 为统一入口。

## 运行时架构

```
麦克风 → AudioWorklet（100ms/块，Int16）
        → 主线程路由（所有权转移 / 副本分发 + 背压门控）
        → 流式 Worker（攒块喂 encoder + FSMN-VAD）
        → 精修 Worker（SenseVoice 整段复核）
        → 主线程字幕状态机（三态行）→ UI / 导出 / 草稿
```

关键约束：

- **采音**：`AudioContext({ sampleRate: 16000 })`，校验实际采样率与运行状态，不满足直接报错（不做 JS 重采样）。AudioWorklet 把多声道求均值、clamp 到 ±1 后转 Int16；按 1600 采样（100ms）分块，满块即 transfer 给主线程；停止时先 flush 尾块并在帧上带 `final` 标记。来源不可热切换（先停再开始）。
- **主线程路由**：PCM 帧所有权交给流式轨（直接 transfer），有精修轨时复制一份给精修轨；**精修轨只接收流式引擎也接收了的帧**，保证两 Worker 采样时钟同原点（段边界与毫秒↔样本换算一致）。
- **背压**：同一时刻只允许一帧在飞（`inFlight`）；积压超过上限（约 30s 音频）自动停采并提示。放行信号是独立的 `ack`（每 PCM 帧恰 1 个），不复用推理结果事件。
- **流式 Worker**：内部攒 6 块 = 9600 采样（600ms，对应 `chunk_size [5,10,5]`）喂 encoder；VAD 与流式推理同 Worker，避免长段复核阻塞端点检测。
- **精修 Worker**：独立 Worker，按 VAD 确认的段做 SenseVoice 整段复核；崩溃或 session 建不起来视为引擎故障（与「未安装复核包」的正常降级不同）。
- **ORT 运行时**：`ort-wasm*.wasm` 自托管（不走 CDN）；Worker 内运行时动态 import extern 变体并设置 `wasmPaths`，npm 包仅提供类型与拷贝源。多线程 WASM 依赖跨源隔离（COOP/COEP，见 [deployment.md](./deployment.md)）；非隔离环境回退单线程。离线时 Service Worker 返回缓存的 `index.html` 响应，响应头保留在线时的 COOP/COEP，跨源隔离可延续。
- **纯 TS 实现**：特征前端（fbank/LFR/CMVN/PE）、CIF 累积发射、decoder cache 管理、文本解码、VAD 状态机、SenseVoice CTC 解码均用 TypeScript 重写，不依赖 Python 或服务端。

### 采音与回声消除

- 约束优先请求系统级 AEC：`echoCancellation: { ideal: "all" }`。Chrome 141+ 桌面 Windows/macOS 通过系统 loopback 抵消全部系统播放声（含其他应用）；不支持的环境（Linux、旧版浏览器）由浏览器自动降级为浏览器级 AEC（桌面 Chrome 默认 Chrome-wide，仅抵消浏览器内播放声）。不使用 `exact`，避免 `OverconstrainedError` 阻断采音。
- 启动后回读 `track.getSettings().echoCancellation`：`"all"` = 系统级，`true` = 浏览器级（降级），`false` = 未启用；header 徽标展示实际生效模式，降级/关闭用琥珀色提示。
- `noiseSuppression` / `autoGainControl` 保持开启。不启用 `voiceIsolation`：桌面仅 ChromeOS 有系统级支持，且语义是压制非主说话人，会损害多人/课堂转写。

## 模块边界

| 模块       | 职责                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| 采音       | `getUserMedia` 设备与权限、AEC 模式请求与回读、AudioWorklet 注册、PCM 100ms 分块、尾块 flush、来源停止 |
| 引擎客户端 | Worker adapter、typed postMessage、会话代际、背压状态机、双轨协调与停止时序                            |
| 特征前端   | PCM → fbank → LFR → CMVN → 缩放 → 位置编码 → encoder 输入（含流式 overlap/final 拆分）                 |
| 推理       | encoder / CIF / decoder / 词表解码，增量文本输出；跨块 CIF 与 decoder cache 状态管理                   |
| VAD        | FSMN-VAD 在线前端与端点判定，输出确认语音段（`startMs/endMs`）                                         |
| 复核       | SenseVoice 整段前端 + CTC 贪心解码 + 文本后处理，按段回传定稿文本                                      |
| 字幕       | 三态行模型、切句（7s / 可见宽度 / 词边界）、段↔行覆盖、时间戳分配、SRT/VTT/TXT 导出                    |
| 模型       | bundle manifest、ModelScope 分片下载、校验、OPFS 存取、本地目录导入/导出、删除                         |
| 存储       | IndexedDB（模型安装记录、目录 handle、最近会话草稿）、localStorage（设置）                             |
| 离线       | Service Worker 预缓存应用壳、manifest/PWA 安装、离线就绪与更新提示、持久化存储状态                     |
| UI         | 实时字幕页、模型管理页、Bench 页、首次引导（含 driver.js 分步引导）、设置、降级/错误提示               |

## 双轨三态字幕行为基线

### 三态行模型

- `streaming`：当前正在说的行，流式增量文本（无标点），琥珀色高亮，未锁定。
- `committed`：已提交但未复核的行。提交触发 = VAD 确认段末，或「超过 7s」（无 VAD 降级模式）。
- `finalized`：非流式复核完成的行。文本来自 SenseVoice（自带标点与 ITN），时间取 VAD 段真实边界；复核失败/超时保留 `committed` 文本并标记「未复核」。

### 切句与布局

- 可见宽度 30（中日韩字符记 1、拉丁/数字记 0.5；设置可调 10–100），单条 ≤7s，不拆英文单词。
- `committed` 切分依据只有 7s + 可见宽度 + 词边界；`finalized` 切分依据「句末 > 子句 > 词边界」。
- 滚动列表（`role="log"`），每条最多两行；sticky-bottom 自动跟随：距底 <80px 视为跟随并滚到底，用户上滚读历史时任何变化不拉回，回底恢复跟随。最早的行不丢弃。
- 无障碍：新行 `aria-live="polite"`；被改写的行 `aria-live="off"`，避免屏幕阅读器重复朗读。

### 覆盖不变式与时间戳

- VAD 段确认后，找出该段覆盖的所有 `committed` 行（按行样本区间中点是否落在段内，配合单调水位线避免边界重复消费），**整批删除**，用复核文本按标点 + 行宽重新切分后插入；行数可变。
- 未命中任何 `committed` 行的落单段直接追加。
- **改写时容器不滚动**（不把用户正在读的位置拉走），新行插入后恢复滚底。
- 复核失败/超时的段保留其 `committed` 行并标「未复核」，不阻塞后续。
- 时间戳：`committed` 行按累计样本数估算（`samples / 16` ms），行内多条按可见字符比例切分；`finalized` 行改用 VAD 段真实边界（段内多条仍按可见字符比例分配）。导出 SRT/VTT 前强制复核所有未复核段。

### 停止时序

- worklet flush 尾块 → 流式 Worker `is_final` 补尾 → 固定最后一行。
- `stop()` 挂 60s 长兜底（引擎可能一直不 stopped）；引擎 `stopped` 到达后取代它，改挂 5s 宽限（宽限从 `stopped` 起算）；同一时刻只有一个未到期定时器。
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
  - `start` 携带单调递增会话代际（`session`），`started / ack / result / segment / stopped / error` 原样回带；客户端只接受当前会话事件，旧会话迟到事件直接丢弃。
  - `ack` = 纯流控信号（每个 pcm 恰 1 个，恒在该帧全部 segment/result 之后）；`result` = 文本增量（每个 encoder 输入恰 1 个，含推理耗时）；`segment` = VAD 确认的完整语音段。
- 精修 Worker 独立协议：命令 `init | start | pcm | segment | stop | dispose`；事件 `ready | started | finalized | stopped | error | disposed`；`finalized` 携带段边界与复核文本。
- 采音 worklet 协议单一真源（纯类型，编译后无 import/export，保证 `addModule()` 可作为普通脚本加载）。
- 背压状态机、双轨停止/宽限协调器保持框架无关的纯逻辑，React hook 与页面只做接线。

## 质量策略

- **只做端到端手测**，不引入自动化测试体系（不维护 golden 张量、单测或 CI 流水线）。
- 手工验收以真实浏览器流程为主：模型安装（下载/本地导入）→ 采音 → 字幕三态与复核 → 停止 → 导出/草稿恢复；覆盖降级模式（只装基础包、无 VAD、无复核包）。
- Bench 页签用于观察逐块耗时、RTF、首字延迟与内存占用，辅助性能判断。
- 特征前端 / CIF / 解码等纯 TS 模块在开发期可借助临时脚本自检，但不作为仓库测试资产维护。
