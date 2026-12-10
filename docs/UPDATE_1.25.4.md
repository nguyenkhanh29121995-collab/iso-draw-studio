# 1.25.4 — Compact Admin masonry layout

## What changed
- Shared `src/ui/admin/masonry.ts` controller packs independent cards in two equal columns with a 16px vertical/horizontal gap. It chooses the shorter column for newly seen cards and retains the column for existing cards during resize, SSE data changes, and expand/collapse. Removing/filtering cards rebalances the visible list.
- Uses measured border-box heights and compressed explicit CSS Grid tracks, not pixel-per-row grids or absolute positioning. No DOM reparenting, so existing input state, focus, and React component identity are preserved.
- One ResizeObserver and one MutationObserver per Admin workspace; updates are coalesced with requestAnimationFrame. Cleanup cancels pending frames and releases observers on close. No new dependencies, polling, or backend requests.
- Common Admin layouts (feature/shape/template groups, settings, connector/integration groups, user/group cards, overview/system, backup and maintenance) share the controller. LDAP related cards retain their logical grouping with a uniform gap. Full-width headings, notices, expanded user/group editors, and wide data tables intentionally span both columns; some whitespace before such a barrier or at the bottom of a shorter column is unavoidable.
- On narrow widths the standard single-column CSS Grid remains. Existing database paging, permissions, and lazy loading are unchanged.

## Verification
- `python scripts/check-admin-masonry.py`: 140 combinations of 14 representative layout families, five viewport widths, two themes, including dynamic collapse and card append where masonry is active. Additional full-width editor, DOM focus identity, responsive resize and cleanup checks passed.
- Strict standalone TypeScript checking of the masonry controller and syntax transpilation of all six changed TS/TSX files passed.
- `npm run build` attempted; blocked by missing `vite/client` in this environment. Full React application / Docker build and live backend end-to-end testing not verified.

No database migration or added npm dependencies. Update using `docker compose up -d --build app` while preserving existing volumes and `.env`.
