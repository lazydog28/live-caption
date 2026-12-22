// Kaldi fbank（对齐 kaldi-native-fbank / torchaudio.compliance.kaldi）。
// 逐帧顺序：dither → remove_dc_offset → preemphasis(0.97) → 窗（hamming / povey）→ 零填充 FFT →
// 功率谱 |X|² → 三角 mel 滤波 → log(max(E, float32 eps))。
// 固定语义：energy_floor=0（→ float32 eps）、use_power=true、use_log_fbank=true、use_energy=false、
// round_to_power_of_two=true。`compute` 对应 snip_edges=true（只产出完整帧）；`computeFrame` 供
// VoxNexus 的 snip_edges=false 居中帧前端复用同一帧计算核心。内部 f64 计算，输出 Float32Array。

export type FbankWindowType = "hamming" | "povey";

export interface FbankOptions {
	sampleRate: number;
	/** 帧长（采样数，25ms@16k = 400）。 */
	frameLength: number;
	/** 帧移（采样数，10ms@16k = 160）。 */
	frameShift: number;
	numMels: number;
	/** 0 = 关闭；生产保留上游默认 1.0。 */
	dither: number;
	/** 窗函数类型，缺省 hamming（FunASR）；VoxNexus 用 povey。 */
	windowType?: FbankWindowType;
	/** mel 低截止频率（Hz），缺省 20。 */
	lowFreq?: number;
	/** mel 高截止频率：缺省 0 = Nyquist；负数相对 Nyquist（如 -400 → 7600Hz）。 */
	highFreq?: number;
}

/** float32 epsilon：energy_floor=0 时 kaldi 用它做对数下限。 */
const ENERGY_FLOOR = 1.1920928955078125e-7;
const PREEMPH = 0.97;
const DEFAULT_LOW_FREQ = 20;

export function computeFrameNum(
	sampleLength: number,
	frameLength: number,
	frameShift: number,
): number {
	if (sampleLength < frameLength) return 0;
	return Math.floor((sampleLength - frameLength) / frameShift) + 1;
}

function nextPowerOfTwo(n: number): number {
	let p = 1;
	while (p < n) p <<= 1;
	return p;
}

const melScale = (freq: number): number => 1127 * Math.log(1 + freq / 700);

export class Fbank {
	private readonly opts: FbankOptions;
	private readonly fftSize: number;
	private readonly window: Float64Array;
	private readonly rev: Uint32Array;
	private readonly twiddleRe: Float64Array;
	private readonly twiddleIm: Float64Array;
	/** mel 稀疏权重：第 m 个滤波器覆盖 [melOffsets[m], melOffsets[m+1])。 */
	private readonly melOffsets: Int32Array;
	private readonly melBins: Int32Array;
	private readonly melWeights: Float64Array;
	// 复用缓冲，避免逐帧分配。
	private readonly frame: Float64Array;
	private readonly re: Float64Array;
	private readonly im: Float64Array;
	private readonly power: Float64Array;
	private gaussSpare: number | null = null;

	constructor(opts: FbankOptions) {
		this.opts = opts;
		const { frameLength, sampleRate, numMels } = opts;
		this.fftSize = nextPowerOfTwo(frameLength);
		const n = this.fftSize;

		const windowType = opts.windowType ?? "hamming";
		this.window = new Float64Array(frameLength);
		for (let i = 0; i < frameLength; i++) {
			const angle = (2 * Math.PI * i) / (frameLength - 1);
			this.window[i] =
				windowType === "povey"
					? Math.pow(0.5 - 0.5 * Math.cos(angle), 0.85)
					: 0.54 - 0.46 * Math.cos(angle);
		}

		// FFT 位反转与旋转因子表（一次性）。
		const bits = Math.log2(n);
		this.rev = new Uint32Array(n);
		for (let i = 0; i < n; i++) {
			let r = 0;
			for (let b = 0; b < bits; b++) r = (r << 1) | ((i >>> b) & 1);
			this.rev[i] = r;
		}
		this.twiddleRe = new Float64Array(n / 2);
		this.twiddleIm = new Float64Array(n / 2);
		for (let k = 0; k < n / 2; k++) {
			const angle = (-2 * Math.PI * k) / n;
			this.twiddleRe[k] = Math.cos(angle);
			this.twiddleIm[k] = Math.sin(angle);
		}

		// mel 三角滤波器组：中心间距 (melHigh-melLow)/(numBins+1)，
		// 只覆盖 left < mel < right（严格不等号）；bin 0..n/2-1，Nyquist bin 不参与。
		const nyquist = sampleRate / 2;
		const lowFreq = opts.lowFreq ?? DEFAULT_LOW_FREQ;
		const highFreqOption = opts.highFreq ?? 0;
		const highFreq = highFreqOption > 0 ? highFreqOption : nyquist + highFreqOption;
		const melLow = melScale(lowFreq);
		const melHigh = melScale(highFreq);
		const delta = (melHigh - melLow) / (numMels + 1);
		const binWidth = sampleRate / n;
		const binMels = new Float64Array(n / 2);
		for (let k = 0; k < n / 2; k++) binMels[k] = melScale(k * binWidth);
		const bins: number[] = [];
		const weights: number[] = [];
		this.melOffsets = new Int32Array(numMels + 1);
		for (let m = 0; m < numMels; m++) {
			this.melOffsets[m] = bins.length;
			const left = melLow + m * delta;
			const center = left + delta;
			const right = left + 2 * delta;
			for (let k = 0; k < n / 2; k++) {
				const mel = binMels[k];
				if (mel > left && mel < right) {
					bins.push(k);
					weights.push(
						mel <= center ? (mel - left) / (center - left) : (right - mel) / (right - center),
					);
				}
			}
		}
		this.melOffsets[numMels] = bins.length;
		this.melBins = Int32Array.from(bins);
		this.melWeights = Float64Array.from(weights);

		this.frame = new Float64Array(frameLength);
		this.re = new Float64Array(n);
		this.im = new Float64Array(n);
		this.power = new Float64Array(n / 2);
	}

