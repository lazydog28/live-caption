// 模型层错误：统一错误码与中文文案，并按操作阶段归一化 DOMException。
import { describeError } from "../../workers/ort/errors";

export type ModelErrorCode =
	| "unsupported"
	| "network"
	| "auth"
	| "checksum"
	| "quota"
	| "aborted"
	| "permission"
	| "dir-missing"
	| "dir-invalid"
	| "missing-files"
	| "dependency-missing"
	| "unknown";

export interface ModelError {
	code: ModelErrorCode;
	message: string;
	detail?: string;
	/** dir-invalid 时列出缺失的必需文件。 */
	missing?: string[];
}

const MESSAGES: Record<ModelErrorCode, string> = {
	unsupported:
		"当前浏览器不支持本地模型存储（需要新版 Chrome / Edge 的 File System Access 能力）。",
	network: "模型下载失败，请检查网络后重试；已下载的分片会保留，可继续。",
	auth: "该模型需要 ModelScope 读取权限 token，请在模型管理填写或更新后重试。",
	checksum: "模型文件校验失败（sha256 不匹配），已删除损坏文件，请重新下载。",
	quota: "存储空间不足，无法写入模型。请清理空间后重试。",
	aborted: "操作已取消。",
	permission: "未获得目录读取权限，请重新选择目录并允许访问。",
	"dir-missing": "模型目录已被移动或删除，请重新选择目录。",
	"dir-invalid": "所选目录不是有效的模型目录：缺少必需文件。",
	"missing-files": "模型文件不完整，请删除后重新下载或导入。",
	"dependency-missing": "缺少前置依赖模型，请先安装或导入依赖包。",
	unknown: "模型操作失败，请重试。",
};

export function modelError(code: ModelErrorCode, detail?: string, missing?: string[]): ModelError {
	return { code, message: MESSAGES[code], detail, missing };
}

function isModelErrorCode(value: unknown): value is ModelErrorCode {
	return typeof value === "string" && Object.hasOwn(MESSAGES, value);
}

export function isModelError(value: unknown): value is ModelError {
	if (typeof value !== "object" || value === null) return false;
	if (!("code" in value) || !("message" in value)) return false;
	return isModelErrorCode(value.code) && typeof value.message === "string";
}

export type ModelStage = "download" | "import" | "export" | "load" | "remove";

export function normalizeModelError(error: unknown, stage: ModelStage): ModelError {
	if (isModelError(error)) return error;
	const detail = describeError(error);
	if (error instanceof DOMException) {
		switch (error.name) {
			case "AbortError":
				return modelError("aborted", detail);
			case "QuotaExceededError":
				return modelError("quota", detail);
			case "NotAllowedError":
			case "SecurityError":
				if (stage === "import" || stage === "export" || stage === "load") {
					return modelError("permission", detail);
				}
				return modelError("unknown", detail);
			case "NotFoundError":
				if (stage === "import") return modelError("dir-invalid", detail);
				if (stage === "load" || stage === "remove" || stage === "export") {
					return modelError("missing-files", detail);
				}
				return modelError("unknown", detail);
		}
	}
	return modelError("unknown", detail);
}
