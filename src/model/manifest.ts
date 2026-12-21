// 模型清单：ModelScope 三个可独立安装的 bundle。文件大小与 sha256 为仓库事实数据。
export const MODEL_RESOLVE_BASE = "https://www.modelscope.cn/models";

export interface ModelFileSpec {
	name: string;
	bytes: number;
	sha256: string;
	/** 就绪判定与引擎加载只依赖 required 件。 */
	required: boolean;
}

/** 角色到内容种类的单一真源：读取器据此分流字节与文本。 */
export const ROLE_KIND = {
	encoder: "bytes",
	decoder: "bytes",
	model: "bytes",
	tokens: "text",
	amMvn: "text",
	configYaml: "text",
} as const;

export type FileRole = keyof typeof ROLE_KIND;
export type RoleKind = (typeof ROLE_KIND)[FileRole];

export type StreamingRole = "encoder" | "decoder" | "tokens" | "amMvn" | "configYaml";
export type VadRole = "model" | "configYaml" | "amMvn";
export type SenseVoiceRole = "model" | "tokens" | "amMvn" | "configYaml";

/**
 * `R` 缺省 `never` 表示宽松视角（存储/下载只关心 files/repo）；
 * 传入精确角色集后 engineFiles 收紧为角色到文件名的映射。
 */
export interface ModelBundle<R extends FileRole = never> {
	key: "streaming" | "vad" | "sensevoice";
	name: string;
	repo: string;
	revision: string;
	files: readonly ModelFileSpec[];
	/** 前置依赖：安装本 bundle 时自动带上依赖包。 */
	dependsOn?: "vad";
	engineFiles: Readonly<Record<R, string>>;
}

export const STREAMING_BUNDLE: ModelBundle<StreamingRole> = {
	key: "streaming",
	name: "实时基础包",
	repo: "iic/speech_paraformer-large_asr_nat-zh-cn-16k-common-vocab8404-online-onnx",
	revision: "master",
	files: [
		{
			name: "model_quant.onnx",
			bytes: 166_350_528,
			sha256: "dd4121cf45102018c26f9256f0b862df416edfcd06b0863ef4ce378a63c7d5e2",
			required: true,
		},
		{
			name: "decoder_quant.onnx",
			bytes: 71_867_274,
			sha256: "873d21ee80c7345bfc27944b843699fe16bba021fd020747d38aef2dfc103681",
			required: true,
		},
		{
			name: "tokens.json",
			bytes: 93_676,
			sha256: "2b20c2b12572d682afff84ce1c8d560f67b8b32a4c1f21567411d141ed352127",
			required: true,
		},
		{
			name: "am.mvn",
			bytes: 11_203,
			sha256: "29b3c740a2c0cfc6b308126d31d7f265fa2be74f3bb095cd2f143ea970896ae5",
			required: true,
		},
		{
			name: "config.yaml",
			bytes: 2_940,
			sha256: "35e6bf41f8c7eaf9a0f787af7fdc8fc5ed75fa8009ade7d3c2f3ef5bce20c648",
			required: true,
		},
		{
			name: "configuration.json",
			bytes: 638,
			sha256: "cbf1c4e973cbb914d5c3aa24dcb30468bccc3abef60c1b9f9bb28b1f75c81255",
			required: false,
		},
		{
			name: "README.md",
			bytes: 5_570,
			sha256: "2d00a193907b9df59b791a956efbd932bd60fbf136927e2bd2c80af947b52268",
			required: false,
		},
		{
			name: "quickstart.md",
			bytes: 298,
			sha256: "986614e0e63deefb94b8f7b089b1ef43eb2fcfe20abd5fdeadafe2a82ee560b5",
			required: false,
		},
		{
			name: ".gitattributes",
			bytes: 1_506,
			sha256: "250c7e711fdc0cb21d71417b4dd84fe42790c67f6e34003b9e53795b2655983b",
			required: false,
		},
	],
	engineFiles: {
		encoder: "model_quant.onnx",
		decoder: "decoder_quant.onnx",
		tokens: "tokens.json",
		amMvn: "am.mvn",
		configYaml: "config.yaml",
	},
};

