import type { SpeechModelFile } from "./speech-models";

const TINYASR_REVISION = "0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239";
const TINYASR_BASE_URL = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${TINYASR_REVISION}/models`;
const TINYASR_RUNTIME_COMMIT = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84";
const TINYASR_WASM_BASE_URL = `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_RUNTIME_COMMIT}/web`;

export const TINYASR_WASM_FILES: Readonly<{
  standard: SpeechModelFile;
  relaxed: SpeechModelFile;
}> = {
  standard: {
    name: "tinyasr.wasm",
    url: `${TINYASR_WASM_BASE_URL}/tinyasr.wasm`,
    bytes: 885_977,
    sha256: "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
  },
  relaxed: {
    name: "tinyasr-relaxed.wasm",
    url: `${TINYASR_WASM_BASE_URL}/tinyasr-relaxed.wasm`,
    bytes: 881_201,
    sha256: "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d",
  },
};

export const TINYASR_MODEL_DIRECTORY = "tinyasr-v1";

export interface TinyAsrGzFile extends SpeechModelFile {
  unpackedName: string;
}

export interface TinyAsrPack extends TinyAsrGzFile {
  id: string;
  languages: readonly string[];
  tinyAsrCodes: Readonly<Record<string, string>>;
}

function gzFile(name: string, unpackedName: string, bytes: number, sha256: string): TinyAsrGzFile {
  return {
    name,
    unpackedName,
    url: `${TINYASR_BASE_URL}/${name}`,
    bytes,
    sha256,
  };
}

function pack(
  id: string,
  bytes: number,
  sha256: string,
  languages: readonly string[],
  tinyAsrCodes: Readonly<Record<string, string>> = {},
): TinyAsrPack {
  const name = `${id}.tzf.gz`;
  return {
    id,
    ...gzFile(name, `${id}.tzf`, bytes, sha256),
    languages,
    tinyAsrCodes,
  };
}

export const TINYASR_LID_FILE: TinyAsrGzFile = gzFile(
  "tinylid.bin.gz",
  "tinylid.bin",
  3_877_996,
  "40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876",
);

export const TINYASR_PARA_FILE: TinyAsrGzFile = gzFile(
  "tinypar.tpar.gz",
  "tinypar.tpar",
  714_826,
  "cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50",
);

export const TINYASR_VAD_FILE: TinyAsrGzFile = gzFile(
  "silero_vad.onnx.gz",
  "silero_vad.onnx",
  1_936_861,
  "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
);

const TINYASR_DEFAULT_PACK: TinyAsrPack = pack(
  "en-ru-uk",
  33_400_935,
  "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
  ["en", "ru", "uk"],
);

export const TINYASR_PACKS: readonly TinyAsrPack[] = [
  TINYASR_DEFAULT_PACK,
  pack("en-es-it-pt", 32_201_841, "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20", [
    "es",
    "it",
    "pt",
  ]),
  pack("fr-de", 32_274_593, "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226", ["fr", "de"]),
  pack("pl-cs-sk", 31_813_763, "66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd", ["pl", "cs", "sk"]),
  pack(
    "nl-sv-no-da-is-af",
    38_278_216,
    "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234",
    ["nl", "sv", "no", "da", "is", "af"],
    { no: "no-Bokmål" },
  ),
  pack("bg-sr-hr-bs-sl-mk", 36_792_910, "5a0818f88129b4ca15a6e5684901329a056661d9b8b8025d69ac8bb242d9d189", [
    "bg",
    "sr",
    "hr",
    "bs",
    "sl",
    "mk",
  ]),
  pack("hu-fi-et", 37_774_766, "1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353", ["hu", "fi", "et"]),
  pack("ro-sq", 36_809_390, "3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91", ["ro", "sq"]),
  pack("lt-lv", 36_807_639, "908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991", ["lt", "lv"]),
  pack("el", 35_845_004, "d3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361", ["el"]),
  pack("be", 36_771_925, "550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744", ["be"]),
  pack("tr-az", 31_313_496, "8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78", ["tr", "az"]),
  pack("ar", 31_288_180, "ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3", ["ar"]),
  pack("he", 37_799_563, "dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365", ["he"]),
  pack("fa", 35_815_690, "88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f", ["fa"]),
  pack("zh", 37_248_428, "533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59", ["zh"], {
    zh: "zh-Hans",
  }),
  pack("yue", 39_728_127, "8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e", ["yue"]),
  pack("ja", 38_764_152, "a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7", ["ja"]),
  pack("ko", 37_771_646, "90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0", ["ko"]),
  pack("vi", 36_794_068, "57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe", ["vi"]),
  pack("th-lo", 36_804_870, "0293cfe94a3a344c308365e348570427d6436f7bcc737da961d69eedc4c2b7d8", ["th", "lo"]),
  pack("id-ms", 31_307_736, "5f4dc3a9a59b4ffbac3dfcef3cbd487c1859cb3967f38c1400e7a85230ae7eac", ["id", "ms"]),
  pack("en-km", 30_127_841, "3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590", ["km"]),
  pack("my", 35_838_550, "d0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce", ["my"]),
  pack("hi-mr-ur", 31_845_582, "e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed", ["hi", "mr", "ur"]),
  pack("bn", 35_834_382, "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791", ["bn"]),
  pack("gu-bn-pa-si-or-as", 38_290_793, "5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d", [
    "gu",
    "pa",
    "si",
  ]),
  pack("ta-te-kn-ml", 38_749_394, "650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853", [
    "ta",
    "te",
    "kn",
    "ml",
  ]),
  pack("ka-hy", 36_813_389, "28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b", ["ka", "hy"]),
  pack("kk-ky", 37_766_858, "9af0bc3bb49824d7c5e02a9f81118b19d5d8984af75479a8ab18e8e0ccc7bd12", ["kk"]),
  pack("uz", 34_192_838, "28593eb4d94907077162a508c3953913e25ee1ae7e1c49888812e86e4a955546", ["uz"], {
    uz: "uz-Latn",
  }),
  pack("mn", 36_715_471, "4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295", ["mn"]),
  pack("am", 36_730_123, "51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827", ["am"]),
];

export const TINYASR_TYPICAL_BYTES = TINYASR_DEFAULT_PACK.bytes + TINYASR_PARA_FILE.bytes;

const PACK_BY_ID = new Map<string, TinyAsrPack>(TINYASR_PACKS.map((entry) => [entry.id, entry]));

export function isTinyAsrPackId(value: unknown): value is string {
  return typeof value === "string" && PACK_BY_ID.has(value);
}

export function tinyAsrPackById(id: string): TinyAsrPack | undefined {
  return PACK_BY_ID.get(id);
}

export const TINYASR_DEFAULT_PACK_ID = TINYASR_DEFAULT_PACK.id;

const PACK_BY_LANGUAGE = new Map<string, TinyAsrPack>();
for (const entry of TINYASR_PACKS) {
  for (const language of entry.languages) {
    if (!PACK_BY_LANGUAGE.has(language)) PACK_BY_LANGUAGE.set(language, entry);
  }
}

const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  nb: "no",
  nn: "no",
  iw: "he",
  "zh-hans": "zh",
  "zh-hant": "zh",
  "no-bokmål": "no",
  "no-nynorsk": "no",
  "uz-latn": "uz",
  "uz-cyrl": "uz",
};

export function normalizeTinyAsrLanguage(language: string): string {
  const lower = language.trim().toLowerCase();
  const aliased = LANGUAGE_ALIASES[lower];
  if (aliased) return aliased;
  const base = lower.split(/[-_]/u)[0] ?? lower;
  return LANGUAGE_ALIASES[base] ?? base;
}

export function tinyAsrLibraryName(platform: string): "libtinyasr.dylib" | "tinyasr.dll" | "libtinyasr.so" {
  if (platform === "darwin") return "libtinyasr.dylib";
  if (platform === "win32") return "tinyasr.dll";
  return "libtinyasr.so";
}

export function tinyAsrPackForLanguage(language: string): TinyAsrPack | undefined {
  return PACK_BY_LANGUAGE.get(normalizeTinyAsrLanguage(language));
}

export function tinyAsrCodeForLanguage(language: string): string | undefined {
  const normalized = normalizeTinyAsrLanguage(language);
  const entry = PACK_BY_LANGUAGE.get(normalized);
  if (!entry) return undefined;
  return entry.tinyAsrCodes[normalized] ?? normalized;
}

const SPOKEN_LANGUAGES_LIMIT = 3;

export function tinyAsrSpokenLanguages(languages: readonly string[]): string[] {
  const known = languages.filter((language) => tinyAsrPackForLanguage(language)).map(normalizeTinyAsrLanguage);
  return [...new Set(known)].filter((language) => language !== "en").slice(0, SPOKEN_LANGUAGES_LIMIT);
}

export function tinyAsrPacksForLanguages(languages: readonly string[]): TinyAsrPack[] {
  const selected: TinyAsrPack[] = [];
  const seen = new Set<string>();
  for (const language of languages) {
    const entry = tinyAsrPackForLanguage(language);
    if (entry && !seen.has(entry.id)) {
      seen.add(entry.id);
      selected.push(entry);
    }
  }
  return selected.length > 0 ? selected : [TINYASR_DEFAULT_PACK];
}

export function tinyAsrNeedsLid(languages: readonly string[], explicitLanguage?: string | null): boolean {
  const explicit = explicitLanguage?.trim();
  if (explicit && explicit !== "automatic") return false;
  const supported = new Set<string>();
  for (const language of languages) {
    const code = tinyAsrCodeForLanguage(language);
    if (code) supported.add(code);
  }
  return supported.size > 1;
}

export function tinyAsrFilesForLanguages(
  languages: readonly string[],
  options?: { explicitLanguage?: string | null | undefined },
): TinyAsrGzFile[] {
  const needsLid = tinyAsrNeedsLid(languages, options?.explicitLanguage);
  return [...(needsLid ? [TINYASR_LID_FILE] : []), TINYASR_PARA_FILE, ...tinyAsrPacksForLanguages(languages)];
}

export function tinyAsrBytesForLanguages(
  languages: readonly string[],
  options?: { explicitLanguage?: string | null | undefined },
): number {
  return tinyAsrFilesForLanguages(["en", ...languages], options).reduce((total, file) => total + file.bytes, 0);
}

export interface TinyAsrWord {
  text: string;
  join?: boolean;
}

export function joinTinyAsrWords(words: readonly TinyAsrWord[]): string {
  let output = "";
  for (const word of words) {
    if (!word.text) continue;
    if (output.length > 0 && !word.join && !output.endsWith("\n") && !output.endsWith(" ")) output += " ";
    output += word.text;
  }
  return output.trim();
}
