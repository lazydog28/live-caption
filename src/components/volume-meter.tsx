/* oxlint-disable jsx-a11y/prefer-tag-over-role -- 自绘渐变电平条需要可控的填充结构 */
import { useEffect, useRef } from "react";

interface VolumeMeterProps {
	analyser: AnalyserNode | null;
	active: boolean;
}

const MIN_DB = -60;

/** 实时输入电平：命令式更新，60fps 不触发 React 重渲染。 */
export function VolumeMeter({ analyser, active }: VolumeMeterProps) {
	const fillRef = useRef<HTMLDivElement>(null);
	const trackRef = useRef<HTMLDivElement>(null);
	const dbRef = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		const fill = fillRef.current;
		if (!analyser || !active || !fill) {
			if (fill) fill.style.transform = "scaleX(0)";
			if (dbRef.current) dbRef.current.textContent = "—";
			return;
		}
		const samples = new Float32Array(analyser.fftSize);
		let level = 0;
		let frame = 0;
		let raf = 0;
		const tick = () => {
			analyser.getFloatTimeDomainData(samples);
			let sum = 0;
			for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
			const db = 20 * Math.log10(Math.sqrt(sum / samples.length) + 1e-8);
			const target = Math.min(1, Math.max(0, (db - MIN_DB) / -MIN_DB));
			level = Math.max(target, level * 0.85);
			fill.style.transform = `scaleX(${level.toFixed(3)})`;
			if (frame % 6 === 0) {
				if (dbRef.current) {
					dbRef.current.textContent = db <= MIN_DB ? "-∞ dB" : `${db.toFixed(1)} dB`;
				}
				trackRef.current?.setAttribute("aria-valuenow", String(Math.round(target * 100)));
			}
			frame += 1;
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => {
			cancelAnimationFrame(raf);
			fill.style.transform = "scaleX(0)";
		};
	}, [analyser, active]);

	return (
		<div className="flex w-full flex-col gap-1">
			<div className="flex items-center justify-between gap-2 text-[10px] leading-none">
				<span className="text-muted-foreground">电平</span>
				<span ref={dbRef} className="font-mono text-muted-foreground">
					—
				</span>
			</div>
			<div
				ref={trackRef}
				role="meter"
				aria-label="输入音频音量"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={0}
				className="h-1 w-full overflow-hidden rounded-full bg-muted"
			>
				<div
					ref={fillRef}
					className="h-full w-full origin-left scale-x-0 rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500"
				/>
			</div>
		</div>
	);
}
