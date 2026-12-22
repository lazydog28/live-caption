# 模型获取与存储

模型文件不随站点分发，全部在用户浏览器本地获取与保存：**OPFS 为主存**，IndexedDB 存安装记录与本地目录句柄，支持从 ModelScope 下载或从本地目录导入，可导出、删除与重新下载。**首次进入不自动下载**，由用户选择获取方式。

## ModelScope 分片下载

- 入口：`GET https://www.modelscope.cn/models/<owner>/<name>/resolve/<revision>/<dir?>/<file>`，跟随 302 到签名 CDN 地址。
- 请求约束：
  - 非 gated 仓库：只发简单请求，**不加任何自定义请求头**（CDN 预检对非白名单头返回 403）；`credentials: "omit"`。
  - gated 仓库（如 VoxNexus）：resolve 请求带 `Authorization: Bearer <token>`（ModelScope 预检允许 `Authorization` 与 `Range`）；
    若 resolve 未重定向到跨源签名 CDN（同源 200），后续 Range 请求仍带 auth；跨源签名 CDN 请求不带 auth，保持简单请求。
  - **resolve**：带 `Range: bytes=0-0` 拿 302 并探测 Range 支持（206），读 `response.url` 即签名 URL，正文直接 cancel。
  - 签名 URL 有时效，**不缓存**；仅在本次下载会话内复用，遇到 401/403 视为过期并重新 resolve。
  - resolve 返回 401/403（或 gated 仓库返回 404、gated bundle 未提供 token）归一为 `auth` 错误，提示用户填写/更新 ModelScope 读取权限 token；未填 token 点击 gated 模型下载时立即以全局 toast（sonner）提示并提供「填写令牌」动作（重新打开模型管理并聚焦令牌输入框），不进入无反馈的下载流程。鉴权失败不按网络错误重试。
- **Token 存储**：由用户在模型管理对话框填写，仅保存在浏览器 localStorage（键 `live-caption:modelscope-token`），
  不写入仓库与构建产物；只随 gated bundle 的 ModelScope 鉴权请求发送（见上）。
- 分片：
  - 单文件 ≤16MiB 走单 GET；否则每段目标 32MiB，段数限制在 4–8 段。
  - 每段写入独立 OPFS 文件 `<file>.part<i>`；续传按 part 现有字节数用 `Range` 续写（`createWritable({ keepExistingData: true })` + `seek`）。
  - 服务器无视 Range 返回 200 时退化为单流整段重下。
- 拼接即校验：
  - 全部 parts 就绪后按序读出 → 流式 SHA-256（`hash-wasm`，wasm 内联、无外部资产）→ 同时写入最终文件。
  - 哈希不符删除最终文件与 parts，报校验错误，可重试。
  - 所有 ModelScope 下载（含首次安装与重新下载/修复）都先写入 staging 目录，全部文件校验通过后才落位正式目录并写入 IndexedDB 安装记录。
- 续传与重试：
  - **续传状态 = staging 目录中的 part 文件本身**，不另存下载记录；取消/中断保留 parts，下次从现有字节续传。
  - 分片失败可重试；进度事件反馈已下载字节/速度。
  - 传输状态挂在应用根部，关闭模型管理对话框不中断下载 / 导出；完成与失败通过全局 toast 反馈，重新打开对话框可继续查看进度。

## 存储布局与记录

- **OPFS 布局**：`models/modelscope/<owner>/<name>/<revision>/[<dir>/]<文件>`，路径由 manifest 的 bundle `repo` / `revision` / 可选 `dir` 推导；
  - `dir` 为仓库内子目录（VoxNexus 流式为 `int8`、非流式为 `offline-int8`）；FunASR bundle 无 `dir`，布局保持仓库根。
  - 同一仓库不同 `dir` 的 bundle 各自位于独立子目录，互不冲突；part 为同目录瞬态文件，校验通过后删除。
  - staging 目录位于 `models/.staging/<bundle key>/`（在 `modelscope` 树之外），仅暂存下载与续传，不参与模型读取/导出；安装成功后清理。
