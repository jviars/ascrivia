import { RoundRobinPage } from "@/components/community/round-robin"

export default async function Page({ params }: PageProps<"/community/round-robin/[id]">) {
  const { id } = await params
  return <RoundRobinPage id={id} />
}
