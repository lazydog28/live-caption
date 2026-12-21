# 部署

## 定位

本项目是**纯静态前端**，不依赖后端服务。具体部署平台后续再选；本文件只定平台无关的硬约束，任何候选平台都必须满足。

## 硬约束

1. **必须能配置 COOP / COEP 响应头**：
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
   - 目的：开启 `crossOriginIsolated`，启用 SharedArrayBuffer → `onnxruntime-web` 多线程 WASM。
   - 不可用时只能回退单线程（性能显著下降），界面需说明当前能力状态。
2. **单文件 ≤25MB**：
   - 应用静态资产（JS/CSS/wasm 等）单文件不得超过 25MB。
   - `onnxruntime-web` 自托管资产共三件：`ort.wasm.min.mjs`（约 54KB）、`ort-wasm-simd-threaded.mjs`（约 25KB）、`ort-wasm-simd-threaded.wasm`（约 14.8MB，< 25MB）。
3. **模型不随站点分发**：模型（约 458MB）一律走 ModelScope 下载或本地目录导入（见 [model-storage.md](./model-storage.md)）；站点只放应用代码。Service Worker 预缓存只覆盖应用壳与 ORT 资产（约 15MB），不预缓存模型。
4. **ORT 资产自托管**：`ort-wasm*.wasm` 等不走公共 CDN，由构建前拷贝脚本从 `node_modules` 复制到静态资产目录（构建产物，gitignore）。
5. **静态托管配额足够**：只放应用代码与 ort 资产（参考量级：单文件 25MB、文件数 2000、包大小 1024MB）。
6. **不用边缘函数做模型代理**：边缘函数 CPU/墙钟限制不适合代理 200MB 级模型文件与长连接。

## ORT 引入方式（构建约束）

- **禁止**让打包器静态解析 `onnxruntime-web` 默认入口或 `onnxruntime-web/wasm` 默认 bundle 变体：
  - 默认入口 `ort.bundle.min.mjs` 含 WebGPU/jsep 后端与字面量 `new URL("ort-wasm-simd-threaded.jsep.wasm", import.meta.url)`，打包器会把 **29.5MB** 的 jsep wasm 发射成构建资产 → 突破 25MB 上限。
  - `onnxruntime-web/wasm` 的默认 bundle 变体同样含字面量 wasm 引用，会重复发射 14.2MB。
- **采用 extern 变体 + 运行时动态 import**：
  - `onnxruntime-web-use-extern-wasm` 条件指向的 `ort.wasm.min.mjs` 零字面量资产引用。
  - Worker 内：`await import(/* @vite-ignore */ new URL("ort.wasm.min.mjs", ortBase).href)`，并设 `env.wasm.wasmPaths = ortBase`。
  - npm 包只提供类型（`typeof import("onnxruntime-web/wasm")`）与拷贝源；拷贝脚本断言包版本与文件字节数一致。
  - `ortBase` 由主线程按 `document.baseURI` 算好，随 init 消息传入 Worker（Worker 不读 `import.meta.env`）。
- 多线程参数：非 `crossOriginIsolated` 时 `numThreads` 强制为 1；隔离环境下默认取 `min(4, ceil(hardwareConcurrency / 2))`；init 可显式指定 `numThreads`（Bench 用于 1/2/4 对比），`ready` 事件回报生效值与隔离状态。

## 开发与预览验证

- 本地 dev / preview 必须同时配置 COOP/COEP（如通过 Vite/Astro server headers 或等效中间件），否则本地也无法验证多线程性能。
- 上线前用 `curl -I` 检查响应头确实带回 COOP/COEP；跨域下载（ModelScope CDN 在 COEP 下返回 `Access-Control-Allow-Origin`）需手工复核。
- 离线能力由 Service Worker 预缓存提供（见 [offline.md](./offline.md)）：上线前需在 `preview` 环境验证「模型装好后断网重开可用」，并确认托管端对 `sw.js`、`manifest.webmanifest` 与图标路径不做拦截或改写。

## 平台备忘（来自参考项目，不绑定）

以下为参考项目针对阿里云 ESA「函数和 Pages」的实测/文档结论，仅作后续选型参考：

- ESA Pages **没有 `_headers` 类文件**；COOP/COEP 只能通过「站点 → 规则 → 转换规则 → 修改响应头（ESA 到客户端）」配置，且需上线前 `curl -I` 实测规则是否作用于 Pages 静态响应。
- 没有 `*.pages.dev` 式长期公共域名：生产必须绑定自有域名并建 ESA 站点；中国内地加速强制 ICP 备案。
- Pages 限制：单文件 25MB、2000 文件、源码包 1024MB。
- 转换规则条数配额：免费版 5 / 基础版 10 / 标准版 50 / 高级版 75 / 企业版 125。
- 边缘函数为 V8 Isolate：CPU 100ms、墙钟 120s、网关等待 10s→504、代码包 4MB、子请求受限 → 不适合模型代理。
- 模型下载链路：ModelScope `resolve` 302 与签名 CDN 两跳均返回 `Access-Control-Allow-Origin: *` 且支持 Range（206），在 COOP/COEP 下的浏览器端行为仍需手工复核。

## 不绑定平台

- 不把可行性绑在任何平台特性上：先用本地 `preview` 配响应头验证，再选平台。
- 后续选定平台时，在本文件补充该平台的 COOP/COEP 配置方式、上传限制与部署命令。
