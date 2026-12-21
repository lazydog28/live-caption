import { RefreshCwIcon } from "lucide-react";

import type { AudioInputInfo } from "@/audio/devices";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";

interface DeviceSelectProps {
	devices: AudioInputInfo[];
	labeled: boolean;
	value: string;
	disabled: boolean;
	onChange: (deviceId: string) => void;
	onRefresh: () => void;
}

const SELECT_CLASS =
	"h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 dark:bg-input/30";

export function DeviceSelect(props: DeviceSelectProps) {
	const { devices, labeled, value, disabled, onChange, onRefresh } = props;
	const namedDevices = devices.filter((device) => device.deviceId !== "");

	return (
		<Field>
			<FieldLabel htmlFor="mic-device">麦克风设备</FieldLabel>
			<div className="flex items-center gap-1.5">
				<select
					id="mic-device"
					className={SELECT_CLASS}
					value={labeled ? value : ""}
					disabled={disabled || !labeled}
					onChange={(event) => onChange(event.target.value)}
				>
					<option value="">
						{labeled ? "系统默认" : "默认麦克风（开始一次录音后可见设备名称）"}
					</option>
					{namedDevices.map((device) => (
						<option key={device.deviceId} value={device.deviceId}>
							{device.label || "未命名麦克风"}
						</option>
					))}
				</select>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					onClick={onRefresh}
					aria-label="刷新设备列表"
					title="刷新设备列表"
					disabled={disabled}
				>
					<RefreshCwIcon />
				</Button>
			</div>
			<FieldDescription>
				{disabled
					? "先停止录音再切换设备。"
					: labeled
						? "选择输入设备；设备变化时自动刷新。"
						: "首次授权后会显示设备名称。"}
			</FieldDescription>
		</Field>
	);
}
