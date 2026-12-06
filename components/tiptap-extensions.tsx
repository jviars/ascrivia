"use client"

import { Extension, Mark, Node, mergeAttributes, type AnyExtension, type Storage } from "@tiptap/core"
import Bold from "@tiptap/extension-bold"
import Document from "@tiptap/extension-document"
import Heading from "@tiptap/extension-heading"
import Italic from "@tiptap/extension-italic"
import Paragraph from "@tiptap/extension-paragraph"
import Text from "@tiptap/extension-text"
import TextAlign from "@tiptap/extension-text-align"
import { TextStyle as TextStyleBase } from "@tiptap/extension-text-style"
import Underline from "@tiptap/extension-underline"
import { UndoRedo } from "@tiptap/extensions"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { BulletList, ListItem, OrderedList } from "@tiptap/extension-list"
import { tagTokens, type LinguisticFocusCategory } from "@/lib/linguistic-focus"
import { findSentenceRange } from "@/lib/spotlight"
import type { SpotlightMode } from "@/lib/user-preferences"

// What each editor keeps for these extensions (editor.storage, one per editor).
declare module "@tiptap/core" {
  interface Storage {
    wordCount: { wordCount: number }
    linguisticFocus: { category: LinguisticFocusCategory | null }
    spotlight: { mode: SpotlightMode }
  }
}

// Custom Tiptap extension for word count
export const WordCount = Extension.create<Record<string, never>, Storage["wordCount"]>({
  name: "wordCount",

  addStorage() {
    return {
      wordCount: 0,
    }
  },

  onUpdate() {
    const text = this.editor.getText()
    const words = text.trim().split(/\s+/).filter(Boolean)
    this.storage.wordCount = words.length
  },
})

export const TextStyle = TextStyleBase.extend({
  // A size or typeface stays on the highlighted characters. Typing at the edge starts fresh.
  inclusive: false,
})

export const EDITOR_FONT_FAMILIES = [
  { id: "serif", label: "Serif", css: "Merriweather, Lora, Georgia, serif" },
  { id: "sans", label: "Sans", css: "Inter, \"Segoe UI\", sans-serif" },
  { id: "mono", label: "Mono", css: "\"Courier New\", ui-monospace, monospace" },
] as const

export type EditorFontFamilyId = (typeof EDITOR_FONT_FAMILIES)[number]["id"]

export const editorFontFamilyCss = (id: string): string | null => {
  return EDITOR_FONT_FAMILIES.find((entry) => entry.id === id)?.css ?? null
}

export const editorFontFamilyId = (css: string | null | undefined): EditorFontFamilyId => {
  const value = (css || "").toLowerCase()
  if (value.includes("monospace") || value.includes("courier")) return "mono"
  if (value.includes("sans")) return "sans"
  return "serif"
}

export const FontSize = Extension.create({
  name: "fontSize",

  addOptions() {
    return {
      types: ["textStyle"],
    }
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element) => element.style.fontSize || null,
            renderHTML: (attributes) => {
              if (!attributes.fontSize) return {}
              return {
                style: `font-size: ${attributes.fontSize}`,
              }
            },
          },
          fontFamily: {
            default: null,
            parseHTML: (element) => element.style.fontFamily || null,
            renderHTML: (attributes) => {
              if (!attributes.fontFamily) return {}
              return {
                style: `font-family: ${attributes.fontFamily}`,
              }
            },
          },
        },
      },
    ]
  },

  addCommands() {
    return {
      setFontSize:
        (fontSize: string) =>
        ({ chain }: { chain: any }) => {
          return chain().setMark("textStyle", { fontSize }).run()
        },
      unsetFontSize:
        () =>
        ({ chain }: { chain: any }) => {
          return chain().setMark("textStyle", { fontSize: null }).removeEmptyTextStyle().run()
        },
      setFontFamily:
        (fontFamily: string) =>
        ({ chain }: { chain: any }) => {
          return chain().setMark("textStyle", { fontFamily }).run()
        },
    } as any
  },
})

