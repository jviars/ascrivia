import { redirect } from "next/navigation"

// Invite links used to live here; they open at /join/<code> now, and links already sent still work.
export default async function InvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  redirect(`/join/${encodeURIComponent(code)}`)
}
