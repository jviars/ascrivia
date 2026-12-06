// Reads the RTF that Scrivener keeps each document in, and turns it into the editor's HTML:
// paragraphs, alignment, bold, italic, underline and strikethrough, and every character RTF can
// spell out. Fonts, colors, pictures, footnotes and comments are left behind.

export type RtfAlign = "left" | "center" | "right" | "justify"

export interface RtfRun {
  text: string
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
}

export interface RtfParagraph {
  align: RtfAlign
  runs: RtfRun[]
}

interface CharState {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  // Inside a group whose text isn't part of the document (a font table, a picture, a footnote).
  skip: boolean
  // How many fallback characters follow each \u character.
  uc: number
}

// Groups that hold settings or things other than the text.
const SKIPPED_DESTINATIONS = new Set([
  "fonttbl",
  "colortbl",
  "expandedcolortbl",
  "stylesheet",
  "info",
  "pict",
  "nonshppict",
  "shppict",
  "object",
  "header",
  "headerl",
  "headerr",
  "headerf",
  "footer",
  "footerl",
  "footerr",
  "footerf",
  "listtable",
  "listoverridetable",
  "listtext",
  "rsidtbl",
  "generator",
  "xmlnstbl",
  "themedata",
  "colorschememapping",
  "latentstyles",
  "datastore",
  "fldinst",
  "footnote",
  "annotation",
  "atnid",
  "atnauthor",
  "bkmkstart",
  "bkmkend",
  "txfieldtext",
  "revtbl",
  "filetbl",
  "pgdsctbl",
  "mmathPr",
  "NeXTGraphic",
  "author",
  "operator",
  "title",
  "company",
  "doccomm",
])

const SYMBOLS: Record<string, string> = {
  emdash: "—",
  endash: "–",
  lquote: "‘",
  rquote: "’",
  ldblquote: "“",
  rdblquote: "”",
  bullet: "•",
  emspace: " ",
  enspace: " ",
  qmspace: " ",
}

// Windows-1252 differs from Latin-1 only between 0x80 and 0x9F.
const CP1252: Record<number, string> = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…", 0x86: "†", 0x87: "‡", 0x88: "ˆ", 0x89: "‰", 0x8a: "Š", 0x8b: "‹",
  0x8c: "Œ", 0x8e: "Ž", 0x91: "‘", 0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—", 0x98: "˜", 0x99: "™",
  0x9a: "š", 0x9b: "›", 0x9c: "œ", 0x9e: "ž", 0x9f: "Ÿ",
}

const fromCodePage = (byte: number) => CP1252[byte] ?? String.fromCharCode(byte)

