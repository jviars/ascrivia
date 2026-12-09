"use client"

import { BookClubsList } from "@/components/community/book-clubs"
import { PageHeader } from "@/components/community/community-shell"
import { LibraryTabs } from "@/components/community/library-tabs"

export default function BookClubsPage() {
  return (
    <div>
      <PageHeader title="Library" description="Read a book together, a few chapters a week, and talk about each chapter once you've read it." />
      <LibraryTabs active="clubs" />
      <BookClubsList />
    </div>
  )
}
