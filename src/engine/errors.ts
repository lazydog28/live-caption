import type { EngineError } from "@/engine/types";

import type { EngineErrorCode } from "../../workers/engine/protocol";
import { describeError } from "../../workers/ort/errors";

export { describeError };

const MESSAGES: Record<EngineErrorCode, string> = {
	"wasm-load": "推理运行时加载失败，请刷新页面重试；若反复失败请检查 public/ort 资产是否完整。",
	"session-create": "模型加载失败。常见原因是量化算子不受支持或文件损坏，请展开详情查看算子信息。",
	"invalid-model":
		"模型文件无效：词表 / config.yaml / am.mvn 无法解析或与模型不匹配，请重新安装模型。",
	inference: "推理执行失败，请展开详情查看错误信息；可停止后重新开始录音重试。",
	unknown: "推理引擎初始化失败，请重试。",
};

export function engineError(code: EngineErrorCode, detail?: string): EngineError {
	return { code, message: MESSAGES[code], detail };
}

/**
 * 两个 Worker 客户端共用的本地早失败校验（纯函数）：
 * numThreads 必须为正整数；FunASR 词表必须可被 JSON.parse；VoxNexus tokens.txt 必须非空。
 * 通过返回 null，失败返回归一后的 EngineError。
 */
export function validateInitInput(input: {
	arch: string;
	numThreads?: number;
	tokens: string;
}): EngineError | null {
	if (
		input.numThreads !== undefined &&
		(!Number.isInteger(input.numThreads) || input.numThreads <= 0)
	) {
		return engineError("unknown", `numThreads 非法：${String(input.numThreads)}（应为正整数）`);
	}
	if (input.arch === "paraformer" || input.arch === "sensevoice") {
		try {
			JSON.parse(input.tokens);
		} catch (error) {
			return engineError("invalid-model", describeError(error));
		}
		return null;
	}
	if (input.arch === "voxnexus-streaming" || input.arch === "voxnexus-offline") {
		if (input.tokens.trim() === "") {
			return engineError("invalid-model", "tokens.txt 为空");
		}
		return null;
	}
	return engineError("invalid-model", `未知模型架构：${input.arch}`);
}
