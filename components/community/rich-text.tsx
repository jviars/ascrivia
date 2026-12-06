"use client"

// Shows formatted posts (lib/community/rich-text.ts) as React elements, and the box writers format
// them in: a few buttons for the markers, a preview, and @mention suggestions. Nothing a writer
// types becomes HTML.

import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import Link from "next/link"
import { Bold, EyeOff, Italic, Link2, List, Quote, Strikethrough } from "lucide-react"
import { UserAvatar } from "@/components/community/user-avatar"
import { Textarea } from "@/components/ui/textarea"
import { getCommunity } from "@/lib/cloud/client"
import type { UserCard } from "@/lib/community/api"
import { parseRichText, type Block, type Inline } from "@/lib/community/rich-text"
import { cn } from "@/lib/utils"

/* ---------- showing ---------------------------------------------------- */

function Spoiler({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false)
  if (shown) return <span className="rich-spoiler" data-shown="">{children}</span>
  return (
    <button type="button" className="rich-spoiler" aria-label="Spoiler. Show it." title="Spoiler: tap to show" onClick={() => setShown(true)}>
      <span aria-hidden="true">{children}</span>
    </button>
  )
}

function InlineNodes({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((node, index) => {
        switch (node.type) {
          case "text":
            return <Fragment key={index}>{node.value}</Fragment>
          case "br":
            return <br key={index} />
          case "strong":
            return (
              <strong key={index} className="font-semibold">
                <InlineNodes nodes={node.children} />
              </strong>
            )
          case "em":
            return (
              <em key={index}>
                <InlineNodes nodes={node.children} />
              </em>
            )
          case "strike":
            return (
              <s key={index}>
                <InlineNodes nodes={node.children} />
              </s>
            )
          case "spoiler":
            return (
              <Spoiler key={index}>
                <InlineNodes nodes={node.children} />
              </Spoiler>
            )
          case "mention":
            return (
              <Link key={index} href={`/u/${node.handle}`} className="font-semibold text-primary hover:underline">
                @{node.handle}
              </Link>
            )
          case "link":
            return (
              <a key={index} href={node.href} target="_blank" rel="nofollow ugc noopener noreferrer" className="font-medium underline decoration-from-font underline-offset-2 hover:text-primary">
                <InlineNodes nodes={node.children} />
              </a>
            )
          default:
            return null
        }
      })}
    </>
  )
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.type) {
          case "paragraph":
            return (
              <p key={index}>
                <InlineNodes nodes={block.children} />
              </p>
            )
          case "quote":
            return (
              <blockquote key={index} className="space-y-2 border-l-[3px] border-border pl-3.5 text-foreground/75">
                <Blocks blocks={block.children} />
              </blockquote>
            )
          case "list": {
            const Tag = block.ordered ? "ol" : "ul"
            return (
              <Tag key={index} className={cn("space-y-1 pl-6", block.ordered ? "list-decimal" : "list-disc")}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    <InlineNodes nodes={item} />
                  </li>
                ))}
              </Tag>
            )
          }
          case "break":
            return (
              <div key={index} role="separator" className="py-1 text-center text-sm tracking-[0.7em] text-muted-foreground">
                * * *
              </div>
            )
          default:
            return null
        }
      })}
    </>
  )
}

export function RichText({ text, className }: { text: string; className?: string }) {
  if (!text) return null
  return (
    <div className={cn("space-y-2.5 break-words", className)}>
      <Blocks blocks={parseRichText(text)} />
    </div>
  )
}

/* ---------- writing ---------------------------------------------------- */

const MENTION_BEFORE_CARET = /(^|[^\p{L}\p{N}_])@([a-z0-9_]{1,20})$/iu

type Change = { value: string; start: number; end: number }

