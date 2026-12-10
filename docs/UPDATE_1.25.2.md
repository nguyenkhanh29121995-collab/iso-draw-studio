# 1.25.2 — System Status layout and storage lazy loading

System status uses equal-width columns when the content area fits two 480px columns plus gap. Narrow layouts stack vertically. Health/activity and chart/storage users form the first row; servers/live rooms and database storage form the second row. Server details are grouped in five columns. Table details are collapsed initially; Show tables requests ten rows, with Previous, Next and Refresh (returns to the first page using the current cached snapshot).

## Data

- SSE `storage` and `GET /api/admin/storage/summary`: `stats`, `tableCount`, `tableBytes` only.
- `GET /api/admin/storage/tables?limit=10&offset=0`: `rows`, `total`, `offset`, `revision`, `nextOffset`. Pass revision for further pages; expired or different-instance revisions reset to the first page. Limit capped at 100. Existing `needAdmin` applies to all routes.
- PostgreSQL source remains `dbTableSizes()` (pg_class joined to pg_namespace, current schema, ordinary physical tables including partitions, pg_total_relation_size and reltuples estimates). It includes dynamically created tables without updating a hard-coded list. Memory-store deployments report their existing in-memory collection estimates, not PostgreSQL tables.
- The server still reads the whole catalog once per 60-second shared snapshot when summary data is needed; paging slices this cached result on the server. This avoids repeating catalog queries per browser or page and avoids sending the full table list via SSE. It is not SQL LIMIT/OFFSET pagination. Table details do not poll automatically; Refresh can use a snapshot up to 60 seconds old. The legacy `/api/admin/storage` response is unchanged.

## Verification

- `node scripts/check-storage-pages.cjs`: actual route registration exercised with mock store/router, 27 synthetic rows, authorization mock, summary, pages, expiry token and shared sampling.
- `python scripts/check-system-layout.py`: Chromium standalone CSS/HTML fixture, 5 viewport sizes and 2 themes.
- Syntax transpilation passed on 6 edited TypeScript files. Full frontend/backend builds attempted and blocked by missing vite/client and @types/node. No live PostgreSQL or end-to-end React/SSE test performed.
- No migration or new service required. Keep volumes and .env when rebuilding Docker.
