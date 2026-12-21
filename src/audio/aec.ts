import type { EchoCancellationApplied } from "@/audio/types";

/** 采音约束：优先请求系统级 AEC（抵消全部系统播放声），不支持时由浏览器自动降级。 */
export function buildMicConstraints(deviceId?: string): MediaTrackConstraints {
	return {
		echoCancellation: { ideal: "all" },
		noiseSuppression: true,
		autoGainControl: true,
		channelCount: 1,
		...(deviceId ? { deviceId: { exact: deviceId } } : {}),
	};
}

/** 归一化 track.getSettings().echoCancellation 的返回值。 */
export function normalizeEchoCancellation(value: unknown): EchoCancellationApplied {
	if (value === "all") return "system";
	if (value === true) return "browser";
	if (value === false) return "off";
	return "unknown";
}

/** 回读第一条音轨实际生效的 AEC 模式。 */
export function readEchoCancellation(stream: MediaStream): EchoCancellationApplied {
	const track = stream.getAudioTracks()[0];
	if (!track) return "unknown";
	return normalizeEchoCancellation(track.getSettings().echoCancellation);
}
