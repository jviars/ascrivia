import { redirect } from "next/navigation"
import { CIRCLE_HREF } from "@/lib/community/groups"

// Links from before the circle was one board (/groups/<anything>) land on the board.
export default function CircleBoardRedirect() {
  redirect(CIRCLE_HREF)
}
