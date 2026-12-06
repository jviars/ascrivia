// A small XML reader for well-formed files like a Scrivener binder: elements, attributes and text.
// It runs the same in the browser and in Node, which DOMParser doesn't.

export interface XmlElement {
  name: string
  attributes: Record<string, string>
  children: XmlElement[]
  text: string
}

const decode = (value: string) =>
  value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (entity, code: string) => {
    const lower = code.toLowerCase()
    if (lower === "lt") return "<"
    if (lower === "gt") return ">"
    if (lower === "amp") return "&"
    if (lower === "quot") return '"'
    if (lower === "apos") return "'"
    const point = lower.startsWith("#x") ? Number.parseInt(lower.slice(2), 16) : Number.parseInt(lower.slice(1), 10)
    return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity
  })

const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

export function parseXml(xml: string): XmlElement {
  const root: XmlElement = { name: "#document", attributes: {}, children: [], text: "" }
  const stack: XmlElement[] = [root]
  let index = 0
  while (index < xml.length) {
    const open = xml.indexOf("<", index)
    const current = stack[stack.length - 1]
    if (open < 0) {
      current.text += decode(xml.slice(index))
      break
    }
    if (open > index) current.text += decode(xml.slice(index, open))
    if (xml.startsWith("<!--", open)) {
      const end = xml.indexOf("-->", open + 4)
      index = end < 0 ? xml.length : end + 3
      continue
    }
    if (xml.startsWith("<![CDATA[", open)) {
      const end = xml.indexOf("]]>", open + 9)
      current.text += xml.slice(open + 9, end < 0 ? xml.length : end)
      index = end < 0 ? xml.length : end + 3
      continue
    }
    const close = xml.indexOf(">", open + 1)
    if (close < 0) break
    const tag = xml.slice(open + 1, close)
    index = close + 1
    if (tag.startsWith("?") || tag.startsWith("!")) continue
    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim()
      // Close back to the matching element, so one stray tag can't swallow the rest.
      for (let depth = stack.length - 1; depth > 0; depth -= 1) {
        if (stack[depth].name === name) {
          stack.length = depth
          break
        }
      }
      continue
    }
    const selfClosing = tag.endsWith("/")
    const body = selfClosing ? tag.slice(0, -1) : tag
    const name = body.trim().split(/\s/, 1)[0]
    const attributes: Record<string, string> = {}
    for (const match of body.matchAll(ATTRIBUTE)) attributes[match[1]] = decode(match[2] ?? match[3] ?? "")
    const element: XmlElement = { name, attributes, children: [], text: "" }
    current.children.push(element)
    if (!selfClosing) stack.push(element)
  }
  return root
}

export const childElement = (element: XmlElement | null | undefined, name: string) => element?.children.find((child) => child.name === name) ?? null

export const childElements = (element: XmlElement | null | undefined, name: string) => element?.children.filter((child) => child.name === name) ?? []

export const childText = (element: XmlElement | null | undefined, name: string) => childElement(element, name)?.text.trim() ?? ""
