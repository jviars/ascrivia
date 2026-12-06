"use client"

import { cn } from "@/lib/utils"

// A short row of choices as pills, one picked at a time: a section's views, or open and done.
export function Pills<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div className={cn("flex flex-wrap gap-1", className)} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn("min-h-11 rounded-full px-3.5 text-sm sm:min-h-9", value === option.value ? "bg-foreground font-semibold text-background" : "font-medium hover:bg-secondary")}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
