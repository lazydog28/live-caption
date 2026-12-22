// ModelScope 读取权限 token：仅保存在浏览器本地，只随 gated bundle 的 ModelScope 鉴权请求发送。
import { createLocalStorageStore } from "@/lib/local-storage-store";

const STORAGE_KEY = "live-caption:modelscope-token";
const TOKEN_EVENT = "live-caption:modelscope-token-change";

function normalizeToken(raw: string | null): string {
	return typeof raw === "string" ? raw.trim() : "";
}

export const modelScopeTokenStore = createLocalStorageStore<string>({
	key: STORAGE_KEY,
	eventName: TOKEN_EVENT,
	fallback: "",
	parse: normalizeToken,
	serialize: (value) => value.trim(),
});

export function saveModelScopeToken(token: string): void {
	modelScopeTokenStore.write(token.trim());
}
