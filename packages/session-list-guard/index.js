/**
 * Host half of dsh-session-list-guard.
 *
 * The guard is intentionally client-only: it reads the public `sessions` and
 * `workspaces` snapshots and asks the Session Controller to refresh through its
 * public `sessions.refresh()` API. The Host contributes no extra service or
 * mutation.
 */

export function apply() {}
