// 把软件 AEC3 运行时资产拷到 public/aec/（自托管，不走 CDN）。
// 版本与 wasm 字节数在此钉死，避免 JS worklet 与 wasm 版本错配；同时携带上游许可证文件。
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const PKG = "@ai-ecoverse/wasm-webrtc-audio-processing";
const PINNED_VERSION = "2.1.0-2";
const WASM_BYTES = 536_773;

const root = path.resolve(import.meta.dirname, "..");
const pkgDir = path.join(root, "node_modules", PKG);
const outDir = path.join(root, "public", "aec");

const pkgInfo = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8"));
if (pkgInfo.version !== PINNED_VERSION) {
	throw new Error(
		`[copy-aec-assets] ${PKG} 版本 ${String(pkgInfo.version)} ≠ 锁定 ${PINNED_VERSION}`,
	);
}

mkdirSync(outDir, { recursive: true });
const wasmFrom = path.join(pkgDir, "dist", "webrtc-audio-processing.wasm");
const wasmSize = statSync(wasmFrom).size;
if (wasmSize !== WASM_BYTES) {
	throw new Error(`[copy-aec-assets] wasm 字节数 ${wasmSize} ≠ 预期 ${WASM_BYTES}`);
}
copyIfSizeDiffers(wasmFrom, path.join(outDir, "webrtc-audio-processing.wasm"), wasmSize);

for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.md"]) {
	copyIfSizeDiffers(path.join(pkgDir, name), path.join(outDir, name));
}

function copyIfSizeDiffers(from, to, expectedSize = statSync(from).size) {
	let upToDate = false;
	try {
		upToDate = statSync(to).size === expectedSize;
	} catch {
		upToDate = false;
	}
	if (!upToDate) copyFileSync(from, to);
	console.log(
		`[copy-aec-assets] ${path.basename(from)} ${upToDate ? "已是最新" : "→ public/aec/"}（${expectedSize} B）`,
	);
}
