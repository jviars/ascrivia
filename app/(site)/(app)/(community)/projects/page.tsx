"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { ChevronDown, Download, FileUp, Flag, FolderOpen, Globe, ImagePlus, LayoutGrid, List, MoreHorizontal, Pencil, Plus, RotateCcw, Send, Trash2 } from "lucide-react"
import { EmptyNote, PageHeader } from "@/components/community/community-shell"
import { Lucy } from "@/components/lucy/lucy"
import { ProjectCover, ProjectCoverDialog } from "@/components/project-cover"
import { PromptDialog } from "@/components/prompt-dialog"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity, getProjectStore } from "@/lib/cloud/client"
import type { ProjectSummary } from "@/lib/cloud/projects"
import { formatRelativeTime } from "@/lib/community/text"
import { describeParts, downloadProjectFile, importProjectFile, PROJECT_FILE_EXTENSION } from "@/lib/project-io"
import { importScrivener, scrivenerFilesFromFolder, scrivenerFilesFromZip, type ScrivenerFiles } from "@/lib/scrivener-import"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

type Layout = "shelf" | "list"

export default function ProjectsPage() {
  const store = getProjectStore()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const scrivenerZipRef = useRef<HTMLInputElement>(null)
  const scrivenerFolderRef = useRef<HTMLInputElement>(null)
  const [showTrash, setShowTrash] = useState(false)
  const [layout, setLayout] = useState<Layout>("shelf")
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const [coverProjectId, setCoverProjectId] = useState<string | null>(null)
  const [coverOpen, setCoverOpen] = useState(false)
  // A project in the trash about to be deleted for good.
  const [forgetting, setForgetting] = useState<ProjectSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const { data: projects, error } = useCloudQuery(() => store.list({ trashed: showTrash }), [showTrash], { collections: ["projects"] })
  const { data: shares } = useCloudQuery(() => getCommunity().listMyShares(), [], { collections: ["shares"] })
  const { data: published } = useCloudQuery(
    async () => {
      const list = await store.list()
      const works = await Promise.all(list.map((project) => getCommunity().getPublishedForProject(project.id)))
      return new Set(works.filter((work) => work && !work.unpublishedAt).map((work) => work!.projectId))
    },
    [],
    { collections: ["published", "projects"] },
  )
  const coverProject = projects?.find((project) => project.id === coverProjectId)
  const shareCounts = new Map((shares ?? []).map((share) => [share.projectId, share.friendCount]))
  const totalWords = (projects ?? []).reduce((sum, project) => sum + project.wordCount, 0)

  const importFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const { record, missing } = await importProjectFile({ projects: store, community: getCommunity() }, file)
      const name = record.project.metadata.name
      notifySuccess(missing.length === 0 ? `Imported “${name}”.` : `Imported “${name}”, without ${describeParts(missing)}, which couldn't be added just now.`)
    } catch (caught) {
      notifyFailure(caught, "Could not import that file.")
    }
  }

  const importFromScrivener = async (load: () => Promise<ScrivenerFiles>) => {
    try {
      const result = await importScrivener(await load())
      const record = await store.importProject(result.project)
      const left = result.skipped.length
      notifySuccess(
        `Brought in “${record.project.metadata.name}”: ${result.documentCount.toLocaleString()} ${result.documentCount === 1 ? "document" : "documents"}, ${result.wordCount.toLocaleString()} words.` +
          (left > 0 ? ` ${left} research ${left === 1 ? "file" : "files"} (PDFs, images, web pages) stayed in Scrivener.` : ""),
      )
    } catch (caught) {
      notifyFailure(caught, "Could not bring in that Scrivener project.")
    }
  }

  const backup = async (projectId: string) => {
    try {
      const record = await store.get(projectId)
      const missing = await downloadProjectFile({ projects: store, community: getCommunity() }, projectId, record.project, record)
      if (missing.length > 0) notifySuccess(`Downloaded “${record.project.metadata.name}” without ${describeParts(missing)}, which couldn't be read just now.`)
    } catch (caught) {
      notifyFailure(caught, "Could not download a backup.")
    }
  }

  const run = (action: () => Promise<unknown>, success?: string) => {
    action()
      .then(() => {
        if (success) notifySuccess(success)
      })
      .catch((caught: unknown) => notifyFailure(caught))
  }

  const statusLine = (project: ProjectSummary) => {
    const friendCount = shareCounts.get(project.id) ?? 0
    const parts: { icon: typeof Send; text: string }[] = []
    if (published?.has(project.id)) parts.push({ icon: Globe, text: "Published" })
    if (friendCount > 0) parts.push({ icon: Send, text: `Shared with ${friendCount} ${friendCount === 1 ? "friend" : "friends"}` })
    if (project.draftCompleteAt) parts.push({ icon: Flag, text: "Draft complete" })
    if (parts.length === 0) return <span className="text-muted-foreground">Only you</span>
    return (
      <span className="flex flex-wrap gap-x-3 gap-y-1">
        {parts.map(({ icon: Icon, text }) => (
          <span key={text} className="inline-flex items-center gap-1">
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {text}
          </span>
        ))}
      </span>
    )
  }

  const optionsMenu = (project: ProjectSummary, className?: string) =>
    showTrash ? (
      <span className={cn("flex items-center gap-1", className)}>
        <Button size="sm" variant="outline" onClick={() => run(() => store.restore(project.id), `Restored “${project.name}”.`)}>
          <RotateCcw />
          Restore
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-destructive-text"
          aria-label={`Delete ${project.name} forever`}
          title="Delete forever"
          onClick={() => setForgetting(project)}
        >
          <Trash2 />
        </Button>
      </span>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={cn("h-9 w-9 text-muted-foreground", className)} aria-label={`Options for ${project.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setRenaming(project)
              setRenameValue(project.name)
            }}
          >
            <Pencil className="mr-2 h-4 w-4" />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setCoverProjectId(project.id)
              setCoverOpen(true)
            }}
          >
            <ImagePlus className="mr-2 h-4 w-4" />
            Book cover…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void backup(project.id)}>
            <Download className="mr-2 h-4 w-4" />
            Download a backup
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => run(() => store.trash(project.id), `Moved “${project.name}” to the trash.`)}>
            <Trash2 className="mr-2 h-4 w-4" />
            Move to trash
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

  return (
    <div>
      <PageHeader
        title={showTrash ? "Trash" : "Your projects"}
        description={
          showTrash
            ? "Projects here are hidden from your list. Restore one to keep writing, or delete it forever."
            : projects && projects.length > 0
              ? `${projects.length} ${projects.length === 1 ? "project" : "projects"} · ${totalWords.toLocaleString()} words so far. Each one is private until you share it.`
              : "Saved to your account as you write. Only you can see them until you share or publish."
        }
        actions={
          showTrash ? (
            <Button variant="outline" onClick={() => setShowTrash(false)}>
              Back to projects
            </Button>
          ) : (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="rounded-xl">
                    <FileUp />
                    Import
                    <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuItem onSelect={() => scrivenerZipRef.current?.click()}>
                    <FileUp className="mr-2 h-4 w-4" />
                    <span>
                      A Scrivener project (.zip)
                      <span className="block text-xs text-muted-foreground">In Finder, right-click the .scriv and choose Compress.</span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => scrivenerFolderRef.current?.click()}>
                    <FolderOpen className="mr-2 h-4 w-4" />
                    <span>
                      A Scrivener project folder
                      <span className="block text-xs text-muted-foreground">On Windows, where a .scriv is a folder.</span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                    <Download className="mr-2 h-4 w-4" />
                    An Ascrivia backup (.ascrivia)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="bookcloth" className="rounded-xl" asChild>
                <Link href="/new">
                  <Plus />
                  New project
                </Link>
              </Button>
            </>
          )
        }
      />
      <input
        ref={fileInputRef}
        type="file"
        accept={PROJECT_FILE_EXTENSION}
        className="hidden"
        onChange={(event) => {
          void importFile(event.target.files?.[0])
          event.target.value = ""
        }}
      />
      <input
        ref={scrivenerZipRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void importFromScrivener(() => scrivenerFilesFromZip(file))
          event.target.value = ""
        }}
      />
      <input
        ref={scrivenerFolderRef}
        type="file"
        className="hidden"
        // Lets the picker choose a whole folder; React doesn't know the attribute's name.
        {...{ webkitdirectory: "", directory: "" }}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          if (files.length > 0) void importFromScrivener(async () => scrivenerFilesFromFolder(files))
          event.target.value = ""
        }}
      />
      {error ? <p className="text-sm text-destructive-text">{error.message}</p> : null}

      {projects && projects.length > 0 ? (
        <div className="mb-6 flex items-center justify-end">
          <div role="group" aria-label="Layout" className="flex gap-0.5 rounded-xl bg-overlay/[0.07] p-[3px]">
            {(
              [
                ["shelf", LayoutGrid, "Shelf"],
                ["list", List, "List"],
              ] as const
            ).map(([value, Icon, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={layout === value}
                aria-label={label}
                title={label}
                onClick={() => setLayout(value)}
                className={cn(
                  "flex h-8 w-9 items-center justify-center rounded-[9px] transition-colors",
                  layout === value ? "bg-card text-foreground shadow-[0_1px_2px_rgb(60_40_20/0.14)]" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {projects?.length === 0 ? (
        <EmptyNote title={showTrash ? "Trash is empty" : "No projects yet"} icon={showTrash ? undefined : <Lucy pose="peek" scale={4} />}>
          {showTrash ? null : (
            <Button className="mt-2" asChild>
              <Link href="/new">Start your first project</Link>
            </Button>
          )}
        </EmptyNote>
      ) : layout === "shelf" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-x-6 gap-y-8">
          {projects?.map((project) => (
            <article key={project.id} className="group flex flex-col gap-3.5">
              {showTrash ? (
                <ProjectCover size="lg" projectId={project.id} coverMediaId={project.coverMediaId} title={project.name} kicker="Project" className="opacity-70 grayscale" />
              ) : (
                <Link
                  href={`/write/${project.id}`}
                  aria-label={`Open ${project.name}`}
                  className="block rounded-[3px_10px_10px_3px] transition-transform duration-200 ease-out group-hover:-translate-y-1 group-hover:-rotate-1 motion-reduce:transform-none"
                >
                  <ProjectCover size="lg" projectId={project.id} coverMediaId={project.coverMediaId} title={project.name} kicker="Project" />
                </Link>
              )}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="truncate text-[15px] font-semibold">{project.name}</h2>
                  {optionsMenu(project)}
                </div>
                <div className="flex justify-between gap-2 text-[12.5px] tabular-nums text-muted-foreground">
                  <span>{project.wordCount.toLocaleString()} words</span>
                  <span>{formatRelativeTime(project.updatedAt)}</span>
                </div>
                <div className="text-[12.5px] text-muted-foreground">{statusLine(project)}</div>
              </div>
            </article>
          ))}
          {!showTrash ? (
            <Link
              href="/new"
              className="flex h-[300px] flex-col items-center justify-center gap-2 rounded-[3px_10px_10px_3px] text-muted-foreground shadow-[inset_0_0_0_1.5px_hsl(var(--input))] transition-colors hover:text-foreground"
            >
              <Plus className="h-5 w-5" />
              Start something new
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[18px] bg-card shadow-[0_0_0_1px_hsl(var(--border))]">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-[0.06em] text-muted-foreground">
                <th scope="col" className="border-b border-border px-5 py-3 font-semibold">
                  Project
                </th>
                <th scope="col" className="border-b border-border px-5 py-3 font-semibold">
                  Words
                </th>
                <th scope="col" className="border-b border-border px-5 py-3 font-semibold">
                  Who can see it
                </th>
                <th scope="col" className="border-b border-border px-5 py-3 font-semibold">
                  Last written in
                </th>
                <th scope="col" className="border-b border-border px-3 py-3">
                  <span className="sr-only">Options</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {projects?.map((project) => (
                <tr key={project.id} className="border-b border-border/60 last:border-0">
                  <td className="px-5 py-3">
                    {showTrash ? (
                      <span className="font-serif text-[17px]">{project.name}</span>
                    ) : (
                      <Link href={`/write/${project.id}`} className="flex items-center gap-3 hover:underline">
                        <ProjectCover size="xs" projectId={project.id} coverMediaId={project.coverMediaId} />
                        <span className="font-serif text-[17px]">{project.name}</span>
                      </Link>
                    )}
                  </td>
                  <td className="px-5 py-3 tabular-nums">{project.wordCount.toLocaleString()}</td>
                  <td className="px-5 py-3 text-muted-foreground">{statusLine(project)}</td>
                  <td className="px-5 py-3 text-muted-foreground">{formatRelativeTime(project.updatedAt)}</td>
                  <td className="px-3 py-3 text-right">{optionsMenu(project)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!showTrash ? (
        <button type="button" className="mt-10 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground" onClick={() => setShowTrash(true)}>
          <Trash2 className="h-4 w-4" />
          Trash
        </button>
      ) : null}

      <AlertDialog open={forgetting !== null} onOpenChange={(open) => (!open && !deleting ? setForgetting(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{forgetting?.name}” forever?</AlertDialogTitle>
            <AlertDialogDescription>
              Every page, note and snapshot goes, and so does sharing it with friends. A book you published from it stays until you unpublish it. This
              can&apos;t be undone, so download a backup first if you might want it again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={() => {
                if (!forgetting) return
                const project = forgetting
                setDeleting(true)
                store
                  .deleteForever(project.id)
                  .then(() => {
                    notifySuccess(`Deleted “${project.name}” for good.`)
                    setForgetting(null)
                  })
                  .catch((caught: unknown) => notifyFailure(caught))
                  .finally(() => setDeleting(false))
              }}
            >
              {deleting ? "Deleting…" : "Delete forever"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <PromptDialog
        open={Boolean(renaming)}
        title="Rename project"
        label="Name"
        value={renameValue}
        confirmLabel="Rename"
        onValueChange={setRenameValue}
        onConfirm={() => {
          if (renaming) run(() => store.rename(renaming.id, renameValue))
          setRenaming(null)
        }}
        onCancel={() => setRenaming(null)}
      />
      {coverProject ? <ProjectCoverDialog open={coverOpen} onOpenChange={setCoverOpen} project={coverProject} /> : null}
    </div>
  )
}
