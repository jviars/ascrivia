"use client"

// A project's cover: the picture its writer chose, or the typeset title on the project's color.

import { useRef, useState, type ComponentProps } from "react"
import { ImagePlus, Type } from "lucide-react"
import { uploadImage } from "@/components/community/image-upload"
import { BookCover, coverColorFor } from "@/components/lamplight"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useMediaUrl } from "@/hooks/use-media-url"
import { getProjectStore } from "@/lib/cloud/client"
import { notifyFailure } from "@/lib/notify"

type ProjectCoverProps = Omit<ComponentProps<typeof BookCover>, "color" | "imageUrl"> & {
  projectId: string
  coverMediaId: string | null | undefined
}

export function ProjectCover({ projectId, coverMediaId, ...cover }: ProjectCoverProps) {
  const url = useMediaUrl(coverMediaId)
  return <BookCover {...cover} color={coverColorFor(projectId)} imageUrl={url} />
}

interface ProjectCoverDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: { id: string; name: string; coverMediaId: string | null }
  onChanged?: (coverMediaId: string | null) => void
}

export function ProjectCoverDialog({ open, onOpenChange, project, onChanged }: ProjectCoverDialogProps) {
  // The cover chosen here, until the project passed in catches up with it.
  const [chosen, setChosen] = useState<{ projectId: string; mediaId: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const coverMediaId = chosen?.projectId === project.id ? chosen.mediaId : project.coverMediaId

  const apply = async (next: () => Promise<string | null>) => {
    setBusy(true)
    try {
      const mediaId = await next()
      await getProjectStore().setCover(project.id, mediaId)
      setChosen({ projectId: project.id, mediaId })
      onChanged?.(mediaId)
    } catch (error) {
      notifyFailure(error, "Could not change the cover.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>Book cover</DialogTitle>
          <DialogDescription>
            Show a picture on your shelf instead of the title. Only you see it. The first time you publish, the book starts out with it as its cover.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
          <ProjectCover size="md" projectId={project.id} coverMediaId={coverMediaId} title={project.name} kicker="Project" />
          <div className="flex w-full flex-col gap-2 sm:pt-1">
            <Button type="button" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}>
              <ImagePlus />
              {busy ? "Working…" : coverMediaId ? "Choose another picture" : "Choose a picture"}
            </Button>
            {coverMediaId ? (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void apply(async () => null)}>
                <Type />
                Show the title instead
              </Button>
            ) : null}
            <p className="text-[13px] text-muted-foreground">JPEG, PNG or WebP. A tall picture fits best, about 2 by 3, like a paperback.</p>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ""
                if (file) void apply(() => uploadImage(file, "cover"))
              }}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
