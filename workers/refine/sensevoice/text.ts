// SenseVoice 词表：tokens.json 解析与 id→piece 文本拼接。
// 跳过富文本特殊标记；▁ 转空格后整序列拼接再 trim（去标记上下文相关，不能逐 token trim）。
import type { CtcToken } from "./ctc.ts";

export const SPECIAL_TOKEN_RE = /^<\|[^|>]*\|>$/;

export function tokensToText(tokens: readonly CtcToken[], table: readonly string[]): string {
	let text = "";
	for (const token of tokens) {
		const raw = table[token.id];
		if (raw === undefined) continue;
		if (SPECIAL_TOKEN_RE.test(raw)) continue;
		const piece = raw.replaceAll("▁", " ");
		if (piece === "") continue;
		text += piece;
	}
	return text.trim();
}
