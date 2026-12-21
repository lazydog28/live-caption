import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createLocalStorageStore } from "@/lib/local-storage-store";

type Theme = "light" | "dark" | "system";

function isTheme(value: unknown): value is Theme {
	return value === "light" || value === "dark" || value === "system";
}

const themeStore = createLocalStorageStore<Theme>({
	key: "theme",
	eventName: "live-caption:theme-change",
	fallback: "system",
	parse: (raw) => (isTheme(raw) ? raw : "system"),
	serialize: (value) => value,
});

export function ThemeToggle() {
	// 服务端与首屏统一渲染 system，水合后再读取本地偏好，避免与内联脚本的 SSR 输出不一致。
	const theme = useSyncExternalStore(
		themeStore.subscribe,
		themeStore.getSnapshot,
		themeStore.getServerSnapshot,
	);

	useEffect(() => {
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const applyTheme = () => {
			const isDark = theme === "dark" || (theme === "system" && media.matches);
			document.documentElement.classList.toggle("dark", isDark);
			document.documentElement.style.colorScheme = isDark ? "dark" : "light";
		};

		applyTheme();

		if (theme !== "system") return;

		media.addEventListener("change", applyTheme);
		return () => media.removeEventListener("change", applyTheme);
	}, [theme]);

	const handleThemeChange = (value: unknown) => {
		if (!isTheme(value)) return;
		themeStore.write(value);
	};

	const TriggerIcon = theme === "light" ? SunIcon : theme === "dark" ? MoonIcon : MonitorIcon;

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={<Button variant="outline" size="icon" aria-label="切换主题" title="切换主题" />}
			>
				<TriggerIcon />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-36">
				<DropdownMenuRadioGroup value={theme} onValueChange={handleThemeChange}>
					<DropdownMenuRadioItem value="light" closeOnClick>
						<SunIcon />
						浅色
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="dark" closeOnClick>
						<MoonIcon />
						暗色
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="system" closeOnClick>
						<MonitorIcon />
						跟随系统
					</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
