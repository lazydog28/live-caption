import { useCallback, useEffect, useState } from "react";

import { emptyInstalledRecords, listInstalled } from "@/model/model-manager";
import type { InstalledRecords } from "@/model/selection";

export interface UseInstalledModelsResult {
	records: InstalledRecords;
	refresh: () => void;
}

/** 轻量读取全部 bundle 的安装记录；用于设置面板等只需列表的场景。 */
export function useInstalledModels(): UseInstalledModelsResult {
	const [records, setRecords] = useState<InstalledRecords>(emptyInstalledRecords);

	const refresh = useCallback(() => {
		void listInstalled()
			.then((next) => setRecords(next))
			.catch(() => undefined);
	}, []);

	useEffect(() => {
		refresh();
	}, [refresh]);

	return { records, refresh };
}
