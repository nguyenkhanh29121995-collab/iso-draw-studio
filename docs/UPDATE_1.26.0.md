# Iso Draw Studio 1.26.0

## Upgrade
Back up PostgreSQL and keep the existing `.env`, Compose project and volumes. Rebuild the `app` service. The server runs `015_admin_locks.sql` on startup. Update all instances together. Never run `docker compose down -v` for this update.

## Realtime Admin
The SSE stream `/api/admin/live?topics=changes,...` receives domain-level invalidations following successful application writes. Admin lists refetch only relevant data; coalescing batches events (750 ms). Existing monitoring samples retain bounded intervals. A reconnect invalidates stale reads; when SSE is unavailable, a slower fallback is used. Direct out-of-band SQL mutations are not captured by the write observer.

## Group lock
Go to Admin → Groups → Lock group / Enable. A member of any locked group is suspended while their underlying cookie remains valid; personal locks are independent. Enable never resurrects a deleted or expired session. Environment bootstrap administrators (`ADMIN_EMAILS`) are exempt from group locks. Unrelated anonymous identities are not linked to a suspended account; use Authentication required if guest entry must be prohibited.

## Room lock
Go to Admin → System status → Live rooms → Lock room. Cloud project access becomes read-only, including owner and managers. Existing presence and Yjs connections are closed and re-authorize on reconnect. Enable from Live rooms or Locked rooms, even with no active editors. Pending previously accepted edits may still be persisted. Offline copies and already exported files are not remotely revoked. The lock is not a per-page lock and does not modify the underlying share grants.

## Manual acceptance tests
1. Open Admin Users and create a guest/user in a second browser. Verify the list refreshes without F5. Repeat with Audit Log and project creation.
2. Put a valid guest and a registered user in a group. Lock and enable, verify both editors suspend/resume without browser reload. Test two locked groups and an independently locked user.
3. Open a shared project in two browsers. Lock its live room; verify editor goes read-only, HTTP save denied, and reconnect cannot edit. Close both browsers, enable via Locked rooms, then reopen. Existing viewers must remain viewers.
4. Verify unauthorized users/auditors cannot invoke lock mutations; audit records include group.lock, group.unlock, room.lock and room.unlock.
5. Restart the app with locks enabled and check persistence. Test with multiple backends and temporarily interrupted SSE.

## Test limits
Local unit tests and syntax transpilation passed. Real PostgreSQL, multi-instance SSE/WebSocket, frontend production build and full browser acceptance are not verified in this environment.
