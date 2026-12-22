import path from "node:path";

// 用 esbuild 把软件 AEC3 的 AudioWorklet 打成单文件（无 import/export），
// 与 pcm-capture.js 一样由 audioWorklet.addModule() 作为普通脚本加载。
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");

await build({
	absWorkingDir: root,
	entryPoints: ["workers/aec/aec-capture.ts"],
	outfile: "public/aec-capture.js",
	bundle: true,
	format: "iife",
	target: "es2023",
	platform: "browser",
	minify: false,
	sourcemap: false,
	logLevel: "warning",
});

console.log("[build-aec-worklet] workers/aec/aec-capture.ts → public/aec-capture.js");
