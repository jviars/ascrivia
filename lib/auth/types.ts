// Sign-in for Ascrivia: real accounts, signed in by email and password through the circle's own
// sign-in service (supabase-auth.ts). Screens use only this interface.

export interface Session {
  userId: string
  signedInAt: string
}

export interface AuthClient {
  // Resolves once any stored sign-in has been read, so a signed-in writer isn't sent to sign in.
  ready(): Promise<void>
  getSession(): Session | null
  subscribe(listener: (session: Session | null) => void): () => void
  // The token that proves who is asking to the circle's server.
  getAccessToken(): Promise<string | null>
  signOut(): Promise<void>

  // Accounts are made by the circle's server, from setup or an invite link (lib/auth/circle-access.ts);
  // here there is only signing in.
  signInWithPassword(email: string, password: string): Promise<Session>
  // Turns a one-time recovery token (from an emailed reset link, a link the owner made, or a spare key)
  // into a sign-in, so the writer can choose a new password.
  redeemRecoveryToken(tokenHash: string): Promise<Session>
  updatePassword(password: string): Promise<void>
  // The signed-in writer's email address.
  getEmail(): Promise<string | null>
  // Signs out on every device, this one included.
  signOutEverywhere(): Promise<void>
  // Signs out every device but this one, for after a password was reset.
  signOutElsewhere(): Promise<void>
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AuthError"
  }
}
