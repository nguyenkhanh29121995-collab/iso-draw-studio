# Iso Draw Studio 1.28.0

## Upgrade
No database migration and no new environment variables. Rebuild the `app` service (frontend and server change together: the Admin panel asks `GET /api/admin/users` for the new `accounts` status; an older server ignores it and would list guests too). Existing projects, settings and account preferences are kept. People who had Layers or Comments open on the right find them as tabs of the left panel.

## What people will notice
- Left panel: Shapes / Layers / Comments tabs. Right panel: Format only. Below 1440 px one side panel shows at a time — Settings → "One side panel at a time on screens narrower than 1440 px" turns this off.
- Timeline, Tour and "Add a tour stop" are in the "▾" next to Present (they were chips on the canvas). The minimap starts folded as a "Map" button.
- Inspector tabs that do not fit are under "⋯" at the end of the tab row. Issues is on the page inspector (click empty canvas).
- First visit: a four-step introduction instead of the full guide (the guide is still under ? on the rail).
- Admin: 12 menu entries with tabs inside some of them (System status is a tab of Overview; Sign-in & connectors a tab of Security settings; Integrations and Backup tabs of Maintenance & backup). Closing with unsaved changes, locking an account and trashing a project ask first.

## Manual acceptance tests
1. 1366×768: open the app — the shape library shows, Format is closed. Select a shape: the floating toolbar has "Format"; it opens the Format panel and closes the library. Turn the setting off: both panels stay open.
2. 1280×720 with both panels: the page tabs and "+" are not under the zoom controls; the extra view buttons are under "View options ⋯".
3. Right-click a shape in Vietnamese: a quick row (Cắt, Sao chép, Nhân bản, Xoá) and no English labels.
4. Phone (390 px): select a shape near the bottom, open Format — the shape moves above the sheet; the tool strip fits.
5. Admin: change a limit and press × — Save and close / Discard changes / Keep editing. Lock an account — a confirmation appears; Cancel keeps it unlocked. Overview → click Guests: Users opens filtered to guests.
6. Phone Admin: the menu is a grouped dropdown; Users and Projects show as cards.

## Test limits
Unit, server and browser tests were run in a container with software WebGL (see CHANGELOG). Real PostgreSQL (the `accounts` filter SQL is only type-checked and unit-tested on the memory store), Safari/iOS and physical tablets were not tested.
