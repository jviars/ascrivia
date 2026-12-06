import JSZip from "jszip"
import { MANIFEST_FILE_NAME, listAssetReferences, parsePackManifest, type PackManifest } from "./package-format"

// Builds an .ascrivia-pack. The manifest is checked first, so the app never writes a pack it would refuse to open.
export async function writePackFile(
  manifest: PackManifest,
  assets: Map<string, Uint8Array> = new Map(),
  options: { allowReservedId?: boolean } = {},
): Promise<Uint8Array> {
  const checked = parsePackManifest(manifest, options)
  const zip = new JSZip()
  zip.file(MANIFEST_FILE_NAME, `${JSON.stringify(checked, null, 2)}\n`)
  for (const reference of listAssetReferences(checked)) {
    const bytes = assets.get(reference.path)
    if (!bytes) throw new Error(`${reference.path} is named in the manifest but was not provided.`)
    zip.file(reference.path, bytes)
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } })
}
