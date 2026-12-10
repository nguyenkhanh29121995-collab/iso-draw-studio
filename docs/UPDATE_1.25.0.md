# 1.25.0 — Realtime monitoring and responsive administration

## Architecture
- Existing Yjs/WebSocket collaboration and presence remain unchanged. Redis remains the cross-instance event bus and heartbeat registry. No Socket.IO, Kafka, or extra services are required.
- `/api/admin/live?topics=...` is an authenticated SSE stream. Overview subscribes to `stats,signins,clientErrors`; System subscribes to `health,instances,rooms,storage`. Only the visible section subscribes. Hidden browser tabs close the monitoring stream. The browser reconnects and receives current snapshots; no durable event replay is promised.
- The AdminMonitor uses per-process single-flight sampling, shared with the existing REST endpoints. It only schedules a topic while it has subscribers. Database counts are shared across health, overview and storage. Sign-in history uses 15-second sampling; expensive activity/error history and table sizes use 60 seconds. Instance/room collection is every 3 seconds; the room member directory uses a bounded 30-second cache. Multi-instance monitoring aggregates Redis heartbeats; each API process with viewers still runs its own collector (not a cluster-wide singleton).
- Admin stream authentication uses the same staff permissions, IP policy and 2FA as the REST endpoints. Session/role checks are repeated; invalidation closes affected streams. Slow readers are disconnected, streams are bounded, and closed listeners are removed.
- If SSE is unavailable or stale, the UI uses slower REST fallback (normally 60 seconds; table storage 120 seconds), while preserving the last good data on temporary errors. Fallback is disabled when the stream explicitly denies access. Existing public SSE config/notifications are kept; config invalidations are coalesced, notification bursts debounced, reconnect re-syncs, healthy connections use a 5-minute reconciliation interval instead of frequent polling.
- Config and notification reads are not eliminated: they still fetch current authoritative data on events and reconnect. Live rooms and metrics are sampled; not every change is instant. No claim of a measured production load reduction.

## Admin layout
- Full available workspace width with a small responsive gutter; Overview cards use adaptive columns; on wide screens System tables and storage occupy separate columns. The navigation, paper theme and form functionality remain.
- Consistent checkbox box dimensions and positioning in checked, unchecked, indeterminate, disabled and focused states. Switches retain their pill shape. Users bulk toolbar stays mounted and scrolls horizontally rather than growing/shrinking on selection. Select-all displays mixed selection for Users and Share links. Intentional form disclosure still changes layout when a setting enables extra fields.
- System monitoring's previous polling toggle is replaced by a connection state indicator.

## Verification
- `npm ci && npm --prefix server ci`, then `npm run build` and `npm --prefix server run build` before deployment.
- `npm --prefix server test` includes `admin-monitor.test.ts` for concurrent collection, unsubscribe, cache, error recovery.
- Unit collector checks and standalone Chromium layout fixtures were executed; full application build and integration/E2E are not verified because npm dependencies were unavailable in the build environment.
- In DevTools Network, open Overview or System: expect one `/api/admin/live` event stream in addition to the existing app channels. Check event frames, switch admin sections, hide the browser tab, reconnect, and verify that REST monitoring calls resume only on fallback. Test save/close room, sign-out, auditor/support access, denied user, and two simultaneous editors. Verify checkbox row positions in Users, Groups, Features, Templates and Security.
- Reverse proxies must not buffer SSE. If applicable set `proxy_buffering off`, `proxy_cache off`, `proxy_read_timeout 90s` for `/api/events` and `/api/admin/live` and preserve existing WebSocket upgrade handling.
- No new database migration. Keep `.env` and database volumes. Rebuild `docker compose up -d --build app`.
