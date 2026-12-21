// 把 onnxruntime-web 的 WASM 运行时资产拷到 public/ort/（自托管，不走 CDN）。
// 只拷 extern 变体所需的 3 个文件；bundle 变体含字面量 wasm 引用，会被打包器发射成超大资产。
// 版本与 wasm 字节数在此钉死，避免 JS bundle 与 wasm 版本错配。
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const PKG = "onnxruntime-web";
const PINNED_VERSION = "1.31.1";
const WASM_BYTES = 14_848_852;
const FILES = ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];

const root = path.resolve(import.meta.dirname, "..");
const pkgDir = path.join(root, "node_modules", PKG);
const srcDir = path.join(pkgDir, "dist");
const outDir = path.join(root, "public", "ort");

const pkgInfo = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8"));
if (pkgInfo.version !== PINNED_VERSION) {
	throw new Error(
		`[copy-ort-assets] ${PKG} 版本 ${String(pkgInfo.version)} ≠ 锁定 ${PINNED_VERSION}`,
	);
}

mkdirSync(outDir, { recursive: true });
for (const name of FILES) {
	const from = path.join(srcDir, name);
	const to = path.join(outDir, name);
	const sourceSize = statSync(from).size;
	if (name.endsWith(".wasm") && sourceSize !== WASM_BYTES) {
		throw new Error(`[copy-ort-assets] ${name} 字节数 ${sourceSize} ≠ 预期 ${WASM_BYTES}`);
	}
	let upToDate = false;
	try {
		upToDate = statSync(to).size === sourceSize;
	} catch {
		upToDate = false;
	}
	if (!upToDate) copyFileSync(from, to);
	console.log(
		`[copy-ort-assets] ${name} ${upToDate ? "已是最新" : "→ public/ort/"}（${sourceSize} B）`,
	);
}
