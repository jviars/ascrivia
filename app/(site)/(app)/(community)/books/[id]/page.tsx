import { BookPage } from "@/components/community/book-page"

export default async function Page({ params }: PageProps<"/books/[id]">) {
  const { id } = await params
  return <BookPage id={id} />
}
