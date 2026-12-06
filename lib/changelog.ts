// CHANGELOG.md, read for the circle's own members: the section for the version they run, cut down to a few plain
// lines each (Settings → About, under "What's new in this version"). The file is written for people reading the
// project's history, so its bullets are long; here each is cut to its first sentence, and the group titles are the
// file's own (Added, Changed, Fixed).
//
// Pure functions over the file's text, so the tests and the browser can reach them. No "server-only".

export interface ChangelogGroup {
  title: string
  items: string[]
}

export interface ChangelogSection {
  // "0.5.0" or "Unreleased".
  version: string
  date: string | null
  groups: ChangelogGroup[]
}

/** Every `## [version] - date` section, newest first as the file has them, with the bullets under each `###` heading. */
export function parseChangelog(markdown: string): ChangelogSection[] {
  const sections: ChangelogSection[] = []
  let section: ChangelogSection | null = null
  let group: ChangelogGroup | null = null
  let item: string[] | null = null
  const closeItem = () => {
    if (group && item) group.items.push(item.join(" ").trim())
    item = null
  }
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+\[?([^\]\s]+)\]?(?:\s+-\s+(\d{4}-\d{2}-\d{2}))?/.exec(line)
    if (heading && !line.startsWith("###")) {
      closeItem()
      section = { version: heading[1], date: heading[2] ?? null, groups: [] }
      group = null
      sections.push(section)
      continue
    }
    const title = /^###\s+(.+?)\s*$/.exec(line)
    if (title && section) {
      closeItem()
      // A section can have "### Changed" more than once; it is one group here.
      group = section.groups.find((existing) => existing.title === title[1]) ?? { title: title[1], items: [] }
      if (!section.groups.includes(group)) section.groups.push(group)
      continue
    }
    if (!group) continue
    const bullet = /^[-*]\s+(.*)$/.exec(line)
    if (bullet) {
      closeItem()
      item = [bullet[1]]
    } else if (item && /^\s{2,}\S/.test(line)) {
      item.push(line.trim())
    } else if (!line.trim()) {
      closeItem()
    }
  }
  closeItem()
  return sections.filter((entry) => entry.groups.some((one) => one.items.length > 0))
}

/** The section for a version, or null. "v0.5.0" and "0.5.0" are the same. */
export function sectionFor(sections: ChangelogSection[], version: string | null | undefined): ChangelogSection | null {
  const wanted = (version ?? "").trim().replace(/^v/i, "")
  return wanted ? (sections.find((entry) => entry.version.replace(/^v/i, "") === wanted) ?? null) : null
}

// Markdown out of a sentence: the words are what matter here.
const plain = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()

/** The first sentence of a bullet, at most `max` characters. */
export function firstSentence(text: string, max = 220): string {
  const clean = plain(text)
  const end = /[.!?](\s|$)/.exec(clean)
  const sentence = end && end.index + 1 >= 20 ? clean.slice(0, end.index + 1) : clean
  if (sentence.length <= max) return sentence
  const cut = sentence.slice(0, max - 1)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).replace(/[,;:\s]+$/, "")}…`
}

export interface ShortSection {
  version: string
  date: string | null
  groups: ChangelogGroup[]
  // Bullets left out to keep it short.
  omitted: number
}

/** The section cut down: each bullet to its first sentence, and at most `limit` bullets in all, taken one from each group in turn so every group is heard. */
export function shortened(section: ChangelogSection, limit = 8): ShortSection {
  const taken = section.groups.map(() => 0)
  let left = limit
  for (let round = 0; left > 0; round += 1) {
    let any = false
    section.groups.forEach((group, index) => {
      if (left > 0 && group.items.length > round) {
        taken[index] += 1
        left -= 1
        any = true
      }
    })
    if (!any) break
  }
  const groups = section.groups
    .map((group, index) => ({ title: group.title, items: group.items.slice(0, taken[index]).map((entry) => firstSentence(entry)) }))
    .filter((group) => group.items.length > 0)
  const total = section.groups.reduce((sum, group) => sum + group.items.length, 0)
  return { version: section.version, date: section.date, groups, omitted: total - taken.reduce((sum, count) => sum + count, 0) }
}