export const TabIndent = Extension.create({
  name: "tabIndent",

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (this.editor.isActive("listItem")) {
          const canSink = (this.editor.can() as any).sinkListItem?.("listItem") ?? false
          if (canSink) {
            return (this.editor.commands as any).sinkListItem("listItem")
          }
          return true
        }

        return this.editor.commands.insertContent("    ")
      },
      "Shift-Tab": () => {
        if (!this.editor.isActive("listItem")) {
          return false
        }

        const canLift = (this.editor.can() as any).liftListItem?.("listItem") ?? false
        if (canLift) {
          return (this.editor.commands as any).liftListItem("listItem")
        }
        return true
      },
      Backspace: () => {
        if (!this.editor.isActive("listItem")) return false

        const { state } = this.editor
        const { selection } = state
        if (!selection.empty) return false

        const atStartOfItem = selection.$from.parentOffset === 0
        if (!atStartOfItem) return false

        const currentText = selection.$from.parent.textContent.trim()
        if (currentText.length > 0) return false

        try {
          let listItemDepth = -1
          for (let depth = selection.$from.depth; depth > 0; depth -= 1) {
            if (selection.$from.node(depth).type.name === "listItem") {
              listItemDepth = depth
              break
            }
          }

          if (listItemDepth > 0) {
            const listDepth = listItemDepth - 1
            const hasPreviousSiblingItem = selection.$from.index(listDepth) > 0
            if (hasPreviousSiblingItem) {
              // Defer to ProseMirror's native backspace join behavior for non-first list items.
              return false
            }
          }

          const canLift = (this.editor.can() as any).liftListItem?.("listItem") ?? false
          if (canLift) {
            return (this.editor.commands as any).liftListItem("listItem")
          }
          return this.editor.chain().focus().clearNodes().run()
        } catch (error) {
          console.error("List backspace recovery failed:", error)
          return false
        }
      },
    }
  },
})

// Export list extensions
export const ListExtensions = [BulletList, OrderedList, ListItem]

// Add the PageBreak extension definition after the existing extensions
export const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  parseHTML() {
    return [{ tag: "hr.page-break" }]
  },
  renderHTML({ HTMLAttributes }) {
    return ["hr", mergeAttributes(HTMLAttributes, { class: "page-break" })]
  },
  addCommands() {
    return {
      setPageBreak:
        () =>
        ({ commands }: { commands: any }) => {
          return commands.insertContent({ type: this.name })
        },
    } as any
  },
})

export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-comment-id"),
        renderHTML: (attributes) => {
          if (!attributes.commentId) return {}
          return { "data-comment-id": attributes.commentId }
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: "span[data-comment-id]" }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "inline-comment-mark",
      }),
      0,
    ]
  },

  addCommands() {
    return {
      setComment:
        (attributes: { commentId: string }) =>
        ({ commands }: { commands: any }) => {
          return commands.setMark(this.name, attributes)
        },
      unsetComment:
        () =>
        ({ commands }: { commands: any }) => {
          return commands.unsetMark(this.name)
        },
    } as any
  },
})

export const EntityMentionMark = Mark.create({
  name: "entityMention",
  inclusive: false,
  excludes: "",

  addAttributes() {
    return {
      entityId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-entity-id"),
        renderHTML: (attributes) => {
          if (!attributes.entityId) return {}
          return { "data-entity-id": attributes.entityId }
        },
      },
      entityType: {
        default: "character",
        parseHTML: (element) => element.getAttribute("data-entity-type") || "character",
        renderHTML: (attributes) => {
          if (!attributes.entityType) return {}
          return { "data-entity-type": attributes.entityType }
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: "span[data-entity-id]" }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "entity-mention",
      }),
      0,
    ]
  },

  addCommands() {
    return {
      setEntityMention:
        (attributes: { entityId: string; entityType: string }) =>
        ({ commands }: { commands: any }) => {
          return commands.setMark(this.name, attributes)
        },
      unsetEntityMention:
        () =>
        ({ commands }: { commands: any }) => {
          return commands.unsetMark(this.name)
        },
    } as any
  },
})

