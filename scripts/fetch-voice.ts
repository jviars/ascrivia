// Downloads Listen's voice files (lib/read-aloud/voice-files.ts) into voice-files/, each checked against
// its SHA-256. The Dockerfile runs it as it builds, so the image carries the voice and a circle never
// fetches it. A file already there is kept. Run it yourself to have them before you first listen:
//
//   node --import tsx scripts/fetch-voice.ts

import { isVoiceFileName, VOICE_FILES } from "../lib/read-aloud/voice-files"
import { voiceFile } from "../lib/server/voice-files"

async function main() {
  for (const name of Object.keys(VOICE_FILES).filter(isVoiceFileName)) {
    const bytes = await voiceFile(name, true)
    console.log(`${name}: ${(bytes.byteLength / 1e6).toFixed(1)} MB gzipped`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
