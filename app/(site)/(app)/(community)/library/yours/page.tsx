import { redirect } from "next/navigation"

// Your books are in the one Library now, under Yours.
export default function YourBooksPage() {
  redirect("/library?from=yours")
}
