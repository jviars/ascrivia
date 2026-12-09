// Types for paradee-g2p.js (copied from Chickadee, see README.md): what lib/read-aloud/paradee.worker.ts uses.

export declare const LANG_OF: Record<string, string>

export declare class ParadeeG2P {
  // ort: the onnxruntime-web module. model: the bytes of g2p.onnx. data: g2p.json.
  static create(ort: unknown, model: Uint8Array, data: unknown): Promise<ParadeeG2P>
  phonemize(text: string, lang: string): Promise<string>
}
