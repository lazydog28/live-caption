// am.mvn 解析与应用，对齐上游 load_cmvn / apply_cmvn：
// <AddShift> / <Rescale> 的下一行 `<LearnRateCoef> 0 [ v1 … vN ]`，取 tokens[3:-1]。
// 应用公式 (x + means) * vars —— vars 是乘不是除。

export interface CmvnStats {
	means: Float32Array;
	vars: Float32Array;
}

function parseSection(lines: string[], marker: string, dim: number): Float32Array {
	for (let i = 0; i < lines.length; i++) {
		const tokens = lines[i].split(/\s+/).filter(Boolean);
		if (tokens[0] !== marker) continue;
		const next = lines[i + 1];
		if (!next) throw new Error(`am.mvn：${marker} 后缺少 <LearnRateCoef> 行`);
		const values = next.split(/\s+/).filter(Boolean);
		if (values[0] !== "<LearnRateCoef>" || values[2] !== "[" || values[values.length - 1] !== "]") {
			throw new Error(`am.mvn：${marker} 的统计行格式不符（期望 <LearnRateCoef> 0 [ … ]）`);
		}
		const numbers = values.slice(3, -1).map(Number);
		if (numbers.length !== dim || numbers.some((v) => !Number.isFinite(v))) {
			throw new Error(`am.mvn：${marker} 期望 ${dim} 个有限数值，实际 ${numbers.length} 个`);
		}
		return Float32Array.from(numbers);
	}
	throw new Error(`am.mvn：找不到 ${marker} 段`);
}

/** dim = n_mels × lfr_m。 */
export function parseAmMvn(text: string, dim: number): CmvnStats {
	const lines = text.split(/\r?\n/).filter((line) => line.trim());
	return {
		means: parseSection(lines, "<AddShift>", dim),
		vars: parseSection(lines, "<Rescale>", dim),
	};
}

/** 就地应用 CMVN：rows 为 frames×dim 行主序；逐元素 f64 计算后写回 f32。 */
export function applyCmvn(rows: Float32Array, frames: number, stats: CmvnStats): void {
	const dim = stats.means.length;
	for (let t = 0; t < frames; t++) {
		const base = t * dim;
		for (let j = 0; j < dim; j++) {
			rows[base + j] = (rows[base + j] + stats.means[j]) * stats.vars[j];
		}
	}
}
