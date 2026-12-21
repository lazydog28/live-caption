// 内存采样：优先 measureUserAgentSpecificMemory（跨源隔离下可用，覆盖 agent cluster），
// 退化为 performance.memory（仅主线程 JS 堆），再退化为 unavailable。
export type MemorySource = "measure-user-agent" | "performance-memory" | "unavailable";

export interface MemorySample {
	bytes: number;
	source: MemorySource;
}

interface PerformanceMemory {
	usedJSHeapSize: number;
	totalJSHeapSize: number;
	jsHeapSizeLimit: number;
}

interface MeasureResult {
	bytes: number;
}

interface ExtendedPerformance extends Performance {
	measureUserAgentSpecificMemory?: () => Promise<MeasureResult>;
	memory?: PerformanceMemory;
}

function isExtendedPerformance(perf: Performance): perf is ExtendedPerformance {
	return "memory" in perf || "measureUserAgentSpecificMemory" in perf;
}

export async function sampleMemory(): Promise<MemorySample> {
	const perf: Performance = performance;
	if (!isExtendedPerformance(perf)) return { bytes: 0, source: "unavailable" };
	if (self.crossOriginIsolated && typeof perf.measureUserAgentSpecificMemory === "function") {
		try {
			const result = await perf.measureUserAgentSpecificMemory();
			return { bytes: result.bytes, source: "measure-user-agent" };
		} catch {
			// 权限或平台限制：走降级。
		}
	}
	if (perf.memory) {
		return { bytes: perf.memory.usedJSHeapSize, source: "performance-memory" };
	}
	return { bytes: 0, source: "unavailable" };
}
