import type { EchoCancellationApplied } from "@/audio/types";

/** 麦克风采音约束：优先请求系统 loopback 回声参考（"all" 为 W3C EchoCancellationModeEnum），不支持时由浏览器自行降级。 */
export function buildMicConstraints(deviceId?: string): MediaTrackConstraints {
	return {
		echoCancellation: { ideal: "all" },
		noiseSuppression: true,
		autoGainControl: true,
		channelCount: 1,
		...(deviceId ? { deviceId: { exact: deviceId } } : {}),
	};
}

/** 软件 AEC3 采音约束：关闭浏览器原生 AEC，保留 NS/AGC；回声消除交由参考回环 + AEC3 完成。 */
export function buildSoftwareAecMicConstraints(deviceId?: string): MediaTrackConstraints {
	return {
		echoCancellation: false,
		noiseSuppression: true,
		autoGainControl: true,
		channelCount: 1,
		...(deviceId ? { deviceId: { exact: deviceId } } : {}),
	};
}

/** 归一化 track.getSettings().echoCancellation 的返回值。 */
export function normalizeEchoCancellation(value: unknown): EchoCancellationApplied {
	if (value === "all") return "loopback";
	if (value === true) return "browser";
	if (value === false) return "off";
	return "unknown";
}

/** 回读第一条音轨的 AEC 模式（getSettings 返回目标值，不代表实测消除效果）。 */
export function readEchoCancellation(stream: MediaStream): EchoCancellationApplied {
	const track = stream.getAudioTracks()[0];
	if (!track) return "unknown";
	return normalizeEchoCancellation(track.getSettings().echoCancellation);
}
