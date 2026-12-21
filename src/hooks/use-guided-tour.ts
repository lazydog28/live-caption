import type { Config, DriveStep, Driver } from "driver.js";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import { guidedTourStore, markGuidedTourSeen, type GuidedTourPhase } from "@/storage/guided-tour";

const POPOVER_CLASS = "lc-tour-popover";

export interface UseGuidedTourStateResult {
	installSeen: boolean;
	mainSeen: boolean;
	markSeen: (phase: GuidedTourPhase) => void;
}

export function useGuidedTourState(): UseGuidedTourStateResult {
	const state = useSyncExternalStore(
		guidedTourStore.subscribe,
		guidedTourStore.getSnapshot,
		guidedTourStore.getServerSnapshot,
	);

	return {
		installSeen: state.installSeen,
		mainSeen: state.mainSeen,
		markSeen: markGuidedTourSeen,
	};
}

export interface StartTourOptions {
	phase: GuidedTourPhase;
	steps: DriveStep[];
}

export interface UseDriverTourResult {
	startTour: (options: StartTourOptions) => void;
	stopTour: () => void;
}

function buildTourConfig(
	steps: DriveStep[],
	phase: GuidedTourPhase,
	reduceMotion: boolean,
	onDestroyed: () => void,
): Config {
	return {
		steps,
		animate: !reduceMotion,
		smoothScroll: !reduceMotion,
		overlayColor: "#09090b",
		overlayOpacity: 0.55,
		stagePadding: 6,
		stageRadius: 12,
		popoverClass: POPOVER_CLASS,
		popoverOffset: 12,
		showProgress: true,
		progressText: "第 {{current}} 步 / 共 {{total}} 步",
		nextBtnText: "下一步",
		prevBtnText: "上一步",
		doneBtnText: "完成",
		closeBtnLabel: "关闭引导",
		focus: "popover",
		allowClose: true,
		allowKeyboardControl: true,
		skipMissingElement: true,
		scrollIntoView: { block: "center", inline: "nearest" },
		onDestroyed: () => {
			markGuidedTourSeen(phase);
			onDestroyed();
		},
	};
}

/** driver.js 生命周期：懒加载 JS、按需创建实例、卸载清理、关闭后持久化已看状态。 */
export function useDriverTour(): UseDriverTourResult {
	const driverRef = useRef<Driver | null>(null);
	const sequenceRef = useRef(0);
	const unmountedRef = useRef(false);

	const stopTour = useCallback(() => {
		sequenceRef.current += 1;
		driverRef.current?.destroy();
		driverRef.current = null;
	}, []);

	const startTour = useCallback(({ phase, steps }: StartTourOptions) => {
		const sequence = ++sequenceRef.current;
		driverRef.current?.destroy();
		driverRef.current = null;

		void import("driver.js")
			.then(({ driver }) => {
				if (sequence !== sequenceRef.current || unmountedRef.current) return;

				const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
				let created: Driver | null = null;
				const config = buildTourConfig(steps, phase, reduceMotion, () => {
					if (created !== null && driverRef.current === created) driverRef.current = null;
				});

				created = driver(config);
				driverRef.current = created;
				created.drive();
			})
			.catch(() => undefined);
	}, []);

	useEffect(() => {
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
			sequenceRef.current += 1;
			driverRef.current?.destroy();
			driverRef.current = null;
		};
	}, []);

	return { startTour, stopTour };
}
