// 注入式推理会话 seam：类型中立的共享定义，供流式 pipeline、VAD runner、精修 runner 共用。
// 纯类型模块，无运行期依赖。

export type TensorType = "float32" | "int32" | "int64";
export type TensorData = Float32Array | Int32Array | BigInt64Array;

/** 与 ort.Tensor 解耦的轻量张量描述（宿主适配层包装成 ort.Tensor，不拷数据）。 */
export interface FeedTensor {
	readonly type: TensorType;
	readonly data: TensorData;
	readonly dims: readonly number[];
}

/**
 * 注入式推理会话：fetches 值为 null 时由引擎分配输出。
 * 不传预分配 Tensor：ort-web WASM 后端会原样返回该对象但不写入 data。
 */
export interface InferenceSession {
	run(
		feeds: Readonly<Record<string, FeedTensor>>,
		fetches: Readonly<Record<string, FeedTensor | null>>,
	): Promise<Record<string, FeedTensor>>;
}

/** ort 张量签名（取自 session.inputMetadata / outputMetadata）。 */
export interface TensorSignature {
	name: string;
	/** 张量元素类型，如 "float32" / "int64"。 */
	type: string;
	/** 维度；动态维为字符串符号名。 */
	dims: (number | string)[];
}

export interface SessionSignatures {
	inputs: TensorSignature[];
	outputs: TensorSignature[];
}
