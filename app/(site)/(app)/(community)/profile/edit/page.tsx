"use client"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { Check, Eye, EyeOff, GripVertical, ImagePlus, Plus, Trash2, X } from "lucide-react"
import { useSignedInUser } from "@/components/account/session-provider"
import { BadgeMedal } from "@/components/community/badge-icon"
import { PageHeader, Panel } from "@/components/community/community-shell"
import { uploadImage } from "@/components/community/image-upload"
import { UserAvatar } from "@/components/community/user-avatar"
import { ProfileDisplay } from "@/components/community/profile-view"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { useMediaUrl } from "@/hooks/use-media-url"
import { getCommunity, getProjectStore } from "@/lib/cloud/client"
import { getBadge } from "@/lib/community/badges"
import {
  AVATAR_COLORS,
  accentContrast,
  getProfileTheme,
  handleProblem,
  profileEffect,
  MAX_FAVORITE_BOOKS,
  MAX_FEATURED_BADGES,
  MAX_LINKS,
  MAX_MOODBOARD_IMAGES,
  MIN_ACCENT_CONTRAST,
  normalizeHandle,
  PACK_PROFILE_THEMES,
  PROFILE_BLOCKS,
  PROFILE_FONTS,
  PROFILE_THEMES,
  type PackProfileTheme,
} from "@/lib/community/profile"
import { BIO_MAX_LENGTH } from "@/lib/community/text"
import type { ProfileBlockType, User } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

const ACCENT_SWATCHES = ["#8a5a44", "#2f6b4f", "#1f5f7a", "#4b5d8c", "#5b3fa0", "#a33a5f", "#7a2e2e", "#7fa6ff", "#e0a458", "#f2a7bd"]

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Panel className="space-y-4">
      <div>
        <h2 className="font-serif text-xl font-medium">{title}</h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </Panel>
  )
}

function SortableBlock({ type, onRemove, onMove, first, last }: { type: ProfileBlockType; onRemove: () => void; onMove: (delta: number) => void; first: boolean; last: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: type })
  const info = PROFILE_BLOCKS.find((block) => block.type === type)
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex items-center gap-2 rounded-xl border border-overlay/10 bg-background px-2 py-2", isDragging && "z-10 shadow-lg")}
    >
      <button type="button" className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-overlay/5" aria-label={`Drag ${info?.label}`} {...attributes} {...listeners}>
        <GripVertical className="h-4 w-4" />
      </button>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{info?.label}</span>
        <span className="block truncate text-xs text-muted-foreground">{info?.description}</span>
      </span>
      <div className="flex items-center">
        <Button type="button" variant="ghost" size="sm" className="h-7 px-1.5 text-xs" disabled={first} onClick={() => onMove(-1)} aria-label={`Move ${info?.label} up`}>
          ↑
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 px-1.5 text-xs" disabled={last} onClick={() => onMove(1)} aria-label={`Move ${info?.label} down`}>
          ↓
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 px-1.5" onClick={onRemove} aria-label={`Hide ${info?.label}`}>
          <EyeOff className="h-3.5 w-3.5" />
        </Button>
      </div>
    </li>
  )
}

// A pack look in the editor: its banner art with the writer's own picture in its frame.
function PackLookButton({ theme, user, selected, onSelect }: { theme: PackProfileTheme; user: User; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn("overflow-hidden rounded-xl border-2 text-left text-xs font-medium", selected ? "border-foreground" : "border-transparent")}
      style={{ backgroundColor: theme.surfaceAlt, color: theme.text }}
    >
      <span className="relative block h-12" style={{ backgroundImage: theme.banner ? `url("${theme.banner}")` : undefined, backgroundSize: "cover", backgroundPosition: "center" }}>
        <UserAvatar user={{ ...user, frame: theme.id }} size="sm" className="absolute -bottom-3 left-2.5" />
      </span>
      <span className="block px-2 pb-2 pt-4">{theme.label}</span>
    </button>
  )
}