export function parseRtf(rtf: string): RtfParagraph[] {
  const paragraphs: RtfParagraph[] = []
  const stack: CharState[] = []
  let state: CharState = { bold: false, italic: false, underline: false, strike: false, skip: false, uc: 1 }
  let paragraph: RtfParagraph = { align: "left", runs: [] }
  // Fallback characters still to skip after a \u character.
  let fallback = 0
  // True right after "{", so a destination keyword there can mark the whole group.
  let groupStart = false

  const emit = (text: string) => {
    if (state.skip || !text) return
    const last = paragraph.runs[paragraph.runs.length - 1]
    if (last && last.bold === state.bold && last.italic === state.italic && last.underline === state.underline && last.strike === state.strike) {
      last.text += text
    } else {
      paragraph.runs.push({ text, bold: state.bold, italic: state.italic, underline: state.underline, strike: state.strike })
    }
  }

  const endParagraph = () => {
    if (state.skip) return
    paragraphs.push(paragraph)
    paragraph = { align: paragraph.align, runs: [] }
  }

  let index = 0
  const length = rtf.length
  while (index < length) {
    const char = rtf[index]

    if (char === "{") {
      stack.push({ ...state })
      groupStart = true
      index += 1
      continue
    }
    if (char === "}") {
      state = stack.pop() ?? state
      groupStart = false
      fallback = 0
      index += 1
      continue
    }
    if (char === "\r" || char === "\n") {
      index += 1
      continue
    }
    if (char !== "\\") {
      groupStart = false
      if (fallback > 0) fallback -= 1
      else emit(char)
      index += 1
      continue
    }

    // A control symbol or control word.
    const next = rtf[index + 1]
    if (next === undefined) break
    if (next === "'") {
      const byte = Number.parseInt(rtf.slice(index + 2, index + 4), 16)
      index += 4
      groupStart = false
      if (fallback > 0) fallback -= 1
      else if (Number.isFinite(byte)) emit(fromCodePage(byte))
      continue
    }
    if (next === "\\" || next === "{" || next === "}") {
      groupStart = false
      if (fallback > 0) fallback -= 1
      else emit(next)
      index += 2
      continue
    }
    if (next === "*") {
      // An optional destination: anything we don't read gets skipped whole.
      state.skip = true
      index += 2
      continue
    }
    if (next === "~") {
      emit(" ")
      index += 2
      continue
    }
    if (next === "_") {
      emit("‑")
      index += 2
      continue
    }
    if (next === "-" || next === ":" || next === "|") {
      index += 2
      continue
    }
    if (next === "\n" || next === "\r") {
      endParagraph()
      index += 2
      continue
    }

    const match = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(index + 1, index + 40))
    if (!match) {
      index += 2
      continue
    }
    index += 1 + match[0].length
    const word = match[1]
    const param = match[2] === undefined ? null : Number(match[2])
    const atGroupStart = groupStart
    groupStart = false

    if (SKIPPED_DESTINATIONS.has(word)) {
      if (atGroupStart || word === "fldinst" || word === "footnote") state.skip = true
      continue
    }
    switch (word) {
      case "par":
      case "sect":
      case "page":
      case "row":
        endParagraph()
        break
      case "line":
        emit("\n")
        break
      case "tab":
      case "cell":
        emit("\t")
        break
      case "pard":
        paragraph.align = "left"
        break
      case "ql":
        paragraph.align = "left"
        break
      case "qc":
        paragraph.align = "center"
        break
      case "qr":
        paragraph.align = "right"
        break
      case "qj":
        paragraph.align = "justify"
        break
      case "plain":
        state.bold = false
        state.italic = false
        state.underline = false
        state.strike = false
        break
      case "b":
        state.bold = param !== 0
        break
      case "i":
        state.italic = param !== 0
        break
      case "ul":
        state.underline = param !== 0
        break
      case "ulnone":
        state.underline = false
        break
      case "strike":
        state.strike = param !== 0
        break
      case "uc":
        state.uc = Math.max(0, param ?? 1)
        break
      case "u": {
        if (param === null) break
        emit(String.fromCharCode(param < 0 ? param + 65536 : param))
        fallback = state.uc
        break
      }
      default:
        if (word in SYMBOLS) emit(SYMBOLS[word])
    }
  }
  if (paragraph.runs.length > 0) paragraphs.push(paragraph)
  return paragraphs
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const runHtml = (run: RtfRun) => {
  let html = escapeHtml(run.text.replace(/\t/g, " ")).replace(/\n/g, "<br>")
  if (run.strike) html = `<s>${html}</s>`
  if (run.underline) html = `<u>${html}</u>`
  if (run.italic) html = `<em>${html}</em>`
  if (run.bold) html = `<strong>${html}</strong>`
  return html
}

const paragraphText = (paragraph: RtfParagraph) => paragraph.runs.map((run) => run.text).join("")

// Empty paragraphs are left out: Scrivener spaces scenes with indents and blank lines the
// editor doesn't need.
export function rtfToHtml(rtf: string): string {
  return parseRtf(rtf)
    .filter((paragraph) => paragraphText(paragraph).trim().length > 0)
    .map((paragraph) => {
      const style = paragraph.align === "left" ? "" : ` style="text-align: ${paragraph.align}"`
      return `<p${style}>${paragraph.runs.map(runHtml).join("")}</p>`
    })
    .join("")
}

export function rtfToPlainText(rtf: string): string {
  return parseRtf(rtf)
    .map((paragraph) => paragraphText(paragraph).replace(/\t/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}
