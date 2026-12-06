"use client"

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

interface PromptDialogProps {
  open: boolean
  title: string
  description?: string
  label: string
  value: string
  placeholder?: string
  confirmLabel?: string
  multiline?: boolean
  onValueChange: (value: string) => void
  onConfirm: () => void
  onCancel: () => void
}

export function PromptDialog({
  open,
  title,
  description,
  label,
  value,
  placeholder,
  confirmLabel = "Save",
  multiline = false,
  onValueChange,
  onConfirm,
  onCancel,
}: PromptDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel() }}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            onConfirm()
          }}
        >
          <label className="block space-y-2 text-sm">
            <span className="font-medium">{label}</span>
            {multiline ? (
              <Textarea
                value={value}
                placeholder={placeholder}
                onChange={(event) => onValueChange(event.target.value)}
                autoFocus
              />
            ) : (
              <Input
                value={value}
                placeholder={placeholder}
                onChange={(event) => onValueChange(event.target.value)}
                autoFocus
              />
            )}
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit">{confirmLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
