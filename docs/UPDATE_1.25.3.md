# 1.25.3 — Admin workspace layout and demand loading

- All 19 Admin destinations use the common responsive layout and control/table rules. Settings cards, overview, users/groups, feature/shape/template grids, AI, broadcast, integrations, organisation assets, maintenance and backups use two equal columns where the actual available width permits; narrow widths use one column. Open user/group editors and dense Projects/Audit tables retain full width. Table wrappers have bounded scrolling and sticky headers.
- `GET /api/admin/users?scopeOnly=1` uses existing staff/manager authorization and returns only the scope, without enumerating the directory, all memberships or a user page. Initial Admin mount uses this instead of the directory. Project filters still load the lightweight directory; group membership editor loads it on opening; user handover loads it only when deletion with projects is requested. User and group mutations no longer reload the whole settings form.
- Selected independent Admin modules are loaded via React.lazy/Suspense. Shared modules can still be loaded via other imports. Connector and integration detail components mount on approach to viewport, with a manual load option; once mounted they keep their state until leaving the section. Shapes, group cards, group candidate rows and organisation asset cards render in batches (30 initially), with a Load more action. Static shape/template catalogs remain local; user data and database table metadata remain DB-backed. Existing server-side pagination for users/projects/share links/audit and database storage snapshot paging remains in place. Other metadata lists are progressively rendered on the client, not SQL-paginated.
- Audit activity does not request additional pages while settings history is selected. Broadcast group options are loaded only for group audience; obsolete preview responses are ignored.
- No migration or new dependency. Existing SSE summary/collector and REST fallbacks are preserved.

## Validation
- `python scripts/check-admin-workspace.py`: 190 CSS fixture checks (19 sections x 5 widths x 2 themes).
- `python scripts/check-system-layout.py`: 10 CSS fixture checks.
- `node scripts/check-admin-scope.cjs`: real route handler with mocked dependencies; scope authorization and no directory enumeration for scope-only requests.
- `node scripts/check-storage-pages.cjs`: existing database catalog pagination with mocked data.
- These are not a full React/browser E2E test or PostgreSQL load test. Frontend/backend builds require their npm dependencies; this environment does not have them installed.
