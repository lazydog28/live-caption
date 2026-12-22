# 离线与 PWA

模型安装完成后，应用壳与模型都可在断网状态下使用，关闭标签页或浏览器后仍能重新打开。

## 离线边界

- **Service Worker 只缓存应用壳**：`index.html`、`_astro/*`（JS/CSS/字体）、各引擎 Worker 产物、`pcm-capture.js`、`aec-capture.js`、`/aec/*`（webrtc-audio-processing.wasm 与上游许可证）、`/ort/*`（含约 14.8MB wasm）、manifest 与图标。用户引导使用的 `driver.js` JS/CSS 随应用壳本地打包，无外链，离线可用。
- **模型不进 Service Worker 缓存**：模型仍由 [model-storage.md](./model-storage.md) 的 OPFS 与 IndexedDB 管理；模型文件不在 `dist`，不会进入预缓存清单。
- **不拦截跨源请求**：不配置运行时缓存规则；ModelScope resolve 与签名 CDN 请求（含 Range）由浏览器直连，下载、续传、校验行为不变。

## 预缓存与导航回退

- 使用 `@vite-pwa/astro` 集成（内部 Workbox `generateSW`）在构建后扫描 `dist/` 生成 `sw.js` 与版本化预缓存。
- 预缓存 glob 必须显式包含 `wasm` 与 `mjs`（默认模式不含，会漏掉 ORT 运行时）；manifest 由插件自动加入，不重复放进 glob。单文件上限提高到 20MiB（`ort-wasm-simd-threaded.wasm` 超过默认 2MiB）。
- `navigateFallback` 指向 `/`：Astro 集成会把 `index.html` 的预缓存 URL 归一化为根路径 `/`，离线导航返回预缓存的应用壳。
- 缓存响应保留服务端原始响应头：在线时托管端返回的 COOP/COEP 会随响应一起缓存，离线仍能保持 `crossOriginIsolated` 与多线程 WASM。托管端在线响应缺少这些头时，离线缓存也无法补出跨源隔离。
- 仅生产构建注册 Service Worker；`astro dev` 不启用，离线验证走 `pnpm build` + `pnpm preview`。

## 更新策略

- `registerType` 为 `prompt`：不自动 `skipWaiting`。新版本 Service Worker 安装并等待，由用户点击「更新」后才接管并刷新页面。
- 原因：旧页面引用的 hash 资产会在新 Service Worker 激活后被清理，自动接管可能让旧页面后续按需加载 404；等待用户确认可避免。
- 旧预缓存由新 Service Worker 激活时清理；完全离线时更新检查失败，继续使用已安装的旧版本。

## PWA 清单与图标

- Manifest 名称为「实时字幕 · Live Caption」，`display: standalone`，`scope` 与 `start_url` 均为 `/`。
- 图标由 `public/favicon.svg` 通过 `@vite-pwa/assets-generator`（`minimal-2023` 预设）生成，包含 64/192/512、maskable 与 apple-touch 图标；`Layout.astro` 通过 `virtual:pwa-assets/head` 渲染图标链接与 `theme-color`，并声明 `/manifest.webmanifest`，不手写具体图标路径。

## 离线状态与持久化

- 应用根组件通过 `virtual:pwa-register/react` 注册一次 Service Worker，并向页面提供状态：`unsupported` / `registering` / `ready` / `error`，以及 `needRefresh`。
- `onOfflineReady` 只在首次安装时回调；已有 active Service Worker 的后续打开结合 `navigator.serviceWorker.controller` 与 `registration.active` 判定 `ready`。
- 应用壳缓存完成只表示「断网可打开」；模型是否留存还依赖持久化存储：
  - 安装模型时与启动检测到已安装模型时自动调用 `navigator.storage.persist()`；界面保留手动「申请持久化」入口。
  - 未授予持久化时，浏览器在存储紧张时可能清理 OPFS、IndexedDB 与 Cache Storage；安装为桌面 PWA 有助于浏览器授予持久化。
- 模型管理对话框展示应用资源缓存状态、存储持久化状态与新版本刷新入口；首次引导面板保留紧凑的离线状态提示，同样可触发新版本刷新。

## 验证

1. `pnpm build` 后确认 `dist/sw.js` 的预缓存清单包含 `index.html`、`_astro/*`、`pcm-capture.js`、`aec-capture.js`、`aec/webrtc-audio-processing.wasm`、三个 `ort/*` 文件，以及 `dist/manifest.webmanifest` 与图标。
2. 用户启动 `pnpm preview`，在线首次打开并等待 Service Worker 激活、应用内显示离线就绪。
3. 安装模型后切到离线（或断网），关闭标签/浏览器并重新打开同一 URL：应用可加载，模型管理对话框显示已安装，引擎从 OPFS 装载并可正常录字。
4. 检查离线页面 `crossOriginIsolated === true`、`navigator.serviceWorker.controller` 非空。
5. 新版本构建后在线打开出现刷新提示；点击后切到新缓存并清理旧缓存。
