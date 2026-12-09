// Types for misaki-en.js (copied from Chickadee, see README.md): what lib/read-aloud/paradee.worker.ts uses.

type Fallback = (text: string) => Promise<string>

export declare class MisakiEnglish {
  // data: misaki's dictionaries for the accent; tags: en-tags.json.
  constructor(british: boolean, data: { gold: unknown; silver: unknown }, tags: unknown, fallback?: Fallback | null)
  /** One sentence to phonemes, as misaki writes them. */
  phonemize(text: string): Promise<string>
}

export declare function englishFallback(g2p: unknown, british: boolean, plain: MisakiEnglish): Fallback