export const BookmarkMark = Mark.create({
  name: "bookmark",
  inclusive: false,

  addAttributes() {
    return {
      bookmarkId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-bookmark-id"),
        renderHTML: (attributes) => {
          if (!attributes.bookmarkId) return {}
          return { "data-bookmark-id": attributes.bookmarkId }
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: "span[data-bookmark-id]" }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "inline-bookmark-mark",
      }),
      0,
    ]
  },

  addCommands() {
    return {
      setBookmark:
        (attributes: { bookmarkId: string }) =>
        ({ commands }: { commands: any }) => {
          return commands.setMark(this.name, attributes)
        },
      unsetBookmark:
        () =>
        ({ commands }: { commands: any }) => {
          return commands.unsetMark(this.name)
        },
    } as any
  },
})

// Suggested changes (lib/suggestions.ts): words a co-writer or editor suggested adding or taking out,
// waiting for the owner to accept or reject them. Each carries who suggested it, their ink, when, and
// an id shared by the parts of one suggestion (a replaced word is a deletion and an insertion).
const suggestionAttributes = () => ({
  id: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-suggestion-id"),
    renderHTML: (attributes: Record<string, unknown>) => (attributes.id ? { "data-suggestion-id": attributes.id } : {}),
  },
  authorId: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-author-id"),
    renderHTML: (attributes: Record<string, unknown>) => (attributes.authorId ? { "data-author-id": attributes.authorId } : {}),
  },
  authorName: {
    default: "",
    parseHTML: (element: HTMLElement) => element.getAttribute("data-author-name") ?? "",
    renderHTML: (attributes: Record<string, unknown>) => (attributes.authorName ? { "data-author-name": attributes.authorName } : {}),
  },
  color: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-author-color"),
    renderHTML: (attributes: Record<string, unknown>) =>
      typeof attributes.color === "string" && /^#[0-9a-f]{6}$/i.test(attributes.color)
        ? { "data-author-color": attributes.color, style: `--suggestion-ink: ${attributes.color}` }
        : {},
  },
  at: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-suggested-at"),
    renderHTML: (attributes: Record<string, unknown>) => (attributes.at ? { "data-suggested-at": attributes.at } : {}),
  },
})

