/**
 * 数字音源（标签页 / 屏幕 / 系统音频）采集选项。
 * 扩展字段来自 Screen Capture 规范与 Chrome 的提示项；浏览器不支持时会忽略未知字段。
 */
export type DisplayCaptureOptions = DisplayMediaStreamOptions & {
	systemAudio?: "include" | "exclude";
	windowAudio?: "exclude" | "window" | "system";
	selfBrowserSurface?: "include" | "exclude";
	surfaceSwitching?: "include" | "exclude";
	monitorTypeSurfaces?: "include" | "exclude";
};

type DisplayAudioConstraints = MediaTrackConstraints & {
	suppressLocalAudioPlayback?: boolean;
};

/**
 * 构造共享音频约束：请求保留本地播放声（不静音被共享的标签页），
 * 并关闭浏览器对数字音源的处理效果；video 必须为 true，取得流后立即停掉视频轨。
 */
export function buildDisplayConstraints(): DisplayCaptureOptions {
	const audio: DisplayAudioConstraints = {
		echoCancellation: false,
		noiseSuppression: false,
		autoGainControl: false,
		suppressLocalAudioPlayback: false,
	};
	return {
		video: true,
		audio,
		systemAudio: "include",
		windowAudio: "system",
		selfBrowserSurface: "exclude",
		surfaceSwitching: "include",
		monitorTypeSurfaces: "include",
	};
}
