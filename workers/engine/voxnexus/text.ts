// VoxNexus 文本还原：token id → byte-BPE 字节（<0xNN> 字节回退、▁ 词首空格）→ UTF-8 →
// 去除 CJK 之间空格与标点前空格（对齐 sherpa-onnx symbol table + RemoveSpaceBetweenCjk）。
// 流式快照用流式 TextDecoder 丢掉末尾未完成 UTF-8，避免替换文本出现 U+FFFD。
import { VOXNEXUS_UNK_ID } from "./config.ts";

const BYTE_TOKEN_RE = /^<0x([0-9A-Fa-f]{2})>$/;
const utf8Encoder = new TextEncoder();

function isCjk(codePoint: number): boolean {
	return (
		(codePoint >= 0x1100 && codePoint <= 0x11ff) ||
		(codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
		(codePoint >= 0xa840 && codePoint <= 0xd7af) ||
		(codePoint >= 0xf900 && codePoint <= 0xfaff) ||
		(codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
		(codePoint >= 0xff65 && codePoint <= 0xffdc) ||
		(codePoint >= 0x20000 && codePoint <= 0x2ffff)
	);
}

function isHangul(codePoint: number): boolean {
	return (
		(codePoint >= 0x1100 && codePoint <= 0x11ff) ||
		(codePoint >= 0x3130 && codePoint <= 0x318f) ||
		(codePoint >= 0xa960 && codePoint <= 0xa97f) ||
		(codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
		(codePoint >= 0xd7b0 && codePoint <= 0xd7ff) ||
		(codePoint >= 0xffa0 && codePoint <= 0xffdc)
	);
}

function isCjkWithoutWordSpace(codePoint: number): boolean {
	return isCjk(codePoint) && !isHangul(codePoint);
}

function isPunct(codePoint: number): boolean {
	if (codePoint >= 0x21 && codePoint <= 0x2f) return true;
	if (codePoint >= 0x3a && codePoint <= 0x40) return true;
	if (codePoint >= 0x5b && codePoint <= 0x60) return true;
	if (codePoint >= 0x7b && codePoint <= 0x7e) return true;
	if (codePoint >= 0x3000 && codePoint <= 0x303f) return true;
	if (codePoint >= 0xff01 && codePoint <= 0xff0f) return true;
	if (codePoint >= 0xff1a && codePoint <= 0xff20) return true;
	if (codePoint >= 0xff3b && codePoint <= 0xff40) return true;
	if (codePoint >= 0xff5b && codePoint <= 0xff65) return true;
	return false;
}

function isSpace(codePoint: number): boolean {
	return (
		(codePoint >= 0x09 && codePoint <= 0x0d) ||
		codePoint === 0x20 ||
		codePoint === 0x85 ||
		codePoint === 0xa0 ||
		(codePoint >= 0x2000 && codePoint <= 0x200a) ||
		codePoint === 0x2028 ||
		codePoint === 0x2029 ||
		codePoint === 0x202f ||
		codePoint === 0x205f ||
		codePoint === 0x3000
	);
}

function isPunctuationOrSpace(codePoint: number): boolean {
	return isPunct(codePoint) || isSpace(codePoint);
}

/** 去除中日韩字符之间的空格与标点前的空格（对齐 sherpa-onnx RemoveSpaceBetweenCjk）。 */
export function removeSpaceBetweenCjk(text: string): string {
	const chars = Array.from(text);
	if (chars.length < 2) return text;
	const out: string[] = [chars[0]];
	for (let i = 1; i < chars.length; i++) {
		const ch = chars[i];
		if (ch === " " && i + 1 < chars.length) {
			const prev = chars[i - 1].codePointAt(0) ?? 0;
			const next = chars[i + 1].codePointAt(0) ?? 0;
			if ((isCjkWithoutWordSpace(prev) && isCjkWithoutWordSpace(next)) || isPunct(next)) {
				continue;
			}
		}
		out.push(ch);
	}
	return out.join("");
}

/** 单个词表条目的 UTF-8 字节；0/1/2 特殊符号为空。 */
function tokenBytes(id: number, table: readonly string[]): readonly number[] {
	// 0=<blk>、1=<sos/eos>、2=<unk> 均不产生文本。
	if (id <= VOXNEXUS_UNK_ID) return [];
	const piece = table[id];
	const byteMatch = BYTE_TOKEN_RE.exec(piece);
	if (byteMatch) {
		return [Number.parseInt(byteMatch[1], 16)];
	}
	// ▁ 仅作为词首标记出现：sherpa-onnx 在非纯 byte-BPE 词表上把前导 ▁ 替换为空格。
	const normalized = piece.startsWith("▁") ? ` ${piece.slice(1)}` : piece;
	return Array.from(utf8Encoder.encode(normalized));
}

/** 每个词表数组只编码一次；快照解码按 id 查表拼接，避免逐 token 重复正则/UTF-8 编码。 */
const tokenTableCache = new WeakMap<readonly string[], readonly (readonly number[])[]>();

function tokenTable(table: readonly string[]): readonly (readonly number[])[] {
	let cached = tokenTableCache.get(table);
	if (!cached) {
		cached = table.map((_, id) => tokenBytes(id, table));
		tokenTableCache.set(table, cached);
	}
	return cached;
}

/** 拼接 token id 对应的字节；返回 bytes 与每个 token 结束处的字节位置。 */
function idsToBytes(
	ids: readonly number[],
	table: readonly string[],
): { bytes: number[]; tokenEnds: number[] } {
	const entries = tokenTable(table);
	const bytes: number[] = [];
	const tokenEnds: number[] = [];
	for (const id of ids) {
		if (!Number.isInteger(id) || id < 0) {
			throw new Error(`VoxNexus tokens：id 非法（${id}）`);
		}
		if (id >= entries.length) {
			throw new Error(`VoxNexus tokens：id ${id} 越界（词表 ${table.length}）`);
		}
		for (const byte of entries[id]) bytes.push(byte);
		tokenEnds.push(bytes.length);
	}
	return { bytes, tokenEnds };
}

/** 字节序列末尾是否停在未完成的 UTF-8 多字节序列中间。 */
function hasIncompleteUtf8Tail(bytes: readonly number[], end: number): boolean {
	let index = end - 1;
	let continuation = 0;
	while (index >= 0 && (bytes[index] & 0xc0) === 0x80) {
		index--;
		continuation++;
	}
	if (index < 0) return false;
	const lead = bytes[index];
	let expected = 0;
	if (lead >= 0xc2 && lead <= 0xdf) expected = 2;
	else if (lead >= 0xe0 && lead <= 0xef) expected = 3;
	else if (lead >= 0xf0 && lead <= 0xf4) expected = 4;
	if (expected === 0) return false;
	return continuation + 1 < expected;
}

/**
 * 解码尽量长的完整 token 前缀，返回文本与已消费 token 数。
 * 段提交按 token 时间戳切片时可能在 UTF-8 字符中间截断：把不完整的尾部字节 token
 * 留给下一段，避免非流式 TextDecoder 输出 U+FFFD 并永久切坏该字符。
 */
export function decodeVoxNexusCompleteIds(
	ids: readonly number[],
	table: readonly string[],
): { text: string; consumed: number } {
	if (ids.length === 0) return { text: "", consumed: 0 };
	const { bytes, tokenEnds } = idsToBytes(ids, table);
	let consumed = ids.length;
	while (consumed > 0 && hasIncompleteUtf8Tail(bytes, tokenEnds[consumed - 1])) {
		consumed--;
	}
	if (consumed === 0) return { text: "", consumed: 0 };
	const end = tokenEnds[consumed - 1];
	const text = new TextDecoder("utf-8").decode(Uint8Array.from(bytes.slice(0, end)));
	return { text: removeSpaceBetweenCjk(text).trim(), consumed };
}

function tokenIndexEndingAfter(tokenEnds: readonly number[], byteIndex: number): number {
	for (let i = 0; i < tokenEnds.length; i++) {
		if (tokenEnds[i] > byteIndex) return i;
	}
	return tokenEnds.length;
}

function utf8CharLength(lead: number): number {
	if (lead < 0x80) return 1;
	if (lead >= 0xc2 && lead <= 0xdf) return 2;
	if (lead >= 0xe0 && lead <= 0xef) return 3;
	if (lead >= 0xf0 && lead <= 0xf4) return 4;
	return 0;
}

function utf8CodePoint(bytes: readonly number[], start: number, length: number): number | null {
	const b0 = bytes[start];
	if (length === 1) return b0;
	let cp: number;
	if (length === 2) {
		cp = ((b0 & 0x1f) << 6) | (bytes[start + 1] & 0x3f);
	} else if (length === 3) {
		cp = ((b0 & 0x0f) << 12) | ((bytes[start + 1] & 0x3f) << 6) | (bytes[start + 2] & 0x3f);
	} else if (length === 4) {
		cp =
			((b0 & 0x07) << 18) |
			((bytes[start + 1] & 0x3f) << 12) |
			((bytes[start + 2] & 0x3f) << 6) |
			(bytes[start + 3] & 0x3f);
	} else {
		return null;
	}
	for (let i = 1; i < length; i++) {
		if ((bytes[start + i] & 0xc0) !== 0x80) return null;
	}
	return cp;
}

/**
 * 计算从 boundaryIndex 起可随上一段提交的尾部 token 数：仅接受完整标点/空白字符，
 * 遇到第一个产生新字的字符或未完成 UTF-8 字节即停止。
 * 若某个字符的前导字节已在 boundaryIndex 之前（时间上属于上一段），允许用尾部 token 补完该字符。
 */
export function countTailPunctuationTokens(
	ids: readonly number[],
	table: readonly string[],
	boundaryIndex: number,
): number {
	if (ids.length === 0 || boundaryIndex >= ids.length) return 0;
	const { bytes, tokenEnds } = idsToBytes(ids, table);
	const boundaryBytes = boundaryIndex > 0 ? tokenEnds[boundaryIndex - 1] : 0;
	let allowedTokenEnd = Math.max(0, boundaryIndex);
	let pos = 0;
	while (pos < bytes.length) {
		const length = utf8CharLength(bytes[pos]);
		if (length === 0 || pos + length > bytes.length) break;
		const charEnd = pos + length;
		if (charEnd <= boundaryBytes) {
			pos = charEnd;
			continue;
		}
		const codePoint = utf8CodePoint(bytes, pos, length);
		if (codePoint === null) break;
		const lastToken = tokenIndexEndingAfter(tokenEnds, charEnd - 1);
		if (lastToken >= tokenEnds.length) break;
		const tokenEnd = lastToken + 1;
		const allowed = pos < boundaryBytes || isPunctuationOrSpace(codePoint);
		if (!allowed) break;
		// 多字符 token 只有在 token 内全部字符都验证通过（到达 token 末尾）后才整 token 纳入。
		if (charEnd === tokenEnds[lastToken]) {
			// 跨 boundary 的字符由上一段起始，允许用尾部字节补完，避免末字整体落到下一段。
			allowedTokenEnd = Math.max(allowedTokenEnd, tokenEnd);
		}
		pos = charEnd;
	}
	// 无字节的特殊 token 不产生文本，可随已允许前缀一并提交。
	while (allowedTokenEnd < ids.length) {
		const previousEnd = allowedTokenEnd > 0 ? tokenEnds[allowedTokenEnd - 1] : 0;
		if (tokenEnds[allowedTokenEnd] !== previousEnd) break;
		allowedTokenEnd++;
	}
	return Math.max(0, allowedTokenEnd - boundaryIndex);
}

/** 整段 token id → 文本（离线复核 / 最终快照用；丢弃末尾不完整 UTF-8 字节）。 */
export function decodeVoxNexusIds(ids: readonly number[], table: readonly string[]): string {
	return decodeVoxNexusCompleteIds(ids, table).text;
}

/** 流式快照 token id → 文本：丢弃末尾未完成 UTF-8 字节，保证快照可整体替换。 */
export function decodeVoxNexusPartialIds(ids: readonly number[], table: readonly string[]): string {
	if (ids.length === 0) return "";
	const { bytes } = idsToBytes(ids, table);
	if (bytes.length === 0) return "";
	const text = new TextDecoder("utf-8").decode(Uint8Array.from(bytes), { stream: true });
	return removeSpaceBetweenCjk(text).trim();
}
