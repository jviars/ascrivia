# From Chickadee

`misaki-en.js` and `paradee-g2p.js` are copied unchanged from
[Chickadee](https://github.com/sahilmahendrakar/chickadee) at commit
`7e32f5ba21c0efe3b7712f23b41fb30ebda559f3` (`extension/src/`), under the Apache License 2.0 in
`LICENSE` here. They turn English text into the phonemes the Paradee voice reads, without eSpeak:

- `misaki-en.js` is misaki's English G2P (Kokoro's own, Apache 2.0) ported to JavaScript.
- `paradee-g2p.js` is Paradee's own G2P, which reads the words misaki's dictionaries don't have.

The dictionaries and models they read are downloaded by the circle's server the first time someone
listens (`lib/read-aloud/voice-files.ts`). To update, copy the two files from a newer commit and change
the commit in that file's list too.

`misaki-en.d.ts` and `paradee-g2p.d.ts` are ours: types for the parts `lib/read-aloud/paradee.worker.ts`
uses.
