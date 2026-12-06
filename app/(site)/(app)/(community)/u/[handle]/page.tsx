import { ProfilePage } from "@/components/community/profile-page"

const readHandle = (raw: string) => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export default async function Page({ params }: PageProps<"/u/[handle]">) {
  const handle = readHandle((await params).handle)
  return <ProfilePage handle={handle} />
}
