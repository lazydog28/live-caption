import { useCallback, useEffect, useRef, useState } from "react";

import { listAudioInputs, subscribeDeviceChange, type AudioInputInfo } from "@/audio/devices";

export interface UseAudioInputsResult {
	devices: AudioInputInfo[];
	/** 出现非空 label 说明已获得麦克风权限。 */
	labeled: boolean;
	refresh: () => void;
}

export function useAudioInputs(): UseAudioInputsResult {
	const [devices, setDevices] = useState<AudioInputInfo[]>([]);
	const [labeled, setLabeled] = useState(false);
	const mountedRef = useRef(true);

	const refresh = useCallback(() => {
		void listAudioInputs()
			.then((list) => {
				if (!mountedRef.current) return;
				setDevices(list);
				setLabeled(list.some((device) => device.label.length > 0));
			})
			.catch(() => {
				// 枚举失败保持现状；开始采集时会给出明确错误。
			});
	}, []);

	useEffect(() => {
		mountedRef.current = true;
		refresh();
		let timer: number | undefined;
		const unsubscribe = subscribeDeviceChange(() => {
			window.clearTimeout(timer);
			timer = window.setTimeout(refresh, 200);
		});
		return () => {
			mountedRef.current = false;
			window.clearTimeout(timer);
			unsubscribe();
		};
	}, [refresh]);

	return { devices, labeled, refresh };
}
