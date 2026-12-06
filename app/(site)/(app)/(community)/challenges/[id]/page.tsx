import { ChallengePage } from "@/components/community/challenge-page"

export default async function Page({ params }: PageProps<"/challenges/[id]">) {
  const { id } = await params
  return <ChallengePage id={id} />
}
