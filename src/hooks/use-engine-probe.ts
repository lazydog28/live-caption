import { useCallback, useEffect, useRef, useState } from "react";

import { startEngine } from "@/engine/engine-client";
import { buildStreamingInitInput } from "@/engine/init-input";
import type { EngineClientHandle, EngineReadyResult } from "@/engine/types";
import { normalizeModelError } from "@/model/errors";
import { BUNDLE_BY_KEY, type BundleKey } from "@/model/manifest";
import { loadStreamingModel } from "@/model/model-manager";
import type { InstalledRecords } from "@/model/selection";

export type EngineProbeState =
	| { state: "idle" }
	| { state: "loading" }
	| { state: "ready"; result: EngineReadyResult }
	| { state: "error"; message: string; detail?: string };

const IDLE: EngineProbeState = { state: "idle" };

/**
 * 流式模型引擎校验：独立于安装 busy 锁的一次性 Worker，只建立会话并读取签名，不推理。
 * 状态按 bundle 归属：切换校验对象、卸载或显式 reset 时代际失效并释放 Worker。
 */
export function useEngineProbe(records: InstalledRecords): {
	probe: EngineProbeState;
	verify: (key: BundleKey) => void;
	reset: () => void;
} {
	const [probe, setProbe] = useState<EngineProbeState>(IDLE);
	const engineRef = useRef<EngineClientHandle | null>(null);
	const seqRef = useRef(0);
	const recordsRef = useRef(records);

	useEffect(() => {
		recordsRef.current = records;
	});

	const dispose = useCallback(() => {
		engineRef.current?.dispose();
		engineRef.current = null;
	}, []);

	const reset = useCallback(() => {
		seqRef.current += 1;
		dispose();
		setProbe(IDLE);
	}, [dispose]);

	// 卸载时使在途校验失效并释放 Worker。
	useEffect(() => reset, [reset]);

	const verify = useCallback(
		(key: BundleKey) => {
			const record = recordsRef.current[key];
			if (!record || BUNDLE_BY_KEY[key].role !== "streaming") return;
			const seq = ++seqRef.current;
			dispose();
			setProbe({ state: "loading" });
			const isCurrent = (): boolean => seq === seqRef.current;
			loadStreamingModel(record)
				.then((loaded) => {
					if (!isCurrent()) return;
					engineRef.current = startEngine(buildStreamingInitInput(loaded), {
						onReady: (result) => {
							if (!isCurrent()) return;
							setProbe({ state: "ready", result });
						},
						onError: (failure) => {
							if (!isCurrent()) return;
							dispose();
							setProbe({ state: "error", message: failure.message, detail: failure.detail });
						},
					});
				})
				.catch((raw: unknown) => {
					if (!isCurrent()) return;
					const normalized = normalizeModelError(raw, "load");
					setProbe({ state: "error", message: normalized.message, detail: normalized.detail });
				});
		},
		[dispose],
	);

	return { probe, verify, reset };
}
