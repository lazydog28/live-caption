// 多模型注册表：按角色（流式 / 非流式复核 / VAD）注册 bundle。
// 文件大小与 sha256 为模型仓库事实数据；repo/revision/dir 推导 ModelScope 下载地址与 OPFS 路径。
export const MODEL_RESOLVE_BASE = "https://www.modelscope.cn/models";

export interface ModelFileSpec {
	/** 扁平文件名（本地导入/导出与安装记录使用），也是 OPFS 中的文件名。 */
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
	joiner: "bytes",
	model: "bytes",
	tokens: "text",
	amMvn: "text",
	configYaml: "text",
} as const;

export type FileRole = keyof typeof ROLE_KIND;
export type RoleKind = (typeof ROLE_KIND)[FileRole];

export type StreamingRole = "encoder" | "decoder" | "tokens" | "amMvn" | "configYaml";
export type VoxNexusRole = "encoder" | "decoder" | "joiner" | "tokens";
export type VadRole = "model" | "configYaml" | "amMvn";
export type SenseVoiceRole = "model" | "tokens" | "amMvn" | "configYaml";

export type BundleKey =
	| "streaming"
	| "vad"
	| "sensevoice"
	| "voxnexus-streaming"
	| "voxnexus-offline";

export type BundleRole = "streaming" | "refine" | "vad";
export type BundleFamily = "voxnexus" | "funasr" | "shared";

export type ModelArch =
	| "paraformer"
	| "fsmn-vad"
	| "sensevoice"
	| "voxnexus-streaming"
	| "voxnexus-offline";

export interface BundleLicense {
	name: string;
	url: string;
	note: string;
}

/**
 * `R` 缺省 `never` 表示宽松视角（存储/下载只关心 files/repo）；
 * 传入精确角色集后 engineFiles 收紧为角色到文件名的映射。
 */
export interface ModelBundle<R extends FileRole = never> {
	key: BundleKey;
	name: string;
	family: BundleFamily;
	role: BundleRole;
	arch: ModelArch;
	repo: string;
	revision: string;
	/** 仓库内子目录（同时作为 OPFS 子目录）；FunASR bundle 无此字段。 */
	dir?: string;
	/** 前置依赖：安装本 bundle 时自动带上依赖包。 */
	dependsOn?: BundleKey;
	license?: BundleLicense;
	files: readonly ModelFileSpec[];
	engineFiles: Readonly<Record<R, string>>;
}

