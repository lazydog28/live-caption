// @ts-check

import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { AstroPWAIntegration } from "@vite-pwa/astro";
import { defineConfig } from "astro/config";

// onnxruntime-web 多线程 WASM 依赖 SharedArrayBuffer，需要页面处于 crossOriginIsolated。
// dev / preview 都带响应头，本地才能验证多线程性能；线上平台需配置同样的头。
const isolationHeaders = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "require-corp",
};

// Service Worker 预缓存应用壳（不含模型）；glob 必须显式带 wasm/mjs，否则漏掉 /ort/* 运行时。
// 单文件上限覆盖约 14.8MB 的 ort wasm（默认 2MiB 会报错）。
const pwa = AstroPWAIntegration({
	strategies: "generateSW",
	registerType: "prompt",
	injectRegister: false,
	maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
	manifest: {
		name: "实时字幕 · Live Caption",
		short_name: "实时字幕",
		description:
			"浏览器本地运行的实时字幕面板：基于 onnxruntime-web 在本地加载 ASR 模型，音频不出端，无账号、无后端、无安装。",
		lang: "zh-CN",
		start_url: "/",
		scope: "/",
		display: "standalone",
		theme_color: "#18181b",
		background_color: "#18181b",
	},
	pwaAssets: {
		preset: "minimal-2023",
		image: "public/favicon.svg",
		overrideManifestIcons: true,
	},
	generateSW: {
		// manifest 由插件自动加入预缓存，避免重复项；wasm/mjs 必须显式列出以覆盖 /ort/*。
		globPatterns: ["**/*.{js,mjs,css,html,ico,png,svg,woff2,wasm}"],
		// Astro 集成会把 index.html 的预缓存 URL 归一化为根路径 `/`。
		navigateFallback: "/",
		cleanupOutdatedCaches: true,
	},
});

// https://astro.build/config
export default defineConfig({
	integrations: [react(), pwa],
	server: {
		headers: isolationHeaders,
	},
	vite: {
		plugins: [tailwindcss()],
		worker: {
			format: "es",
		},
	},
});
