// tokens.json 解析：扁平字符串数组，id = 下标。
// id→token 查找与越界校验在 decodeIds 单遍完成，此处只校验结构。
import { describeError } from "../../ort/errors.ts";

function isUnknownArray(value: unknown): value is unknown[] {
	return Array.isArray(value);
}

export function parseTokens(jsonText: string): readonly string[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(jsonText);
	} catch (error) {
		throw new Error(`tokens.json：不是合法 JSON（${describeError(error)}）`);
	}
	if (!isUnknownArray(parsed) || parsed.length === 0) {
		throw new Error("tokens.json：必须是非空字符串数组");
	}
	const tokens: string[] = [];
	for (let i = 0; i < parsed.length; i++) {
		const item = parsed[i];
		if (typeof item !== "string") {
			throw new Error(`tokens.json：第 ${i} 项不是字符串（${typeof item}）`);
		}
		tokens.push(item);
	}
	return tokens;
}
