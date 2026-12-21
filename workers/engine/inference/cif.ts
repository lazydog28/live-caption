// CIF 累积 / 发射（移植上游 cif_search，batch=1）。
// predictor 卷积在 encoder 图内（alphas 为图输出），这里只做纯累积：
//   对 alphas 置零左右边界 → prepend 残差虚帧 → lastChunk 补尾帧 →
//   累积 / 发射 → 残差以「归一化虚帧 × 残差 alpha」携带到下一块。
// 每帧至多 fire 一次（无 while 循环）。

export interface CifResult {
	/** count×hiddenSize 行主序 scratch 视图；调用方须在下次 search 前消费（不拥有所有权）。 */
	embeds: Float32Array;
	/** fire 数 = valid_token_num；0 时调用方跳过 decoder。 */
	count: number;
}

export class CifPredictor {
	private readonly hiddenSize: number;
	private readonly threshold: number;
	private readonly tailThreshold: number;
	/** alphas 左置零帧数（chunk_size[0]）。 */
	private readonly left: number;
	/** 有效累积帧数（chunk_size[1]）；[left, left+center) 之外的 alphas 置零。 */
	private readonly center: number;

	/** 归一化虚帧（f32），下一块作为第 0 帧重新注入。 */
	private readonly hiddenState: Float32Array;
	/** 未消化的 integrate（f64 残差）。 */
	private residualState = 0;
	/** f64 累积器。 */
	private readonly acc: Float64Array;
	private embedsBuf: Float32Array;

	constructor(
		hiddenSize: number,
		threshold: number,
		tailThreshold: number,
		left: number,
		center: number,
	) {
		if (!(hiddenSize > 0)) throw new Error(`CifPredictor：hiddenSize 非法（${hiddenSize}）`);
		this.hiddenSize = hiddenSize;
		this.threshold = threshold;
		this.tailThreshold = tailThreshold;
		this.left = left;
		this.center = center;
		this.hiddenState = new Float32Array(hiddenSize);
		this.acc = new Float64Array(hiddenSize);
		// 单块 fire 上限 = 1 + frames + 1（每帧至多一次），24 行留余量。
		this.embedsBuf = new Float32Array(hiddenSize * 24);
	}

	/**
	 * @param enc       encoder 输出 (frames×hiddenSize) 行主序
	 * @param alphas    encoder 的 alphas 输出 (frames,)
	 * @param frames    encoder 输出帧数
	 * @param lastChunk 是否追加 0.45 尾帧
	 */
	search(enc: Float32Array, alphas: Float32Array, frames: number, lastChunk: boolean): CifResult {
		const dim = this.hiddenSize;
		if (frames <= 0) throw new Error(`CifPredictor：frames 必须 >0（${frames}）`);
		if (enc.length !== frames * dim) {
			throw new Error(`CifPredictor：enc 长度 ${enc.length} ≠ ${frames}×${dim}`);
		}
		if (alphas.length !== frames) {
			throw new Error(`CifPredictor：alphas 长度 ${alphas.length} ≠ ${frames}`);
		}

		const total = 1 + frames + (lastChunk ? 1 : 0);
		this.ensureCapacity(total * dim);
		const acc = this.acc;
		acc.fill(0);
		const embeds = this.embedsBuf;
		const hiddenState = this.hiddenState;
		const threshold = this.threshold;
		let count = 0;
		let integrate = 0;

		for (let t = 0; t < total; t++) {
			const isResidualRow = t === 0;
			const isTailRow = lastChunk && t === total - 1;
			const encFrame = t - 1;
			// 先置零再前置：只有 [left, left+center) 的 encoder alphas 参与累积。
			let alpha = 0;
			if (isResidualRow) {
				alpha = this.residualState;
			} else if (isTailRow) {
				alpha = this.tailThreshold;
			} else if (encFrame >= this.left && encFrame < this.left + this.center) {
				alpha = alphas[encFrame];
			}
			// 行源：残差虚帧 → hiddenState；尾帧 → 全零；其余 → enc 行。
			const src = isResidualRow ? hiddenState : isTailRow ? null : enc;
			const base = isResidualRow ? 0 : encFrame * dim;

			if (alpha + integrate < threshold) {
				integrate += alpha;
				if (src) {
					for (let i = 0; i < dim; i++) acc[i] += alpha * src[base + i];
				}
			} else {
				// fire：补足到阈值后发射，残差从当前帧重新起算。
				const need = threshold - integrate;
				if (src) {
					for (let i = 0; i < dim; i++) acc[i] += need * src[base + i];
				}
				const outBase = count * dim;
				for (let i = 0; i < dim; i++) embeds[outBase + i] = acc[i];
				count++;
				integrate += alpha - threshold;
				if (src) {
					for (let i = 0; i < dim; i++) acc[i] = integrate * src[base + i];
				} else {
					acc.fill(0);
				}
			}
		}

		// 残差携带：hidden = frames/integrate（归一化虚帧），residual = integrate。
		this.residualState = integrate;
		if (integrate > 0) {
			for (let i = 0; i < dim; i++) this.hiddenState[i] = acc[i] / integrate;
		} else {
			for (let i = 0; i < dim; i++) this.hiddenState[i] = acc[i];
		}

		return { embeds: embeds.subarray(0, count * dim), count };
	}

	private ensureCapacity(length: number): void {
		if (this.embedsBuf.length >= length) return;
		let size = this.embedsBuf.length;
		while (size < length) size *= 2;
		this.embedsBuf = new Float32Array(size);
	}
}
