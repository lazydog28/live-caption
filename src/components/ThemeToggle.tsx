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

type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "theme";
const THEME_EVENT = "live-caption:theme-change";

function isTheme(value: unknown): value is Theme {
	return value === "light" || value === "dark" || value === "system";
}

function readStoredTheme(): Theme {
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		return isTheme(stored) ? stored : "system";
	} catch {
		return "system";
	}
}

let currentTheme: Theme | null = null;

function getThemeSnapshot(): Theme {
	if (currentTheme === null) {
		currentTheme = readStoredTheme();
	}
	return currentTheme;
}

function getServerThemeSnapshot(): Theme {
	return "system";
}

function writeThemePreference(value: Theme) {
	currentTheme = value;
	try {
		localStorage.setItem(STORAGE_KEY, value);
	} catch {}
	window.dispatchEvent(new Event(THEME_EVENT));
}

function subscribeTheme(onStoreChange: () => void) {
	const handleStorage = (event: StorageEvent) => {
		if (event.key !== null && event.key !== STORAGE_KEY) return;
		currentTheme = readStoredTheme();
		onStoreChange();
	};
	const handleLocalChange = () => {
		onStoreChange();
	};
	window.addEventListener("storage", handleStorage);
	window.addEventListener(THEME_EVENT, handleLocalChange);
	return () => {
		window.removeEventListener("storage", handleStorage);
		window.removeEventListener(THEME_EVENT, handleLocalChange);
	};
}

export function ThemeToggle() {
	// 服务端与首屏统一渲染 system，水合后再读取本地偏好，避免与内联脚本的 SSR 输出不一致。
	const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);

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
		writeThemePreference(value);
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