export const VAD_BUNDLE: ModelBundle<VadRole> = {
	key: "vad",
	name: "VAD 切句包",
	repo: "iic/speech_fsmn_vad_zh-cn-16k-common-onnx",
	revision: "master",
	files: [
		{
			name: "model_quant.onnx",
			bytes: 506_744,
			sha256: "5289eb2aa3c9af2d7a4284bcfa7c3ceb81d360814ed4203239b6c5d0569da8a1",
			required: true,
		},
		{
			name: "config.yaml",
			bytes: 1_215,
			sha256: "2ef334f2d7776edd86ed696296774f87550206c256bfabc597872ad861831589",
			required: true,
		},
		{
			name: "am.mvn",
			bytes: 8_040,
			sha256: "6820fef9687708c4fc3fab2530179c8fcea6262daa25514380056cd8f6eb1754",
			required: true,
		},
	],
	engineFiles: {
		model: "model_quant.onnx",
		configYaml: "config.yaml",
		amMvn: "am.mvn",
	},
};

export const SENSEVOICE_BUNDLE: ModelBundle<SenseVoiceRole> = {
	key: "sensevoice",
	name: "非流式复核包",
	repo: "iic/SenseVoiceSmall-onnx",
	revision: "master",
	dependsOn: "vad",
	files: [
		{
			name: "model_quant.onnx",
			bytes: 241_216_270,
			sha256: "21dc965f689a78d1604717bf561e40d5a236087c85a95584567835750549e822",
			required: true,
		},
		{
			name: "config.yaml",
			bytes: 1_855,
			sha256: "f71e239ba36705564b5bf2d2ffd07eece07b8e3f2bbf6d2c99d8df856339ac19",
			required: true,
		},
		{
			name: "am.mvn",
			bytes: 11_203,
			sha256: "29b3c740a2c0cfc6b308126d31d7f265fa2be74f3bb095cd2f143ea970896ae5",
			required: true,
		},
		{
			name: "tokens.json",
			bytes: 352_064,
			sha256: "a2594fc1474e78973149cba8cd1f603ebed8c39c7decb470631f66e70ce58e97",
			required: true,
		},
	],
	engineFiles: {
		model: "model_quant.onnx",
		configYaml: "config.yaml",
		amMvn: "am.mvn",
		tokens: "tokens.json",
	},
};

export const BUNDLES: readonly ModelBundle[] = [STREAMING_BUNDLE, VAD_BUNDLE, SENSEVOICE_BUNDLE];

export const BUNDLE_BY_KEY: Readonly<Record<ModelBundle["key"], ModelBundle>> = {
	streaming: STREAMING_BUNDLE,
	vad: VAD_BUNDLE,
	sensevoice: SENSEVOICE_BUNDLE,
};

export type BundleKey = ModelBundle["key"];

export function requiredFiles(bundle: ModelBundle): readonly string[] {
	return bundle.files.filter((file) => file.required).map((file) => file.name);
}

export function totalBytes(bundle: ModelBundle): number {
	return bundle.files.reduce((sum, file) => sum + file.bytes, 0);
}

/** ModelScope resolve 端点。 */
export function resolveUrl(bundle: ModelBundle, file: ModelFileSpec): string {
	return `${MODEL_RESOLVE_BASE}/${bundle.repo}/resolve/${bundle.revision}/${file.name}`;
}

/** 按依赖序展开安装列表（依赖在前）。 */
export function expandWithDependencies(bundle: ModelBundle): readonly ModelBundle[] {
	if (!bundle.dependsOn) return [bundle];
	return [BUNDLE_BY_KEY[bundle.dependsOn], bundle];
}
