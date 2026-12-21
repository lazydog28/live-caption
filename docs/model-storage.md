# 模型获取与存储

模型文件不随站点分发，全部在用户浏览器本地获取与保存：**OPFS 为主存**，IndexedDB 存安装记录与本地目录句柄，支持从 ModelScope 下载或从本地目录导入，可导出、删除与重新下载。**首次进入不自动下载**，由用户选择获取方式。

## ModelScope 分片下载

- 入口：`GET https://www.modelscope.cn/models/<owner>/<name>/resolve/master/<file>`，跟随 302 到签名 CDN 地址。
- 请求约束：
  - 只发简单请求，**不加任何自定义请求头**（CDN 预检对非白名单头返回 403）；`credentials: "omit"`。
  - **resolve**：带 `Range: bytes=0-0`（单段 Range 属 CORS 安全头，不触发预检）拿 302，读 `response.url` 即签名 URL，正文 1 字节直接 cancel。
  - 签名 URL 有时效，**不缓存**；仅在本次下载会话内复用，遇到 401/403 视为过期并重新 resolve。
- 分片：
  - 单文件 ≤16MiB 走单 GET；否则每段目标 32MiB，段数限制在 4–8 段。
  - 每段写入独立 OPFS 文件 `<file>.part<i>`；续传按 part 现有字节数用 `Range` 续写（`createWritable({ keepExistingData: true })` + `seek`）。
  - 服务器无视 Range 返回 200 时退化为单流整段重下。
- 拼接即校验：
  - 全部 parts 就绪后按序读出 → 流式 SHA-256（`hash-wasm`，wasm 内联、无外部资产）→ 同时写入最终文件。
  - 哈希不符删除最终文件与 parts，报校验错误，可重试。
  - 所有必需文件全部通过校验后才写入 IndexedDB 安装记录。
- 续传与重试：
  - **续传状态 = part 文件本身**，不另存下载记录；取消/中断保留 parts，下次从现有字节续传。
  - 分片失败可重试；进度事件反馈已下载字节/速度。

## 存储布局与记录

- **OPFS 布局**：`models/modelscope/<owner>/<name>/<revision>/<文件>`，路径完全由 manifest 的 bundle `repo` / `revision` 推导；part 为瞬态文件，校验通过后删除。
- 落盘方式：`fetch` 流式写入 OPFS，不整段驻留内存；建 ORT session 时再从 OPFS 读出为 `Uint8Array`。
- **IndexedDB `models` store**（keyPath `bundle`，每个 bundle 至多一条记录，覆盖写即替换）记录：
  - `bundle`（streaming / vad / sensevoice，主键，供 UI 分组与加载时选包）、`source`（ModelScope / 本地目录）、`dirName`、`dirHandle`（仅本地目录来源）、`files: { name, bytes, sha256 | null }[]`、`totalBytes`、`installedAt`。
- **配额与持久化**：安装模型时、以及启动后检测到已安装模型时，自动调用 `navigator.storage.persist()`（首次安装内为一次申请，不重复弹）；界面显示已用/配额与持久化状态，保留手动「申请持久化」入口。浏览器将持久化与站点安装状态（PWA）一并纳入判断。
- **IndexedDB 打开约束**：新版本页面升级 schema 时，旧版本页面收到 `versionchange` 主动关闭连接；若升级仍被其他标签页/窗口阻塞或打开超时，直接报错并提示关闭旧页面后重试，不无限停在安装状态加载中。
- **离线重启会话**：重新打开应用依赖三处本地持久化——Service Worker 预缓存的应用壳（页面、脚本、ORT wasm）、OPFS 模型文件、IndexedDB 安装记录（与本地目录句柄）。三者缺一时模型不可用：壳未缓存则断网打不开页面，持久化未授予则浏览器可能在存储紧张时清理模型（见 [offline.md](./offline.md)）。

## 本地目录导入

- 用 `showDirectoryPicker()` 选择本地模型目录，**只持久化 `FileSystemDirectoryHandle`（存 IndexedDB），不复制文件**。
- 每次会话使用前 `requestPermission` 一次；目录失效（`NotFoundError` 等）时提示并提供「重新选择目录」入口。
- 模型列表标注来源（ModelScope / 本地目录）。
- 本地文件**不强制 SHA-256**（用户自备可能是 fp32 变体）：记录实际字节数，`sha256: null`；缺少必需文件时按清单提示缺哪些文件。

## 模型导出

- 已安装（ModelScope 来源）的模型可导出到用户选择的本地目录（`showDirectoryPicker({ mode: "readwrite" })`）。
- 逐文件流式复制，不整段驻留内存；同名同大小文件跳过，支持重复导出；取消/失败时删除未完成的目标文件。
- 用途：备份、离线留档、为本地目录导入准备测试数据。
- 目录选择器必须在按钮点击的同步栈内先弹出（`await` 之前不能有其它异步操作）。

## 删除与重下

- 删除：ModelScope 来源清理 OPFS 中对应文件与 parts，本地来源只移除目录句柄；两者都删除 IndexedDB 安装记录。
- 重新下载：覆盖同一 bundle 的记录；ModelScope 来源先清理旧 OPFS 目录再重下。三 bundle 可独立删除、独立重装。
- 来源替换：以本地目录替换已安装的 ModelScope 模型时先清理旧 OPFS 目录，避免配额泄漏。