	/** 标准正态随机数（Box-Muller，缓存备用值）；dither=0 时不会被调用。 */
	private gauss(): number {
		if (this.gaussSpare !== null) {
			const spare = this.gaussSpare;
			this.gaussSpare = null;
			return spare;
		}
		const u1 = Math.max(Math.random(), Number.EPSILON);
		const u2 = Math.random();
		const r = Math.sqrt(-2 * Math.log(u1));
		this.gaussSpare = r * Math.sin(2 * Math.PI * u2);
		return r * Math.cos(2 * Math.PI * u2);
	}

	private fft(): void {
		const { re, im, rev, twiddleRe, twiddleIm } = this;
		const n = this.fftSize;
		for (let i = 0; i < n; i++) {
			const j = rev[i];
			if (j > i) {
				let tmp = re[i];
				re[i] = re[j];
				re[j] = tmp;
				tmp = im[i];
				im[i] = im[j];
				im[j] = tmp;
			}
		}
		for (let len = 2; len <= n; len <<= 1) {
			const half = len >> 1;
			const step = n / len;
			for (let i = 0; i < n; i += len) {
				for (let j = 0; j < half; j++) {
					const k = j * step;
					const wr = twiddleRe[k];
					const wi = twiddleIm[k];
					const ar = re[i + j + half];
					const ai = im[i + j + half];
					const vr = ar * wr - ai * wi;
					const vi = ar * wi + ai * wr;
					re[i + j + half] = re[i + j] - vr;
					im[i + j + half] = im[i + j] - vi;
					re[i + j] += vr;
					im[i + j] += vi;
				}
			}
		}
	}

	/** 计算一帧（从 waveform 的 start 处取 frameLength 个采样），写入 out[outOffset..outOffset+numMels)。 */
	private processFrame(
		waveform: Float32Array,
		start: number,
		gain: number,
		out: Float32Array,
		outOffset: number,
	): void {
		const { frameLength, numMels, dither } = this.opts;
		const { frame, re, im, power, window, melOffsets, melBins, melWeights } = this;
		const n = this.fftSize;

		let sum = 0;
		for (let i = 0; i < frameLength; i++) {
			let v = waveform[start + i] * gain;
			if (dither > 0) v += dither * this.gauss();
			frame[i] = v;
			sum += v;
		}
		const mean = sum / frameLength;
		for (let i = 0; i < frameLength; i++) frame[i] -= mean;
		// preemphasis 必须降序原地：y[i] = x[i] - 0.97·x[i-1]，y[0] = x[0] - 0.97·x[0]。
		for (let i = frameLength - 1; i >= 1; i--) frame[i] -= PREEMPH * frame[i - 1];
		frame[0] -= PREEMPH * frame[0];
		// re[frameLength..] 保持 0（FFT 需要整段），前 frameLength 项立即被窗乘覆盖。
		re.fill(0, frameLength);
		im.fill(0);
		for (let i = 0; i < frameLength; i++) re[i] = frame[i] * window[i];
		this.fft();
		for (let k = 0; k < n / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];
		for (let m = 0; m < numMels; m++) {
			let energy = 0;
			for (let idx = melOffsets[m]; idx < melOffsets[m + 1]; idx++) {
				energy += melWeights[idx] * power[melBins[idx]];
			}
			out[outOffset + m] = Math.log(Math.max(energy, ENERGY_FLOOR));
		}
	}

	/**
	 * 计算单帧（samples 长度必须等于 frameLength），写入 out[outOffset..outOffset+numMels)。
	 * 供居中帧/反射窗口的在线前端复用 FFT/mel 核心。
	 */
	computeFrame(samples: Float32Array, out: Float32Array, outOffset = 0, gain = 1): void {
		if (samples.length !== this.opts.frameLength) {
			throw new Error(`Fbank：单帧输入长度必须为 ${this.opts.frameLength}，收到 ${samples.length}`);
		}
		this.processFrame(samples, 0, gain, out, outOffset);
	}

	/**
	 * 输入 [-1,1] 波形并乘以 gain（32768 还原 int16 量纲），输出 frames×numMels 行主序 Float32Array。
	 * frames = computeFrameNum(N)（snip_edges=true：只产出完整帧）。
	 */
	compute(waveform: Float32Array, gain = 1): Float32Array {
		const { frameLength, frameShift, numMels } = this.opts;
		const frames = computeFrameNum(waveform.length, frameLength, frameShift);
		const out = new Float32Array(frames * numMels);
		for (let t = 0; t < frames; t++) {
			this.processFrame(waveform, t * frameShift, gain, out, t * numMels);
		}
		return out;
	}
}
