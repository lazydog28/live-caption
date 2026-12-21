// 解码与文本后处理：移植上游 decode_one 与 sentence_postprocess（无时间戳分支）。
// 上游句子后处理的主分支按 token 逐个检查、混合分支按字符逐个检查，二者行为不同，不可合并。
// 纯模块，不依赖 Worker 全局。

const BLANK_ID = 0;
const EOS_ID = 2;

const CJK_MIN = "一";
const CJK_MAX = "鿿";
const DIGIT_MIN = "0";
const DIGIT_MAX = "9";

// 预编译：解码位于每块的热路径上，避免循环内新建 RegExp。
const LETTER_RE = /^\p{L}$/u;
const LETTERS_RE = /^\p{L}+$/u;
const ASCII_ALPHA_RE = /^[A-Za-z]+$/;
const SINGLE_ASCII_LETTER_RE = /^[A-Za-z]$/;

/**
 * sample_ids → 文本：滤 0（blank）/ 2（eos）→ 越界校验 → 截 valid_token_num → 文本后处理。
 * 单遍完成，不建中间 id 数组。
 */
export function decodeIds(
	ids: readonly number[],
	validTokenNum: number,
	table: readonly string[],
): string {
	const words: string[] = [];
	for (const id of ids) {
		if (id === BLANK_ID || id === EOS_ID) continue;
		if (!Number.isInteger(id) || id < 0 || id >= table.length) {
			throw new Error(`tokens：id ${id} 越界（词表 ${table.length}）`);
		}
		if (words.length < validTokenNum) words.push(table[id]);
	}
	return sentencePostprocess(words);
}

/** 字典序落在 CJK 或数字范围（与上游 isChinese 一致）。 */
function isChinese(s: string): boolean {
	return (s >= CJK_MIN && s <= CJK_MAX) || (s >= DIGIT_MIN && s <= DIGIT_MAX);
}

/** 非空且每个码点都是 Unicode 字母。 */
function isAlphaStr(s: string): boolean {
	return LETTERS_RE.test(s);
}

/** 去掉空格与 <s>/</s> 标记。 */
function cleanToken(s: string): string {
	return s.replaceAll(" ", "").replaceAll("</s>", "").replaceAll("<s>", "");
}

/** 主分支 isAllChinese：对 token 逐个清洗后做整串范围检查。 */
function isAllChineseTokens(tokens: readonly string[]): boolean {
	if (tokens.length === 0) return false;
	for (const token of tokens) {
		if (!isChinese(cleanToken(token))) return false;
	}
	return true;
}

/** 主分支 isAllAlpha：每个清洗后的 token 是字母串（或单引号），且不含中文范围。 */
function isAllAlphaTokens(tokens: readonly string[]): boolean {
	if (tokens.length === 0) return false;
	for (const token of tokens) {
		const cur = cleanToken(token);
		const alpha = isAlphaStr(cur);
		if (!alpha && cur !== "'") return false;
		if (alpha && isChinese(cur)) return false;
	}
	return true;
}

/** 混合分支的 isAllChinese：逐字符检查。 */
function isChineseChars(token: string): boolean {
	if (token.length === 0) return false;
	for (const ch of token) {
		if (!isChinese(ch)) return false;
	}
	return true;
}

/** 混合分支的 isAllAlpha：逐字符检查（字母且不在 CJK 范围，或单引号）。 */
function isAlphaChars(token: string): boolean {
	if (token.length === 0) return false;
	for (const ch of token) {
		const alpha = LETTER_RE.test(ch);
		if (!alpha && ch !== "'") return false;
		if (alpha && isChinese(ch)) return false;
	}
	return true;
}

function isSingleAsciiLetter(s: string): boolean {
	return SINGLE_ASCII_LETTER_RE.test(s);
}

/** abbrDispose（无时间戳分支）：单 ASCII 字母 + 空格 + 单 ASCII 字母序列合并为大写缩写。 */
function abbrDispose(words: readonly string[]): string[] {
	const size = words.length;
	const abbrBegin: number[] = [];
	const abbrEnd: number[] = [];
	let lastNum = -1;

	for (let num = 0; num < size; num++) {
		if (num <= lastNum) continue;
		if (!isSingleAsciiLetter(words[num])) continue;
		if (
			num + 1 < size &&
			words[num + 1] === " " &&
			num + 2 < size &&
			isSingleAsciiLetter(words[num + 2])
		) {
			abbrBegin.push(num);
			num += 2;
			abbrEnd.push(num);
			for (;;) {
				num += 1;
				if (num < size && words[num] === " ") {
					num += 1;
					if (num < size && isSingleAsciiLetter(words[num])) {
						abbrEnd.pop();
						abbrEnd.push(num);
						lastNum = num;
					} else {
						break;
					}
				} else {
					break;
				}
			}
		}
	}

	const beginSet = new Set(abbrBegin);
	const endSet = new Set(abbrEnd);
	const out: string[] = [];
	lastNum = -1;
	for (let num = 0; num < size; num++) {
		if (num <= lastNum) continue;
		if (beginSet.has(num)) {
			let abbrWord = words[num].toUpperCase();
			num += 1;
			while (num < size) {
				if (endSet.has(num)) {
					abbrWord += words[num].toUpperCase();
					lastNum = num;
					break;
				}
				if (ASCII_ALPHA_RE.test(words[num])) {
					abbrWord += words[num].toUpperCase();
				}
				num += 1;
			}
			out.push(abbrWord);
		} else {
			out.push(words[num]);
		}
	}
	return out;
}

/**
 * sentence_postprocess（无时间戳分支）：
 * 洗 <s>/</s>/<unk> → 全中文 / 全字母 / 混合三分支 → 尾随 @@ 残词收尾 → 缩写合并 → 拼接并 trim。
 */
export function sentencePostprocess(words: readonly string[]): string {
	const middle: string[] = [];
	for (const word of words) {
		if (word === "<s>" || word === "</s>" || word === "<unk>") continue;
		middle.push(word);
	}

	let wordLists: string[] = [];
	let wordItem = "";
	if (isAllChineseTokens(middle)) {
		for (const token of middle) wordLists.push(token.replaceAll(" ", ""));
	} else if (isAllAlphaTokens(middle)) {
		for (const token of middle) {
			if (token.includes("@@")) {
				wordItem += token.replaceAll("@@", "");
			} else {
				wordItem += token;
				wordLists.push(wordItem);
				wordLists.push(" ");
				wordItem = "";
			}
		}
	} else {
		let alphaBlank = false;
		for (const token of middle) {
			if (wordItem !== "" && !token.includes("@@") && !isAlphaChars(token)) {
				wordLists.push(wordItem);
				wordItem = "";
			}
			if (isChineseChars(token)) {
				if (alphaBlank) wordLists.pop();
				wordLists.push(token);
				alphaBlank = false;
			} else if (token.includes("@@")) {
				wordItem += token.replaceAll("@@", "");
				alphaBlank = false;
			} else if (isAlphaChars(token)) {
				wordItem += token;
				wordLists.push(wordItem);
				wordLists.push(" ");
				wordItem = "";
				alphaBlank = true;
			} else {
				if (alphaBlank) wordLists.pop();
				wordLists.push(token);
				alphaBlank = false;
			}
		}
	}

	// 流式块常以半词（@@）结尾，尾随残词仍算一个词。
	if (wordItem !== "") wordLists.push(wordItem);

	wordLists = abbrDispose(wordLists);
	return wordLists.join("").trim();
}
