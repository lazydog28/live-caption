import { RefreshCwIcon } from "lucide-react";

import type { AudioInputInfo } from "@/audio/devices";
import { NativeSelect } from "@/components/native-select";
import { Button } from "@/components/ui/button";

interface DeviceSelectProps {
	devices: AudioInputInfo[];
	labeled: boolean;
	value: string;
	disabled: boolean;
	onChange: (deviceId: string) => void;
	onRefresh: () => void;
}

export function DeviceSelect(props: DeviceSelectProps) {
	const { devices, labeled, value, disabled, onChange, onRefresh } = props;
	const namedDevices = devices.filter((device) => device.deviceId !== "");

	return (
		<div className="flex items-center gap-1">
			<NativeSelect
				id="mic-device"
				aria-label="麦克风设备"
				wrapperClassName="w-44 sm:w-56"
				value={labeled ? value : ""}
				disabled={disabled || !labeled}
				title={labeled ? undefined : "首次授权后会显示设备名称"}
				onChange={(event) => onChange(event.target.value)}
			>
				<option value="">{labeled ? "系统默认麦克风" : "默认麦克风（授权后可选）"}</option>
				{namedDevices.map((device) => (
					<option key={device.deviceId} value={device.deviceId}>
						{device.label || "未命名麦克风"}
					</option>
				))}
			</NativeSelect>
			<Button
				type="button"
				variant="ghost"
				size="icon"
				onClick={onRefresh}
				aria-label="刷新设备列表"
				title="刷新设备列表"
				disabled={disabled}
			>
				<RefreshCwIcon />
			</Button>
		</div>
	);
}
