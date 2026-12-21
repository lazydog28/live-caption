# live-caption 文档

> 一句话：打开网页 → 选声音来源 → 边说边出字幕。基于 `onnxruntime-web` 在浏览器本地加载 ASR 模型（WASM），音频不出端，无账号、无后端、无安装。

## 文档地图

| 文档                                                 | 内容                                                                               |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [purpose-and-scope.md](./purpose-and-scope.md)       | 开发目的、目标与非目标、目标用户与场景、与参考项目的关系、浏览器支持与降级         |
| [architecture.md](./architecture.md)                 | 技术栈选型、运行时架构、模块边界、双轨三态字幕行为基线、协议与状态机要点、质量策略 |
| [models-and-inference.md](./models-and-inference.md) | 三个模型 bundle（仓库 / 文件 / 体积 / 角色）、安装与降级关系、推理链路关键约束     |
| [model-storage.md](./model-storage.md)               | ModelScope 下载与续传、OPFS 主存与 IndexedDB 记录、本地目录导入/导出、删除与配额   |
| [deployment.md](./deployment.md)                     | 平台无关静态托管硬约束（COOP/COEP、单文件上限、ort 资产自托管）与平台备注          |
| [offline.md](./offline.md)                           | 离线边界、Service Worker 预缓存与更新策略、PWA 安装、离线状态与持久化              |
| [roadmap.md](./roadmap.md)                           | 建议实现顺序、后续增量与明确不做项                                                 |

## 决策基线速览

- **独立重写**：仅借鉴参考项目（`caption-live`）的产品形态与经验，不复用其任何代码/测试，所有模块重新实现。
- **技术栈**：Astro + React island + Tailwind 4 + shadcn（Base UI）；pnpm。
- **模型链路**：流式 Paraformer-online + FSMN-VAD + SenseVoiceSmall 复核（三件套，可降级为单流式）。
- **运行方式**：AudioWorklet 采音 → Web Worker 内的 `onnxruntime-web`（WASM）；模型存 OPFS，支持 ModelScope 下载与本地目录导入。
- **离线与 PWA**：Service Worker 只预缓存应用壳（模型在 OPFS）；manifest 支持安装为桌面 PWA；模型安装后断网可重新打开。
- **验证方式**：只做端到端手测，不维护自动化测试体系。
