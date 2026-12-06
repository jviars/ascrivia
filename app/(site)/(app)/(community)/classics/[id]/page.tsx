import { notFound } from "next/navigation"
import { ClassicPage } from "@/components/classics/classic-page"
import { CLASSICS, findClassic } from "@/lib/classics/catalog"
import { getClassicDetails } from "@/lib/classics/details"

// Each classic's page comes from the catalog; its text and covers are static files, so neither the page
// nor reading the book touches the database. An unknown id gets notFound() below.
export function generateStaticParams() {
  return CLASSICS.map((classic) => ({ id: classic.id }))
}

export default async function Page({ params }: PageProps<"/classics/[id]">) {
  const { id } = await params
  const classic = findClassic(id)
  const details = getClassicDetails(id)
  if (!classic || !details) notFound()
  return <ClassicPage classic={classic} details={details} />
}
