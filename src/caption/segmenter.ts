// 中日韩、假名、谚文与全角符号按宽度 1，其余字符（拉丁、数字、半角标点）按 0.5。
const WIDE_CHAR_RE =
	/[\u1100-\u11FF\u2E80-\u2EFF\u3000-\u303F\u3040-\u30FF\u3100-\u31BF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uFF00-\uFFEF]/;
const WORD_CHAR_RE = /[A-Za-z0-9'’\-_]/;
const SENTENCE_END_RE = /([。！？!?]+)/;
const CLAUSE_END_RE = /([，、；：,;:]+)/;

export function charWidth(ch: string): number {
	return WIDE_CHAR_RE.test(ch) ? 1 : 0.5;
}

export function visibleWidth(text: string): number {
	let width = 0;
	for (const ch of text) width += charWidth(ch);
	return width;
}

/** 按可见宽度贪心折行；若断点落在英文单词内部，回退到最近的空格处。 */
export function wrapByWidth(text: string, maxWidth: number): string[] {
	const trimmed = text.trim();
	if (trimmed === "") return [];
	const lines: string[] = [];
	let start = 0;
	while (start < trimmed.length) {
		let width = 0;
		let end = start;
		while (end < trimmed.length) {
			const codePoint = trimmed.codePointAt(end);
			if (codePoint === undefined) break;
			const ch = String.fromCodePoint(codePoint);
			const step = charWidth(ch);
			if (width + step > maxWidth && end > start) break;
			width += step;
			end += ch.length;
		}
		const splitsWord =
			end < trimmed.length &&
			end > start &&
			WORD_CHAR_RE.test(trimmed[end - 1]) &&
			WORD_CHAR_RE.test(trimmed[end]);
		if (splitsWord) {
			const space = trimmed.lastIndexOf(" ", end - 1);
			if (space >= start) end = space + 1;
		}
		const piece = trimmed.slice(start, end).trim();
		if (piece !== "") lines.push(piece);
		start = end;
		while (start < trimmed.length && trimmed[start] === " ") start += 1;
	}
	return lines;
}

function splitKeepingDelimiters(text: string, pattern: RegExp): string[] {
	const parts = text.split(pattern);
	const kept: string[] = [];
	for (let index = 0; index < parts.length; index++) {
		const part = parts[index];
		if (part === "") continue;
		if (index % 2 === 1 && kept.length > 0) {
			kept[kept.length - 1] += part;
		} else {
			kept.push(part);
		}
	}
	return kept;
}

/** committed 行：流式输出无标点，按宽度与词边界折行。 */
export function segmentCommitted(text: string, maxWidth: number): string[] {
	return wrapByWidth(text, maxWidth);
}

/** finalized 行：优先在句末标点切分，其次是子句标点，最后按宽度折行。 */
export function segmentFinalized(text: string, maxWidth: number): string[] {
	const lines: string[] = [];
	for (const sentence of splitKeepingDelimiters(text.trim(), SENTENCE_END_RE)) {
		if (visibleWidth(sentence) <= maxWidth) {
			const trimmed = sentence.trim();
			if (trimmed !== "") lines.push(trimmed);
			continue;
		}
		for (const clause of splitKeepingDelimiters(sentence, CLAUSE_END_RE)) {
			lines.push(...wrapByWidth(clause, maxWidth));
		}
	}
	return lines;
}
