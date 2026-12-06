// How the browser reaches the circle's server. Writers sign in with an email and a password, and
// everything is kept on the circle's own server.
//
// Nothing about the circle is built into the app, so one build serves every circle. The browser signs
// in at the page's own address: the server forwards /auth/v1 to the circle's sign-in service and puts
// the real key in place of this stand-in (server/auth-gateway.ts).

// What the browser sends as its Supabase key. Not a secret, and not a key: the server swaps it.
export const BROWSER_AUTH_KEY = "ascrivia"
