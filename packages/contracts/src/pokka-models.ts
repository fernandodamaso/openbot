import type { SpeechModelFile } from "./speech-models";

const POKKA_MODEL_REVISION = "1d01f1defb43f71f35869675f0dd00be3a366ed1";
const POKKA_MINI_BASE_URL = `https://huggingface.co/bgub/pokka/resolve/${POKKA_MODEL_REVISION}/pokka-mini-q8`;
const POKKA_FULL_BASE_URL = `https://huggingface.co/bgub/pokka/resolve/${POKKA_MODEL_REVISION}/pokka-q8`;

export const POKKA_MINI_MODEL_DIRECTORY = "pokka-mini-q8";
export const POKKA_MODEL_DIRECTORY = "pokka-q8";
export const POKKA_MINI_MODEL_BYTES = 161951152;
export const POKKA_MODEL_BYTES = 497138975;

interface PokkaFileEntry {
  readonly name: string;
  readonly bytes: number;
  readonly sha256: string;
}

function toFiles(baseUrl: string, entries: readonly PokkaFileEntry[]): readonly SpeechModelFile[] {
  return entries.map((entry) => ({
    name: entry.name,
    url: `${baseUrl}/${entry.name}`,
    bytes: entry.bytes,
    sha256: entry.sha256,
  }));
}

