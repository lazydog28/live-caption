# 建议实现顺序

> 本文件只记录**建议的推进顺序**与后续增量，不设里程碑编号，也不规定验收阈值；质量验证以端到端手测为准（见 [architecture.md](./architecture.md)）。

## 建议顺序

1. **引擎 PoC**
   - 搭好 Astro + React island + Tailwind 4 + shadcn 工程骨架与 ORT 资产拷贝；
   - Worker 里加载 `onnxruntime-web` 并建立 encoder/decoder session；
   - 输入固定 WAV 或麦克风 PCM，跑通特征前端 → encoder → CIF → decoder → 文本输出；
   - 落 Bench 页签观测逐块耗时、RTF、首字延迟与内存，辅助后续判断。

2. **采音与字幕流**
   - AudioWorklet 采音（100ms 分块）→ 主线程路由 → 流式 Worker；
   - 接入 FSMN-VAD 切段与 SenseVoiceSmall 复核 Worker（双轨）；
   - 三态字幕行模型、切句、覆盖不变式、时间戳、停止时序；
   - 降级模式可用：仅基础包硬切、基础包 + VAD 无复核。

3. **模型管理**
   - ModelScope 分片下载与续传、SHA-256 校验、OPFS 主存、IndexedDB 记录；
   - 本地目录导入/导出、删除/重下、配额显示；
   - 首次进入引导（不自动下载）。

4. **收尾与部署**
   - 导出 SRT/VTT/TXT + 复制全文、最近会话草稿恢复、`beforeunload` 提示；
   - 设置（行宽等）、错误态与降级提示、界面打磨；
   - 选定静态托管平台，配置 COOP/COEP 并实测，补齐部署说明（见 [deployment.md](./deployment.md)）。

## 后续增量

- 标签页 / 系统音频采集（`getDisplayMedia`，需同时勾选共享音频）。
- 悬浮小窗（Document PiP → popup → 页内小窗回退）。

## 明确不做

账号/上传/云同步/协作、文件转写、说话人分离、翻译、热词、独立标点/ITN 模型、双路混音、JSON 导出、Safari/Firefox 完整支持、移动端等。完整清单见 [purpose-and-scope.md](./purpose-and-scope.md#非目标)。
