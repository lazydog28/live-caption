import { SAMPLE_RATE } from "@/audio/types";
import { Stat } from "@/components/stat";
import { formatBytes, formatDuration, formatMs } from "@/lib/format";

export interface ChunkStats {
	count: number;
	bytes: number;
	samples: number;
	lastIntervalMs: number | null;
	avgIntervalMs: number | null;
}

export function ChunkStatsPanel({ stats }: { stats: ChunkStats }) {
	const intervalWarning = stats.lastIntervalMs !== null && stats.lastIntervalMs > 750;
	return (
		<div className="flex flex-col gap-3">
			<div className="grid grid-cols-2 gap-2.5 text-sm sm:grid-cols-4">
				<Stat label="块数" value={String(stats.count)} />
				<Stat label="时长" value={formatDuration(stats.samples / SAMPLE_RATE, "s")} />
				<Stat label="累计数据" value={formatBytes(stats.bytes)} />
				<Stat label="最近块间隔" value={formatMs(stats.lastIntervalMs)} warning={intervalWarning} />
			</div>
			<p className="text-xs text-muted-foreground">
				16kHz · 单声道 · Int16 · 1600 采样/块（100ms）· 平均间隔 {formatMs(stats.avgIntervalMs)}
			</p>
		</div>
	);
}
