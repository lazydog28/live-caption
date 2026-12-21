// config.yaml 的 YAML 子集解析 + 特征前端配置提取。
// 只覆盖官方模型 config.yaml 用到的语法：缩进映射、块状列表（含嵌套列表）、行内注释、
// int / float / bool / null / 字符串。不支持的语法显式抛错（Worker 归一为 invalid-model），
// 不静默忽略：特征参数错一个，输出就是错的。纯模块，不依赖 Worker 全局。
import { SAMPLE_RATE } from "../../audio-constants.ts";

export type YamlValue = string | number | boolean | null | YamlValue[] | YamlMap;

export interface YamlMap {
	[key: string]: YamlValue;
}

/** frontend_conf 中流式 / VAD / SenseVoice 共用的 WavFrontend 字段。 */
export interface WavFrontendFields {
	fs: number;
	window: string;
	nMels: number;
	/** 帧长 / 帧移，单位 ms（与 config.yaml 一致）。 */
	frameLengthMs: number;
	frameShiftMs: number;
	lfrM: number;
	lfrN: number;
	/** config 未写时由调用方指定缺省值（流式 / SenseVoice 上由 1.0，VAD 为 0）。 */
	dither: number;
	/** 特征维度 = n_mels × lfr_m（唯一推导点）。 */
	dim: number;
}

/** 特征前端 + encoder 输出维度（预处理消费的全部配置）。 */
export interface FrontendConfig extends WavFrontendFields {
	/** encoder_conf.output_size，决定 ×√N 缩放。 */
	encoderOutputSize: number;
}

interface Line {
	indent: number;
	text: string;
	/** 1-based 行号，用于报错定位。 */
	no: number;
}

const fail = (line: Line | null, message: string): never => {
	throw new Error(line ? `config.yaml 第 ${line.no} 行：${message}` : `config.yaml：${message}`);
};

/** 去掉行内注释（引号内的 # 不算）与首尾空白；返回空串表示空行。 */
function stripComment(raw: string): string {
	let quote: string | null = null;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (quote) {
			if (ch === quote) quote = null;
		} else if (ch === "'" || ch === '"') {
			quote = ch;
		} else if (ch === "#" && (i === 0 || raw[i - 1] === " " || raw[i - 1] === "\t")) {
			return raw.slice(0, i).trim();
		}
	}
	return raw.trim();
}

function tokenize(text: string): Line[] {
	const lines: Line[] = [];
	const rawLines = text.split(/\r?\n/);
	for (let i = 0; i < rawLines.length; i++) {
		const raw = rawLines[i];
		const content = stripComment(raw);
		if (!content || content === "---" || content === "...") continue;
		if (raw.includes("\t")) fail({ indent: 0, text: content, no: i + 1 }, "不允许 tab 缩进");
		const indent = raw.length - raw.trimStart().length;
		lines.push({ indent, text: content, no: i + 1 });
	}
	return lines;
}

function parseScalar(raw: string, line: Line): YamlValue {
	if (raw === "null" || raw === "~" || raw === "") return null;
	if (raw === "true" || raw === "True" || raw === "TRUE") return true;
	if (raw === "false" || raw === "False" || raw === "FALSE") return false;
	if (/^[+-]?\d+$/.test(raw)) return Number(raw);
	if (/^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/.test(raw)) return Number(raw);
	if (raw.startsWith("[") && raw.endsWith("]")) {
		const inner = raw.slice(1, -1).trim();
		if (!inner) return [];
		return inner.split(",").map((part) => parseScalar(part.trim(), line));
	}
	if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
		return raw.slice(1, -1);
	}
	// 发布版 config.yaml 可能残留未被替换的模板变量（如 ${model_conf.sos}）；
	// 这些键不被前端 / 推理消费，按不透明字符串接受，其余未知语法仍显式报错。
	if (/^\$\{[A-Za-z0-9_.]+\}$/.test(raw)) return raw;
	if (/^[A-Za-z0-9_<>./*+-]+$/.test(raw)) return raw;
	return fail(line, `无法识别的标量「${raw}」`);
}

class Parser {
	private pos = 0;
	private readonly lines: Line[];

	constructor(lines: Line[]) {
		this.lines = lines;
	}

	private peek(): Line | null {
		return this.lines[this.pos] ?? null;
	}

	parseDocument(): YamlMap {
		const first = this.peek();
		if (!first) return {};
		if (first.text.startsWith("- ") || first.text === "-") fail(first, "顶层必须是映射");
		const value = this.parseBlock(first.indent);
		const rest = this.peek();
		if (rest) fail(rest, "存在无法归入顶层映射的内容");
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			return fail(first, "顶层必须是映射");
		}
		return value;
	}

	private parseBlock(indent: number): YamlValue {
		const line = this.peek();
		if (!line) return null;
		if (line.text.startsWith("- ") || line.text === "-") return this.parseSequence(indent);
		return this.parseMapping(indent);
	}

	private parseMapping(indent: number): YamlMap {
		const map: YamlMap = {};
		for (;;) {
			const line = this.peek();
			if (!line || line.indent !== indent) break;
			if (line.text.startsWith("- ") || line.text === "-") break;
			const colon = findColon(line.text);
			if (colon < 0) fail(line, `映射行缺少「key:」结构`);
			const key = line.text.slice(0, colon).trim();
			if (!key) fail(line, "空键");
			const rest = line.text.slice(colon + 1).trim();
			this.pos++;
			if (rest) {
				map[key] = parseScalar(rest, line);
				continue;
			}
			const next = this.peek();
			if (next && next.indent > indent) {
				map[key] = this.parseBlock(next.indent);
			} else if (
				next &&
				next.indent === indent &&
				(next.text.startsWith("- ") || next.text === "-")
			) {
				// YAML 允许块状列表与父键同缩进（官方 config 的 chunk_size 即此写法）。
				map[key] = this.parseSequence(indent);
			} else {
				map[key] = null;
			}
		}
		return map;
	}

	private parseSequence(indent: number): YamlValue[] {
		const items: YamlValue[] = [];
		for (;;) {
			const line = this.peek();
			if (!line || line.indent !== indent) break;
			if (!line.text.startsWith("- ") && line.text !== "-") break;
			const content = line.text === "-" ? "" : line.text.slice(2).trim();
			if (!content) {
				this.pos++;
				const next = this.peek();
				items.push(next && next.indent > indent ? this.parseBlock(next.indent) : null);
				continue;
			}
			if (content.startsWith("- ") || content === "-") {
				// 嵌套列表：内层缩进 = 第二个 "-" 所在的列号；与外层首项同行时，
				// 把当前行改写为内层缩进的虚拟行再递归解析。
				const afterDash = line.text.slice(1);
				const extra = afterDash.length - afterDash.trimStart().length;
				const innerIndent = indent + 1 + extra;
				this.lines[this.pos] = { indent: innerIndent, text: content, no: line.no };
				items.push(this.parseSequence(innerIndent));
				continue;
			}
			const colon = findColon(content);
			if (colon >= 0) fail(line, "暂不支持列表项内映射（- key: value）");
			this.pos++;
			items.push(parseScalar(content, line));
		}
		return items;
	}
}

/** 找「key:」的冒号：冒号后必须是空白或行尾（避免误切字符串里的冒号）。 */
function findColon(text: string): number {
	for (let i = 0; i < text.length; i++) {
		if (text[i] === ":" && (i + 1 === text.length || text[i + 1] === " ")) return i;
	}
	return -1;
}

export function parseYamlSubset(text: string): YamlMap {
	return new Parser(tokenize(text)).parseDocument();
}

export function requireNumber(map: YamlMap, key: string, context: string): number {
	const value = map[key];
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new Error(
			`config.yaml：${context}.${key} 缺失或不是数值（实际 ${JSON.stringify(value)}）`,
		);
	}
	return value;
}

export function requireInt(map: YamlMap, key: string, context: string, min: number): number {
	const value = requireNumber(map, key, context);
	if (!Number.isInteger(value) || value < min) {
		throw new Error(`config.yaml：${context}.${key} 必须是 ≥${min} 的整数（实际 ${value}）`);
	}
	return value;
}

export function asMap(value: YamlValue, context: string): YamlMap {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error(`config.yaml：${context} 缺失或不是映射`);
	}
	return value;
}

