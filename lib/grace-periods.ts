// How long things a writer deletes can still be brought back. Plain numbers, read by the server and the
// screens that say so. The binder's Trash keeps its own, BINDER_TRASH_DAYS in lib/project-types.ts.

// An unpublished book waits this long, out of sight, so publishing it again brings back its hearts,
// reader notes and followers (lib/community/local-api.ts unpublish).
export const UNPUBLISHED_KEEP_DAYS = 30

// A deleted account waits this long, hidden, before it's gone for good; signing in and keeping it
// brings everything back (lib/community/removal.ts deleteScheduledAccounts).
export const ACCOUNT_DELETION_DAYS = 30
