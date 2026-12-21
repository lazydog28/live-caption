// decoder fsmn cache：layers × (hiddenSize × lorder)。
// run 前作为 in_cache_i 喂入；run 后收养引擎分配的 out_cache（宽 = lorder 时零拷贝，
// 省每块 layers×hiddenSize×lorder×4 字节的拷贝）。引擎每次 run 输出新的 typed array，
// 下一轮只作为输入读取，不会被覆写，因此收养安全。

export interface CacheFeedback {
	/** out_cache_i 行主序数据 (hiddenSize × width)。 */
	data: Float32Array;
	/** 图输出的 cache 宽度（正常恒 = lorder；更宽时防御性取尾列）。 */
	width: number;
}

export class DecoderCache {
	/** layers × (hiddenSize × lorder)；宽 = lorder 时元素被每轮 run 的新输出数组替换。 */
	readonly arrays: Float32Array[];

	private readonly layers: number;
	private readonly lorder: number;
	private readonly hiddenSize: number;

	constructor(layers: number, lorder: number, hiddenSize: number) {
		if (!Number.isInteger(layers) || layers < 1) {
			throw new Error(`DecoderCache：layers 非法（${layers}）`);
		}
		if (!Number.isInteger(lorder) || lorder < 1) {
			throw new Error(`DecoderCache：lorder 非法（${lorder}）`);
		}
		if (!Number.isInteger(hiddenSize) || hiddenSize < 1) {
			throw new Error(`DecoderCache：hiddenSize 非法（${hiddenSize}）`);
		}
		this.layers = layers;
		this.lorder = lorder;
		this.hiddenSize = hiddenSize;
		this.arrays = Array.from({ length: layers }, () => new Float32Array(hiddenSize * lorder));
	}

	feedback(outs: readonly CacheFeedback[]): void {
		if (outs.length !== this.layers) {
			throw new Error(`DecoderCache：回灌层数 ${outs.length} ≠ ${this.layers}`);
		}
		const { hiddenSize, lorder } = this;
		for (let layer = 0; layer < this.layers; layer++) {
			const { data: src, width } = outs[layer];
			if (width < lorder) {
				throw new Error(`DecoderCache：out_cache_${layer} 宽度 ${width} < ${lorder}`);
			}
			if (src.length !== hiddenSize * width) {
				throw new Error(
					`DecoderCache：out_cache_${layer} 长度 ${src.length} ≠ ${hiddenSize}×${width}`,
				);
			}
			if (width === lorder) {
				// 收养：输出数组即下一轮的 cache，无需拷贝。
				this.arrays[layer] = src;
				continue;
			}
			// 防御性：图输出比 lorder 宽时取每行尾 lorder 列，原地写回。
			const dst = this.arrays[layer];
			const drop = width - lorder;
			for (let row = 0; row < hiddenSize; row++) {
				const srcBase = row * width + drop;
				const dstBase = row * lorder;
				for (let col = 0; col < lorder; col++) dst[dstBase + col] = src[srcBase + col];
			}
		}
	}
}
