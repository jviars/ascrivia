// The page schema outside the editor, and moving a page between its HTML (how projects store it)
// and the Yjs fragment a writing room keeps it in. Parsing and writing HTML needs a DOM: this runs
// in the browser, and in Node tests with happy-dom.

import { createDocument, getHTMLFromFragment, getSchema } from "@tiptap/core"
import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model"
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror"
import type * as Y from "yjs"
import { createManuscriptExtensions } from "@/components/tiptap-extensions"

let schema: Schema | null = null

// The same schema the editor builds, so a page reads the same in a room as on its own.
export const manuscriptSchema = (): Schema => {
  schema ??= getSchema(createManuscriptExtensions({ history: false }))
  return schema
}

// Parsed exactly as the editor parses the content it opens with.
export const htmlToNode = (html: string, target: Schema = manuscriptSchema()): ProseMirrorNode =>
  createDocument(html || "", target)

// The page's HTML, exactly as the editor's getHTML() would give it.
export const fragmentToHtml = (fragment: Y.XmlFragment, target: Schema = manuscriptSchema()): string =>
  getHTMLFromFragment(yXmlFragmentToProseMirrorRootNode(fragment, target).content, target)

// Makes the fragment hold this page, changing only the paragraphs that differ, so anyone writing
// elsewhere on the page keeps their place. Call inside a Yjs transaction.
export const writeHtmlToFragment = (doc: Y.Doc, fragment: Y.XmlFragment, html: string, target: Schema = manuscriptSchema()) => {
  updateYFragment(doc, fragment, htmlToNode(html, target), { mapping: new Map(), isOMark: new Map() })
}
