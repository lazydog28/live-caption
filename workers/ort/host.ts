// 共享 ort 宿主：动态加载自托管 extern 运行时 → 逐模型建 session → 校验签名 → 失败回收。
// 运行时由 ortBase 指向的 `ort.wasm.min.mjs` 在运行期动态 import，包本身只提供类型；
// 不触碰 Worker 全局，Node 中可用注入的 importOrt 测试失败与回收路径。
import type * as OrtNamespace from "onnxruntime-web/wasm";

import { describeError } from "./errors.ts";
import type {
	FeedTensor,
	InferenceSession,
	SessionSignatures,
	TensorData,
	TensorSignature,
	TensorType,
} from "./session.ts";

export type OrtModule = typeof OrtNamespace;
export type OrtSession = Awaited<ReturnType<OrtModule["InferenceSession"]["create"]>>;
type OrtTensor = InstanceType<OrtModule["Tensor"]>;

/** ort metadata 的结构化子集（非 tensor 值没有 type / shape）。 */
export interface OrtValueMetadata {
	readonly name: string;
	readonly isTensor: boolean;
	readonly type?: string;
	readonly shape?: readonly (number | string)[];
}

/** 失败阶段 → 主线程错误文案。 */
export type OrtHostErrorCode = "wasm-load" | "session-create" | "invalid-model";

export class OrtHostError extends Error {
	readonly code: OrtHostErrorCode;

	constructor(code: OrtHostErrorCode, detail: string) {
		super(detail);
		this.name = "OrtHostError";
		this.code = code;
	}
}

export { describeError };

export function toTensorSignature(metadata: OrtValueMetadata): TensorSignature {
	return {
		name: metadata.name,
		type: metadata.type ?? "non-tensor",
		dims: metadata.shape ? [...metadata.shape] : [],
	};
}

export function toSignatures(
	inputs: readonly OrtValueMetadata[],
	outputs: readonly OrtValueMetadata[],
): SessionSignatures {
	return {
		inputs: inputs.map(toTensorSignature),
		outputs: outputs.map(toTensorSignature),
	};
}

function toTensorType(type: string): TensorType {
	if (type === "float32" || type === "int32" || type === "int64") return type;
	throw new Error(`ort 输出张量类型不受支持：${type}`);
}

function isTensorData(data: unknown): data is TensorData {
	return (
		data instanceof Float32Array || data instanceof Int32Array || data instanceof BigInt64Array
	);
}

function toFeedTensor(tensor: OrtTensor, name: string): FeedTensor {
	const type = toTensorType(tensor.type);
	const data: unknown = tensor.data;
	if (!isTensorData(data)) {
		throw new Error(`ort 输出 ${name} 的数据类型与声明的 ${type} 不匹配`);
	}
	return { type, data, dims: tensor.dims };
}

/** 把 ort session 包成注入式会话（FeedTensor ↔ ort.Tensor，不拷数据）。 */
export function createSessionAdapter(ort: OrtModule, session: OrtSession): InferenceSession {
	return {
		async run(feeds, fetches) {
			const ortFeeds: Record<string, OrtTensor> = {};
			for (const [name, tensor] of Object.entries(feeds)) {
				ortFeeds[name] = new ort.Tensor(tensor.type, tensor.data, [...tensor.dims]);
			}
			const ortFetches: Record<string, OrtTensor | null> = {};
			for (const [name, tensor] of Object.entries(fetches)) {
				ortFetches[name] = tensor
					? new ort.Tensor(tensor.type, tensor.data, [...tensor.dims])
					: null;
			}
			const results = await session.run(ortFeeds, ortFetches);
			const out: Record<string, FeedTensor> = {};
			for (const [name, tensor] of Object.entries(results)) {
				out[name] = toFeedTensor(tensor, name);
			}
			return out;
		},
	};
}

export interface OrtLoadSpec {
	/** 主线程算好的 `…/ort/` 绝对 URL（既用于 import 入口，也用作 wasmPaths）。 */
	ortBase: string;
	/** 显式设置 ort.env.wasm.numThreads；缺省用 ort 默认。 */
	numThreads?: number;
	/** 模型字节，按角色顺序；每个 buffer 建一个 session（顺序即 init 帧的 wire 契约）。 */
	buffers: readonly ArrayBuffer[];
	/** 签名校验（抛错 → invalid-model，已建 session 全部回收）。 */
	validate?: (signatures: readonly SessionSignatures[]) => void;
	/** 注入点：测试可用 fake ort 覆盖加载失败 / 建 session 失败 / 回收。 */
	importOrt?: (url: string) => Promise<OrtModule>;
}

export interface OrtSessions {
	readonly ort: OrtModule;
	readonly sessions: readonly OrtSession[];
	readonly signatures: readonly SessionSignatures[];
	/** ort 实际生效的线程数（非 crossOriginIsolated 时 ort 自动降为 1）。 */
	readonly numThreads: number;
	/** 第 index 个 session 的注入式适配层（每次 start 新建，无状态）。 */
	adapter(index: number): InferenceSession;
	/** 逐个回收（dispose / 失败路径共用）；单个失败不影响其余。 */
	release(): Promise<void>;
}

// 动态 import 变量说明符时 TS 返回 Promise<any>，直接标注为 OrtModule 以保持边界无断言。
const importOrtModule = async (url: string): Promise<OrtModule> => {
	const loaded = await import(/* @vite-ignore */ url);
	return loaded;
};

/**
 * 建齐全部 session 并校验签名。任一阶段失败都回收已建 session，避免 WASM 内存泄漏，
 * 抛出带阶段码的 OrtHostError。成功返回的句柄由调用方持有，dispose 时调 release()。
 */
export async function loadOrtSessions(spec: OrtLoadSpec): Promise<OrtSessions> {
	const created: OrtSession[] = [];
	const release = async (): Promise<void> => {
		for (const session of created) await session.release().catch(() => undefined);
	};

	let ort: OrtModule;
	try {
		const url = new URL("ort.wasm.min.mjs", spec.ortBase).href;
		ort = await (spec.importOrt ?? importOrtModule)(url);
		ort.env.wasm.wasmPaths = spec.ortBase;
		if (spec.numThreads !== undefined) ort.env.wasm.numThreads = spec.numThreads;
	} catch (error) {
		throw new OrtHostError("wasm-load", describeError(error));
	}

	const signatures: SessionSignatures[] = [];
	try {
		for (const buffer of spec.buffers) {
			const session = await ort.InferenceSession.create(new Uint8Array(buffer), {
				executionProviders: ["wasm"],
			});
			created.push(session);
			signatures.push(toSignatures(session.inputMetadata, session.outputMetadata));
		}
	} catch (error) {
		await release();
		throw new OrtHostError("session-create", describeError(error));
	}

	try {
		spec.validate?.(signatures);
	} catch (error) {
		await release();
		throw new OrtHostError("invalid-model", describeError(error));
	}

	return {
		ort,
		sessions: created,
		signatures,
		numThreads: ort.env.wasm.numThreads ?? 1,
		adapter: (index) => createSessionAdapter(ort, created[index]),
		release,
	};
}
