// The files the Paradee voice needs, read in the browser (lib/read-aloud/paradee.worker.ts). They aren't
// in this repository: the Dockerfile downloads each from the address below as it builds the image, checks
// it against its SHA-256 (lib/server/voice-files.ts) and keeps it in the image, and the circle serves it
// from its own address (app/api/voice/[file]). So neither the circle nor a reader's browser asks anyone
// else for them.
//
// - Paradee 1.3 (Apache 2.0): an 8M-parameter voice distilled from Kokoro-82M, by Sahil Mahendrakar.
// - misaki's American English dictionaries, the word tagger and Paradee's own G2P model (Apache 2.0),
//   as Chickadee ships them for the code in lib/read-aloud/vendor.
// - ONNX Runtime Web (MIT), which runs the two models.
//
// To update one, change its address and its sha256 and bytes together. No "server-only": the browser
// reads the names.

export interface VoiceFile {
  url: string
  sha256: string
  bytes: number
  type: string
}

const PARADEE = "https://huggingface.co/sahilmahendrakar/Paradee-8M-v1.3/resolve/b569f5efb789af5ba643a44af348427242ceb784"
const CHICKADEE = "https://raw.githubusercontent.com/sahilmahendrakar/chickadee/7e32f5ba21c0efe3b7712f23b41fb30ebda559f3/extension/ext"
const ORT = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist"
const JSON_TYPE = "application/json; charset=utf-8"
const MODEL = "application/octet-stream"

export const VOICE_FILES = {
  "paradee.onnx": { url: `${PARADEE}/onnx/paradee_int8.onnx`, sha256: "f68ed87562d040693dd0dd34e99c11b35ca24294e2149b840503bd1f25a2199f", bytes: 8462503, type: MODEL },
  "paradee.json": { url: `${PARADEE}/config.json`, sha256: "021428dbdf35d2cc1d25f66e012ca2fef0439326eb3d60bea79955e223fdd713", bytes: 2103, type: JSON_TYPE },
  "us_gold.json": { url: `${CHICKADEE}/misaki/us_gold.json`, sha256: "dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f", bytes: 3000469, type: JSON_TYPE },
  "us_silver.json": { url: `${CHICKADEE}/misaki/us_silver.json`, sha256: "de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475", bytes: 3099517, type: JSON_TYPE },
  "en-tags.json": { url: `${CHICKADEE}/g2p/en-tags.json`, sha256: "432cfa885919edba6af613a83596db5ae305519e33fa70b36886967ed08aa31a", bytes: 324417, type: JSON_TYPE },
  "g2p.json": { url: `${CHICKADEE}/g2p/g2p.json`, sha256: "86694d99fb88dbd915d9ffd28b34f3d1d1945f50ee54f4ba87ef9b41d7a2a18b", bytes: 2777148, type: JSON_TYPE },
  "g2p.onnx": { url: `${CHICKADEE}/g2p/g2p.onnx`, sha256: "121609f7860de960e329b882695b46b208232af0b05f8a00918dbd91bc3c5be8", bytes: 919774, type: MODEL },
  "ort.mjs": { url: `${ORT}/ort.wasm.bundle.min.mjs`, sha256: "51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd", bytes: 77024, type: "text/javascript; charset=utf-8" },
  "ort.wasm": { url: `${ORT}/ort-wasm-simd-threaded.wasm`, sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d", bytes: 14848852, type: "application/wasm" },
} satisfies Record<string, VoiceFile>

export type VoiceFileName = keyof typeof VOICE_FILES

export const isVoiceFileName = (name: string): name is VoiceFileName => Object.prototype.hasOwnProperty.call(VOICE_FILES, name)

/** Where the browser reads a file: the circle's own address, with its hash so a new file is a new address. */
export const voiceFileUrl = (name: VoiceFileName) => `/api/voice/${name}?v=${VOICE_FILES[name].sha256.slice(0, 12)}`
