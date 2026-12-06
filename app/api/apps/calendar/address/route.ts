// The signed-in writer's own calendar address: read it, make it, replace it with a new one, or stop it.

import { addressRoutes } from "@/lib/server/feed-routes"

export const dynamic = "force-dynamic"

const routes = addressRoutes("calendar")

export const GET = routes.GET
export const POST = routes.POST
export const DELETE = routes.DELETE
