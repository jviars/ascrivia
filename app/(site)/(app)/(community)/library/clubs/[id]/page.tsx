import { BookClubPage } from "@/components/community/book-clubs"

export default async function Page({ params }: PageProps<"/library/clubs/[id]">) {
  const { id } = await params
  return <BookClubPage id={id} />
}