/**
 * 解析 frontend_conf 并校验公共硬约束：
 * fs 必须 16000（采音不做重采样）、窗必须 hamming（fbank 只实现这一种）。
 */
export function parseWavFrontend(root: YamlMap, defaultDither: number): WavFrontendFields {
	const frontend = asMap(root["frontend_conf"], "frontend_conf");
	const fs = requireInt(frontend, "fs", "frontend_conf", 1);
	if (fs !== SAMPLE_RATE) {
		throw new Error(`config.yaml：frontend_conf.fs=${fs}，只支持 ${SAMPLE_RATE}`);
	}
	const window = frontend["window"];
	if (window !== "hamming") {
		throw new Error(`config.yaml：frontend_conf.window=${JSON.stringify(window)}，只支持 hamming`);
	}
	const nMels = requireInt(frontend, "n_mels", "frontend_conf", 1);
	const frameLengthMs = requireNumber(frontend, "frame_length", "frontend_conf");
	const frameShiftMs = requireNumber(frontend, "frame_shift", "frontend_conf");
	if (frameLengthMs <= 0 || frameShiftMs <= 0) {
		throw new Error("config.yaml：frame_length / frame_shift 必须为正");
	}
	const lfrM = requireInt(frontend, "lfr_m", "frontend_conf", 1);
	const lfrN = requireInt(frontend, "lfr_n", "frontend_conf", 1);
	const ditherRaw = frontend["dither"];
	if (ditherRaw !== undefined && ditherRaw !== null && typeof ditherRaw !== "number") {
		throw new Error("config.yaml：frontend_conf.dither 必须是数值");
	}
	const dither = typeof ditherRaw === "number" ? ditherRaw : defaultDither;
	if (dither < 0) throw new Error("config.yaml：frontend_conf.dither 不能为负");
	return { fs, window, nMels, frameLengthMs, frameShiftMs, lfrM, lfrN, dither, dim: nMels * lfrM };
}

/**
 * 提取预处理所需配置并校验硬约束：
 * 在 parseWavFrontend 基础上要求 n_mels×lfr_m 是 ≥4 的偶数（位置编码深度约束），
 * 并读取 encoder_conf.output_size。接受 YAML 原文或已解析的根映射。
 */
export function parseFrontendConfig(source: string | YamlMap): FrontendConfig {
	const root = typeof source === "string" ? parseYamlSubset(source) : source;
	const frontend = parseWavFrontend(root, 1.0);
	if (frontend.dim < 4 || frontend.dim % 2 !== 0) {
		throw new Error(
			`config.yaml：n_mels×lfr_m（${frontend.nMels}×${frontend.lfrM}=${frontend.dim}）必须是 ≥4 的偶数（位置编码深度约束）`,
		);
	}
	const encoder = asMap(root["encoder_conf"], "encoder_conf");
	return {
		...frontend,
		encoderOutputSize: requireInt(encoder, "output_size", "encoder_conf", 1),
	};
}
