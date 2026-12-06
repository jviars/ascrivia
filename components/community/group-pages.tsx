"use client"

// The circle's own pages: reading one, editing it with its history beside, and starting a new one.
// Anyone in the circle can write and edit them; the owner and co-owners delete them.

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, BookOpen, History, Pencil, Trash2 } from "lucide-react"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { FormattingHint, RichText, RichTextEditor } from "@/components/community/rich-text"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { CIRCLE_HREF, GROUP_PAGE_BODY_MAX, GROUP_PAGE_TITLE_MAX, groupPageHref } from "@/lib/community/groups"
import { formatRelativeTime } from "@/lib/community/text"
import type { GroupPage } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

export function PageEditor({ page, onDone }: { page: GroupPage | null; onDone: (slug: string | null) => void }) {
  const [title, setTitle] = useState(page?.title ?? "")
  const [body, setBody] = useState(page?.body ?? "")
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const written = await getCommunity().saveGroupPage({ slug: page?.slug ?? null, title, body, baseRevision: page?.revision ?? null })
      notifySuccess("Saved.")
      onDone(written.slug)
    } catch (error) {
      notifyFailure(error, "Couldn’t save the page. Your words are still here; try again.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="page-title">Title</Label>
        <Input id="page-title" value={title} maxLength={GROUP_PAGE_TITLE_MAX} placeholder="Start here" onChange={(event) => setTitle(event.target.value)} className="text-base" />
      </div>
      <RichTextEditor value={body} onChange={setBody} maxLength={GROUP_PAGE_BODY_MAX} rows={16} label="Page" onSubmit={() => void save()} />
      <FormattingHint />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onDone(page?.slug ?? null)}>
          Cancel
        </Button>
        <Button disabled={busy || !title.trim()} onClick={() => void save()}>
          {page ? "Save" : "Add the page"}
        </Button>
      </div>
    </div>
  )
}

export function PagesNav({ active }: { active: string | null }) {
  const { data } = useCloudQuery(() => getCommunity().listGroupPages(), [], { collections: ["groupPages"] })
  return (
    <Panel className="space-y-2">
      <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold">
        <BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        Pages
      </h2>
      <ul className="m-0 list-none space-y-0.5 p-0">
        {data?.pages.map((page) => (
          <li key={page.slug}>
            <Link
              href={groupPageHref(page.slug)}
              aria-current={active === page.slug ? "page" : undefined}
              className={cn("-mx-2 flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm font-medium", active === page.slug ? "bg-secondary" : "hover:bg-secondary/60")}
            >
              {page.title}
            </Link>
          </li>
        ))}
      </ul>
      <Link href={`${groupPageHref()}?new=1`} className="inline-flex min-h-11 items-center text-sm font-semibold hover:underline">
        Add a page
      </Link>
    </Panel>
  )
}

export function CirclePageReader({ slug }: { slug: string }) {
  const router = useRouter()
  const { data: view, loading } = useCloudQuery(() => getCommunity().getGroupPage(slug), [slug], { collections: ["groupPages"] })
  const [editing, setEditing] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [restore, setRestore] = useState<GroupPage | null>(null)
  if (!view) return loading ? null : <EmptyNote title="This page isn't here">It may have been deleted.</EmptyNote>
  const { page } = view

  if (editing) {
    return (
      <Panel>
        <PageEditor
          page={restore ?? page}
          onDone={(next) => {
            setEditing(false)
            setRestore(null)
            if (next && next !== slug) router.push(groupPageHref(next))
          }}
        />
      </Panel>
    )
  }

  return (
    <article className="rounded-[22px] bg-card p-5 shadow-[0_0_0_1px_hsl(var(--border))] sm:p-8">
      <div className="flex flex-wrap items-start gap-2">
        <h1 className="min-w-0 flex-1 font-serif text-[2rem] font-medium leading-tight">{page.title}</h1>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={() => setEditing(true)}>
            <Pencil />
            Edit
          </Button>
          {page.history.length > 0 ? (
            <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => setHistoryOpen(true)}>
              <History />
              History
            </Button>
          ) : null}
          {view.canDelete ? (
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11 sm:min-h-8"
              aria-label="Delete page"
              onClick={() =>
                void getCommunity()
                  .deleteGroupPage(page.slug)
                  .then(() => router.push(groupPageHref()))
                  .catch(notifyFailure)
              }
            >
              <Trash2 />
            </Button>
          ) : null}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Last edited by {view.updatedBy.displayName} {formatRelativeTime(page.updatedAt)}
      </p>
      <RichText text={page.body} className="mt-5 font-serif text-[17px] leading-[1.75]" />
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Earlier versions</DialogTitle>
            <DialogDescription>Open one in the editor to bring it back, then save.</DialogDescription>
          </DialogHeader>
          <ol className="m-0 list-none space-y-3 p-0">
            {page.history.map((version, index) => (
              <li key={`${version.updatedAt}-${index}`} className="rounded-xl bg-secondary/50 p-3">
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{version.title}</span>· {formatRelativeTime(version.updatedAt)}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-7"
                    onClick={() => {
                      setRestore({ ...page, title: version.title, body: version.body })
                      setHistoryOpen(false)
                      setEditing(true)
                    }}
                  >
                    Open in editor
                  </Button>
                </p>
                <p className="mt-1 line-clamp-4 whitespace-pre-line text-sm">{version.body}</p>
              </li>
            ))}
          </ol>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHistoryOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  )
}

export function BackToCircle() {
  const circleName = useCircleName()
  return (
    <Link href={CIRCLE_HREF} className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" />
      Back to {circleName}
    </Link>
  )
}
