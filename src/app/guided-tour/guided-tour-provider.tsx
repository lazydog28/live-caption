import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";

import { useDriverTour } from "@/hooks/use-guided-tour";

import { buildInstallSteps, buildMainSteps } from "./steps";

export type TourPhase = "install" | "main";

export interface GuidedTourContextValue {
	startTour: (phase: TourPhase) => void;
}

const GuidedTourContext = createContext<GuidedTourContextValue | null>(null);

/** 全局唯一的 driver.js 实例：安装引导与主界面引导互斥，后启动的取代前一个。 */
export function GuidedTourProvider({ children }: { children: ReactNode }) {
	const { startTour: driveTour } = useDriverTour();
	const startTour = useCallback(
		(phase: TourPhase) => {
			driveTour({ phase, steps: phase === "install" ? buildInstallSteps() : buildMainSteps() });
		},
		[driveTour],
	);
	const value = useMemo<GuidedTourContextValue>(() => ({ startTour }), [startTour]);

	return <GuidedTourContext.Provider value={value}>{children}</GuidedTourContext.Provider>;
}

export function useGuidedTour(): GuidedTourContextValue {
	const value = useContext(GuidedTourContext);
	if (!value) throw new Error("useGuidedTour 必须在 GuidedTourProvider 内使用");
	return value;
}
