import { WritingApp } from "@/components/writing-app"

export default async function WritePage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { projectId } = await params
  // ?sprint=<event> comes from one of the circle's sprint pages: the sprint timer runs with it.
  const { sprint } = await searchParams
  // A new key per project, so switching projects starts the editor fresh.
  return <WritingApp key={projectId} projectId={projectId} sprintEventId={typeof sprint === "string" && sprint.length <= 120 ? sprint : null} />
}
