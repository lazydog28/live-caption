# 实时字幕 · Live Caption

浏览器本地运行的实时字幕面板：打开网页 → 选声音来源 → 边说边出字幕。基于 `onnxruntime-web` 在浏览器本地加载 ASR 模型（WASM 推理），音频不离开浏览器，无账号、无后端、无安装。

## 快速开始

环境要求：Node.js ≥ 22.23.4、pnpm。

```bash
pnpm install
pnpm dev
```

`dev` 与 `preview` 均带 COOP/COEP 响应头以启用多线程 WASM。构建静态站点与本地预览：

```bash
pnpm build
pnpm preview
```

首次使用按引导面板一键安装推荐模型，再选择声音来源开始字幕。

## 文档

能力范围、浏览器支持、模型与推理、存储、离线与 PWA、部署约束及许可说明见 [docs/README.md](docs/README.md)。