- 落盘方式：`fetch` 流式写入 OPFS，不整段驻留内存；建 ORT session 时再从 OPFS 读出为 `Uint8Array`。
- **IndexedDB `models` store**（keyPath `bundle`，每个 bundle 至多一条记录，覆盖写即替换）保存安装来源、文件清单/字节数、本地目录句柄与安装时间；字段定义见 `InstalledModelRecord`。
- **模型选择存储**：localStorage `live-caption:model-selection`，`{ streaming: BundleKey | null, refine: BundleKey | null }`；
  按角色选择当前模型，未显式选择或所选模型被删除时按默认偏好回退（VoxNexus 优先）。
- **配额与持久化**：安装模型时、以及启动后检测到已安装模型时，自动调用 `navigator.storage.persist()`（首次安装内为一次申请，不重复弹）；
  界面显示已用/配额与持久化状态，保留手动「申请持久化」入口。浏览器将持久化与站点安装状态（PWA）一并纳入判断。
- **IndexedDB 打开约束**：新版本页面升级 schema 时，旧版本页面收到 `versionchange` 主动关闭连接；若升级仍被其他标签页/窗口阻塞或打开超时，
  直接报错并提示关闭旧页面后重试，不无限停在安装状态加载中。
- **离线重启会话**：重新打开应用依赖三处本地持久化——Service Worker 预缓存的应用壳（页面、脚本、ORT wasm）、OPFS 模型文件、
  IndexedDB 安装记录（与本地目录句柄）。三者缺一时模型不可用：壳未缓存则断网打不开页面，持久化未授予则浏览器可能在存储紧张时清理模型（见 [offline.md](./offline.md)）。

## 本地目录导入

- 用 `showDirectoryPicker()` 选择本地模型目录，**只持久化 `FileSystemDirectoryHandle`（存 IndexedDB），不复制文件**。
- 每个 bundle 的必需文件按扁平文件名放在所选目录根部（VoxNexus 流式/非流式均为 `encoder.onnx`、`decoder.onnx`、`joiner.onnx`、`tokens.txt`，
  选择仓库的 `int8/` 或 `offline-int8/` 目录即可）。
- 每次会话使用前 `requestPermission` 一次；目录失效（`NotFoundError` 等）时提示并提供「重新选择目录」入口。
- 模型列表标注来源（ModelScope / 本地目录）。
- 本地文件**不强制 SHA-256**（用户自备可能是 fp32 变体）：记录实际字节数，`sha256: null`；缺少必需文件时按清单提示缺哪些文件。
- 导入 gated 仓库模型不需要 ModelScope token（不联网）。
- 本地目录导入不自动带上依赖包：复核模型需要先单独导入 VAD 包。

## 模型导出

- 已安装（ModelScope 来源）的模型可导出到用户选择的本地目录（`showDirectoryPicker({ mode: "readwrite" })`）。
- 逐文件流式复制，不整段驻留内存；同名同大小文件跳过，支持重复导出；取消/失败时删除未完成的目标文件。
- 导出文件为扁平文件名，可直接用于另一台设备的本地目录导入。
- 用途：备份、离线留档、为本地目录导入准备测试数据。
- 目录选择器必须在按钮点击的同步栈内先弹出（`await` 之前不能有其它异步操作）。

## 删除与重下

- 删除：ModelScope 来源清理该 bundle 对应的 OPFS 目录（有 `dir` 清子目录，无 `dir` 清 revision 目录，避免误删同仓库另一 bundle）与 parts；
  本地来源只移除目录句柄；两者都删除 IndexedDB 安装记录，并清理该 bundle 的 staging 目录。
- 重新下载：所有 ModelScope 安装先写入 staging 并逐文件校验；校验通过后才预检 staging 文件字节数、清理旧正式目录、逐文件流式复制到正式目录，再覆盖写安装记录，最后清理 staging。
  鉴权失败、网络失败、校验失败或下载阶段取消都不触碰旧正式目录与旧安装记录，旧模型仍可用；落位阶段失败时 staging 保留完整校验文件，重试无需重新下载。
  重新下载/修复期间需要临时额外约一个模型体积的可用空间。五个 bundle 可独立删除、独立重装。
- 来源替换：以本地目录替换已安装的 ModelScope 模型时先清理旧 OPFS 目录并清理该 bundle 的 staging，避免配额泄漏。