export const STREAMING_BUNDLE: ModelBundle<StreamingRole> = {
	key: "streaming",
	name: "FunASR 流式基础包",
	family: "funasr",
	role: "streaming",
	arch: "paraformer",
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
	family: "shared",
	role: "vad",
	arch: "fsmn-vad",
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
	name: "SenseVoice 非流式复核包",
	family: "funasr",
	role: "refine",
	arch: "sensevoice",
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

/** 公开镜像仓库：来自 voxnexusai/VoxNexus-ASR-zh-28M-v1（commit 99550627df0e9ec343914bf922612a6c3043180e）。 */
const VOXNEXUS_REPO = "hedonist/VoxNexus-ASR-zh-28M-v1";
/** 固定 commit，保证文件体积与 sha256 可复现。 */
const VOXNEXUS_REVISION = "df89e1a3d5b276e82655cff57055ac285a605811";
const VOXNEXUS_LICENSE: BundleLicense = {
	name: "VoxNexus ASR Community License 1.0",
	url: "https://voxnexus.ai/community-license/register",
	note: "非商用免费；商用需注册并署名。",
};
const VOXNEXUS_SHARED_FILES = {
	decoder: {
		name: "decoder.onnx",
		bytes: 1_820_689,
		sha256: "51649c6b641bba7da262cebd2dff269ed689d5d625edf3ce1f595963e82328ed",
		required: true,
	},
	joiner: {
		name: "joiner.onnx",
		bytes: 1_549_417,
		sha256: "aec310e8b7de8d6b4ec45983f02db729da08d5dda75343c9ed79e4efea399683",
		required: true,
	},
	tokens: {
		name: "tokens.txt",
		bytes: 30_819,
		sha256: "f1bb5cff96ac160fbe823b2d55875d8c4f412103a5213ea8731546a2e95724a3",
		required: true,
	},
} as const satisfies Record<string, ModelFileSpec>;

const VOXNEXUS_ENGINE_FILES = {
	encoder: "encoder.onnx",
	decoder: "decoder.onnx",
	joiner: "joiner.onnx",
	tokens: "tokens.txt",
} as const satisfies Record<VoxNexusRole, string>;

export const VOXNEXUS_STREAMING_BUNDLE: ModelBundle<VoxNexusRole> = {
	key: "voxnexus-streaming",
	name: "VoxNexus 流式识别包",
	family: "voxnexus",
	role: "streaming",
	arch: "voxnexus-streaming",
	repo: VOXNEXUS_REPO,
	revision: VOXNEXUS_REVISION,
	dir: "int8",
	license: VOXNEXUS_LICENSE,
	files: [
		{
			name: "encoder.onnx",
			bytes: 26_217_513,
			sha256: "f6c6ccd87bdd771299860025569e24effe15f2bec77fceb0232a7cfe46d5d069",
			required: true,
		},
		VOXNEXUS_SHARED_FILES.decoder,
		VOXNEXUS_SHARED_FILES.joiner,
		VOXNEXUS_SHARED_FILES.tokens,
	],
	engineFiles: VOXNEXUS_ENGINE_FILES,
};

export const VOXNEXUS_OFFLINE_BUNDLE: ModelBundle<VoxNexusRole> = {
	key: "voxnexus-offline",
	name: "VoxNexus 非流式复核包",
	family: "voxnexus",
	role: "refine",
	arch: "voxnexus-offline",
	repo: VOXNEXUS_REPO,
	revision: VOXNEXUS_REVISION,
	dir: "offline-int8",
	dependsOn: "vad",
	license: VOXNEXUS_LICENSE,
	files: [
		{
			name: "encoder.onnx",
			bytes: 30_032_097,
			sha256: "457f110aefb9407e724a49e77b3a349bcafbe2ceb0a05c9a591949275cdabf4f",
			required: true,
		},
		VOXNEXUS_SHARED_FILES.decoder,
		VOXNEXUS_SHARED_FILES.joiner,
		VOXNEXUS_SHARED_FILES.tokens,
	],
	engineFiles: VOXNEXUS_ENGINE_FILES,
};

export const BUNDLE_BY_KEY: Readonly<Record<BundleKey, ModelBundle>> = {
	streaming: STREAMING_BUNDLE,
	vad: VAD_BUNDLE,
	sensevoice: SENSEVOICE_BUNDLE,
	"voxnexus-streaming": VOXNEXUS_STREAMING_BUNDLE,
	"voxnexus-offline": VOXNEXUS_OFFLINE_BUNDLE,
};

/** 注册表顺序的唯一真源：VoxNexus 推荐置顶；BUNDLE_KEYS 由它派生。 */
const BUNDLE_KEY_ORDER = [
	"voxnexus-streaming",
	"voxnexus-offline",
	"streaming",
	"sensevoice",
	"vad",
] as const satisfies readonly BundleKey[];

export const BUNDLE_KEYS: readonly BundleKey[] = BUNDLE_KEY_ORDER;

export function requiredFiles(bundle: ModelBundle): readonly string[] {
	return bundle.files.filter((file) => file.required).map((file) => file.name);
}

export function totalBytes(bundle: ModelBundle): number {
	return bundle.files.reduce((sum, file) => sum + file.bytes, 0);
}

/** ModelScope resolve 端点；bundle.dir 为仓库内子目录（可选）。 */
export function resolveUrl(bundle: ModelBundle, file: ModelFileSpec): string {
	const dir = bundle.dir ? `${bundle.dir}/` : "";
	return `${MODEL_RESOLVE_BASE}/${bundle.repo}/resolve/${bundle.revision}/${dir}${file.name}`;
}

function collectWithDependencies(
	bundle: ModelBundle,
	seen: Set<BundleKey>,
	result: ModelBundle[],
): void {
	if (seen.has(bundle.key)) return;
	seen.add(bundle.key);
	if (bundle.dependsOn) collectWithDependencies(BUNDLE_BY_KEY[bundle.dependsOn], seen, result);
	result.push(bundle);
}

/** 按依赖序展开多个 bundle 并去重（依赖在前）。 */
export function expandBundlesWithDependencies(
	bundles: readonly ModelBundle[],
): readonly ModelBundle[] {
	const seen = new Set<BundleKey>();
	const result: ModelBundle[] = [];
	for (const bundle of bundles) collectWithDependencies(bundle, seen, result);
	return result;
}