// Puts markers around the selection, or around a placeholder that's left selected.
const wrap = (value: string, start: number, end: number, before: string, after: string, placeholder: string): Change => {
  const selected = value.slice(start, end) || placeholder
  const next = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`
  return { value: next, start: start + before.length, end: start + before.length + selected.length }
}

// Starts every line the selection touches with a prefix, or takes it off if they all have it.
const prefixLines = (value: string, start: number, end: number, prefix: string): Change => {
  const lineStart = value.lastIndexOf("\n", start - 1) + 1
  const nextBreak = value.indexOf("\n", end)
  const lineEnd = nextBreak === -1 ? value.length : nextBreak
  const lines = value.slice(lineStart, lineEnd).split("\n")
  const all = lines.every((line) => line.startsWith(prefix))
  const changed = lines.map((line) => (all ? line.slice(prefix.length) : `${prefix}${line}`)).join("\n")
  const next = `${value.slice(0, lineStart)}${changed}${value.slice(lineEnd)}`
  return { value: next, start: lineStart, end: lineStart + changed.length }
}

const TOOLS: { label: string; icon: typeof Bold; keys?: string; apply: (value: string, start: number, end: number) => Change }[] = [
  { label: "Bold", icon: Bold, keys: "B", apply: (value, start, end) => wrap(value, start, end, "**", "**", "bold words") },
  { label: "Italic", icon: Italic, keys: "I", apply: (value, start, end) => wrap(value, start, end, "*", "*", "italic words") },
  { label: "Strikethrough", icon: Strikethrough, apply: (value, start, end) => wrap(value, start, end, "~~", "~~", "struck words") },
  { label: "Quote", icon: Quote, apply: (value, start, end) => prefixLines(value, start, end, "> ") },
  { label: "Spoiler", icon: EyeOff, apply: (value, start, end) => wrap(value, start, end, ">!", "!<", "the reveal") },
  { label: "List", icon: List, apply: (value, start, end) => prefixLines(value, start, end, "- ") },
  {
    label: "Link",
    icon: Link2,
    apply: (value, start, end) => {
      const selected = value.slice(start, end)
      if (/^https?:\/\/\S+$/i.test(selected)) return wrap(value, start, end, "[words](", ")", "")
      const change = wrap(value, start, end, "[", "](https://)", "link words")
      return { ...change, start: change.end + 2, end: change.end + 10 }
    },
  },
]

export interface RichTextEditorProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  maxLength: number
  rows?: number
  autoFocus?: boolean
  onSubmit?: () => void
  onCancel?: () => void
  label?: string
  id?: string
  // A quieter frame, for replies inside a thread.
  compact?: boolean
  className?: string
  textareaClassName?: string
}

export function RichTextEditor({
  value,
  onChange,
  placeholder,
  maxLength,
  rows = 6,
  autoFocus = false,
  onSubmit,
  onCancel,
  label,
  id,
  compact = false,
  className,
  textareaClassName,
}: RichTextEditorProps) {
  const fallbackId = useId()
  const textareaId = id ?? fallbackId
  const listId = `${textareaId}-mentions`
  const ref = useRef<HTMLTextAreaElement>(null)
  const [mode, setMode] = useState<"write" | "preview">("write")
  const [mention, setMention] = useState<{ prefix: string; at: number } | null>(null)
  const [suggestions, setSuggestions] = useState<UserCard[]>([])
  const [active, setActive] = useState(0)

  const apply = (change: Change) => {
    onChange(change.value.slice(0, maxLength))
    requestAnimationFrame(() => {
      const element = ref.current
      if (!element) return
      element.focus()
      element.setSelectionRange(Math.min(change.start, maxLength), Math.min(change.end, maxLength))
    })
  }

  const runTool = (tool: (typeof TOOLS)[number]) => {
    const element = ref.current
    if (!element) return
    setMode("write")
    apply(tool.apply(value, element.selectionStart, element.selectionEnd))
  }

  // Looks for "@letters" right before the caret, and asks who they might be.
  const findMention = () => {
    const element = ref.current
    if (!element || element.selectionStart !== element.selectionEnd) return setMention(null)
    const match = value.slice(0, element.selectionStart).match(MENTION_BEFORE_CARET)
    if (!match) return setMention(null)
    setMention({ prefix: match[2].toLowerCase(), at: element.selectionStart - match[2].length - 1 })
  }

  useEffect(() => {
    if (!mention) {
      setSuggestions([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      getCommunity()
        .suggestMentions(mention.prefix)
        .then((found) => {
          if (cancelled) return
          setSuggestions(found)
          setActive(0)
        })
        .catch(() => !cancelled && setSuggestions([]))
    }, 140)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [mention])

  const choose = (card: UserCard) => {
    if (!mention) return
    const end = mention.at + 1 + mention.prefix.length
    const insert = `@${card.handle} `
    const next = `${value.slice(0, mention.at)}${insert}${value.slice(end)}`
    setMention(null)
    apply({ value: next, start: mention.at + insert.length, end: mention.at + insert.length })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length > 0 && mention) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        setActive((index) => (index + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length)
        return
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault()
        choose(suggestions[active])
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        setMention(null)
        return
      }
    }
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === "enter" && onSubmit) {
        event.preventDefault()
        onSubmit()
        return
      }
      const tool = TOOLS.find((entry) => entry.keys?.toLowerCase() === key)
      if (tool) {
        event.preventDefault()
        runTool(tool)
        return
      }
    }
    if (event.key === "Escape" && onCancel) onCancel()
  }

  const showing = mention && suggestions.length > 0

  return (
    <div className={cn("relative rounded-2xl bg-card shadow-[0_0_0_1px_hsl(var(--input))] focus-within:shadow-[0_0_0_2px_hsl(var(--ring))]", className)}>
      <div className={cn("flex flex-wrap items-center gap-0.5 border-b border-border/70 px-1.5", compact ? "py-0.5" : "py-1")}>
        <div className="flex rounded-full bg-secondary/70 p-0.5 text-xs font-semibold" role="tablist" aria-label="Write or preview">
          {(["write", "preview"] as const).map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              aria-selected={mode === entry}
              onClick={() => setMode(entry)}
              className={cn("rounded-full px-2.5 py-1 capitalize", mode === entry ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {entry}
            </button>
          ))}
        </div>
        <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
        {TOOLS.map((tool) => (
          <button
            key={tool.label}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runTool(tool)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label={tool.label}
            title={tool.keys ? `${tool.label} (⌘${tool.keys})` : tool.label}
          >
            <tool.icon className="h-3.5 w-3.5" />
          </button>
        ))}
      </div>
      {label ? (
        <label htmlFor={textareaId} className="sr-only">
          {label}
        </label>
      ) : null}
      {mode === "write" ? (
        <Textarea
          ref={ref}
          id={textareaId}
          value={value}
          maxLength={maxLength}
          rows={rows}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label={label ? undefined : placeholder}
          role="combobox"
          aria-expanded={Boolean(showing)}
          aria-controls={showing ? listId : undefined}
          aria-autocomplete="list"
          className={cn("resize-y border-0 bg-transparent text-[15px] leading-relaxed shadow-none focus-visible:ring-0 focus-visible:ring-offset-0", textareaClassName)}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          onKeyUp={findMention}
          onClick={findMention}
          onBlur={() => window.setTimeout(() => setMention(null), 120)}
        />
      ) : (
        <div className="min-h-[96px] px-3 py-2.5 text-[15px] leading-relaxed">
          {value.trim() ? <RichText text={value} /> : <p className="text-muted-foreground">Nothing to preview yet.</p>}
        </div>
      )}
      {showing ? (
        <ul id={listId} role="listbox" aria-label="Writers to mention" className="absolute left-2 top-full z-30 mt-1 w-64 overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-lg">
          {suggestions.map((card, index) => (
            <li key={card.id} role="option" aria-selected={index === active}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(card)}
                className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm", index === active ? "bg-secondary" : "hover:bg-secondary/60")}
              >
                <UserAvatar user={card} size="xs" />
                <span className="min-w-0 flex-1 truncate font-medium">{card.displayName}</span>
                <span className="truncate text-xs text-muted-foreground">@{card.handle}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

// One line under a writing box, for people who want to know what the markers are.
export function FormattingHint({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      **bold**, *italic*, &gt; quote, &gt;!spoiler!&lt;, - list, *** for a scene break, @handle to mention.
    </p>
  )
}