function MoodboardThumb({ mediaId, onRemove }: { mediaId: string; onRemove: () => void }) {
  const url = useMediaUrl(mediaId)
  return (
    <div className="group relative aspect-square overflow-hidden rounded-lg bg-overlay/5">
      {/* eslint-disable-next-line @next/next/no-img-element -- the writer's own uploaded image */}
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null}
      <button type="button" className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white" aria-label="Remove image" onClick={onRemove}>
        <X className="h-3 w-3" />
      </button>
    </div>
  )
}

export default function EditProfilePage() {
  const user = useSignedInUser()
  const [draft, setDraft] = useState<User>(user)
  const [genreText, setGenreText] = useState(user.genres.join(", "))
  const [saving, setSaving] = useState(false)
  const [newBook, setNewBook] = useState({ title: "", author: "" })
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const bannerInputRef = useRef<HTMLInputElement>(null)
  const moodInputRef = useRef<HTMLInputElement>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))

  // Start from the saved profile each time the account changes.
  useEffect(() => {
    setDraft(user)
    setGenreText(user.genres.join(", "))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when switching accounts, not after every save
  }, [user.id])

  const { data: savedView } = useCloudQuery(() => getCommunity().getProfile(user.handle), [user.handle], {
    collections: ["badgeAwards", "published", "projects", "blocks"],
  })
  const { data: awards } = useCloudQuery(() => getCommunity().listAwards(), [], { collections: ["badgeAwards"] })
  const { data: projects } = useCloudQuery(() => getProjectStore().list(), [], { collections: ["projects"] })
  const { data: preview } = useCloudQuery(
    async () => (savedView ? { ...savedView, currentlyWriting: await getCommunity().getCurrentlyWriting(user.id) } : null),
    [savedView],
  )

  const profile = draft.profile
  const setProfile = (patch: Partial<User["profile"]>) => setDraft((current) => ({ ...current, profile: { ...current.profile, ...patch } }))
  const contrast = accentContrast(profile.accent, profile.themeId)
  const theme = getProfileTheme(profile.themeId)
  // A plain theme keeps the accent if it reads on it, and otherwise takes one that does.
  const pickPreset = (preset: (typeof PROFILE_THEMES)[number]) =>
    setProfile({
      themeId: preset.id,
      ...(accentContrast(profile.accent, preset.id) < MIN_ACCENT_CONTRAST ? { accent: preset.tone === "dark" ? "#e0a458" : "#8a5a44" } : {}),
    })
  // A pack look goes on whole; its frame and effect can then be swapped for another look's, or none.
  const pickPackLook = (look: PackProfileTheme) => setProfile({ themeId: look.id, frame: look.id, effect: look.id, accent: look.accent ?? profile.accent })
  const handleIssue = handleProblem(draft.handle)
  const earnedIds = (awards ?? []).map((award) => award.badgeId)
  const hiddenBlocks = PROFILE_BLOCKS.filter((block) => !profile.blocks.includes(block.type))

  const previewView = useMemo(() => {
    if (!preview) return null
    const genres = genreText.split(",").map((genre) => genre.trim()).filter(Boolean)
    return { ...preview, relationship: "self" as const, limited: false, user: { ...draft, genres } }
  }, [draft, genreText, preview])

  const upload = async (file: File | undefined, kind: "avatar" | "banner" | "moodboard") => {
    if (!file) return
    try {
      const mediaId = await uploadImage(file, kind)
      if (kind === "avatar") setDraft((current) => ({ ...current, avatarMediaId: mediaId }))
      if (kind === "banner") setDraft((current) => ({ ...current, bannerMediaId: mediaId }))
      if (kind === "moodboard") setProfile({ moodboard: [...profile.moodboard, mediaId].slice(0, MAX_MOODBOARD_IMAGES) })
    } catch (caught) {
      notifyFailure(caught, "Couldn’t use that image. Try a JPEG, PNG or WebP under 3 MB.")
    }
  }

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const from = profile.blocks.indexOf(active.id as ProfileBlockType)
    const to = profile.blocks.indexOf(over.id as ProfileBlockType)
    setProfile({ blocks: arrayMove(profile.blocks, from, to) })
  }

  const save = async () => {
    setSaving(true)
    try {
      await getCommunity().updateMe({
        displayName: draft.displayName,
        handle: draft.handle,
        pronouns: draft.pronouns,
        bio: draft.bio,
        genres: genreText.split(","),
        links: draft.links,
        avatarMediaId: draft.avatarMediaId,
        bannerMediaId: draft.bannerMediaId,
        avatarColor: draft.avatarColor,
        showStats: draft.showStats,
        profile: draft.profile,
      })
      notifySuccess("Profile saved.")
    } catch (caught) {
      notifyFailure(caught, "Couldn’t save your profile. Try again in a moment.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Edit profile"
        description="Make it feel like you. The people in your circle see this when they open your profile."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href={`/u/${user.handle}`}>View profile</Link>
            </Button>
            <Button disabled={saving || Boolean(handleIssue) || contrast < MIN_ACCENT_CONTRAST} onClick={() => void save()}>
              <Check className="mr-1.5 h-4 w-4" />
              {saving ? "Saving…" : "Save profile"}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Section title="The basics">
            <div className="flex items-center gap-3">
              <UserAvatar user={draft} size="lg" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => avatarInputRef.current?.click()}>
                  <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                  Photo
                </Button>
                {draft.avatarMediaId ? (
                  <Button size="sm" variant="ghost" onClick={() => setDraft((current) => ({ ...current, avatarMediaId: null }))}>
                    Use initials
                  </Button>
                ) : null}
                <Button size="sm" variant="outline" onClick={() => bannerInputRef.current?.click()}>
                  <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                  Banner
                </Button>
                {draft.bannerMediaId ? (
                  <Button size="sm" variant="ghost" onClick={() => setDraft((current) => ({ ...current, bannerMediaId: null }))}>
                    Remove banner
                  </Button>
                ) : null}
              </div>
            </div>
            {!draft.avatarMediaId ? (
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Avatar color">
                {AVATAR_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={draft.avatarColor === color}
                    aria-label={color}
                    className={cn("h-6 w-6 rounded-full ring-offset-2 ring-offset-background", draft.avatarColor === color && "ring-2 ring-foreground")}
                    style={{ backgroundColor: color }}
                    onClick={() => setDraft((current) => ({ ...current, avatarColor: color }))}
                  />
                ))}
              </div>
            ) : null}
            <input ref={avatarInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => { void upload(event.target.files?.[0], "avatar"); event.target.value = "" }} />
            <input ref={bannerInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => { void upload(event.target.files?.[0], "banner"); event.target.value = "" }} />

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profile-name">Your name</Label>
                <Input id="profile-name" value={draft.displayName} maxLength={50} onChange={(event) => setDraft((current) => ({ ...current, displayName: event.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-pronouns">Pronouns</Label>
                <Input id="profile-pronouns" value={draft.pronouns} maxLength={30} placeholder="Optional" onChange={(event) => setDraft((current) => ({ ...current, pronouns: event.target.value }))} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-handle">Handle</Label>
              <Input
                id="profile-handle"
                value={draft.handle}
                maxLength={20}
                onChange={(event) => setDraft((current) => ({ ...current, handle: normalizeHandle(event.target.value) }))}
                aria-invalid={Boolean(handleIssue)}
              />
              {handleIssue ? <p className="text-xs text-destructive-text">{handleIssue}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-bio">Bio</Label>
              <Textarea id="profile-bio" value={draft.bio} maxLength={BIO_MAX_LENGTH} rows={3} onChange={(event) => setDraft((current) => ({ ...current, bio: event.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-genres">Genres you write</Label>
              <Input
                id="profile-genres"
                value={genreText}
                placeholder="Fantasy, Memoir"
                aria-describedby="profile-genres-hint"
                onChange={(event) => setGenreText(event.target.value)}
              />
              <p id="profile-genres-hint" className="text-xs text-muted-foreground">
                Shown on your profile.
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Links</p>
              {draft.links.map((link, index) => (
                <div key={index} className="flex gap-2">
                  <Input
                    value={link.label}
                    placeholder="Label"
                    className="w-28"
                    aria-label="Link label"
                    onChange={(event) => setDraft((current) => ({ ...current, links: current.links.map((entry, i) => (i === index ? { ...entry, label: event.target.value } : entry)) }))}
                  />
                  <Input
                    value={link.url}
                    placeholder="https://"
                    aria-label="Link address"
                    onChange={(event) => setDraft((current) => ({ ...current, links: current.links.map((entry, i) => (i === index ? { ...entry, url: event.target.value } : entry)) }))}
                  />
                  <Button variant="ghost" size="icon" aria-label="Remove link" onClick={() => setDraft((current) => ({ ...current, links: current.links.filter((_, i) => i !== index) }))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              {draft.links.length < MAX_LINKS ? (
                <Button variant="outline" size="sm" onClick={() => setDraft((current) => ({ ...current, links: [...current.links, { label: "", url: "https://" }] }))}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Add link
                </Button>
              ) : null}
            </div>
          </Section>

          <Section title="Look" description="Pick a theme, an accent, and a heading font.">
            <div className="grid grid-cols-3 gap-2">
              {PROFILE_THEMES.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={profile.themeId === preset.id}
                  onClick={() => pickPreset(preset)}
                  className={cn("rounded-xl border-2 p-2 text-left text-xs font-medium", profile.themeId === preset.id ? "border-foreground" : "border-transparent")}
                  style={{ backgroundColor: preset.surfaceAlt, color: preset.text }}
                >
                  <span className="mb-1.5 block h-6 rounded-md" style={{ backgroundColor: preset.surface, border: `1px solid ${preset.border}` }} />
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-sm font-medium">From the packs</p>
                <Link href="/stationer?kind=profile" className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                  See them in the Stationer
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {PACK_PROFILE_THEMES.map((look) => (
                  <PackLookButton key={look.id} theme={look} user={draft} selected={profile.themeId === look.id} onSelect={() => pickPackLook(look)} />
                ))}
              </div>
              {theme.banner && draft.bannerMediaId ? (
                <p className="text-xs text-muted-foreground">
                  Your own banner shows in place of the {theme.label} art, with your effect over it.{" "}
                  <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={() => setDraft((current) => ({ ...current, bannerMediaId: null }))}>
                    Show the art instead
                  </button>
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Effect over your banner</p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Effect over your banner">
                {[{ id: null, name: "None" }, ...PACK_PROFILE_THEMES.map((look) => ({ id: look.id, name: profileEffect(look.id)?.name ?? look.label }))].map((option) => (
                  <button
                    key={option.id ?? "none"}
                    type="button"
                    role="radio"
                    aria-checked={(profile.effect ?? null) === option.id}
                    onClick={() => setProfile({ effect: option.id })}
                    className={cn(
                      "flex min-h-11 items-center rounded-full border-2 px-3.5 text-xs font-medium",
                      (profile.effect ?? null) === option.id ? "border-foreground" : "border-border",
                    )}
                  >
                    {option.name}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Plays over your banner, the pack&apos;s art or a picture of your own (add one with Banner, above). It holds still for anyone whose device asks for less
                motion.
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Frame for your picture</p>
              <div className="flex flex-wrap items-center gap-3" role="radiogroup" aria-label="Frame for your picture">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!profile.frame}
                  onClick={() => setProfile({ frame: null })}
                  className={cn("flex min-h-11 items-center rounded-full border-2 px-3 text-xs font-medium", !profile.frame ? "border-foreground" : "border-border")}
                >
                  None
                </button>
                {PACK_PROFILE_THEMES.map((look) => (
                  <button
                    key={look.id}
                    type="button"
                    role="radio"
                    aria-checked={profile.frame === look.id}
                    aria-label={`${look.label} frame`}
                    title={`${look.label} frame`}
                    onClick={() => setProfile({ frame: look.id })}
                    className={cn("flex h-14 w-14 items-center justify-center rounded-full border-2", profile.frame === look.id ? "border-foreground" : "border-transparent")}
                  >
                    <UserAvatar user={{ ...draft, frame: look.id }} size="sm" />
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Shows around your picture everywhere other writers see it, and moves on your profile.</p>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Accent</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {ACCENT_SWATCHES.map((color) => {
                  const readable = accentContrast(color, profile.themeId) >= MIN_ACCENT_CONTRAST
                  return (
                    <button
                      key={color}
                      type="button"
                      aria-pressed={profile.accent === color}
                      aria-label={readable ? color : `${color} (too faint on this theme)`}
                      disabled={!readable}
                      className={cn("h-7 w-7 rounded-full ring-offset-2 ring-offset-background disabled:opacity-25", profile.accent === color && "ring-2 ring-foreground")}
                      style={{ backgroundColor: color }}
                      onClick={() => setProfile({ accent: color })}
                    />
                  )
                })}
                <label className="ml-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="color" value={profile.accent} className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0" onChange={(event) => setProfile({ accent: event.target.value })} />
                  Custom
                </label>
              </div>
              {contrast < MIN_ACCENT_CONTRAST ? (
                <p className="text-xs text-destructive-text">This accent is too faint on the {theme.label} theme for people to read. Pick a deeper or brighter one.</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label>Heading font</Label>
              <Select value={profile.headingFont} onValueChange={(value) => setProfile({ headingFont: value as User["profile"]["headingFont"] })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROFILE_FONTS.map((font) => (
                    <SelectItem key={font.id} value={font.id}>
                      <span style={{ fontFamily: font.stack }}>{font.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Section>

          <Section title="Blocks" description="Drag to reorder. Hidden blocks don't show on your profile.">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={profile.blocks} strategy={verticalListSortingStrategy}>
                <ul className="space-y-2">
                  {profile.blocks.map((type, index) => (
                    <SortableBlock
                      key={type}
                      type={type}
                      first={index === 0}
                      last={index === profile.blocks.length - 1}
                      onMove={(delta) => setProfile({ blocks: arrayMove(profile.blocks, index, index + delta) })}
                      onRemove={() => setProfile({ blocks: profile.blocks.filter((entry) => entry !== type) })}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
            {hiddenBlocks.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {hiddenBlocks.map((block) => (
                  <Button key={block.type} variant="outline" size="sm" className="h-7 text-xs" onClick={() => setProfile({ blocks: [...profile.blocks, block.type] })}>
                    <Eye className="mr-1 h-3.5 w-3.5" />
                    {block.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </Section>

          <Section title="What the blocks show">
            <div className="space-y-2">
              <p className="text-sm font-medium">Currently writing</p>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
                <Select value={profile.currentProjectId ?? "none"} onValueChange={(value) => setProfile({ currentProjectId: value === "none" ? null : value })}>
                  <SelectTrigger aria-label="Project to show">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Don't show a project</SelectItem>
                    {(projects ?? []).map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input value={profile.currentGenre} maxLength={40} placeholder="Genre" aria-label="Genre" onChange={(event) => setProfile({ currentGenre: event.target.value })} />
              </div>
              <p className="text-xs text-muted-foreground">Shows the title, genre, and word count. Never any of the text.</p>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">
                Keepsake shelf <span className="font-normal text-muted-foreground">({profile.featuredBadges.length}/{MAX_FEATURED_BADGES})</span>
              </p>
              {earnedIds.length === 0 ? (
                <p className="text-xs text-muted-foreground">Keepsakes you earn can be featured here.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {earnedIds.map((badgeId) => {
                    const featured = profile.featuredBadges.includes(badgeId)
                    return (
                      <button
                        key={badgeId}
                        type="button"
                        aria-pressed={featured}
                        title={getBadge(badgeId)?.name}
                        disabled={!featured && profile.featuredBadges.length >= MAX_FEATURED_BADGES}
                        className={cn("rounded-full p-0.5 disabled:opacity-40", featured && "ring-2 ring-foreground ring-offset-2 ring-offset-background")}
                        onClick={() =>
                          setProfile({
                            featuredBadges: featured ? profile.featuredBadges.filter((id) => id !== badgeId) : [...profile.featuredBadges, badgeId],
                          })
                        }
                      >
                        <BadgeMedal badgeId={badgeId} size="sm" />
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Favorite books</p>
              <ul className="space-y-1">
                {profile.favoriteBooks.map((book, index) => (
                  <li key={`${book.title}-${index}`} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{book.title}</span>
                      {book.author ? <span className="text-muted-foreground"> · {book.author}</span> : null}
                    </span>
                    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove ${book.title}`} onClick={() => setProfile({ favoriteBooks: profile.favoriteBooks.filter((_, i) => i !== index) })}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
              {profile.favoriteBooks.length < MAX_FAVORITE_BOOKS ? (
                <div className="flex gap-2">
                  <Input value={newBook.title} placeholder="Title" aria-label="Book title" onChange={(event) => setNewBook((current) => ({ ...current, title: event.target.value }))} />
                  <Input value={newBook.author} placeholder="Author" aria-label="Book author" onChange={(event) => setNewBook((current) => ({ ...current, author: event.target.value }))} />
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Add book"
                    disabled={!newBook.title.trim()}
                    onClick={() => {
                      setProfile({ favoriteBooks: [...profile.favoriteBooks, { title: newBook.title.trim(), author: newBook.author.trim() }] })
                      setNewBook({ title: "", author: "" })
                    }}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Favorite line</p>
              <Textarea value={profile.favoriteLine.text} maxLength={280} rows={2} placeholder="A sentence you love" onChange={(event) => setProfile({ favoriteLine: { ...profile.favoriteLine, text: event.target.value } })} />
              <Input value={profile.favoriteLine.source} maxLength={120} placeholder="Where it's from" aria-label="Where the line is from" onChange={(event) => setProfile({ favoriteLine: { ...profile.favoriteLine, source: event.target.value } })} />
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">
                Moodboard <span className="font-normal text-muted-foreground">({profile.moodboard.length}/{MAX_MOODBOARD_IMAGES})</span>
              </p>
              <div className="grid grid-cols-6 gap-2">
                {profile.moodboard.map((mediaId) => (
                  <MoodboardThumb key={mediaId} mediaId={mediaId} onRemove={() => setProfile({ moodboard: profile.moodboard.filter((id) => id !== mediaId) })} />
                ))}
                {profile.moodboard.length < MAX_MOODBOARD_IMAGES ? (
                  <button type="button" className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-overlay/20 text-muted-foreground hover:bg-overlay/5" aria-label="Add image" onClick={() => moodInputRef.current?.click()}>
                    <Plus className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <input ref={moodInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => { void upload(event.target.files?.[0], "moodboard"); event.target.value = "" }} />
            </div>
          </Section>

          <Section title="What others see" description="Everyone in the circle can open your profile.">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Show writing stats</p>
                <p className="text-xs text-muted-foreground">Words written and days you wrote.</p>
              </div>
              <Switch checked={draft.showStats} onCheckedChange={(value) => setDraft((current) => ({ ...current, showStats: value }))} aria-label="Show writing stats" />
            </div>
          </Section>
        </div>

        <div className="xl:sticky xl:top-20 xl:self-start">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Preview</p>
          {previewView ? <ProfileDisplay view={{ ...previewView, stats: draft.showStats ? previewView.stats : null }} preview /> : null}
        </div>
      </div>
    </div>
  )
}
