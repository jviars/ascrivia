"use client"

import { splitLinks } from "@/lib/community/text"
import { cn } from "@/lib/utils"

// Shows what someone wrote as plain text with clickable web links. Nothing becomes HTML.
export function UserText({ text, className }: { text: string; className?: string }) {
  const paragraphs = text.split(/\n{2,}/)
  return (
    <div className={cn("space-y-2 break-words", className)}>
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="whitespace-pre-line">
          {splitLinks(paragraph).map((segment, segmentIndex) =>
            segment.kind === "link" ? (
              <a
                key={segmentIndex}
                href={segment.href}
                target="_blank"
                rel="nofollow ugc noopener noreferrer"
                className="font-medium underline decoration-from-font underline-offset-2 hover:text-primary"
              >
                {segment.label}
              </a>
            ) : (
              <span key={segmentIndex}>{segment.value}</span>
            ),
          )}
        </p>
      ))}
    </div>
  )
}