export const SuggestionInsertMark = Mark.create({
  name: "suggestionInsert",
  inclusive: false,
  addAttributes: suggestionAttributes,
  parseHTML() {
    return [{ tag: 'span[data-suggestion="insert"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-suggestion": "insert", class: "suggestion-insert" }), 0]
  },
})

export const SuggestionDeleteMark = Mark.create({
  name: "suggestionDelete",
  inclusive: false,
  addAttributes: suggestionAttributes,
  parseHTML() {
    return [{ tag: 'span[data-suggestion="delete"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-suggestion": "delete", class: "suggestion-delete" }), 0]
  },
})

export const LinguisticFocus = Extension.create<Record<string, never>, Storage["linguisticFocus"]>({
  name: "linguisticFocus",

  addStorage() {
    return {
      category: null as LinguisticFocusCategory | null,
    }
  },

  addProseMirrorPlugins() {
    const extension = this
    return [
      new Plugin({
        key: new PluginKey("linguisticFocus"),
        props: {
          decorations(state) {
            const category = extension.storage.category as LinguisticFocusCategory | null
            if (!category) return DecorationSet.empty

            const decorations: Decoration[] = []
            state.doc.descendants((node, pos) => {
              if (!node.isText || !node.text) return
              const tokens = tagTokens(node.text)
              for (const token of tokens) {
                const from = pos + token.from
                const to = pos + token.to
                decorations.push(
                  Decoration.inline(from, to, {
                    class: token.pos === category ? "linguistic-hit" : "linguistic-dim",
                    "data-linguistic-pos": token.pos,
                  }),
                )
              }
            })
            return DecorationSet.create(state.doc, decorations)
          },
        },
      }),
    ]
  },
})

// Make sure to export the PageBreak extension at the end of the file
// Modify the existing exports or add this line if needed


// Marks the paragraph, and in sentence mode the sentence, holding the cursor, so CSS can dim the rest.
// The editor sets storage.mode and dispatches a transaction with "spotlight" meta when the setting changes.
export const Spotlight = Extension.create<Record<string, never>, Storage["spotlight"]>({
  name: "spotlight",

  addStorage() {
    return {
      mode: "off" as SpotlightMode,
    }
  },

  addProseMirrorPlugins() {
    const extension = this
    const leafText = String.fromCharCode(0xfffc)
    return [
      new Plugin({
        key: new PluginKey("spotlight"),
        props: {
          decorations(state) {
            const mode = extension.storage.mode as SpotlightMode
            const { $from } = state.selection
            if (mode === "off" || $from.depth < 1 || !$from.parent.isTextblock) return DecorationSet.empty
            const blockStart = $from.before()
            const decorations = [Decoration.node(blockStart, $from.after(), { class: "spotlight-block" })]
            if (mode === "sentence") {
              // One character per leaf node keeps text offsets aligned with document positions.
              const text = state.doc.textBetween($from.start(), $from.end(), undefined, leafText)
              const [from, to] = findSentenceRange(text, $from.parentOffset)
              if (to > from) decorations.push(Decoration.inline($from.start() + from, $from.start() + to, { class: "spotlight-sentence" }))
            }
            return DecorationSet.create(state.doc, decorations)
          },
        },
      }),
    ]
  },
})

// Marks the find bar's matches. Typing stays in the find box, where the editor's own selection doesn't
// show, so the matches need marks of their own. The editor sends { matches, active } as meta, or null to clear.
export const findHighlightsKey = new PluginKey<DecorationSet>("findHighlights")

export type FindHighlightsMeta = { matches: { from: number; to: number }[]; active: number } | null

export const FindHighlights = Extension.create({
  name: "findHighlights",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: findHighlightsKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const meta = tr.getMeta(findHighlightsKey) as FindHighlightsMeta | undefined
            if (meta === undefined) return set.map(tr.mapping, tr.doc)
            if (!meta) return DecorationSet.empty
            const size = tr.doc.content.size
            return DecorationSet.create(
              tr.doc,
              meta.matches.flatMap((match, index) =>
                match.to > size
                  ? []
                  : [Decoration.inline(match.from, match.to, { class: index === meta.active ? "find-match find-match-active" : "find-match" })],
              ),
            )
          },
        },
        props: {
          decorations(state) {
            return findHighlightsKey.getState(state)
          },
        },
      }),
    ]
  },
})

// Everything a page can hold, in the order the editor has always loaded it. The editor adds its
// interface (the placeholder, and collaboration in a writing room) on top. Writing rooms build the
// same schema to read and write pages without an editor (lib/collab/schema.ts), so a page means the
// same thing either way. Undo history is off in a room, where Yjs keeps each writer's own history.
export const createManuscriptExtensions = ({ history }: { history: boolean }): AnyExtension[] => [
  Document,
  Paragraph,
  Text,
  Bold,
  Italic,
  Underline,
  ...(history ? [UndoRedo] : []),
  Heading.configure({
    levels: [1, 2, 3],
  }),
  TextAlign.configure({
    types: ["heading", "paragraph"],
  }),
  TextStyle,
  FontSize,
  WordCount,
  TabIndent,
  PageBreak,
  CommentMark,
  BookmarkMark,
  EntityMentionMark,
  SuggestionInsertMark,
  SuggestionDeleteMark,
  LinguisticFocus,
  Spotlight,
  ...ListExtensions,
]