const POKKA_MINI_ENTRIES: readonly PokkaFileEntry[] = [
  {
    name: "assets/LICENSES.md",
    bytes: 1729,
    sha256: "d5898d84283c4c819a9fd378bc82f52bda6e7d1181421c2a082b26755b1969c5",
  },
  {
    name: "assets/READINGS-LICENSES.txt",
    bytes: 2691,
    sha256: "8b7ba498bd23943bc21c371ff73086cb40c43b8261a3012d3488975e7a368b53",
  },
  {
    name: "assets/en_gb.json.gz",
    bytes: 1425942,
    sha256: "d428710d59953a0025471750112ba8c60f2e9c355d6127cc3341d49097242a55",
  },
  {
    name: "assets/en_pos.bin.gz",
    bytes: 1217674,
    sha256: "bc01b62dbef62ebc5620f0b43671598dd4b2543bba663fc7e4ff4c46a21f5327",
  },
  {
    name: "assets/en_us.json.gz",
    bytes: 1347651,
    sha256: "321b89f9cb51f374bee52c06d29a12af8bace6319266568d37c61185163f99b0",
  },
  {
    name: "assets/fr_ipa.json.gz",
    bytes: 1087353,
    sha256: "48d90776a0cbcf27e947a4a48f24c73117ae3a2aba37d53ea1568740a9e3dae9",
  },
  {
    name: "assets/ru_stress.json.gz",
    bytes: 2319790,
    sha256: "c90d5eb5144d828b1ba92b423ead39d18c765eef3060e3345f5afb5688539901",
  },
  {
    name: "assets/zh_phrases.json.gz",
    bytes: 1803247,
    sha256: "b96fcd897a3e9c58260b51afbac017f6c9994fb1e1851205fc45f6a199a97837",
  },
  {
    name: "config.json",
    bytes: 1687,
    sha256: "315296e750449ce832c087687698a7d61ffd7b29407d9e45d9b91c1812931cdf",
  },
  {
    name: "frontend-pin.json",
    bytes: 22034,
    sha256: "a3079a793bba5eaf3c02d3e2b0283503d0d7a0dc83861bd37286e7e7d1cd40b1",
  },
  {
    name: "model.safetensors",
    bytes: 151480484,
    sha256: "67bc4bab4f51d418e4252bb4cdacfe4f68e52df6de38977519cc12731d7d869c",
  },
  {
    name: "tokenizer-v5.json",
    bytes: 961201,
    sha256: "631b948cc618319785a833f1d210b2d4c4278e7a2690cc0d559578e771036b46",
  },
  {
    name: "voices/ATTRIBUTION.md",
    bytes: 7961,
    sha256: "17b1ce618419fe2aa438b66138e4d65997b3bfd3c0bc01f5ea571c72f81e836a",
  },
  {
    name: "voices/presets/ar.safetensors",
    bytes: 8624,
    sha256: "7cd2e8bf1fd64ee7e47c80219743727228f167bb92a3137eaad19eb292c3b87d",
  },
  {
    name: "voices/presets/cs.safetensors",
    bytes: 8600,
    sha256: "5d13434450fb7aec5ecc6e247b5f42595e785e9e1e0914864de981dba593e779",
  },
  {
    name: "voices/presets/de.safetensors",
    bytes: 8064,
    sha256: "ae3b7cd063d6e46017d70959df4f44ddc490850fa3519c76105e3f3490f08949",
  },
  {
    name: "voices/presets/en-au-m.safetensors",
    bytes: 8608,
    sha256: "55945123010e36f855275dfdda94ac04ca15f609497daad2ef555a25b3fef396",
  },
  {
    name: "voices/presets/en-gb-f.safetensors",
    bytes: 8608,
    sha256: "a751f195ef83bce4785d766a00def0a60134a8dc4699115de21ad01098ae3497",
  },
  {
    name: "voices/presets/en-gb-m.safetensors",
    bytes: 8608,
    sha256: "4c4d727291d330dc415f79d0b247a0d00ca6677477eb75eb9fc30677f5159f1f",
  },
  {
    name: "voices/presets/en-gb-m2.safetensors",
    bytes: 8608,
    sha256: "151a3a720d9350896836b28ef1ecafd3e61956b8bc072d43d31fbe1b6c9925b1",
  },
  {
    name: "voices/presets/en-gb-m3.safetensors",
    bytes: 6296,
    sha256: "bf5104d9a2a7984f06797330b73848f049da648324b34b21afc5704e338b7d2c",
  },
  {
    name: "voices/presets/en-intl-f.safetensors",
    bytes: 8608,
    sha256: "46e70765937a0d45d8a5e59133f45fec5f53676e48c603828c97f83a7b5c13b8",
  },
  {
    name: "voices/presets/en-intl-m.safetensors",
    bytes: 8616,
    sha256: "2882f57827e82754390c290779cac03889acde3407a97132f44e582796eab0b5",
  },
  {
    name: "voices/presets/en-us-f.safetensors",
    bytes: 8608,
    sha256: "be449ded6dae9556589dde9accdc56328596982e68df619246ee73a526fd2989",
  },
  {
    name: "voices/presets/en-us-f2.safetensors",
    bytes: 8616,
    sha256: "b47676c4fb205cb32ae8b869f8787d30d54c2ded50cd62e2a0730eb6b257ab5a",
  },
  {
    name: "voices/presets/en-us-m.safetensors",
    bytes: 7112,
    sha256: "c6087d75fbc9541d9a7697be533c83bc1f32cb2960104d879ecab9a6cdc207f5",
  },
  {
    name: "voices/presets/en-us-m2.safetensors",
    bytes: 8616,
    sha256: "602350dde103ab48ba053445220bbbf92c23f1a3854cf4f312ee56c93b738247",
  },
  {
    name: "voices/presets/es-m.safetensors",
    bytes: 8624,
    sha256: "9ab9640f3fac9adf05f9907c8b01f0c81a928f1fac09db6e4378f669cabfc6f1",
  },
  {
    name: "voices/presets/es.safetensors",
    bytes: 8624,
    sha256: "287ce6401fcf41cd360a6396a89200ef327c99a036b8200f37f299bf1df0113c",
  },
  {
    name: "voices/presets/fa.safetensors",
    bytes: 8568,
    sha256: "a833a0831d6aead58444c5a7dd1129a2ea5dec3543ac988719a14bff5df32ee4",
  },
  {
    name: "voices/presets/fr.safetensors",
    bytes: 8056,
    sha256: "a58e1569d61615b6ee6ae48aa056803d665b25b8410e0bbcf7aaa403a100d006",
  },
  {
    name: "voices/presets/hi-m.safetensors",
    bytes: 8584,
    sha256: "e64ce90eedf07c4950ccc3dd25dc087e1619e18a4f05e0ba82c3fad12e0a6d56",
  },
  {
    name: "voices/presets/hi.safetensors",
    bytes: 8592,
    sha256: "143362e6ece2635639f54adcc57bd1920c9fe2497087d3bccb70d70b7a67762b",
  },
  {
    name: "voices/presets/it.safetensors",
    bytes: 8616,
    sha256: "679f524fe0769eb3428b3fc3ad2fe53ce3591c514bb44804a65a704597390140",
  },
  {
    name: "voices/presets/ja-f.safetensors",
    bytes: 8616,
    sha256: "5329c32d0710a25a4c457f90adb0cb001a443514fc9cad785f3f3724ceac2c0f",
  },
  {
    name: "voices/presets/ja.safetensors",
    bytes: 8624,
    sha256: "8f2c217fc7eee69649d3f1cc82cb0aa01ac18f4c01e96ca7f800b06b128bdce1",
  },
  {
    name: "voices/presets/ko-f.safetensors",
    bytes: 7344,
    sha256: "92e967f29a475d6794d9d37f1828f2fa189dc04b0da66957182defb7d3fd5459",
  },
  {
    name: "voices/presets/ko.safetensors",
    bytes: 8616,
    sha256: "25680205d3c3cdc4ff418db7b933719a036a5147e675441df437c59316688881",
  },
  {
    name: "voices/presets/pt.safetensors",
    bytes: 8624,
    sha256: "aa40e47ef166b881b024610d92178f53052787a0915748ae0533231f1c4d0fee",
  },
  {
    name: "voices/presets/ru-f.safetensors",
    bytes: 8624,
    sha256: "2f5ef3e780ac2237c9b8bbee7a078979db67bf267f956a0d16363f615a2fd3c6",
  },
  {
    name: "voices/presets/ru.safetensors",
    bytes: 8616,
    sha256: "dfd2c49b874690cab695c092841577facddf1063d36a2c009642852f34d17783",
  },
  {
    name: "voices/presets/uk.safetensors",
    bytes: 8584,
    sha256: "535c1d68a21f67aa22550fc5009871597b36f57b7b258ac15d2e036ee54f4099",
  },
  {
    name: "voices/presets/zh.safetensors",
    bytes: 8584,
    sha256: "ac9671f4f53fc58dc59d0d48b495043d9fea882678dc3a10547a15b78a501b2f",
  },
  {
    name: "voices/voices.json",
    bytes: 19620,
    sha256: "59790571d77d2a0755769f8ffa9c86dd56fbc0e2f5da89b153944ced31081058",
  },
];

