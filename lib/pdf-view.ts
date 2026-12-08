// pdf.js, loaded in the browser only when a PDF is added or opened: it's big, and only needed then.
// Its worker parses the file away from the page. WebAssembly stays off: the site's security policy doesn't
// allow it, and pdf.js does without (only a rare kind of picture, JPEG 2000, may not show).

import type { PDFDocumentProxy } from "pdfjs-dist"

let loading: Promise<typeof import("pdfjs-dist")> | null = null

const pdfjs = () => {
  loading ??= import("pdfjs-dist").then((lib) => {
    lib.GlobalWorkerOptions.workerPort ??= new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" })
    return lib
  })
  return loading
}

/** Opens a PDF's bytes. They're handed to the worker, so the buffer is unusable afterwards. */
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const lib = await pdfjs()
  return lib.getDocument({ data, useWasm: false }).promise
}

/** A PDF's own title and author, when it says them. */
export async function pdfDetails(file: Blob): Promise<{ title: string; author: string }> {
  const doc = await openPdf(await file.arrayBuffer())
  try {
    const { info } = await doc.getMetadata()
    const field = (name: string) => {
      const value = (info as Record<string, unknown>)[name]
      return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
    }
    return { title: field("Title"), author: field("Author") }
  } finally {
    void doc.loadingTask.destroy()
  }
}
