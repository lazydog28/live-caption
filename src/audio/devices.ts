export interface AudioInputInfo {
	deviceId: string;
	label: string;
}

export async function listAudioInputs(): Promise<AudioInputInfo[]> {
	if (!navigator.mediaDevices?.enumerateDevices) return [];
	const devices = await navigator.mediaDevices.enumerateDevices();
	const inputs: AudioInputInfo[] = [];
	for (const device of devices) {
		if (device.kind === "audioinput") {
			inputs.push({ deviceId: device.deviceId, label: device.label });
		}
	}
	return inputs;
}

/** 订阅音频设备热插拔；返回取消订阅函数。 */
export function subscribeDeviceChange(listener: () => void): () => void {
	const mediaDevices = navigator.mediaDevices;
	if (!mediaDevices?.addEventListener) return () => {};
	mediaDevices.addEventListener("devicechange", listener);
	return () => {
		mediaDevices.removeEventListener("devicechange", listener);
	};
}
