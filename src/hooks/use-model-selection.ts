import { useLocalStorageStore } from "@/hooks/use-local-storage-store";
import type { BundleKey } from "@/model/manifest";
import type { ModelSelection, RefineSelection } from "@/model/selection";
import { modelSelectionStore, setRefineModel, setStreamingModel } from "@/storage/model-selection";

export interface UseModelSelectionResult {
	selection: ModelSelection;
	setStreaming: (key: BundleKey | null) => void;
	setRefine: (key: RefineSelection) => void;
}

export function useModelSelection(): UseModelSelectionResult {
	return {
		selection: useLocalStorageStore(modelSelectionStore),
		setStreaming: setStreamingModel,
		setRefine: setRefineModel,
	};
}
