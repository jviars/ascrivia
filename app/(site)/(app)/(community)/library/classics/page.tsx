import { redirect } from "next/navigation"

// The classics are in the one Library now, under Classics.
export default function ClassicsShelfPage() {
  redirect("/library?from=classics")
}