const POKKA_FULL_ENTRIES: readonly PokkaFileEntry[] = [
  {
    name: "assets/LICENSES.md",
    bytes: 1729,
    sha256: "d5898d84283c4c819a9fd378bc82f52bda6e7d1181421c2a082b26755b1969c5",
  },
  {
    name: "assets/READINGS-LICENSES.txt",
    bytes: 2691,
    sha256: "8b7ba498bd23943bc21c371ff73086cb40c43b8261a3012d3488975e7a368b53",
  },
  {
    name: "assets/en_gb.json.gz",
    bytes: 1425942,
    sha256: "d428710d59953a0025471750112ba8c60f2e9c355d6127cc3341d49097242a55",
  },
  {
    name: "assets/en_pos.bin.gz",
    bytes: 1217674,
    sha256: "bc01b62dbef62ebc5620f0b43671598dd4b2543bba663fc7e4ff4c46a21f5327",
  },
  {
    name: "assets/en_us.json.gz",
    bytes: 1347651,
    sha256: "321b89f9cb51f374bee52c06d29a12af8bace6319266568d37c61185163f99b0",
  },
  {
    name: "assets/fr_ipa.json.gz",
    bytes: 1087353,
    sha256: "48d90776a0cbcf27e947a4a48f24c73117ae3a2aba37d53ea1568740a9e3dae9",
  },
  {
    name: "assets/ru_stress.json.gz",
    bytes: 2319790,
    sha256: "c90d5eb5144d828b1ba92b423ead39d18c765eef3060e3345f5afb5688539901",
  },
  {
    name: "assets/zh_phrases.json.gz",
    bytes: 1803247,
    sha256: "b96fcd897a3e9c58260b51afbac017f6c9994fb1e1851205fc45f6a199a97837",
  },
  {
    name: "config.json",
    bytes: 1683,
    sha256: "183e9f4f1f28b9685738e921cbb7b7d7678fb9758fb85e503b3e94f42cc7807d",
  },
  {
    name: "frontend-pin.json",
    bytes: 22034,
    sha256: "a3079a793bba5eaf3c02d3e2b0283503d0d7a0dc83861bd37286e7e7d1cd40b1",
  },
  {
    name: "model.safetensors",
    bytes: 486576568,
    sha256: "6283fb01fecf1e36088b493928cdfebee317fa2e717dec37798f9823c4264e90",
  },
  {
    name: "tokenizer-v5.json",
    bytes: 961201,
    sha256: "631b948cc618319785a833f1d210b2d4c4278e7a2690cc0d559578e771036b46",
  },
  {
    name: "voices/ATTRIBUTION.md",
    bytes: 7961,
    sha256: "17b1ce618419fe2aa438b66138e4d65997b3bfd3c0bc01f5ea571c72f81e836a",
  },
  {
    name: "voices/presets/ar.safetensors",
    bytes: 8624,
    sha256: "7cd2e8bf1fd64ee7e47c80219743727228f167bb92a3137eaad19eb292c3b87d",
  },
  {
    name: "voices/presets/bn.safetensors",
    bytes: 8552,
    sha256: "28af1a02da5e5cf2c6cd9dde54934e20f727be27a8957d07ad41c0701e758c4e",
  },
  {
    name: "voices/presets/cs.safetensors",
    bytes: 8600,
    sha256: "5d13434450fb7aec5ecc6e247b5f42595e785e9e1e0914864de981dba593e779",
  },
  {
    name: "voices/presets/de.safetensors",
    bytes: 8064,
    sha256: "ae3b7cd063d6e46017d70959df4f44ddc490850fa3519c76105e3f3490f08949",
  },
  {
    name: "voices/presets/en-au-m.safetensors",
    bytes: 8608,
    sha256: "55945123010e36f855275dfdda94ac04ca15f609497daad2ef555a25b3fef396",
  },
  {
    name: "voices/presets/en-gb-f.safetensors",
    bytes: 8608,
    sha256: "a751f195ef83bce4785d766a00def0a60134a8dc4699115de21ad01098ae3497",
  },
  {
    name: "voices/presets/en-gb-m.safetensors",
    bytes: 8608,
    sha256: "4c4d727291d330dc415f79d0b247a0d00ca6677477eb75eb9fc30677f5159f1f",
  },
  {
    name: "voices/presets/en-gb-m2.safetensors",
    bytes: 8608,
    sha256: "151a3a720d9350896836b28ef1ecafd3e61956b8bc072d43d31fbe1b6c9925b1",
  },
  {
    name: "voices/presets/en-gb-m3.safetensors",
    bytes: 6296,
    sha256: "bf5104d9a2a7984f06797330b73848f049da648324b34b21afc5704e338b7d2c",
  },
  {
    name: "voices/presets/en-intl-f.safetensors",
    bytes: 8608,
    sha256: "46e70765937a0d45d8a5e59133f45fec5f53676e48c603828c97f83a7b5c13b8",
  },
  {
    name: "voices/presets/en-intl-m.safetensors",
    bytes: 8616,
    sha256: "2882f57827e82754390c290779cac03889acde3407a97132f44e582796eab0b5",
  },
  {
    name: "voices/presets/en-us-f.safetensors",
    bytes: 8608,
    sha256: "be449ded6dae9556589dde9accdc56328596982e68df619246ee73a526fd2989",
  },
  {
    name: "voices/presets/en-us-f2.safetensors",
    bytes: 8616,
    sha256: "b47676c4fb205cb32ae8b869f8787d30d54c2ded50cd62e2a0730eb6b257ab5a",
  },
  {
    name: "voices/presets/en-us-m.safetensors",
    bytes: 7112,
    sha256: "c6087d75fbc9541d9a7697be533c83bc1f32cb2960104d879ecab9a6cdc207f5",
  },
  {
    name: "voices/presets/en-us-m2.safetensors",
    bytes: 8616,
    sha256: "602350dde103ab48ba053445220bbbf92c23f1a3854cf4f312ee56c93b738247",
  },
  {
    name: "voices/presets/es-m.safetensors",
    bytes: 8624,
    sha256: "9ab9640f3fac9adf05f9907c8b01f0c81a928f1fac09db6e4378f669cabfc6f1",
  },
  {
    name: "voices/presets/es.safetensors",
    bytes: 8624,
    sha256: "287ce6401fcf41cd360a6396a89200ef327c99a036b8200f37f299bf1df0113c",
  },
  {
    name: "voices/presets/fa.safetensors",
    bytes: 8568,
    sha256: "a833a0831d6aead58444c5a7dd1129a2ea5dec3543ac988719a14bff5df32ee4",
  },
  {
    name: "voices/presets/fr.safetensors",
    bytes: 8056,
    sha256: "a58e1569d61615b6ee6ae48aa056803d665b25b8410e0bbcf7aaa403a100d006",
  },
  {
    name: "voices/presets/hi-m.safetensors",
    bytes: 8584,
    sha256: "e64ce90eedf07c4950ccc3dd25dc087e1619e18a4f05e0ba82c3fad12e0a6d56",
  },
  {
    name: "voices/presets/hi.safetensors",
    bytes: 8592,
    sha256: "143362e6ece2635639f54adcc57bd1920c9fe2497087d3bccb70d70b7a67762b",
  },
  {
    name: "voices/presets/id.safetensors",
    bytes: 8600,
    sha256: "31543bb7c389cdcb39120674329ab41b85207ad49d97db08fb5eaae747d43d92",
  },
  {
    name: "voices/presets/it.safetensors",
    bytes: 8616,
    sha256: "679f524fe0769eb3428b3fc3ad2fe53ce3591c514bb44804a65a704597390140",
  },
  {
    name: "voices/presets/ja-f.safetensors",
    bytes: 8616,
    sha256: "5329c32d0710a25a4c457f90adb0cb001a443514fc9cad785f3f3724ceac2c0f",
  },
  {
    name: "voices/presets/ja.safetensors",
    bytes: 8624,
    sha256: "8f2c217fc7eee69649d3f1cc82cb0aa01ac18f4c01e96ca7f800b06b128bdce1",
  },
  {
    name: "voices/presets/ko-f.safetensors",
    bytes: 7344,
    sha256: "92e967f29a475d6794d9d37f1828f2fa189dc04b0da66957182defb7d3fd5459",
  },
  {
    name: "voices/presets/ko.safetensors",
    bytes: 8616,
    sha256: "25680205d3c3cdc4ff418db7b933719a036a5147e675441df437c59316688881",
  },
  {
    name: "voices/presets/nl.safetensors",
    bytes: 8592,
    sha256: "21e470b7c00ca2e3fb3f404b6dec0b0f18bc832b3d64ebe9a07fe78f78542fee",
  },
  {
    name: "voices/presets/pl.safetensors",
    bytes: 8592,
    sha256: "94f32d073c1318cba8c482df269284af08f12d7a76bcaef3cd76ba8fc32d79fa",
  },
  {
    name: "voices/presets/pt.safetensors",
    bytes: 8624,
    sha256: "aa40e47ef166b881b024610d92178f53052787a0915748ae0533231f1c4d0fee",
  },
  {
    name: "voices/presets/ru-f.safetensors",
    bytes: 8624,
    sha256: "2f5ef3e780ac2237c9b8bbee7a078979db67bf267f956a0d16363f615a2fd3c6",
  },
  {
    name: "voices/presets/ru.safetensors",
    bytes: 8616,
    sha256: "dfd2c49b874690cab695c092841577facddf1063d36a2c009642852f34d17783",
  },
  {
    name: "voices/presets/sv.safetensors",
    bytes: 8592,
    sha256: "1b28c02c1fd12fdf1276fa3813e3837e4fac8ae57c21c30bf43403800e925bd9",
  },
  {
    name: "voices/presets/th.safetensors",
    bytes: 8592,
    sha256: "faf329f46ea5a6761db492c095761f9ee17e62ce8ed97354315558c117c3a12b",
  },
  {
    name: "voices/presets/tr.safetensors",
    bytes: 8592,
    sha256: "ba19b2061113bbd51a2b43376e2fa894689860182e1cb1ccee1afc486ae7a489",
  },
  {
    name: "voices/presets/uk.safetensors",
    bytes: 8584,
    sha256: "535c1d68a21f67aa22550fc5009871597b36f57b7b258ac15d2e036ee54f4099",
  },
  {
    name: "voices/presets/ur.safetensors",
    bytes: 8592,
    sha256: "f74030d1a6c9b0f2addc87031c11de1fa15acb385b73e58d6ee51eb582491565",
  },
  {
    name: "voices/presets/vi.safetensors",
    bytes: 8088,
    sha256: "76122734ab24c52a1baed597fddade3b72751a80833299bcd87c3ea4137668d3",
  },
  {
    name: "voices/presets/yue.safetensors",
    bytes: 8600,
    sha256: "3e286f38d1dd35591308b836ae2c426315869beb2e17f8c6e98ae20e3f5286af",
  },
  {
    name: "voices/presets/zh.safetensors",
    bytes: 8584,
    sha256: "ac9671f4f53fc58dc59d0d48b495043d9fea882678dc3a10547a15b78a501b2f",
  },
  {
    name: "voices/voices.json",
    bytes: 25971,
    sha256: "615dabde306764eafbd84afba8a6a74f51e4f7ad661e0b83fb7453d7155beb7d",
  },
];

export const POKKA_MINI_MODEL_FILES: readonly SpeechModelFile[] = toFiles(POKKA_MINI_BASE_URL, POKKA_MINI_ENTRIES);
export const POKKA_MODEL_FILES: readonly SpeechModelFile[] = toFiles(POKKA_FULL_BASE_URL, POKKA_FULL_ENTRIES);
