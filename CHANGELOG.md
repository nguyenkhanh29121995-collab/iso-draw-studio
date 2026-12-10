# 1.39.2 — Files left over from an older version no longer break the build

Unzipping a release over an older folder keeps the files the older one had and the new one does not. When such a file no longer matched the rest (e.g. src/state/aiBridge.ts and src/ui/AiAssistants.tsx from another copy), `npm run build` — and so `docker compose build` — stopped with TypeScript errors, though nothing used the file.

- The app is type-checked from its entry points (src/main.tsx and the layout worker) and what they import, like the bundle itself (tsconfig.app.json: the same 223 files as before when nothing is left over). The server is compiled the same way from src/main.ts and src/migrate.ts (new server/tsconfig.build.json: the same 53 files). Leftover files that nothing imports are ignored. `npm run typecheck` and the editor still check everything.
- Each release lists its files in release-files.txt. Before every build (`prebuild`, also inside Docker), scripts/check-stale.mjs lists the files under src/, server/src/, server/migrations/ and mcp/ that are not in it, and how to tidy them: `node scripts/check-stale.mjs --move` moves them (never deletes) to ../<folder>-leftovers/<date>/, keeping their paths. Migrations that are not from the release are pointed out, because the server would run them. The check never fails a build.

# 1.39.1 — The selection toolbar stays next to what you clicked

- Clicking a block near the top of the view put the small dark selection toolbar in the far top-left or top-right corner of the canvas, away from the block. It now goes below the selection when there is no room above, and only when neither fits (a selection taller than the view) stays at the top edge — still centred on the selection (CanvasView.tsx › SelectionToolbar).

# 1.39.0 — Language switch without a reload, fewer round trips for Claude, interface fixes

Client and MCP server changes; no migration. Update the `mcp/` folder on the computers that run Claude Desktop (its tool list changed).

- **Changing the language no longer reloads the page** (i18n.ts › switchLanguage, main.tsx › Root). The words load first, then the whole interface re-renders in place: the diagram, the camera, the selection, open panels and dialogs stay. About 1 s the first time (the words download), instantly after. A switch from another device (account preferences) goes the same way. The `<html lang>` follows. Also fixed while checking: shape names in the Shapes library were always in English (the search already matched both).
- **MCP: `edit_diagram`** — blocks (with `ref`s), connectors between refs or ids, updates, moves, connector changes, deletions and an automatic layout in ONE call: one round trip for Claude, one row in the AI activity panel, one Undo for the person. All or nothing. Deletions in it ask for approval above 5 items, like the single tools; blocks someone has selected are refused (`conflict`).
- **MCP: `get_page` is compact and paged** — a table (columns once, one row per block) and 300 blocks at a time with a `next` offset. A 1,000-block page was 165 KB in one answer (≈ 45,000 tokens of Claude's context); now the first answer is 41 KB (300 blocks and their connectors), each block ~35 % smaller. Answers are no longer pretty-printed JSON. The server's instructions to Claude now recommend edit_diagram and say what to do when stopped or declined.
- Measured on the server: a write on a 1,000-block page takes ~6 ms (most of it outside the live document); the MCP latency the person feels is Claude's round trips, which edit_diagram cuts.
- **Interface fixes** (found with an automated scan of 4 screen sizes × 2 languages × 2 themes × 30 surfaces for clipped text, controls off-screen and controls covering each other):
  - The library's "Comments" tab was cut under the dock button in English; the tabs and the header are tighter and fit at every width.
  - On tablets and phones the timeline's time axis was ~18 px wide with all its labels on top of each other: the track-name and "total" columns now give way to it.
  - On phones, opening the timeline or the simulation while Shapes / Layers / Format was up left it hidden under that sheet: the sheet now closes.
- **Start-up:** the 500 solid icons (411 KB) download a moment after the page is up instead of with it (icons in diagrams appear as soon as they arrive; exports and the icon picker wait for them as before); two layout reads during the first render are gone (the library's scroll restore when there is nothing to restore, the inspector's tab measuring — the ResizeObserver already does it after layout). JavaScript before the first frame 2.25 → 1.84 MB; first label on a 4× slower CPU ≈ 2.5 → 2.35 s.
- **Tests:** new server/test/mcp-edit.test.ts (edit_diagram with refs, one change undone and redone as a whole, deletions with their connectors, all-or-nothing; get_page table and parts); e2e/mcp-live.spec.ts adds edit_diagram through the real MCP client (one row, one Undo) and the compact get_page; e2e/i18n.spec.ts switches English ⇄ Vietnamese with no reload (state kept, library names follow).

# 1.38.0 — Watch Claude Desktop work on your diagrams, live (MCP)

Server changes: migration `020_mcp.sql` (run at start, as before); new feature switch `ai.mcp` (on by default). Deploy the server and the client together. The new `mcp/` folder is the MCP server that Claude Desktop runs on the person's computer (see mcp/README.md).

- **MCP server for Claude Desktop** (mcp/index.mjs, stdio, `@modelcontextprotocol/server` 2.5). 15 tools: list_projects, get_project, get_page, find_blocks, list_shape_types, get_activity, add_page, add_blocks (with `ref`s and automatic placing), update_blocks, move_blocks, delete_blocks, add_connectors, update_connectors, delete_connectors, auto_layout. Each call goes to `POST /api/mcp/call` with a personal token (`imcp_…`, stored hashed, revocable; accepted only on the MCP routes) and runs with that person's rights: view-only projects, locked pages and shapes blocked by the admin are refused. New blocks match the editor's own defaults (all 1,051 shapes checked by a test).
- **Live on the canvas.** Changes are applied to the live collaborative document (server/src/collab.ts › mutate), so everyone with the diagram open sees blocks and connectors appear as Claude adds them, with no reload. Claude's cursor with what it is doing, rings around the blocks it works on and a light pulse where they changed; **Follow AI** moves the view and the page to where Claude works; **Visual effects** turns the cursor and pulses off.
- **AI activity panel** ("AI" chip in the top bar): connection status (connected while Claude Desktop keeps the server running), session, the call in progress, a timeline of every call with status (running, waiting for you, done, warning, error, stopped, declined), duration, and on click its input and output. Secrets are masked (keys like token, password, secret, cookie…) and long values cut. Only what MCP reports is shown — Claude's reasoning does not go through MCP. History is kept 30 days.
- **Events:** no polling. Each call is recorded with a session id, an action id and an ordered sequence number, and its start and end are pushed over the existing presence WebSocket (batched every 40 ms per connection, relayed between server instances over the existing bus). After a reconnect the panel fetches only what came after the last sequence number it has.
- **Control:** Stop / Resume (after Stop every call is refused and Claude is told to ask the person first); Undo / Redo of one action (anything changed since by someone else is left alone, and the action says so); Retry of a failed call and Replay of a successful one, as new actions; **Roll back session** puts the project back as it was before the session's first change (a version is saved before that first change, and the current state is saved before rolling back). Deleting more than 5 items at once waits for Allow / Decline in the panel (declined after 2 minutes). A block someone else has selected right now is not changed (`conflict`).
- **Performance:** 300 calls back to back reach the browser in about 1 s (3 ms each through the real MCP client); the panel keeps the last 600 actions and draws 80 rows (more on request); with the panel open or closed the longest main-thread task stays the same (130–180 ms with the software WebGL of the test machine, from drawing the moved block).
- **Tests:** new server/test/mcp.test.ts (memory store and PostgreSQL: live edits seen by another tab, order, undo/redo with a stale item, approval, stop, retry/replay, catch-up after a sequence number, masking, rights, rollback, revoked tokens), tests/core/mcp-node-factory.test.ts, and e2e/mcp-live.spec.ts (the real MCP client over stdio against the editor: live blocks and connectors, decline, undo, stop/resume, a 300-call burst, rollback). Fixed on the way: the panel's "Show" buttons used a class name that the drag preview also uses, which put them in the page's top-left corner.

# 1.37.4 — Steady labels when zooming; Alt/⌥+click opens a link

- **Labels no longer jump when zooming across 45 %.** Below 45 % zoom the subtitles and plain badges were removed (`display: none`): every card label shrank by ~20 px in one frame, so its title jumped (labels are centred on their anchor), and in 2D a title could swap sides (the "Relational DB" title moved 60 px). They now fade out and keep their space (styles/parts/05-palette-admin.css). Measured over a smooth zoom in and out on the Architecture template: 25 size jumps and 2 position jumps → 0.
- **Ctrl/⌘+click selects a block that holds a sub-diagram (or any link); Alt/⌥+click opens it** (interaction/controller.ts). Ctrl/⌘+click used to open the link on linked blocks and toggle the selection on all others, so linked blocks could not be added to a selection. The link opens when the button is released without a drag, so Alt+drag still orbits the 3D view — also when the press lands on one of the block's connection dots (it used to open right away there). Tooltips, the context menu, the sub-diagram preview card, the Data panel and new sub-diagram / template blocks say Alt/⌥+click; blocks made before keep their old tooltip text.
- Also measured: at a 3D ⇄ 2D switch the page is rebuilt for the new mode in one frame while the camera turns over ~0.5 s, so label sizes change at once (3D and 2D labels have different size limits). Not changed here: smoothing that needs a cross-fade between the two scenes.
- **Tests:** new e2e/link-modifiers.spec.ts (2D and 3D: Ctrl+click selects and deselects a sub-diagram block and stays on the page, Alt+drag orbits without opening, Alt+click opens; 16 of 16 repeated runs). Unit 437 passed; end-to-end 78 passed.

# 1.37.3 — 3D ⇄ 2D without the freeze and the label jump

Reported with a rAF recorder, MutationObserver and PerformanceObserver: right after the 3D → 2D click the page froze for 260–290 ms (long tasks of 79 and 179 ms), and the camera tween then moved the whole frozen time at once — a block label jumped 135 px, then 180 px, and glided back over 500–700 ms. 2D → 3D the same (311 ms, ≈ 140 px).

- **Freeze: every shader was compiled again at each switch** (5–8 programs; the JavaScript part of the switch is ≈ 55 ms). Two causes, both fixed (render/SceneRenderer.ts):
  - The sun's shadows were switched with the mode, and whether a light casts shadows is part of every material's shader. The sun now keeps casting in both modes (pages that are not heavy). 2D still shows no shadows: flat shapes do not cast, and the shadow map is redrawn once (empty) instead of every frame.
  - The shaders of the mode just left were deleted with its blocks. One material per compiled shader is now kept (a few dozen at most, released with the canvas), so a switch reuses the shaders of the last visit. Shaders compiled per switch: 5–8 → 0; first frame after the click 96–102 → 43–64 ms with the software GPU of the test machine.
- **Jump: the camera tween's step is at most 1.25 × the recent frame time.** It used the time since the last frame (up to 50 ms), so the first frame after a freeze moved 45 % of the tween instead of ≈ 15 %. The average follows the device (a frame counts as at most 100 ms), so a device whose frames are all slow keeps its pace.
- Checked: each label is drawn exactly where the camera of the same frame puts it (0 px off), so the jump was the camera step and not a late label pass. The 55 labels are still built again at a switch (their size limits differ between 3D and 2D); this costs a few milliseconds.
- **Tests:** new e2e/mode-switch.spec.ts — no shader compiled by a switch after one visit to each mode, and the first camera step after a 280 ms freeze stays within a normal step (both fail on 1.37.2). Unit 437 passed; end-to-end 76 passed (visual 3D and 2D unchanged).

# 1.37.2 — Connector flow runs on its own again

- **Fixed:** the moving dots on connectors only moved while the pointer moved over the canvas (since 1.37.0). The 30-frames-a-second cap for the flow on large pages was decided after the dots were placed, so a frame with nothing else animating skipped them; the pointer's hover lift was what made them move. The cap is now decided first (render/SceneRenderer.ts).
- **Tests:** new e2e/flow-idle.spec.ts — the dots move with no pointer input on a 12-block and a 400-block page (both fail on 1.37.1). Unit 437 passed; end-to-end 74 passed.

# 1.37.1 — Lighter blocks, faster page building, smoother zoom and drag

Client only; no data or server changes. Measured on a 1,000-block page with the real renderer (the test browser draws in software, so drawing time there follows the triangle count).

- **Fewer triangles for the same look** (render/shapes3d.ts › curveSegs). Rounded corners used 12 points per curve whatever their size; the count now follows the length of the outline's longest curve (a block corner gets 4, a cloud or a large pill keeps 12; sketch-style blocks keep 12, their pencil outline takes its wobble from many short edges). Cylinders 40 → 32 sides, their rings 6×48 → 4×32. Drawn triangles 849,000 → 488,000 (-43 %); close-ups at 220 % zoom match, and the visual tests pass unchanged.
- **Building a page is 40–45 % faster** (2.5 s → 1.4 s for 1,000 blocks). Outline edges (EdgesGeometry, which hashes every vertex as text) were the largest cost; they are now kept by the geometry's content, so blocks of the same shape and size share the work (each still gets its own copy, so nothing outlives a block). Shader compile logs are no longer read outside development (reading them waits for the GPU driver).
- **2D zoom: JavaScript per frame -45 %** (2.4 s → 1.3 s over the test).
  - The rulers drew their numbers on canvases in the page, which made every redraw wait for a style recalc of the whole page while 1,000 labels moved (≈ 10 ms a frame). They are drawn off-screen and copied in.
  - On large pages (over 200 blocks), title placement and text auto-fit wait until the zoom has been still for 140 ms; labels keep following the zoom meanwhile.
- **Dragging on large pages: 2,104 → 156 draw calls** (render/staticBatch.ts). A changed block used to take its whole merged tile apart until it was quiet again, so dragging 50 blocks drew every block of every tile they touched on its own. Now only the changed blocks leave the merged mesh (masked off it), and the tile merges again once quiet. The drag test took 64 → 42 s.
- **Tests:** unit 437 passed (new: a changed block leaves its tile merged, with its old triangles masked); end-to-end on the production build 72 passed, visual 8 of 8.

# 1.37.0 — Faster canvas, faster admin lists, panels out of each other's way

Server changes: migration `019_admin_project_order.sql` (run at start, as before). Deploy the server and the client together.

- **Canvas frame time** (render/SceneRenderer.ts, render/labelLayout.ts, render/staticBatch.ts). Measured on a 1,000-block page with the real renderer; GPU time is left out because the test browser draws in software.
  - The canvas position is read once per frame (`canvasRect()`), not on every pointer test, edge test and label: orbiting spent 29.4 s → 76 ms in `getBoundingClientRect` over the run.
  - Static batching merges blocks of different colours (the colour is kept per vertex) and also merges flat transparent shapes: 894 → 154 draw objects in 3D; in 2D it is now on as well: 6,703 → 139 draw calls.
  - 2D title placement looks up only the nearby titles, blocks and connector segments through a grid instead of all of them (same result, checked against the old search at three zoom levels): 1,392 → 183 ms over the run. Labels are measured after all writes in one pass, and the auto-fit of titles runs one layout per round for all labels at once: 1,216 → 551 ms.
  - Flow packets use a lower-detail shape when zoomed out; a pointer moving with no button pressed no longer forces a redraw; on large pages (over 200 blocks) the flow animation is capped at 30 fps.
  - The rulers redraw only when the view, size, guides, cursor or theme change.
- **Admin lists on PostgreSQL** (50,000 people, 97,500 projects, 20,000 share links):
  - Users CSV export: 13.3 s → 0.7 s (pages of 10,000 instead of 500; every page recounted the status chips and went through a deeper OFFSET).
  - Users list: 153 → 36 ms. The status counts compare guest addresses as text (citext LIKE lower-cased every row: 118 → 38 ms), and only the groups of the people on the page are read. A person's summary card: 29 → 3 ms.
  - Projects list: 83 → 6–8 ms in every sort (last change, size, name), with or without the trash: new indexes in that order (migration 019), and the count no longer joins the owners.
  - Share-link search: 124 → 35 ms; the project name and the owner's and creator's emails are each looked up through their trigram index (same matches: names are still not searched; % and _ are literal now).
- **Panels out of each other's way** (styles/parts/14-panel-dock.css), found by a new automated check of covered, off-screen and clipped controls in the editor, every dialog and every admin section, on desktop, tablet and phone:
  - Tablets: the simulation/timeline panel and the empty-page card no longer extend under the side panels floating over the canvas (the panel's dock and close buttons were hidden under the Format panel).
  - The minimap moves to the top corner while the panel is docked at the bottom or floating, and to the left when it is docked on the right; the camera picker moves to a free corner when the panel is docked at the top or on the right; the empty-page card steps aside while the panel is docked at the top or on a side.
  - Phones: a project name without spaces in the trash no longer pushes the Restore and Delete buttons out of the dialog.
- **Vietnamese:** the trash rows ("deleted … · n page(s)"), its delete confirmation and about 20 notifications built from parts (imports, copied shapes, created pages, image errors, signed in as …, replaced matches) were shown in English.
- **Tests:** unit 436 passed. Server 163 passed in memory, 170 on PostgreSQL 16 (new: share search, memberships of given people, project order with and without the trash). End-to-end on the production build 71 passed, 1 timing-sensitive drag test failed once under load and passed 3 of 3 alone; live collaboration 2 passed.

# 1.36.1 — Handles under panels; one corner for both tabs

- **Selection handles no longer draw over panels.** The handle layer (resize and rotate handles, the blue quick-connect arrows, a database table's fold and delete buttons) was at the same level as the simulation panel (z-index 7), so a selected block under the panel showed its handles on top of it. The layer is now under everything floating over the canvas (rulers, minimap, the simulation overlay and panel, the timeline: 6–10) and still above blocks, labels and the marquee (1–4). Checked with every block selected under the panel, on a diagram and on a database page: no handle is the top element inside the panel.
- **The simulation/timeline panel has the same top-right corner in both tabs** (ui/MotionTabs.tsx › MotionCorner): where it is docked, and close. The simulation tab had no close button, and its dock button only once the page had a simulation, so both came and went when switching tabs; the timeline had its own. The simulation tab's close button closes the panel like the timeline's.
- **The empty simulation tab** ("No simulation on this page yet") now has the same first row as the others — the move grip, the tabs, the corner — and the same height grip and height, so switching to it moves nothing either. Measured in the bottom, top and right docks: the tab bar and the corner are at the same place in all three states.
- Unit 435 passed; end-to-end on the production build 72 passed.

# 1.36.0 — Words in the simulation video, fast admin search and totals, a lighter start

Server changes: migrations `017_admin_search_combined.sql` and `018_admin_totals.sql` (run at start, as before). Deploy the server and the client together.

- **The simulation video has the call names, answers and status chips** (render/simTagPaint.ts). On screen they are HTML over the 3D canvas, which a recording does not see; each video frame now paints them too, in the same look (a tag with a dot in the flow's colour, a dashed tag for the reply, a coloured chip that rises and fades). The screen and the video share the placement (tags in one place stack) and the chip's motion. Checked by exporting a two-step video in Chromium and reading frames back.
- **Admin searches use an index on PostgreSQL** (migration 017).
  - People ("name or email") and the audit log ("who or what") are now matched as one expression — the two fields joined by an invisible character — with a trigram index on it. The OR of two LIKEs could not use the separate indexes from 016 and scanned the table.
  - Project search finds the matching ids first (project names, owners' names and emails, the exact id), each through an index, then reads the page by id.
  - On PostgreSQL 16 with 50 000 people, 50 000 projects and 200 000 audit rows: people 35 → 0.2 ms, projects 75 → 0.8 ms, audit 69 → 0.35 ms.
  - The project and audit searches now take % and _ literally, like the people search did (an "_" matched any character).
  - 016's two per-column people indexes are dropped (replaced). Skipped where pg_trgm is not available, as before.
- **The admin overview's totals are kept as they change** (migration 018).
  - Statement-level triggers on people, projects, versions, files and sessions append (key, delta) rows; nothing updates a shared row, so saves at the same time never wait on each other. Reading sums a small table; it is folded into one row per key once it passes 500 rows, and set against a full count every 6 hours (in one REPEATABLE READ transaction, so changes made meanwhile are kept).
  - On the same data: reading the totals 55 → 0.4 ms. A project save costs about 0.05 ms more (500 saves: 36 vs 13 ms; a 1.2 MB project's JSON is not read). The overview's shared answer is now 2 s instead of 10 s.
- **A lighter start** — the main script is 912 → 769 kB (295 → 244 kB compressed, -17 %). Downloaded when first used instead:
  - the template builders, the showcase and the text importers (a small list of the templates' names and descriptions, core/templateMeta.ts, is what the app needs at start; a test checks it against the builders);
  - the SVG writer (exports, the sub-page preview card);
  - the simulation's drawing layer and its on-canvas words and numbers;
  - the comment pins (once a page has a comment), the Comments tab, the Data and Issues tabs.
- **Styles reorganised:** 13-simulation.css (530 lines) is split into simulation (13), the panel and its docks (14-panel-dock), admin (15-admin-v134) and shared pieces (16-shared-ui), in the same order. Removed the rules for the simulation panel and the timeline open together (gone since 1.35.0), an empty comment, a side-dock width overridden right after it, and the unused `timelineDock` setting. Measured panel and presentation bar positions are unchanged in every dock.
- **Fixed while testing:** in development (Vite dev server), the app did not start after the lazy Data/Issues tabs were added — `lazy(...)` was written above the line importing it, which Vite's development transform turns into a not-yet-initialised constant (the production build was not affected). A unit test now checks every source file for this.
- **Tests:** unit 435 passed (new: template list, tag placement, lazy order). Server 160 passed in memory, 167 on PostgreSQL 16 (new: the three searches with % and _, the stored totals after every kind of change, folding and recount). End-to-end on the production build 72 passed; API specs 11 passed, the same 3 as in 1.33.0 fail in this container; live collaboration 2 passed.

# 1.35.3 — A presentation bar of one length

- **The Present mode bar keeps one length** on screens wider than 760 px: min(1080 px, the window less 32 px). It used to grow and shrink with the page name, the simulation step title and the tour stop, and when a page had no simulation, so its buttons moved under the pointer while stepping through.
  - The page name and the step title share the space left between the buttons equally; longer text ends in "…" and the full text is in the tooltip (the page name now has one too). The tour stop has a 200 px slot.
  - So the buttons after them stay put while stepping and changing pages. Checked over four steps and three pages at 1440 and 1100 px wide (1080 and 1068 px every time).
  - Phones keep the scrolling bar.
- Unit 431 passed; end-to-end specs that use Present mode 8 passed.

# 1.35.2 — The panel's tabs stay put

- **Switching between the Simulation and Timeline tabs no longer moves the panel** (ui/motionHeight.ts). The two tabs had different heights (simulation 460 px, timeline 270 px), and the panel is anchored at the bottom, so its top edge — with the tab bar — jumped 190 px.
  - Both tabs now share one height: the timeline's saved height, 360 px by default (was 270). The simulation's step form scrolls inside it.
  - The simulation tab has the same height grip on top as the timeline; dragging either tab's grip (or ↑ ↓ on it) sets the height of both. A folded simulation panel is just its bar, as before; side docks stay full height.
  - The tab bar is at the same spot in both tabs, docked at the bottom, top, left or right. The two rows' gaps differed by up to 5 px.
- **Side docks:** a timeline docked on the right showed on the left, and was wider than the simulation tab on the same side. The 1.35.0 rule that aligned the bottom dock also set both side edges; side docks now keep only their own edge, and the width limit is the same as the simulation's.
- **Tests:** the end-to-end tab check also compares the top edge and the tab bar position. The timeline layout unit test uses the new default height. Unit 431 passed; simulation, UI and timeline end-to-end specs 13 passed.

# 1.35.1 — Admin search fixes

- **The section search stays while the menu search is used.** Typing in the admin menu's "Find a setting" box hid the search box of the open section, and the section's sub-tabs. The menu search only narrows the menu, so both now stay.
- **The section search counts what it shows.** A group found by its title that holds only buttons (Maintenance → "Test email") showed but was counted as no match. Such a group now counts as one result, and a row of buttons inside a group (`.asub-body > .acts`, e.g. "Send a test alert") can be found by its labels.
- **The menu search box draws one focus ring** (on the box), not a second one on the input inside it.
- Unit 431 passed (one new test for the count).

# 1.35.0 — Simulation and timeline in one panel

- **One panel, two tabs** (ui/MotionTabs.tsx). The simulation and the timeline are tabs of one panel under the canvas: "Simulation | Timeline" at the start of its top bar.
  - They share one dock (`settings.simDock`), one position and one width (float id `simPanel` / `simPanel.side`), so switching tabs never moves the panel, also after it was moved or resized. Docked on a side, both are 460 px wide.
  - Only one is open at a time, however it is opened (menu, Alt+S / Alt+T, the tabs, a script): a store rule closes the other. The 1.32.2–1.34 layout with both open, the timeline stacked above the simulation, is gone, and with it the case where a folded simulation panel hung above the timeline.
  - With only one of the two features allowed (admin), the tabs are not shown.
  - The timeline's own saved width no longer applies; its saved height and label column do.
- **Folding the step form glides** the panel to its new height (FLIP, 220 ms; none with reduced motion) and it stays at the bottom. The 1.34 gap that held the top bar under the pointer until it left is removed: it could leave a folded panel in the middle of the canvas, then jump.
- **Tests:** the "both open" end-to-end check now checks that the timeline takes the simulation panel's exact place (also after a move), that the tabs switch back, and that folding keeps the bottom edge still before and after the pointer leaves. The timeline width unit test checks the shared width. Unit 430 passed; simulation, UI and timeline end-to-end specs 13 passed.

# 1.34.1 — Timeline dock button

- **The timeline's dock button no longer sits on "Loop".** The header was meant to keep room on the right for the dock and close buttons (`.timeline-head { padding-right: 76px }`), but the more specific `.timeline-body .timeline-controls { padding-right: 44px }` won, so a row long enough ran under the dock button. The room is now set with a selector that wins (84 px), and the dock button stays at the top right next to the close button. Checked at 1440 and 1180 px wide, docked at the bottom and on the right.
- "Loop" in the timeline is translated.

# 1.34.0 — Simulation calls, dock layouts, admin search and switches, lazy version list

- **Labels under a block** (core/types.ts `LabelPosition` 'under'). A block's name can sit on the ground just in front of it in 3D, besides on the front edge of the top ("Below"). SVG and draw.io export treat it as below. Inspector and context menu offer it, with a tooltip for each.
- **The simulation shows the calls themselves** (render/simLayer.ts, ui/sim/SimOverlay.tsx):
  - A flow can be carried by a person, a document or a letter instead of a packet (`SimFlow.carrier`). The person stands, faces where it walks and bobs a little (not with reduced motion).
  - The flow's name ("GET /products") rides over its leading packet. A tag can ride with the reply (`replyLabel`, e.g. "200 · 18 ms").
  - Where a call lands, a status chip pops up and fades: the flow's own text (`arrivalText`, e.g. "503 Busy", "MISS") or a default from what happens on arrival (200 OK, Failed, Queued). Green, red, amber or grey.
  - A "Calls" log under the numbers lists the last six calls (from → to, call, result) with running ✓/✕ counts for the step. It restarts on a seek or a new step, and is hidden on phones.
  - Tags are moved each frame directly in the DOM from a small pool, and stack instead of overlapping.
  - The flow editor has a row for the carrier, the call, the answer on arrival and the reply tag. The new fields are kept on save and reload (`normalizeSimulation`), and pass through live editing unchanged.
  - The "Overload and scaling" and "Cache and database" templates use them (a user walking GET /products to the database, "MISS" at the cache, "503 Busy" on the overloaded server).
- **Dock layouts** (ui/DockMenu.tsx):
  - The simulation panel and the timeline can sit at the bottom (movable, as before), the top, the left or the right. Side docks are full height, 420 px (simulation) and 540 px (timeline), and keep to under half of the stage.
  - The shapes and format panels can swap sides (`settings.panelSides`), on desktop.
  - Cards on the canvas (numbers, guide) move sideways past a tall side panel; the canvas insets count it as a side inset.
- **Panels let go** (ui/useFloatDrag.ts): a drag or a resize is followed on the window, and Escape or leaving the window cancels it and puts the panel back. A press on the grip is handled once.
- **Simulation panel fixes:**
  - The step form is a grid, so its sections no longer overlap or leave large gaps.
  - Folding keeps the top bar where it was while the pointer is over it.
  - The dropdowns use the app's own Select everywhere in the panel, the step form, the timeline and the admin panel.
- **Template, shortcuts, settings and projects dialogs** keep one size across their tabs.
- **Admin panel:**
  - **Search in every section** that had none (Overview, System, Features, Limits, AI, Security, Sign-in, Appearance, Maintenance, Integrations, Backup, Messages, Templates & libraries) (ui/admin/SectionFilter.tsx). Accents are ignored ("mo phong" finds "Mô phỏng"). A group whose title matches keeps all of it; a group with nothing left is hidden; collapsed feature groups open while searching. Content that loads later is filtered as it arrives.
  - **Simulation has its own switch** (`presentation.simulation`, server and client), separate from the animation timeline, so it can be turned off for everyone, a group or one person like every other feature. When off, the menu entries, the panel, the shortcut and simulation in Present mode are gone; a running simulation stops. Missing in older stored settings means on.
  - **One loading look** (ui/Loading.tsx): a spinner in the accent colour, and placeholder rows where rows are coming. Used in every admin screen, the version list and while a dialog is first downloaded.
  - **More room:** table cells 10×14 px (8×12 in compact tables), toolbars and grids no longer touch (the shapes toolbar and the group cards), the catalogue grid lines up with the card above it, the people table's headers wrap instead of being cut.
  - **Faster on large servers:** the overview totals (which add up every project and version size) are shared for 10 s instead of recomputed every 3 s. New migration `016_admin_search.sql`: trigram indexes for the "contains" searches on people and projects, when the database allows `pg_trgm` (skipped otherwise), and a partial index for trashed projects.
- **Version history loads as you scroll:** placeholder rows on open, a spinner while older versions load, rows rendered only when on screen. The next page is fetched whether the list or the dialog is what scrolls.
- **Tests:** section search (jsdom), the new flow fields, the sideways card move. Unit 430 passed. Server 156 passed (161 against PostgreSQL 16). End-to-end on the production build: 68 passed in one run, plus the perf and visual specs alone (with 3 workers in this container they missed their timing and pixel thresholds). Admin, scale and sharing specs against the API: 11 passed; 3 fail in this container exactly as they do with 1.33.0 (they need Redis and a database superuser, as in CI). Live collaboration specs: 2 passed.

# 1.33.0 — Large pages, short screens, phones, faster start, CI

- **Static batching on very large pages** (render/staticBatch.ts).
  - On 3D pages with more than 200 blocks, the still blocks and connectors are merged per square tile of the canvas and per material: one draw call per tile and material instead of one per mesh.
  - Every merged vertex carries its item's number and each tile has a small mask, so an item that moves (hover lift, an animation, a container carrying it) is dropped from the merged mesh by the vertex shader and drawn on its own, at once.
  - An edited item makes its tile merge again once things are quiet (one tile per frame at most).
  - Merged parts move to a layer the camera does not draw, instead of being hidden, so what hangs under them (outlines, ink shells) keeps drawing. Rays that must hit them enable all layers.
  - Batching is suspended while a timeline or simulation plays, and off in 2D and on small pages.
  - Effects, tables and faded meshes stay out of the merge. Semi-transparent outline lines are merged (same colour and opacity blend alike in any order).
  - All animated packets of a page are one InstancedMesh, coloured each frame from their connector's packet material (kept on a hidden mesh in the connector's group, so tints still reach it).
- **Measured in Chromium with software GL:**
  - A 2,000-block page: 16,621 → 686 draw calls per frame (22,783 in 1.31.0).
  - A mixed 600-block page: 1,253 → 282.
  - Batched and unbatched frames compared pixel by pixel (still, after an edit, while a block is lifted by hover): they differ only by anti-aliasing (≈ 40 pixels by more than 60 levels).
  - Drag time on the 2,000-block page is still bound by software GL in this container (~1.6 s per step; JS ~0.4 s). It was not measured on a real GPU.
- **Short screens with the timeline and the simulation panel open:** they share the height so the canvas keeps about 40 %. At 1366×768 the drawing had 33 px left, now 253 px; at 1280×720, 10 px → 233 px.
- **Cards keep out of each other's way** (ui/sim/useAvoid.ts):
  - The numbers, the legend and the step guide move below a panel moved over their corner.
  - The guide's height stops above a panel under it, so with both panels open it no longer reaches over the timeline.
  - A guide the user moved keeps its place.
- **Phones:**
  - The timeline and the simulation panel take turns (on wider screens both can be open).
  - On touch screens their buttons, tabs and grips are at least 40 px. Most were 28 px; the timeline height grip was 9 px.
  - "Add keyframe" is translated.
- **Faster start:**
  - The 500 solid "fa-" icons (≈ 400 KB) are their own download, started at once next to the app. Icons, the library and the 3D blocks redraw when they arrive, and exports wait for them.
  - The dialogs are loaded on first use, or when the browser is idle.
  - Main bundle 1,363 KB → 891 KB.
  - Time to a ready canvas with a 4× slower CPU: 2.17 s → 2.05 s; DOMContentLoaded 913 → 820 ms.
- **Tour stops** asked for before the canvas is ready wait for it instead of doing nothing. This also made `tour.spec.ts` fail now and then on a busy machine. The test now also waits for each stop.
- **CI** (.github/workflows/ci.yml):
  - End-to-end runs against the production build on the desktop, tablet and phone projects.
  - The two live-collaboration specs run with the API.
  - A failing test is retried once on CI and reported as flaky.
  - The unit tests include a translation check (scripts/i18n-check.ts; `npm run i18n:check`): every interface string has Vietnamese and none is translated two ways. It found one: "To" meant "send to" in broadcasts and "until" in the audit filter, so the audit filter showed "Gửi tới". It now uses "Until".
- Validation:
  - Typecheck and build pass.
  - 425 unit tests pass (17 new: static batching, room for cards, phone sheets, delayed tour stop, translations).
  - Server tests: 156 pass.
  - End-to-end tests: 72 pass on desktop, tablet and phone. The live collaboration tests pass with the API.

# 1.32.3 — Shape categories only in the Shapes panel

- The All / Flowchart / Architecture / General filter is no longer in the top bar. The Shapes panel has the same filter, so on wide screens the two were on screen at once. Its CSS rules are gone too.
- Validation: typecheck and build pass; 413 unit tests pass; end-to-end tests: 72 pass.

# 1.32.2 — Panels: resize from both edges, move the timeline, open both, tabs that stay put

- **The simulation panel and the timeline take their width from either edge.**
  - Drag the strip along the left or right side; the other edge stays where it is, as far as the canvas allows.
  - With a strip focused, ← → change the width (Shift: bigger steps). Double-click or Home goes back to the default width.
  - The width is remembered (useFloatDrag `minWidth`). A width saved by an older timeline is kept.
  - Minimum width: 560 px for the panel, 500 px for the timeline.
- **The timeline moves** like the simulation panel: drag its handle (⠿) or the empty part of its first row; the arrow keys move it, double-click or Home puts it back; its place is remembered.
- **The timeline and the simulation can be open together.** They used to close each other. With both open, the timeline stands right above the simulation panel and its height is kept within the room left; if the panel was moved away from the bottom, the timeline stays at the bottom.
- **Tabs that moved under the pointer:**
  - The simulation panel is anchored at the bottom and took the height of the shown tab, so going from Text to Changes pulled the panel (and its tabs) down by up to 170 px. With the step form open the panel now keeps one height and the tab's contents scroll.
  - The step number has one width, so the tabs no longer shift when going from step 1 to step 2.
  - In the timeline, Add keyframe and Delete track are always there (greyed out until a track is picked), so picking a track no longer adds buttons, wraps the row and pushes the tracks down.
- Validation:
  - Typecheck and build pass.
  - 413 unit tests pass (timeline layout test updated, plus one for keeping an old saved width).
  - Server tests: 156 pass.
  - End-to-end tests: all pass, including a new test for resizing both panels from either edge (the other edge stays put, minimum width and canvas edge respected), moving the timeline, the default width on double-click, tabs staying in place, and opening both panels with Alt+T and Alt+S.

# 1.32.1 — Simulation: move the panels, shortcuts, softer outline, even halo, tidier legend

- **The simulation panel and the step guide can be moved.**
  - Drag the handle (⠿) or an empty part of the header. Buttons in the header keep their own click.
  - With the handle focused, the arrow keys move the card (Shift: bigger steps). Double-click or Home puts it back.
  - The place is remembered per card in this browser (src/ui/useFloatDrag.ts) and the guide keeps it from step to step.
  - A card that fits the canvas stays wholly inside it. One that does not keeps its handle in view. When a card grows for a while (the step form opening) and shrinks again, it goes back to the place the user chose.
  - A panel moved into the upper half makes Fit and the step camera keep the drawing below it instead of above it.
  - On phones the cards stay sheets and do not move.
- **Shortcuts:**
  - Alt+T shows or hides the timeline.
  - Alt+S shows or hides the simulation.
  - Alt+Shift+S starts or stops the preview. It opens the panel if needed; a page without a simulation says so.
  - The keys are listed in the shortcut help, shown in the menu next to Present and on the Preview button's tooltip, and can be rebound like the others.
  - Opening the timeline now closes the simulation panel, as opening the simulation already closed the timeline.
- **The guide card no longer piles up.**
  - A callout's kind was also its class name, and `.tip` is the app's fixed-position tooltip. A Tip was taken out of the card and drawn over its header in pale text. The kinds are now `co-tip`, `co-warning` and `co-insight`.
  - In a short card the parts no longer shrink into each other; the card scrolls, with its header (handle, step number, close) kept in view.
  - The header stays on one line: a long badge is shortened.
- **The focus outline is traced in.** A block that gets the focus has its outline drawn round from the corner nearest the viewer in 0.45 s, the line thickening as it goes, and the upright lines rising from the foot. A block that loses the focus has its outline fade in 0.3 s. Blocks that keep the focus from one step to the next do not redraw. Reduced motion: no animation.
- **The red "overloaded" halo is even and smaller.** It was a round spot stretched to 2.1× the block's size, so a long flat block got a long oval reaching far past its ends and hardly past its sides, and it did not turn with the block. It is now a shader glow that reaches the same distance (34 px) past the block's rounded footprint on every side, and turns with it. The focus glow (20 px) and the starting glow (26 px) use the same method.
- **The packet legend sits under the numbers** in the top-left corner, as small pills in the same style. It used to float on its own above the panel, at a height that changed with the panel.
- Menus announce a shortcut with `aria-keyshortcuts` instead of reading it as part of the item's name.
- Validation:
  - Typecheck and build pass.
  - 412 unit tests pass (3 new: keeping cards inside the canvas, and the new shortcuts clashing with nothing).
  - Server tests: 156 pass.
  - End-to-end tests: all pass, including a new test covering shortcuts, the tip inside the card, dragging the guide and the panel, keeping them inside the canvas, the places surviving a reload, and double-click to put a card back.
  - Old and new halo and outline compared in screenshots; the outline's trace-in checked frame by frame.

# 1.32.0 — Fewer draw calls, smoother large pages, adaptive sharpness

- **Repeated parts of a block are drawn together** (render/shapes3d.ts `batchDetails`). Parts on a shared geometry that look the same (people in a crowd, server slots, cylinder rings, faces) become one InstancedMesh. Each keeps its own material, so ghost, spotlight and alert tints work as before. A crowd went from 80 meshes to at most 14, with 1 shadow draw per colour instead of 40.
- **Connectors:**
  - The invisible "hit" tube under each connector is gone. Connectors are picked in screen space, so the tube was never used, but it still cost a draw call.
  - The animated packets of a connector are one InstancedMesh, fed from plain positions, so flow, timeline and setFlow work unchanged.
  - A connector's line pieces are batched too.
- **WebGL draw calls per frame** (Chromium, software GL), 1.31.0 → 1.32.0:
  - Cache template, step 4: 558 → 64.
  - Overload template, step 4: 452 → 82.
  - Ring template, step 2: 465 → 113.
  - A 2000-block page: 22,783 → 17,370.
- **Adaptive sharpness.** While something moves and frames come slower than ~40 a second for about a second, the pixel ratio steps down (×0.8 each time, to 0.6 of the screen's at most, never under 1). After 1.5 s of stillness it goes back to full sharpness. Fast frames climb back. Exports always render at the requested scale.
  - Measured on a 2× screen with software GL: 183 → 61 ms per frame.
  - Off in end-to-end runs. Set localStorage `isodraw.adaptiveResolution` to '0' or '1' to force it off or on.
  - The FPS meter now shows the GPU draw calls of the last frame and the current sharpness.
- **An idle canvas redraws every 2 s instead of every 250 ms.** Pictures announce when they finish loading (`onTextureReady`), which was the reason for the fast backstop.
- **Large pages: quadratic work removed.**
  - `nodeById` uses a per-array index that is checked on every hit, so it stays correct when an array is changed in place. Visibility checks (each walks up the block's ancestors) were O(n²).
  - `visualParents` (which block stands on which) tests each block only against blocks in nearby grid cells, not every earlier block. It gives the same answer as the full scan, checked against it on random layouts with rotations, huge shapes and broken sizes.
  - Connector end points (a ray cast per connector end) are cached per block, place, turn and size.
  - `connectorHeight` and `isDown` no longer scan the page.
  - On a 2000-block page in Chromium: work in `setState` per drag step 300 ms → 60 ms; opening the page 5.7 s → 4.5 s; each drag step 2.3 s → 2.0 s. What is left is the software GL in this container.
- **draw.io import** no longer scans the page for every edge label and empty group. 5000 blocks: 736 → 135 ms. **SVG export** of 5000 blocks: 601 → 320 ms.
- **No Web Worker was added for import/export.** After the fixes above, the largest test file imports in 135 ms and exports in 320 ms on desktop. Copying a document with its pictures to a worker would cost about as much as it saves.
- Validation:
  - Typecheck and build pass.
  - 409 unit tests pass (13 new: batching, adaptive sharpness, node index, linear visibility, draw.io on a large file, the grid stacking against the old scan).
  - Server tests: 156 pass, 7 skipped.
  - End-to-end against the production build: 70 pass, 0 fail, including the 8 visual snapshots.
  - Live collaboration tests pass.
  - Side-by-side screenshots of the simulation templates match 1.31.0, apart from packets caught at different moments.
  - Not measured on a real GPU or phone.

# 1.31.1 — Stability and drawing speed

- **Old tabs are kept out of live editing.** 1.31 stores a simulation's steps, changes and flows as separate shared items. A 1.30 tab writing the whole list at once could overwrite another person's simulation. The client now announces its model version (`cv=2` on the presence socket, `COLLAB_MODEL` in src/collab/ymodel.ts and its server copy). A socket that announces an older version, or none, still gets presence but not live editing, and it receives "Iso Draw Studio was updated. Reload the page to keep editing together live." (translated). A unit test checks that the client and server versions match. **Deploy the server and client together.**
- **Simulation outlines are drawn in batches** (render/simLayer.ts). Focus outlines, the starting ring and the drawn-in connector lines were one mesh per line segment. They are now one instanced mesh per colour, grown as needed, with no allocation per segment per frame. Measured in Chromium with software GL (WebGL draw calls per frame, 1.31.0 → 1.31.1): cache template step 4, 558 → 104; overload step 4, 452 → 300; ring step 2, 465 → 363. The picture is unchanged (compared side by side).
- **Frame cache: not needed.** Working out one frame (`frameAt` + `applyFrame`) takes 2–3 µs on the templates, so caching it would add risk without a visible gain. It was left as it was.
- **Tests that failed before now pass:**
  - Canvas zoom alignment: the test now measures the label's size on screen, because labels scale with a transform. "Format panel" is matched exactly, since the panel's resize handle shares the name.
  - The subprocess-peek visual baseline was taken again (it showed the 1.27 interface). Snapshots stay local and are not shipped.
  - The maintenance-window server test: `publicConfig` takes the server clock instead of `Date.now()`.
- Validation:
  - Typecheck and build pass.
  - 397 unit tests pass.
  - Server tests: 156 pass, 7 skipped, 0 fail. This includes the new old-socket test.
  - End-to-end tests against the production build: 70 pass, 0 fail.
  - With the API running, the live collaboration test and the two-person simulation test pass.
  - Frame time in this container is set by software GL (51–63 ms in 1.31.1, 59–68 ms in 1.31.0). It was **not** measured on a real GPU or on a phone.

# 1.31.0 — Simulation editing: undo, timing, routes, shapes, language, live editing

- **Typing is one undo step** (core/history.ts). A command may carry a `merge` key: keystrokes in the same field that follow each other within 1.6 s become one undo entry instead of one per letter; leaving the field, a pause, another field, an undo or a collaborator's change in between starts a new one. Used by every text and number box of the simulation form, by number nudges on a step's edge, and by the Inspector's title, subtitle, tooltip and connector-label boxes.
- **Playback no longer re-renders the editor.** The panel, the step form, the overlay and the Present controls subscribe to the step index, the play state and the speed instead of the whole clock; the time readout re-renders ten times a second on its own and the playhead is moved on the DOM. Measured in Chromium: React commits during playback went from 1.01 per frame (1.30) to 0.53 (only the time readout). The canvas, the overlay and the panel share one computed frame per tick.
- **Routes.** Connectors picked in any order are put in walking order (following the arrows); "Draw a route" lets you click connectors on the canvas one after another — a connector that does not touch either end is refused with a message, clicking an end again takes it off, Enter keeps the route, Backspace removes the last, Escape cancels, and Delete can no longer delete the selected connectors meanwhile. A flow whose route is broken shows a red warning naming the connector, with "Put in order" when the connectors can make one path and "Redraw" otherwise. Each flow shows the blocks it runs through.
- **Focus outline follows the block** (render/simLayer.ts): ellipses for cylinders and other round shapes, six sides for a hexagon, the shape's own outline for diamonds, clouds and custom polygons; upright lines at real corners and at the left and right silhouette as the camera sees it; drawn depth-tested so a block in front hides it. A block that is **starting** turns pale, gets an amber ring turning round its foot and a "Starting…" tag. **Pinned notes** keep clear of load / DOWN badges and name pills (above the block first, then beside it, then under it) and also follow blocks that a step brings in.
- **Timing inside a step:** every change has "Happens at" (seconds into the step), every flow "From" and "Until" (empty = until the step ends); changing a change's value keeps its moment. Number boxes keep what is typed while they have focus (no more "1" turning into "1.0" under the caret), accept ↑ ↓ and clamp on leaving.
- **The step strip:** drag a step's right edge to change its length (or focus it and use ← → / Shift for 1 s; Escape puts a drag back); marks along the bottom show when timed changes land (diamonds) and when flows run (bars) — drag them to move the moment; drag a step to reorder (mouse after 5 px, touch after a long press, with a drop line and scrolling near the ends), or Alt + ← → on a focused step, or the ‹ › buttons in the form. One undo step per drag. The strip scrolls when the steps do not fit.
- **New library group "Simulation":** Ring (a flat band — a hash ring, a track; new `ring` geometry in 3D, SVG export and the library thumbnail), Ghost block (dashed edges only, for a block still to come), Pad (a platform container) and Metrics panel (a card whose sub-label a step can change). The ring template stands its nodes on a Ring; the overload template marks Web 2's free slot with a Ghost block until the server takes it. The server's shape catalogue was regenerated (1051 shapes).
- **Templates in your language:** the three simulation templates' page names, block names, step titles, explanations, badges, numbers, callouts and notes are translated when the page is created (`tpl:` dictionary keys, so short words cannot shadow interface words).
- **Live editing by two people:** `steps`, and the `changes`, `flows`, `metrics`, `callouts` and `annotations` inside them, are id-keyed collections in the shared Yjs document (client and server copies), so concurrent edits to different steps — or different parts of one step — merge instead of the last writer replacing the whole list. Verified with four new unit tests and a live two-browser test against the API.
- **Embedded viewer:** a page with a simulation gets a small player in the embed bar (play, step, stop, ← → Space); `&play=1` starts it by itself.
- **Layout fixes found while testing:** the simulation panel sits on the page bar instead of behind it; while a preview runs the step form folds away (˄ opens it) and the step is framed in the room that leaves; Fit and the step camera consider stepping around the guide card sideways or downwards and keep whichever lets the drawing be largest; on tablets the panel, guide and numbers keep out from under the floating side panels, the docked panel counts as a bottom sheet for Fit, and the panel's top row wraps; on phones the guide card sits above the open panel instead of behind it; the legend and guide follow the panel's real height. The step strip's background is 98 % opaque on purpose: as an opaque scroller it let Chromium's compositor skip a band of the 3D canvas (seen with software GL on a phone).
- Validation: typecheck and production build pass; translation scan finds no key without Vietnamese and no v1.31 key shadows an existing translation. 396 unit tests pass (16 new: typing bursts, route ordering / growing / diagnosis, timing edits, four two-person editing cases). Server tests: 155 pass, 7 skipped, 1 fail — the date-bound maintenance test that already failed in 1.30. Desktop end-to-end, offline against the production build: 65 pass, 2 fail (canvas zoom alignment and the subprocess-peek visual snapshot, both failing in 1.30 too), 28 skipped; the 6 simulation tests pass, 2 of them new (typing undo, edge resize with Escape and keys, drag and Alt+← reorder; drawing a route with refusal, Backspace/Delete and Enter, broken-route warning with "Put in order" and "Redraw"). With the API running: the live collaboration test and the new two-person simulation test pass. WebKit (Playwright, iPad emulation): editing, long-press reorder, preview and WebGL packets work. Measured on 1.30 vs 1.31 builds in Chromium: React commits during playback 1.01 → 0.53 per frame; frame time is set by software GL in this container (55–70 ms in both) and was not measured on a real GPU.

# 1.30.0 — Step simulations, phases 2–5: packets, effects, guide, Present, templates

- **Packets travel whole routes** (render/simLayer.ts, core/simPackets.ts). A flow walks its connectors in order — each connector the way the route needs, a single one the way its arrow points, a reverse flow back along the same line; a route whose connectors do not touch is refused rather than drawn as jumps. Packet k leaves at k × interval and moves at a constant speed, so every packet's position follows from the clock alone: pause, scrub and replay land on the same picture. Ten kinds keep their own colour **and** silhouette (ball, diamond, cube, cone, pyramid). Pooled meshes on shared geometry, one material per colour, at most 40 packets per flow, no timer per packet.
- **What happens on the way:** a broken or hidden connector stops packets half way with a red ring; a node that is down stops them just in front of it; nothing leaves a node that is down; a node marked down in the document blocks too. An overloaded node at the end of a route keeps arriving packets in a visible line, one gap apart, and packets still on their way wait behind it. On arrival a flow can show a success ring, a failure ring, a "queued" ring, or send a reply back along the route once the request has been served.
- **Block effects** (from the reference clip): a **glowing outline** around the blocks a step points at — green by default, five colours to choose from in the simulation settings — with a soft glow under the block; a **red halo** under overloaded blocks; blocks **enter** with a choice of style — rise (drops in with a short spring), pop, fade (a pale ghost that firms up), **after its connectors** (the lines reaching the block are drawn from their far end first and the block appears when they arrive) or at once — set per simulation and overridable per change; blocks that a step hides **leave** with a matching exit and stay drawn until it has played. Ghosts fade toward the paper colour instead of turning see-through, which used to read as charcoal in 3D.
- **One clock** for everything: the step camera, packets, rings, entrances, the guide and HUD, and the page's keyframe timeline, which now plays from the simulation's clock while one is shown (its own player stands down, so the two never run at once). Without auto-advance each step stops on its last frame and waits for Next; with "go on to the next page" set, Present carries on with the next page's simulation. A step without its own camera frames every block it shows, clear of the panels, the guide card and the numbers, and never closer than 1.35×.
- **Over the canvas** (ui/sim/SimOverlay.tsx): the **guide card** — "Step n of N", the badge with a mark (✓ ! ✕ i) so the tone reads without colour, the title, the explanation, callouts (insight / watch out / tip) and the changes in words — slides in from the side playback moves toward; the **HUD** shows the step's numbers as chips that flash once when a value changes; the **legend** lists only the packet kinds on screen; **notes pinned to blocks** follow the camera and keep clear of each other. One polite live-region announcement per step. Phones get the guide as a card at the bottom and a scrolling HUD.
- **Present** plays the page's simulation from the first step: ← / → step, Space plays and pauses, Home replays, F frames the step again — never while typing — and the fly-through tour keeps its keys on pages without a simulation. The Present bar gets step controls and a Fullscreen button; leaving Present stops the simulation and the canvas shows the document again.
- **Editing:** per block, "appears / leaves in this step" with its entrance style; per flow, the interval, what happens on arrival, reverse, and when inside the step it starts; per step, the HUD numbers, callouts and notes pinned to the selected blocks; simulation settings for the default entrance, the outline colour, auto-advance, loop, continuing to the next page, and deleting the simulation.
- **Video:** the simulation panel records the whole run to MP4 (or WebM) with each step's title and explanation painted as a caption; panels step aside while it records so the camera frames the whole canvas.
- **Templates:** "Simulation · Cache and database" (8 steps: cold cache, read-through, hits, a write that invalidates, TTL expiry, one user's request, a failed read with the database down, a side-by-side summary) and "Simulation · Hash ring and queue" (7 steps: a ring with heartbeats, a key finding its owner, a node joining with its connectors drawn first, enqueue, workers draining, a poison message moved to a dead-letter queue, polling vs push). The overload template now uses the new effects.
- **Fixes on the way:** the Present step controls follow the current page; an unlabeled connector is named by its two ends in the change lists; translations of the simulation vocabulary use their own keys so they cannot shadow words used elsewhere ('Cut', 'Line', 'Push', 'Visibility', 'Reverse').
- Validation: Validation: typecheck and production build pass; translation scan finds no missing key and no v1.29/1.30 key shadows an existing translation. 380 unit tests pass (24 new: route walking and direction, return trips, refusing broken routes, what blocks a packet, scheduling, scrub/pause/replay determinism, blocking, queues at hot nodes, flow windows, replies, the packet cap, entrances and exits by style, 'draw' timing, exits that stay drawn until they finish, scrubbing back). Server tests 155 passed / 1 failed (the same date-bound maintenance test as before). Desktop browser suite: 62 passed / 3 failed / 27 skipped. Four simulation tests pass: play/pause/scrub/reload without touching the document; add/rename/undo steps; Present with ←, →, Space, the guide fold, packets drawn and Escape leaving the document byte-identical; a block shown with 'after its connectors' hidden until its lines arrive, and a manual zoom holding the step camera. The failures are the zoom-alignment test and the sub-process screenshot (both as in 1.28/1.29) and the tour test, which passes 3 of 3 when run on its own and timed out only under two parallel workers on this 2-CPU machine. Checked by eye in 2D and 3D, paper, dark, and a 390 px phone; video export produced a 3.2 s MP4 with step captions. Measured in this container (software WebGL, 1440×900): any continuous animation redraws at about 117 ms a frame — the app's own connector flow on the overload template measures 116.6 ms, the same template with its simulation playing 116.7 ms; on a 200-block / 300-connector page the app's flow measures 183 ms and the simulation with 30 packets 167 ms. The simulation adds no measurable cost over the animation the app already had; what limits the frame rate here is the software renderer. Not measured on a GPU, Safari/iOS or real tablets.

# 1.29.0 — Step simulations (phase 1 of 5)

- A page can carry a **simulation**: an ordered list of steps that walks through the diagram. A step has a title, a badge, a duration, the explanation the viewer reads, what it changes on the blocks and connectors, which packets travel where, which objects it lights up and the camera it looks from. Open it from ⋯ → Present → Simulation… or the ▾ next to Present.
- **One clock.** `store.sim` holds the only playhead; the panel, the canvas and (from phase 3) the keyframe timeline all read the same `at`, so nothing runs a second player. Play, pause, step, scrub and replay are view state: previewing a simulation never edits the document, never marks the project dirty and never enters the undo history (covered by a browser test that reads the document while the canvas shows a server as down).
- **Deterministic by construction.** `frameAt(simulation, ms)` rebuilds the whole picture from the data alone — every change from earlier steps, then the changes of the current step that are due. Scrubbing to a moment gives the same result as playing to it, and nothing is remembered between frames.
- **Changes a step may make:** block state (normal / overloaded / down / starting), load %, effect, fill, label and sub-label, hidden, crowd count, detail count, opacity; connector line preset (normal / dashed / hidden / heartbeat / broken / error), label, colour and width. They map onto fields the renderer already draws, so a step shows up as the meter, status badge and effect the diagram already knows.
- **Flows** send packets of ten kinds (request, response, heartbeat, slow, write, invalidate, queue message, error, server push, empty), each with its own colour and glyph, along a route of connectors with a speed, an interval and a window inside the step.
- **Camera.** A step can store the view it should be seen from and flies there when it starts. Panning or zooming by hand during a run holds that off until the next step or Fit, so the viewer is never fought for control.
- **Fit respects the panels.** The shape library, the Format panel, the timeline and the simulation dock are measured, and Fit frames the drawing in the part of the canvas that is actually visible instead of centring it behind a panel.
- **Editing** goes through ordinary commands, so adding, deleting, reordering and editing steps and flows all undo and redo with everything else. Deleting a block or a connector removes exactly what pointed at it — its changes, its focus, an annotation anchored to it and any flow whose route it broke — and leaves the step's words and its other parts alone.
- **A simulation survives save and load** (`normalizeSimulation` validates every field on the way in, like the rest of the schema) and an older document without one opens unchanged.
- **Template:** "Simulation · Overload and scaling" — six editable steps from a quiet morning through an overloaded server to a failover.
- Row actions in the Admin tables ("Look" and "⋯") were touching each other and the edge of the column: they now share a height, an 8 px gap and 14 px of room at the edge.
- Validation: typecheck and build pass; 356 unit tests pass (22 new ones cover step timing, cumulative state, scrub determinism, flow windows, applying a frame to a page, reading a simulation from untrusted JSON, round-trip through the schema and reference cleanup on delete); 2 new browser tests cover create → play → pause → scrub → reload and add/rename/undo. The desktop browser suite is 61 passed / 2 failed / 27 skipped — the same two failures as 1.28.0 in this container (a zoom-alignment check and a full-page screenshot that differs only in the intended chrome). Measured on 200 blocks, 300 connectors and 50 connectors carrying packets under software WebGL: the canvas holds the display cadence (median frame interval 16.7 ms) both idle and playing, p95 33.3 ms, JS heap 19–20 MB; the simulation added no measurable frame cost at that size.
- **Not done yet (phases 2–5 of the plan).** Packets still reuse the diagram's own per-connector flow, so they loop along each connector rather than travelling a whole route as discrete packets with arrival effects, blocking at a down node or a broken link. There is no guide panel, HUD chip row, badge legend or Present-mode step control yet; Present still plays pages and tours, not steps. New shape presets (ring, queue tokens, ghost, pad, panel) and the `hot`/`starting` looks beyond the existing alert effect are not built. The keyframe timeline still runs its own local clock when no simulation is previewing. Two of the three planned templates (cache/database, hash ring/queue) are not written. `prefers-reduced-motion` is honoured in the panel's own CSS only.

# 1.28.0 — Canvas and Admin panel UI review (C1–C10, A1–A8)

- Layout (C5, C3): the left panel holds Shapes / Layers / Comments as tabs (rail buttons, Layers also Alt+L); the right panel is Format only and gets the full height. Below 1440 px one side panel shows at a time (Settings → "One side panel at a time…", on by default; tablets unchanged); a first visit keeps the shape library, and the selection toolbar offers "Format" while that panel is closed. Inspector tabs that do not fit go under "⋯ More tabs" in priority order (the current tab always stays visible) instead of scrolling sideways; Issues checks the whole page, so it is on the page inspector and stays while an issue list is worked through.
- Canvas chrome (C1, C6, C8): the bottom bar is a container-query box — below 740 px the secondary view buttons fold into "View options ⋯", Orbit becomes icon-only and the current page tab shrinks, so the page tabs and "+" are never under the zoom controls (from 1280 px with both panels). Timeline, Tour and "+ Stop" left the canvas: they are in the "▾" menu next to Present (and ⋯ on phones); the timeline editor has a close button; the minimap starts folded as a "Map" button. Panel toggles on the rail look different from tools (light accent, side bar, aria-pressed) and Format has its own icon (it shared the brush with Freehand).
- Menus (C2, C7): every context-menu label, header, prompt and aria label is translated (Configure, Fill, Length, Rotation… were English). A shape's menu starts with a quick row (Cut, Copy, Paste, Duplicate, Delete) and has 29 controls instead of 46 (939 → 386 px tall): sizes live in Inspector → Arrange, rarer commands under "Link & sub-diagram ›" and "More ›". The ⋯ menu has 16 entries instead of 26, with collapsible groups and consistent shortcut labels. The new menus (Present ▾, View options, More tabs, Admin row and layout menus) share one PopMenu: arrow keys, Home/End, Escape one layer at a time, flipped at screen edges.
- Phones and tablets (C4, C10): the selection toolbar stays in the part of the canvas that panels and sheets leave visible, and a selection hidden under a sheet is panned into view; on tablets the bottom bar, camera picker and minimap move left of the Format panel. Muted text is #6f6a5d (≥ 4.6:1, was 3.5:1) and accent text #0b7a72; nothing below 11 px; touch screens get 32–34 px targets and no shortcut hints; the colour row's % field no longer clips; the phone tool strip fits 390 px.
- First visit (C9): a four-step introduction with a spotlight (tools, library, Format, Present/Share) replaces opening the 20-chapter guide; its last step links to the guide. An empty page shows a card with Templates, Shape library, Import and the introduction.
- Admin safety (A1, A2): closing the Admin panel (× or Escape) with unsaved changes asks Save and close / Discard changes / Keep editing; a reload warns; menu entries with unsaved edits get a dot; a draft closed another way comes back with a note. Locking an account and moving a project to the trash ask first (alertdialog; Escape cancels).
- Admin layout (A3–A6): 12 menu entries in five groups instead of 19 — related sections are tabs inside an entry (Overview | System status, Limits | AI, Security settings: Security | Sign-in & connectors, Maintenance & email | Integrations | Backup & restore, the three template/shape lists); search hits read "Entry › Section". On phones the menu is a grouped dropdown and the Users and Projects tables become cards. The Users and Projects tables fit a 1280 px window (sticky actions column; Look + ⋯ per project). "Customize layout" moved from every section into a header "Layout options" menu, with a banner while arranging.
- Admin lists and overview (A7, A8): Users opens on "Accounts" (registered people; guests have their own chip and "Everyone" includes them) — a new `accounts` status for `GET /api/admin/users` (memory and Postgres stores, counted in `counts`); empty chips are hidden unless selected; the bulk bar appears only with a selection; select-all sits in the table header. Overview numbers open their lists (Accounts, Guests, Projects, Trashed, Storage → System status); a "Needs attention" block lists e-mail not set up, accounts without two-factor and the admin two-factor rule; environment rows have Configure buttons that show the variable to set.
- Words: new strings in `src/i18n-vi-128.ts` (app) and `src/i18n-vi-admin-128.ts` (Admin panel); the in-app guide, `docs/HUONG-DAN-SU-DUNG.md` and the README describe the new layout. A comment notification opens the Comments tab; guide exercises open the panel they need.
- Validation: app and server typecheck and production build pass; translation scan finds no key without Vietnamese. Unit tests 337/337 (61 files) — the 7 failures carried over from 1.27.7 were test set-up only: the Escape tests now run in a DOM environment and the hover-lift fixture has the renderer's wheel state and page nodes. Server tests 155 passed, 7 skipped, 1 failed: the maintenance test uses a fixed 2026-12-05 clock that real time has passed (fails the same on 1.27.7); new assertions cover the `accounts` filter. Browser tests (Chromium, software WebGL, desktop project, 1280×720): 59 passed, 2 failed, 25 skipped without the API — the zoom-alignment test fails as on 1.27.7, and the full-page sub-process screenshot differs only in the intended chrome (the 7 canvas-only scenes are pixel-identical to 1.27.7); the page-reorder test, which failed on 1.27.7 because the third page tab did not fit, now passes. With the API (E2E_API=1): every admin, sharing and scale test passes except five that fail identically on 1.27.7 in this container (connector warning, "Size on disk", 18 px checkboxes, a locked person's tab reload through the preview proxy, the mocked overview refresh when the live stream answers first). New specs: ui-v128 (5) and admin-v128 (3) pass. The older specs keep the two-panel layout via playwright.config (`onePanel: false`) and use new helpers for the Layers tab, the inspector tab menu and the Present menu. Project checks: 14/14 Node scripts and 15/20 Python CSS fixtures pass; the other 5 cannot compile their helper with a standalone tsc here (same on 1.27.7). Measured at 1366×768 on first load: canvas 714 → 1045 px wide (52% → 77%); shape context menu 52 → 29 controls, 939 px (scrolling) → 387 px. Not tested: real PostgreSQL (the `accounts` SQL is type-checked only), Safari/iOS and physical tablets.

# 1.27.7 — Stable 3D wheel interaction

- Suppress decorative 3D hover lift throughout a wheel gesture and until intentional pointer movement after 180ms of quiet. Prevent DBML row-window rebuilds from repeatedly re-arming lift; draw the final settling frame. Preserve ordinary hover highlights and animations.
- Latch the table or canvas wheel destination across a wheel burst, including the direct scrollbar handler. Reset on modifier change, pointer displacement, quiet gap, or page change. Commit the cursor-anchored camera compensation immediately so consecutive zoom events do not use stale camera matrices. No changes to table data or persisted transforms.
- Validation: 10 wheel-gesture/renderer-method checks using deterministic camera and mesh stubs, 16 table-window, 18 Ref sync, 10 issue-animation, 12 animation-isolation and 6 pan/index regressions; strict check of the new helper and syntax checks of both changed modules. Full build fails due to missing vite/client. Actual WebGL 3D wheel interaction and FPS remain unverified. No database or dependency changes.

# 1.27.6 — Hover-only database table scrollbars

- Keep DBML table scrollbar track and thumb transparent at rest. Reveal on canvas table hover, direct track hover, or while dragging (including across row-window rebuilds). Preserve row padding, pointer hit area, scroll state and canvas layout; no new polling or per-frame work.
- Validation: 12 Chromium hover/drag CSS fixtures (3 themes × 4 zooms), 24 existing row-window fixtures, and renderer TypeScript syntax check passed. Full build remains blocked by missing vite/client; full WebGL interaction has not been verified. No database or dependency changes.

# 1.27.5 — Large-canvas pan optimization and DBML indexes

- For a static orthographic scene, pan the entire CSS2D label layer by a shared projected translation rather than reprojecting and sorting every DOM label each frame. Rebase within the 384px table culling margin, after 120ms idle, or on edits, resize, zoom, orbit or label motion. Flow packets continue independently; tables retain their fields at every zoom. Include the layer transform when painting labels into exports. Keep FPS reporting actual browser frames; CPU timing now includes UI frame hooks.
- Reduce GPU pixel ratio and omit dynamic shadows on pages above 200 nodes (previously 600). Cache minimap visibility and bounds per page and static outline per projection, drawing the viewport at up to ~15Hz. No changes to graph data or animation definitions.
- Show DBML indexes in the table inspector, preserving names, ordered columns, expressions, unique/primary flags, index type, notes and custom properties. Indexes are read-only here; edit them in DBML code. Align column inputs/buttons and wrap long index names.
- Validation: 6 new pan/index logic checks, 56 existing table/Ref/animation checks, 9 representative Chromium pan CSS assertions and 8 Inspector layout fixtures passed. The 211-table DOM microbenchmark compares synchronous per-label writes with shared-layer writes, not WebGL FPS. Full build is blocked by missing vite/client; real-app pan, GPU performance, minimap integration and export E2E have not been verified. No database or dependency changes.

# 1.27.4 — Continuous database table zoom without blank fields

- Remove the table overview mode that hid fields, types, scrollbar and divider meshes at distant zoom. Preserve the same visible row window at every supported camera scale, including resized tables. Keep global non-table LOD behavior, and keep ordinary wheel zoom below 40% so small tables do not trap canvas navigation.
- Lay out table labels once in model-space CSS pixels (`--z: 1`) and project the whole face with a continuous affine transform in 2D/3D. Cache rounded projection matrices so pan does not rewrite unchanged face transforms. Avoid changing the inherited zoom CSS variable and LOD classes on pages with only table labels. Retain full-bounds viewport culling, batched row geometry, semantic row picking and PNG export.
- Validation: 16 table-window/core checks, 40 Ref/animation regressions, 64 continuous-zoom Chromium CSS fixtures and 24 row-window fixtures. A representative 211-table/2,110-row DOM benchmark (both paths retain fields) measured median synchronous update/layout 120.70 ms for inherited-zoom layout vs 4.65 ms for fixed model-size transforms. This is not a WebGL or end-to-end FPS benchmark. Changed TypeScript syntax and strict table helpers passed; full build remains blocked by missing vite/client. No database or dependency changes.

# 1.27.3 — Resizable database table windows and distant-zoom rendering

- Default table capacity remains ten fields. Vertical resize handles and numeric height now select whole rows up to the number of available fields. Persist `tableViewportRows` as optional project JSON metadata; legacy long tables without it retain the default. Keep custom height across DBML reconciliation, display modes, collapse/expand, copying, serialization and history. Scroll limits, semantic row ports and SVG/HTML output follow the selected capacity. No SQL schema migration or new dependencies.
- Add zoom-dependent table LOD: at 40% zoom and below hide row labels, scrollbar and divider geometry; restore at 50% (hysteresis). Keep titles and table outlines, preserve graph geometry and connections. Batch row dividers into one mesh per table and use projected table bounds for culling; avoid per-table DOM measurements in the main label-layout pass. PNG export requests full visible-window detail. These changes target database-page rendering cost; no measured end-to-end FPS improvement is claimed.
- Validation: 15 production-core table-window checks (including resizing, persistence, copy, ports, history and LOD), 40 existing Ref/animation checks, 24 representative Chromium CSS/capacity/LOD fixtures and strict core TypeScript check. Full build blocked by missing vite/client; real WebGL performance, resize interaction and multi-user behavior remain unverified.

# 1.27.2 — Compact, scrollable database tables

- Limit expanded tables to a 10-field canvas window with a fixed heading. Long tables use a bounded 290px model height; existing oversized tables are normalized on load, edits and reconciliation. Wheel over the table to scroll, or drag its scrollbar; Ctrl/Meta+wheel still zooms. Scroll offsets belong to renderer-only copies, not DBML, history or collaborative data.
- Preserve all fields on copy/paste and in DBML/JSON; keep row-port identity and re-route off-window endpoints to the top/bottom boundary. Reveal a hidden row on selection from Layers or when editing via Tab. Fix DBML write-back for newly drawn connectors on scrolled rows.
- Avoid anchor-only label culling and tiny-zoom label hiding for database tables. Keep row geometry and DOM labels bounded; restore the face transform when labels come back into view. These address possible blank-table causes on large diagrams, but a real WebGL reproduction has not been verified.
- SVG/HTML vector previews show the first 10 eligible fields and a remaining-field count; draw.io export keeps all rows with expanded table height. No backend, database migration or new dependencies.
- Validation: 9 production-core table-window regression checks (100-column DBML, scrolling/ports, repeated paste, migration and export), 40 existing Ref/animation checks, 24 Chromium representative CSS/row-window fixtures (2 themes × 4 zoom levels × 3 table sizes), strict core TypeScript check and source syntax check. Full build blocked by missing vite/client; no full editor/WebGL E2E verification.

# 1.27.1 — Stable Group Members and locked Manage Group

- Keep the group member directory mounted during SSE invalidations. Show loading only for the initial request; coalesce subsequent revisions, ignore superseded reads and reuse rows when displayed identity fields have not changed. Preserve the search, scroll and progressive rendering limit. The group list also coalesces realtime refreshes and discards stale responses; the confirmed lock response updates the open editor immediately.
- Pass the live group lock state and pending toggle to Manage Group. Disable its native form controls, including limits, members, managers, feature/shape/template switches, save and delete; retain the existing draft and keep Enable/Close outside the disabled fieldset. The backend rejects direct Manage Group PUT/DELETE on locked groups with HTTP 409. No changes to external directory provisioning or bulk user management policies.
- Validation: 8 Chromium layout fixtures with production CSS (4 widths × 2 themes), verifying native disabled controls, stable result geometry/scroll and draft preservation; actual admin route handlers tested with a mock store, including lock/enable and rejected locked mutations. Admin scope regression and changed-module syntax checks passed. Full build remains blocked by missing vite/client; added but did not run a real-server Playwright regression. No new dependencies or migration.

# 1.27.0 — Stable Admin search results

- Reserve bounded, responsive result viewports for group member search, per-user/group shape permissions, global Shapes/Templates, Users, Projects, Share Links and Audit. The surrounding controls no longer resize when results become empty or grow. Keep the feature-permissions Masonry layout and the shared card controller unchanged.
- Add explicit empty states for group members and shape permissions; reset only local result scroll on query/filter changes. Keep the Users bulk toolbar and pager mounted, keep status chips visible, and reserve scrollbar gutters. Fixed table columns prevent result content from shifting headers. Discard superseded list requests during the debounce interval.
- Validation: 32 representative Chromium cases using production CSS and Masonry (8 result types × 2 widths × 2 themes; many, one, zero and restored results), asserting stable geometry, header columns, focus and unsaved neighboring form values. TypeScript syntax checks for changed modules. Full application build and E2E not verified. No backend, dependency or database changes.

# 1.26.9 — Feature permissions masonry layout

- Replace shared-row Grid in the common `.au-feats` permission matrix with balanced CSS multi-columns. Each `.au-fgroup` stays together, with 14px vertical spacing and 18px column gaps. Column count adapts to available width; the Admin page scrolls instead of a height-limited inner matrix. Apply to group permissions, Manage User features and the effective-permissions View As panel. Remove legacy grid and height overrides. No changes to checkbox state, permission rules, API, database or dependencies.
- Validation: 72 Chromium fixture cases with production CSS and TREE labels (3 views, 2 label locales, 2 themes, 6 widths), including containment, group fragmentation, vertical spacing and checkbox click/focus. Full React application build and E2E not run.

# 1.26.8 — DBML Ref and Inspector arrow synchronization

- Select the exact committed Ref connector when the caret enters its DBML range or valid edits finish applying, and show its Style Inspector. Start/End selectors now have accessible labels. Keep the last valid diagram during syntax errors; do not select against stale AST data. Flush the live textarea on blur and cancel superseded pending edits.
- Match existing relationships by exact key, then exact source/target column ports before an unambiguous table-level fallback. Preserve connector IDs, animation flags/speed, bends and retained timeline tracks when cardinality changes. Avoid deterministic ID collisions if a prior relationship key is added again.
- Validation: 18 production-core Ref sync checks, 10 page issue animation checks, 12 animation isolation checks, strict core TypeScript check and syntax transpilation of changed TS/TSX passed. Added a Playwright editor regression for bidirectional Ref/Inspector synchronization; not run because frontend dependencies are missing (full build fails on vite/client). No backend, migration or dependency changes.

# 1.26.7 — Fixed FPS HUD and keyboard shortcut

- Keep the FPS readout anchored to the upper-right canvas corner with a stable width. Remove collision-driven repositioning and hidden states, so hovering or selecting a block cannot move or hide the readout. Canvas handles and toolbars retain their higher stacking order; the non-interactive readout never intercepts clicks. A handle can visually overlap the HUD when occupying the same pixels.
- Show/hide uses the existing persisted settings preference. Each enable mounts a fresh sampler; disabling cancels its requestAnimationFrame loop. No canvas size changes.
- Add the rebindable Alt+Shift+F shortcut to the central View command registry, Keyboard shortcuts, command palette, toolbar tooltip, More → View, context menu, English/Vietnamese in-app guide, README and Vietnamese usage guide. Repeated keydown does not flicker the overlay.
- Validation: 54 representative Chromium CSS cases (six sizes, three themes, three modes), seven command/lifecycle tests using production code with mocked React/store/RAF, eight changed TS/TSX modules transpiled, strict type-check of shortcut registry passed. Full build blocked by missing vite/client; real editor E2E not run. No backend changes, database migration or new dependencies.

# 1.26.6 — Preserve animation during page issue fixes

- DBML reconciliation no longer resets existing Ref flow to off or Dep flow to on when a lint fix, schema edit, canvas write-back or auto-arrange runs. Flow defaults apply only to new relationships; existing flow preferences and speed remain intact, along with retained object IDs and animation tracks.
- Reconciliation prunes timeline tracks only for objects actually removed from the page; unrelated tracks, keyframes, camera tracks and timeline settings stay intact. Existing disabled animation cannot be inferred or automatically restored from previously overwritten data.
- Validation: 10 new production-core regression checks (actual lint fixes, repeated fixes, arrangement, schema and canvas deletion, new relationships, undo/redo and duplicate issue fix), 12 existing animation regression checks and strict TypeScript checking of the reconcile module passed. Full build and browser/WebGL E2E not run; no new dependencies or database migrations.

# 1.26.5 — FPS overlay restoration and independent animation targets

- Restore the compact top-right FPS card inside the canvas. Show FPS is available in the bottom toolbar (pulse icon), More → View, and existing settings; preference persists. The non-interactive overlay uses the opposite corner if controls overlap and hides temporarily if both corners are occupied, without resizing the canvas.
- Deleting a shape, connector, or layer removes only timeline tracks belonging to deleted IDs (including incident connectors); unaffected tracks, groups, keyframes, effects and playback duration are preserved. Undo/redo restores the deleted target and its tracks. Inspector animation previews are no longer stopped just by selecting another shape; explicit Stop, completion, deletion or page change governs the preview lifetime.
- Restore timeline-owned render states before mesh rebuild and before normal effects are updated each frame. Use a shared direction calculation for ordinary and timeline packets; a start-only directional arrow travels toward the start. Reverse now flips ordinary visible arrowheads together with the route; ER endpoint cardinalities retain their entity associations. SVG/HTML/2D video use the same arrow direction. Coincident endpoints do not produce invalid packet positions.
- Validation: 54 representative Chromium overlay layout cases, 12 animation regression checks on production core modules, six page reorder regression checks, 16 changed TypeScript/TSX modules transpiled, strict type-check of changed core flow/timeline/history/ops/SVG modules. Full build blocked by missing vite/client dependency; full WebGL editor, real collaboration and video recording E2E not run. No database migration or new dependency.

# 1.26.4 — FPS readout outside the drawing surface

- Move the FPS readout from the absolute-positioned canvas overlay to a compact, normal-flow workspace strip above the canvas. All metrics remain available in normal, presentation and embedded views; the existing FPS setting controls whether the strip is mounted. No changes to table collapse/expand or renderer hit-testing.
- Responsive wrapping and theme colors; turning the meter off restores its occupied height. No API, migration or dependency changes.
- Validation: 54 Chromium layout combinations on representative markup with production CSS (six sizes, three themes, three modes), including a simulated clickable collapse button and strip removal. Three changed TSX files transpiled without syntax diagnostics. Full build blocked by missing vite/client dependency; real editor E2E not run.

# 1.26.3 — Live Rooms fixed-width actions

- Reserve a 120px Actions column with an explicit colgroup; use three fixed 30×30px icon buttons (save, lock/enable, close) with 5px gaps, translated tooltips and accessible names. No label wrapping or percentage-based action widths; narrow tables scroll internally.
- Remove legacy wrapping and margin rules. No API, lock behavior, migration or dependency changes.
- Validation: 144 Chromium fixtures rendered from production TSX with mocked hooks/data (6 widths, 2 themes, 3 roles, 2 languages, 2 busy states, locked/unlocked rows), plus 10 existing layout/freeze checks passed. Full build blocked by missing dependencies; real application E2E not run.

# 1.26.2 — Page overflow menu polish

- The All pages trigger uses its aria-expanded state and a soft accent surface instead of the solid active-tool class. Icon and hidden-page count stay readable in every theme.
- Page numbers and names align on the left; the current-page checkmark is placed at the right. Existing selection, search, keyboard navigation and page drag/drop remain unchanged.
- No backend, database or dependency changes. Validation: 12 Chromium layout/state checks on representative markup with production CSS, 6 existing page-reorder unit checks and CanvasView TSX syntax passed. Full app build and browser E2E not run.

# 1.26.1 — Room lock UI and session reconciliation

- Live Rooms uses a compact, non-wrapping action group (save, lock/enable, close) with accessible labels and container-responsive icon-only actions. Narrow tables scroll within their own wrapper.
- Room lock is an explicit editor state, separate from ordinary view access and maintenance. SSE, project/share REST responses, state-download headers, WebSocket hello and write denials carry the room status. Cancel the active gesture, close editing UI, stop write sync, and disable editor controls and keyboard shortcuts; pan/zoom stay available. Unlock requires a fresh server access response, and never grants edit rights to viewers or suspended accounts.
- Room navigation allows opening another accessible cloud project, and staff can still open Admin to unlock the room. Group suspension uses the existing account-scoped realtime denial screen; WebSocket refusal/permission reconnect and SSE reconnect additionally recheck session state. Existing root-admin group-lock exemption and permanent session revocation behavior remain unchanged.
- No additional migration or npm dependency. Validation: 10 Chromium table-layout combinations plus native inert/freeze/restore checks on representative markup, 9 mocked production client state transitions, 14 memory-store session/group/room tests, 249 TS/TSX syntax checks. Full build and Docker/PostgreSQL/Redis integration remain unverified (missing npm type dependencies).

# 1.26.0 — Event-driven Admin & Group / Room Lock

- Admin stream carries domain invalidations after successful store writes; visible lists refresh with their filters and pagination. Admin reconnect invalidates visible reads. Reuses Redis or PostgreSQL event bus; no additional service.
- Admin Groups: durable Lock / Enable independent from personal lock and other groups. Valid sessions are suspended, not deleted. Environment bootstrap administrators are exempt from group locks.
- System Status: Lock / Enable live rooms; a locked cloud project is view-only including its owner, and a persistent Locked rooms list allows unlock after all clients leave. Existing collaboration channels reconnect without page reload.
- Migration `015_admin_locks.sql`: adds `user_groups.locked` and `projects.room_locked` (default false). Standard startup runs migrations. Backup first; update all backend instances together.
- Validation: 20 unit/logic tests passed on the memory store and collector; all 249 TypeScript/TSX files transpiled with zero syntax diagnostics. Full frontend/backend build and real PostgreSQL/SSE/WebSocket E2E remain unverified because npm dependencies were unavailable.

## 1.25.9 — Realtime account enable / suspend

- Admin Lock now suspends existing unexpired sessions instead of deleting them; all normal API calls and WebSocket edits remain denied while disabled. Enable sends an account-scoped event over the existing SSE / Redis infrastructure. Guest and registered accounts resume in place after server validation, without a reload or a replacement guest.
- Suspended SSE streams carry session and heartbeat events only. Reconnect and the existing 25-second heartbeat reconcile lost events. Bulk lock/unlock uses the same event path.
- Sign out everywhere, device revocation, password reset and directory deprovisioning still permanently revoke sessions. Expired/revoked sessions are never recreated by Enable; sessions deleted under 1.25.8 cannot be automatically restored.
- Revalidate current project access, reload effective settings, respect maintenance and resume preference/cloud sync without reloading the workspace. No new dependencies or schema migration. Isolated session tests: 8 passed. Added cross-instance HTTP/SSE regression (not executed here); full builds blocked by missing npm packages.

## 1.25.8 — Realtime account lock and session access hardening

- Account/session revocation replaces the browser reload with an access-denied screen and stops editor, collaboration and pending sync. Reauthentication explicitly starts the workspace again; local drafts are kept only for the same verified account.
- SSE and Redis deliver account- or device-scoped session events; presence closes revoked sockets with code 4003. Revalidation at reconnect and heartbeat covers missed events.
- Durable session/account lookup uses the existing indexed session and user tables; stale cookies cannot create a replacement guest. Security > Application access supports Public, Guest session required and Authentication required. Disabling guests or enforcing configured company login overrides guest access.
- Fresh anonymous browser identities cannot be tied to a locked account: disable guests / require authenticated accounts to prevent bypass. Offline browser data already downloaded cannot be remotely erased by account lock.
- No database schema migration or additional dependency. Added isolated session regression tests (6 passed) and an HTTP/SSE integration regression (not run here). Full app/server builds blocked by missing npm dependencies.

## 1.25.7 — Admin table and layout toggle polish

- Keep Share Links feedback beside bulk actions in a stable slot; handle clipboard failures.
- Restore native table layout for selection cells and remove empty project detail rows.
- Keep one Customize layout toggle with an inline minus marker while arranging; retain the separate reset action.

## 1.25.6 — Aligned Admin filter toolbars

- Audit Log action, search and date filters now use consistent labels and bottom alignment with a shared 40px control height. CSV export is aligned with the filters. Responsive wrapping and stable hover geometry also apply to Projects and Share Links filter bars. No API or database changes.

## 1.25.5 — Admin workspace: Users, connectors and customizable cards

- Users: paged directory table (25 per page), separate Manage User workspace, focused account/security, limits, feature, shape, template, session and data tabs. Existing permission and save APIs retained.
- Sign-in & connectors: six compact provider cards, one configuration area at a time; forms mount only after Configure is selected. LDAP cleanup has its own tab. Auditors can navigate settings but cannot modify them.
- Customize layout: drag eligible cards within each card group; cross-column drops swap lanes, same-column drops reorder. Alt+arrow keys support keyboard reordering. Preferences are saved locally per account and screen, with Reset layout. Tables, headings and form fields are not rearranged. No database migration or new dependencies.

## 1.25.4 — Compact Admin masonry layout

- Independent two-column card placement across Admin, with 16px vertical spacing and stable lanes during expand/collapse and lazy loading.
- Shared ResizeObserver/MutationObserver controller, no extra API traffic, normal single-column fallback.
- Overview, System Status, Maintenance, Backup and Integrations use independent cards; full-width headings, detailed user/group editors and data tables remain readable.
- Preserve existing permissions, SSE, database pagination and lazy loading; no migration.

## 1.25.3 — Admin workspace layout & lazy loading

- Responsive two-column layouts across the Admin workspace; wide operational tables remain readable with local scrolling.
- Scope-only bootstrap, deferred connector/integration panels, progressive catalog rendering, and on-demand directory lookup.
- Preserve the database-backed paging and SSE monitoring of 1.25.2.

## 1.25.2 — Balanced System Status & lazy storage table browser

- Balance health/activity and servers/storage into responsive two-column layouts, compact server table and scrollable lists.
- Storage SSE and REST fallback send only aggregate statistics; database table details load on demand, ten rows per page. Reuse the same 60-second PostgreSQL catalog snapshot; reset pagination on snapshot change.
- Keep the legacy storage endpoint and existing role checks; bypass the five-minute client cache for the new routes.
- Include the 1.25.1 checkbox hover spacing fix. No database migration.

## 1.25.0 — Realtime architecture & Admin workspace

- Demand-driven authenticated monitoring SSE, shared collector and slow REST fallback; existing collaboration preserved.
- Config/notification request coalescing, bounded room directory cache, disconnect cleanup.
- Fluid admin workspace, responsive dashboard cards and stable checkbox/switch/bulk selection styling.
- See `docs/UPDATE_1.25.0.md` for cadence, limitations and verification.

## 1.24.9 — Extended shape library and unified date/time fields
- Add 500 distinct Font Awesome Free vector symbols in 20 domain packs; synchronize server shape permissions, support filled glyphs in the palette, 2D/3D canvas and SVG export. Existing shape geometry is reused. Draw.io custom shape metadata preserves the type when round-tripping through this application.
- Shared DateField displays seconds, allows all 60 minutes and seconds, and uses a responsive, viewport-clamped calendar and a three-column time row. Audit From/To filters now use exact local date/time, with inclusive final-second filtering for both list and CSV.
- No database migration. Existing explicitly restricted shape policies may need to be updated to grant the new shapes.

## 1.24.8 — Admin template thumbnail alignment
- Separate miniature preview styling from the full template card to prevent inherited padding, flex layout and hover transforms.
- Center and contain template SVGs in fixed preview frames; keep status dots inside the frame and truncate long labels safely. Applies to Users, Groups and global Templates in light/dark mode.
- No database migration.

## 1.24.7 — TypeScript drag event build fix & live Admin overview
- Distinguish native DOM DragEvent handlers on the canvas from React DragEvent handlers on page tabs. Fix TS2769 without weakening type checking.
- Refresh overview counts, storage totals, sign-in statistics and recent browser errors every 15 seconds while visible; bypass admin cache, suspend on hidden tab, preserve last good sample on failure.
- Show live room action feedback inline beside the section heading; fixed-height feedback does not shift the table.
- No database migration.

## 1.24.6 — Page tab drag & drop
- Drag visible page tabs left or right to insert before/after a target; the All pages list supports vertical reordering, including overflowed tabs.
- One undoable document command per drop; preserve page IDs, active page and per-page state. Invalid, canceled and read-only drops do not change the document.
- Existing context menu commands remain available. No database migration.

## 1.24.5 — Temporary Ctrl/Cmd shape move mode
- Hide and disable selection toolbar, ports, resize/rotate/label grips and hover previews while holding Ctrl/Cmd in Select mode; restore on release or window blur.
- Prefer shape picking during modifier moves; keep an existing selection during a drag, with modifier click selection/link actions deferred to release.
- Keep the move overlay suppressed until the drag ends even if the modifier is released first. Preserve normal Connect and Resize gestures.
- Regression checks: `node scripts/check-ctrl-move.cjs` (six controller checks); `npx playwright test e2e/ctrl-move.spec.ts --project=desktop` (2D and 3D browser coverage).

## 1.24.4 — Selection overlay and connector picking

- Test rendered connector segments before returning a flat shape hit, including imported background rectangles.
- In 3D, compare connector depth with the solid hit; keep node-first picking for Connect Tool and presentation.
- Index displayed line jumps and use canvas-relative coordinates for hit testing.

- Draw selection outlines above opaque and transparent shape meshes in both 2D and 3D, including overlapping imported shapes.
- Highlight visible members of selected groups without changing atomic group selection or project hierarchy.
- Flatten 2D selection outlines to avoid duplicate projected edges.

## 1.24.3 — Visual stacking and label anchors

- 3D renderer infers support from overlapping sibling footprints in paint order, including draw.io imports; saved hierarchy is unchanged.
- Rest height uses the supporting mesh top; hover inherits motion through the support chain.
- Inside labels and icons use the same face layout in 2D and 3D, with a centered anchor and manual offsets.
- Browser rendering and full build require dependency installation; see regression tests.

## 1.24.2 — Unified Escape handling

- Shared priority-based Escape dispatcher for custom dropdowns, nested calendars, menus, admin panels and collaboration popovers.
- Escape releases focused fields before global canvas commands; local editors retain their cancellation semantics. Repeated Escape keydown does not cascade across layers.
- Numeric fields discard incomplete drafts without rolling back already-applied live changes.

# Changelog

Chi tiết từng đợt nằm trong `docs/UPDATE_2026-11-29.md`; đây là bản tóm tắt theo phiên bản.

## 1.24.1 — 3D hover, monitoring, save shortcut và DBML identity

- Hover cột bảng theo phép biến đổi màn hình, không dùng tọa độ nền 3D khi không xác định được dòng.
- Thông báo Live Rooms dạng nổi, không đẩy layout; tiêu đề icon và label cùng hàng.
- Bổ sung CPU tiến trình (100% = một lõi), RSS, heap, HTTP requests/5xx, live tabs/rooms và storage; thống kê bảng PostgreSQL là ước tính.
- Ctrl/Cmd+S thuộc ứng dụng khi focus ngoài canvas; đồng bộ nội dung DBML trước lưu. Không kích hoạt lưu khi read-only, Present hoặc đang cấu hình shortcut.
- Copy/paste và duplicate layer không dùng chung DBML identity; xóa bản sao không xóa khai báo đang được bảng khác sử dụng.
- Khai báo tên bảng trùng cùng schema được đánh dấu lỗi đỏ. Khi code trùng tên, giữ diagram hợp lệ gần nhất và yêu cầu sửa code trước khi chỉnh các đối tượng DBML. Copy/paste tự thêm hậu tố để tránh tên trùng.
- Thêm test hồi quy DBML; xem `docs/UPDATE_1.24.1.md` về phạm vi kiểm thử.

## 1.24.0 — Chia sẻ trong tổ chức: project nhóm, quyền xem / sửa / quản lý, người sửa từng trang

**Project nhóm**
- Project có thể **thuộc về một nhóm** (do admin tạo ở *Nhóm*): trưởng nhóm (★) làm chủ project, thành viên nhóm được
  sửa hoặc chỉ xem (chọn khi tạo, đổi được sau), người vào nhóm sau tự có quyền, người rời nhóm mất quyền ngay.
- Tạo ở *Project → Nhóm → Tạo project nhóm*, hoặc chuyển project có sẵn vào nhóm trong *Chia sẻ → Thuộc về*.
- Tài khoản người tạo bị xoá (Trang quản trị hoặc SCIM) thì project nhóm **ở lại với nhóm**: trưởng nhóm (hoặc một thành
  viên khác) thành chủ. Xoá nhóm thì project về lại người tạo.

**Chia sẻ với người và cả nhóm — 3 mức quyền**
- Hộp *Chia sẻ* mới: gõ tên, email hoặc tên nhóm để thêm; chọn **Chỉ xem / Được sửa / Được quản lý**; xem ai có quyền
  (chủ sở hữu, nhóm của project nhóm, nhóm được thêm, từng người), đổi quyền, gỡ, hoặc **Rời project**.
- **Được quản lý**: thêm/gỡ người và nhóm, tạo link, chọn người sửa từng trang — không xoá được project.
- Người được thêm nhận thông báo ở **chuông** (và email nếu máy chủ có SMTP). Được thêm cả nhóm thì cả nhóm nhận.
- Đổi quyền hoặc gỡ ai đó có hiệu lực **ngay**: tab đang mở của họ kiểm tra lại, kết nối sửa trực tiếp được nối lại với
  quyền mới (trước đây người bị gỡ vẫn sửa được cho tới khi tải lại trang).
- @nhắc tên trong bình luận giờ gồm mọi người có quyền mở project (cả thành viên nhóm).

**Người sửa từng trang**
- Chủ sở hữu và người quản lý bấm vào tab trang → **Ai được sửa trang này…** → chọn người / nhóm. Những người có quyền
  sửa khác chỉ **xem** trang đó (biểu tượng khoá trên tab, nhãn *Trang này chỉ xem*), vẫn sửa các trang còn lại.
- Áp dụng ở mọi đường: trình duyệt chặn ngay; máy chủ từ chối bản lưu đụng tới trang khoá (403); khi sửa trực tiếp
  (Yjs), thay đổi lên trang khoá bị **hoàn lại ngay cho mọi người** — không ai thấy thay đổi đó; khôi phục phiên bản cũ
  chỉ đụng các trang được phép; Undo/Redo không đổi trang khoá.
- Muốn ẩn hẳn một phần với ai đó: tách thành project riêng (khoá trang là chỉ xem, không ẩn).

**Admin quyết định** (*Trang quản trị → Tính năng → Chia sẻ & cộng tác*, tắt được theo nhóm và theo từng người)
- Công tắc mới: *Chia sẻ với người dùng*, *Người và nhóm được sửa*, *Chia sẻ với nhóm*, *Project nhóm*, *Vai trò Quản lý*,
  *Người sửa từng trang*, *Người sửa được thêm người* (mặc định tắt). Link chia sẻ có công tắc riêng như trước.
- **Quy tắc chia sẻ**: ai có thể được thêm (bất kỳ ai / chỉ người và nhóm mình thuộc về), ai được tạo project nhóm (mọi
  thành viên / chỉ trưởng nhóm), project nhóm mới cấp quyền gì cho nhóm. Admin không bị giới hạn.
- *Project & chia sẻ* hiện nhãn nhóm của project nhóm và số nhóm được thêm; nhật ký ghi đủ các thao tác mới.
- Sao lưu / khôi phục gồm nhóm của project, nhóm được thêm và người sửa từng trang.

**Sửa lỗi giao diện**
- Hộp *Mở project*: các tab "My cloud", "Shared with me", "This browser" chưa dịch → *Của tôi / Nhóm / Được chia sẻ /
  Trình duyệt này*; các dòng còn lại trong hộp cũng đã dịch.
- **Checkbox trong Trang quản trị** cùng một kiểu và thẳng hàng với chữ: trước đây quy tắc chung của ô nhập lọt vào
  checkbox (18×17, trong ô biểu mẫu thành hình bầu dục 24×17, lệch xuống so với chữ). Giờ mọi checkbox là ô vuông 17 px
  (19 px trên điện thoại), dấu tích ở giữa.
- **Thanh "Admin view…"** khi admin xem project của người khác: biểu tượng, nội dung và hai nút nằm trên một hàng (trước
  đây biểu tượng tách dòng, hai nút bị đẩy ra hai bên); trên điện thoại hai nút nằm dưới nội dung.

**Kỹ thuật**: migration `014_team_projects.sql` (cột `group_id`, `group_role` trên `projects`; bảng `project_groups`,
`project_page_locks`; quyền `manage` cho `project_members`). Phiên bản 1.24.0, máy chủ 0.15.0.

## 1.23.0 — Dữ liệu lớn: sao lưu dạng luồng, lịch sử gọn hơn, tải trang nhanh hơn

**Sao lưu & khôi phục không còn giới hạn dung lượng**
- Trước đây cả cơ sở dữ liệu được dựng thành một object và một chuỗi JSON trong RAM — quá vài trăm MB là sập.
  Giờ bản sao lưu được **đọc theo luồng** từ một snapshot nhất quán của PostgreSQL (`REPEATABLE READ`, như pg_dump),
  từng nhóm dòng một, nén gzip ngay trên đường đi; bộ nhớ gần như không đổi dù dữ liệu lớn đến đâu (thử với
  150 MB JSON: khoảng 75 MB/s khi ghi, 80 MB/s khi đọc lại). Sơ đồ đi thẳng dưới dạng văn bản JSON, không phân tích
  lại.
- **Tải bản sao lưu**: trình duyệt tự lưu file `.json.gz` trong lúc máy chủ ghi (không còn giữ cả file trong tab).
  Định dạng không đổi; thêm mục `counts` (số dòng mỗi phần) để kiểm tra file. API vẫn trả JSON thường nếu không có `?gz=1`.
- **Khôi phục**: tải file lên nguyên dạng (`.json` hoặc `.json.gz`, bao nhiêu GB cũng được), có thanh tiến độ; máy chủ
  đọc và ghi vào CSDL ngay khi dữ liệu đến, trong **một giao dịch** — file lỗi hoặc bị cắt thì không có gì thay đổi.
  Trước khi khôi phục, bảng điều khiển đọc phần đầu file để hiện ngày tạo và số tài khoản / project / phiên bản.
- **Khôi phục vào máy chủ mới**: tài khoản được khớp theo id hoặc theo **e-mail** — admin vừa đăng ký trên máy mới giữ
  nguyên tài khoản và phiên đăng nhập, nhận dữ liệu từ bản sao lưu (trước đây PostgreSQL báo trùng e-mail).
- **Sao lưu tự động**: thư mục ghi file `.partial` rồi đổi tên khi xong; **S3 tải nhiều phần** (32 MB / phần) cho file
  lớn, hủy phần đã gửi nếu lỗi; đọc lại để kiểm tra cũng theo luồng (SHA-256, giải nén, đủ số dòng).
- API token phạm vi *Quản trị* tải về và khôi phục được bằng script (`curl -T`).

**Lịch sử phiên bản gọn hơn** (*Giới hạn → Thưa dần phiên bản tự động cũ*, bật sẵn)
- Giữ mọi phiên bản tự động trong 24 giờ, sau đó mỗi ngày giữ bản cuối trong 30 ngày, rồi mỗi tuần một bản. Phiên bản
  có đặt tên (người dùng lưu, khôi phục, "Created") luôn được giữ. Áp dụng mỗi lần lưu phiên bản và một lần mỗi ngày cho
  mọi project. Giới hạn số phiên bản vẫn áp dụng sau đó.

**Con số dung lượng tính nhanh**
- Kích thước mỗi sơ đồ và mỗi phiên bản được lưu sẵn trong cột `data_bytes` (trigger trong CSDL tự cập nhật). Kiểm tra
  hạn mức, danh sách người dùng sắp theo dung lượng, *Tổng quan*, *Project & chia sẻ* không còn chuyển mọi sơ đồ thành
  văn bản mỗi lần. Dữ liệu cũ được điền dần ở nền sau khi khởi động (không khoá bảng).

**Nhật ký chia theo tháng**
- Bảng `audit_log` thành bảng phân vùng theo tháng (UTC). Giữ nhật ký N ngày giờ xoá **cả tháng cũ** một lần thay vì
  xoá từng dòng (đo trên 1 triệu dòng: bỏ 550.000 dòng cũ trong 0,14 giây); lọc theo ngày chỉ đọc các tháng cần. Phân vùng 2 tháng tới được tạo sẵn mỗi giờ; dòng lạc tháng nằm
  ở phân vùng mặc định và được chuyển vào tháng của nó khi tháng đó được tạo.

**Tải trang nhanh hơn**
- File JS chính từ 980,7 kB xuống **749,6 kB** (nén gzip: 323,4 → 245,7 kB, −24%).
- Từ điển tiếng Việt thành file riêng, chỉ tải khi dùng tiếng Việt (bắt đầu tải ngay khi biết ngôn ngữ, giao diện chờ
  đủ chữ rồi mới hiện — không nhấp nháy tiếng Anh). Phần chữ của Trang quản trị (82 kB) tải cùng Trang quản trị.
- Các hàm gọi API của Trang quản trị nằm trong phần của Trang quản trị; trình chỉnh Timeline và bộ nhập văn bản
  (Mermaid, CSV…) tải khi cần (Timeline tải trước lúc trình duyệt rảnh nên mở vẫn tức thì). Mọi phần vẫn có trong
  bộ nhớ đệm offline.

**Nâng cấp**: migration `013_scale.sql` tự chạy khi khởi động: thêm cột `data_bytes` + trigger (tức thì) và chuyển
`audit_log` sang bảng phân vùng (chép dữ liệu cũ một lần — đo được 3,5 giây cho 1 triệu dòng). Máy chủ không còn giới hạn
thời gian nhận cả request (để tải lên bản sao lưu lớn); mỗi request thường vẫn phải gửi xong body trong 60 giây.
Không có biến môi trường mới. Khôi phục file lớn qua nginx: xem *Sao lưu lớn* trong `docs/DEPLOY.md`.

**Kiểm thử**: `server/test/scale-v123.test.ts` (13 test, bộ nhớ + PostgreSQL: bộ đọc luồng ở mọi kích thước đoạn và
mọi điểm cắt, tải về / khôi phục qua API, file hỏng không đổi gì, snapshot nhất quán, thư mục / S3 nhiều phần, thưa
phiên bản, kích thước lưu sẵn, phân vùng nhật ký, sao lưu PostgreSQL → PostgreSQL), `tests/core/i18n-split.test.ts`
(không chữ nào của ứng dụng nằm nhầm trong phần quản trị), E2E `e2e/scale-v123.spec.ts` (3 kịch bản).

## 1.22.0 — Trang quản trị: tìm kiếm & lọc người dùng, vai trò mới, tích hợp (API token, webhook, SIEM, SCIM)

**Sửa lỗi & số liệu đúng hơn**
- **Danh sách người dùng không còn giới hạn 1.000 người**: phân trang trên server (50 người / trang), tìm theo tên hoặc e-mail,
  lọc theo nhóm và trạng thái — *Đang dùng*, *Đã khoá*, *Khách*, *Không hoạt động* (quá N ngày), *Chưa từng đăng nhập*,
  *Chưa bật 2 lớp*, *Phải đổi mật khẩu*, *Nhân sự quản trị* — mỗi trạng thái có số đếm. Sắp xếp theo tên, ngày tạo, lần hoạt
  động cuối, số project, dung lượng. Nhóm của từng người lấy trong 1 truy vấn (trước đây mỗi người 1 truy vấn).
- **Dung lượng tính đúng**: gồm project, **ảnh** và **lịch sử phiên bản** — giống cách tính hạn mức. *Tổng quan* tách 3 phần.
- **Nhật ký đầy đủ hơn**: đăng nhập thành công / thất bại (kèm cách đăng nhập: mật khẩu, Google, OIDC, SAML, LDAP, 2 lớp), đăng
  ký, đăng xuất, quên / đặt lại / đổi mật khẩu, tạo link chia sẻ, mời, thu hồi, bỏ chia sẻ, chủ sở hữu xoá / khôi phục project,
  **xuất file** (PNG, PDF, draw.io…), quản trị viên xem project, xuất danh sách, gửi thông báo, phòng sửa chung, token, webhook.
  Thao tác bằng API token ghi rõ `via: token:<tên>`.

**Người dùng & quyền**
- Cột **Hoạt động lần cuối**, **Xuất CSV** những người đang hiển thị (chống chèn công thức Excel).
- **Mật khẩu tạm**: khi thêm người hoặc đặt lại mật khẩu, tick *Mật khẩu tạm* → lần đăng nhập tới họ phải đặt mật khẩu riêng
  trước khi làm gì khác (server chặn mọi API khác; bản vẽ trong lúc đó vẫn giữ và đồng bộ sau khi đổi).
- **Vai trò mới**: *Kiểm toán viên* (xem mọi mục của Trang quản trị, không sửa được gì) và *Hỗ trợ* (khoá / mở khoá, đăng xuất
  thiết bị, đặt mật khẩu, xem project — không đổi cấu hình hệ thống). Không ai ngoài admin `.env` thao tác được lên nhân sự quản trị.
- **Xem project ở chế độ chỉ xem** (nút *Xem* trong *Project & chia sẻ*): mở đúng bản vẽ của người dùng để hỗ trợ, không lưu gì;
  lần xem được ghi vào nhật ký.
- **Tải dữ liệu cá nhân**: người dùng tự tải (*Tài khoản → Tải dữ liệu của tôi*) hoặc admin tải giúp (*Quản lý → Tải dữ liệu
  của người này*) — tài khoản, nhóm, project, thiết bị, hoạt động, dùng AI trong 1 file JSON, không chứa mật khẩu hay khoá 2 lớp.

**Vận hành**
- *Trạng thái hệ thống*: **danh sách máy chủ** (khi chạy nhiều instance sau load balancer: phiên bản, thời gian chạy, bộ nhớ,
  kết nối, request / lỗi), **phòng đang sửa chung** (ai đang mở, thay đổi chưa lưu) với nút *Lưu ngay* / *Đóng phòng* (hoạt động
  qua mọi máy chủ), **dung lượng từng bảng CSDL**.
- **Lần đăng nhập** (Tổng quan + Bảo mật): số lần thất bại / thành công trong 1 giờ – 30 ngày, tài khoản bị thử nhiều, địa chỉ IP;
  cảnh báo khi một tài khoản có từ 5 lần thất bại.
- **Cảnh báo dung lượng**: người dùng chạm N% hạn mức (mặc định 80%) nhận thông báo ở chuông (và e-mail nếu có SMTP), tối đa
  1 lần / tuần cho mỗi mức.
- **Gửi thông báo** tới mọi người, một nhóm, nhân sự quản trị hoặc người hoạt động trong N ngày — qua chuông và / hoặc e-mail
  (gửi dần ở nền); xem trước số người nhận trước khi gửi.

**Tích hợp** (mục mới *Tích hợp*)
- **API token** (`idt_…`) cho script, Grafana, Power BI, SCIM: phạm vi *Chỉ đọc* / *Quản trị* / *SCIM*, hạn dùng, lần dùng cuối +
  IP, thu hồi. Chỉ lưu mã băm. Gửi qua `Authorization: Bearer …`, dùng được cho `/api/admin/*`, `/api/metrics`, `/api/scim/v2`.
- **Webhook**: gửi sự kiện nhật ký (chọn nhóm sự kiện) tới URL của bạn, ký HMAC-SHA256 (`X-Isodraw-Signature`), thử lại khi lỗi,
  hiện trạng thái lần gửi cuối; nút *Gửi thử*, *Đổi khoá ký*.
- **SIEM**: sao chép nhật ký sang syslog (RFC 5424, UDP / TCP / TLS) hoặc HTTP (Splunk HEC, Elastic, Sentinel…), lọc theo nhóm sự kiện.
- **SCIM 2.0**: Entra ID, Okta, OneLogin, Keycloak tự tạo / cập nhật / khoá tài khoản và đồng bộ nhóm; chọn *khoá* hay *xoá* khi
  directory xoá người; nhóm mặc định cho tài khoản mới.

**Giao diện Trang quản trị**
- Menu chia 5 nhóm (*Tổng quan nhanh*, *Người dùng & nhóm*, *Nội dung & tính năng*, *Bảo mật & đăng nhập*, *Vận hành*) và ô **Tìm
  cài đặt** (gõ không dấu cũng được, ví dụ "mat khau").
- **Nhận diện tổ chức** (*Giao diện & thông báo*): logo (thanh trên cùng + hộp thoại đăng nhập), biểu tượng tab, màu nút chính
  (chữ tự đổi đen / trắng cho dễ đọc), dòng ghi chú trên hộp thoại đăng nhập, link *Điều khoản sử dụng* và *Chính sách riêng tư*.
- Trên điện thoại: menu thành thanh cuộn ngang, danh sách người dùng thành thẻ.

**Nâng cấp**: migration `012_admin_v122.sql` tự chạy khi khởi động (thêm cột `must_change_password`, bảng `api_tokens`, `webhooks`,
3 chỉ mục). Không cần biến môi trường mới. Bản sao lưu cũ vẫn khôi phục được; bản mới có thêm token và webhook.

**Kiểm thử**: `server/test/admin-v122.test.ts` (13 test, chạy với bộ nhớ và PostgreSQL), test cache Redis `keys()`,
`tests/core/branding.test.ts`, E2E `e2e/admin-v122.spec.ts` (7 kịch bản với API thật: lọc / CSV, mật khẩu tạm, xem project,
kiểm toán viên, nhận diện tổ chức, token + webhook + SCIM, thông báo).

## 1.21.0 — Bảo mật & vận hành: SAML, chính sách mật khẩu, sao lưu tự động, cảnh báo

**Bảo mật**
- **Mã hoá bí mật trong CSDL**: đặt `SECRETS_KEY` thì client secret OIDC / Google / GitHub / Facebook, mật khẩu tài khoản dịch
  vụ LDAP, chứng chỉ… và khoá S3, webhook cảnh báo được lưu dạng AES-256-GCM (`enc:v1:…`) trong bảng cài đặt, lịch sử cài đặt
  và **file backup**. Dữ liệu cũ tự mã hoá khi khởi động. *Trạng thái hệ thống* báo khoá đã đặt và số mục còn chưa mã hoá.
- **Chính sách mật khẩu** (*Bảo mật*): độ dài tối thiểu, bắt buộc chữ hoa + thường, số, ký tự đặc biệt — áp dụng khi đăng ký,
  đổi và đặt lại mật khẩu; hộp thoại hiện yêu cầu ngay dưới ô mật khẩu.
- **Tự đăng xuất khi không hoạt động** sau N phút (0 = tắt). Đọc dữ liệu không tính là hoạt động; gõ / bấm trên trang có tính.
- **Giới hạn IP cho Trang quản trị**: danh sách IP / dải CIDR (IPv4, IPv6). Không lưu được danh sách loại chính bạn ra; lỡ khoá
  mình thì đặt `ADMIN_IPS_OFF=true` rồi khởi động lại.
- **LDAP — dọn tài khoản nghỉ việc**: mỗi N giờ kiểm tra trong directory, ai không còn hoặc bị vô hiệu hoá (AD
  `userAccountControl`, OpenLDAP `nsAccountLock` / `pwdAccountLockedTime`) thì bị khoá và đăng xuất ngay. Có nút *Kiểm tra ngay* và
  *Xem trước* (chỉ liệt kê). Tự dừng nếu hơn một nửa bị đánh dấu (directory lỗi / sai Base DN); admin trong `.env` không bao giờ bị khoá.
- **SAML 2.0** (ADFS, Entra ID, Okta, Shibboleth…): ô mới trong *Đăng nhập & kết nối*; metadata SP để nhập vào IdP, kiểm tra chữ
  ký, audience, thời hạn và chống phát lại (InResponseTo); ánh xạ thuộc tính e-mail / tên / nhóm; *chỉ đăng nhập công ty*.

**Vận hành**
- **Sao lưu tự động** vào thư mục (dưới `BACKUP_DIR`) hoặc **S3 / MinIO**: mỗi N giờ, chọn giờ chạy, giữ N bản; mỗi bản nén gzip,
  đọc lại và kiểm tra sau khi ghi. Danh sách bản sao lưu: tải về, kiểm tra lại, *Sao lưu ngay*. Nhiều máy chủ chỉ chạy một lần.
- **Cảnh báo** qua e-mail và / hoặc **Teams / Slack** (webhook): CSDL không trả lời hoặc chậm, Redis lỗi, quá nhiều lỗi trong 10
  phút, sao lưu tự động thất bại. Báo sau 2 lần kiểm tra liên tiếp, có thời gian chờ giữa hai lần báo và báo khi đã ổn lại;
  nút *Gửi cảnh báo thử*.
- **Tải trang nhanh hơn**: tách mã (three.js, React, Dexie, Yjs, hộp thoại đăng nhập / hướng dẫn tải khi cần) — file chính từ
  1,8 MB xuống còn khoảng 0,94 MB.

**Người dùng**
- **Xuất chỉ trang đang mở** (mặc định) hoặc *Tất cả trang* cho PDF, PDF vector, HTML, draw.io, JSON; PNG / SVG luôn là trang hiện tại.
  Tên file giữ chữ tiếng Việt.
- **Không còn sơ đồ mẫu khi mở lần đầu**: project trống "Dự án chưa đặt tên".
- **Khách đăng nhập → project được chuyển vào tài khoản** trên server; đăng xuất thì xoá dữ liệu cục bộ của trình duyệt. Luôn ưu
  tiên dữ liệu trong CSDL: đăng nhập trên máy mới mở project gần nhất trên cloud.
- "Không tìm thấy project": project đã bị xoá trên server thì được tạo lại thành project của bạn (không mất bản vẽ); nằm trong
  thùng rác thì báo rõ và chuyển sang chỉ xem.
- **Bảo trì**: nút *Đăng nhập* cũng bị khoá; quản trị viên mở `/?signin` để đăng nhập và tắt bảo trì.
- Giao diện: Inspector không còn tràn ngang; đường kéo đổi cỡ panel mảnh 1px (vùng bắt chuột vẫn rộng); form bảo trì / lịch không
  tràn; ô kết nối Google / GitHub được tick mà chưa có khoá có cảnh báo.

**Sửa lỗi tìm ra nhờ E2E**
- Nhãn tên bảng (UML / CSDL) bị cắt ngắn theo độ rộng nhãn trên đỉnh khối.
- Giữ Space kéo để cuộn làm mất vùng chọn.
- Chọn trong dropdown trả focus về dropdown, phím tắt canvas không chạy.
- Nhìn thẳng từ bên (Front / Back / Left / Right) với Orbit: kéo khối lại tạo dây nối thay vì di chuyển khối.

**Kiểm thử & CI**
- E2E desktop sửa lại theo giao diện hiện tại (Select tuỳ biến, trang bị ẩn trong menu *…*, mục mở sẵn); test mới
  `e2e/admin.spec.ts` (đăng nhập, quy tắc mật khẩu, bảo trì khoá toàn bộ, khoá tài khoản đăng xuất ngay) chạy với API thật trong
  job CI `e2e-api` (Postgres + Redis). Test hiệu năng 1.000 khối chạy riêng.
- Test server mới `security-ops.test.ts`: mã hoá bí mật, mật khẩu, idle, IP, LDAP dọn tài khoản, SAML (IdP giả lập ký thật),
  sao lưu thư mục + S3 (SigV4), cảnh báo.

## 1.20.5 — Bảo trì khoá toàn bộ, thay đổi trong Admin có hiệu lực tức thì

- **Khi bảo trì, toàn bộ nút và chức năng trên màn hình bị khoá** (người không phải quản trị viên): thanh trên cùng (Present,
  Share, Settings, chế độ 2D/3D, tìm kiếm…), thanh công cụ trái, thư viện shape, Inspector, Layers / Comments, thanh trang,
  zoom, minimap, góc camera, phím tắt (Ctrl+K, ?…), menu chuột phải, nhấp đúp. Hộp thoại đang mở và chế độ Present tự đóng.
  Vẫn **kéo để xem / lăn chuột để zoom** bản vẽ, và nút tài khoản vẫn dùng được để quản trị viên đăng nhập tắt bảo trì.
- **Mọi thay đổi trong Trang quản trị có hiệu lực ngay trên các tab đang mở** (không cần F5), kể cả ở máy chủ khác qua Redis:
  - khoá / xoá tài khoản, *Đăng xuất mọi nơi*, kết thúc một phiên đăng nhập → tab của người đó tự đăng xuất (đóng luôn kết nối
    cùng chỉnh sửa) và báo lý do;
  - đổi tên / e-mail / quyền quản trị → tab của người đó đọc lại thông tin tài khoản;
  - chuyển chủ, bỏ vào thùng rác, khôi phục, xoá project; thu hồi link chia sẻ → ai đang mở project đó được kiểm tra lại quyền
    và báo nếu không còn mở được;
  - tính năng, shape, mẫu, giới hạn, thông báo, bảo trì (đã có từ trước) — giữ nguyên.
- Người dùng: hàng **chọn tất cả / thao tác hàng loạt** nằm trên cùng danh sách và **luôn ghim khi cuộn** (dù danh sách dài
  hay đang mở cài đặt một người); hàng không xê dịch khi tick chọn.
- Người bị khoá: chỉ phần tên và thông tin mờ đi, nút *Kích hoạt* / *Quản lý* vẫn rõ.

## 1.20.4 — Bảo trì khoá giao diện, biểu tượng Trang quản trị, không gọi API lặp

- **Khi đang bảo trì (và khi xem link chỉ-xem), mọi chỗ sửa đều bị khoá rõ ràng** thay vì vẫn bấm được rồi báo lỗi:
  thư viện shape (mờ, không chọn/kéo được), công cụ vẽ bên trái (công cụ đang chọn vẫn sáng), toàn bộ ô trong Inspector
  (vẫn đọc được giá trị, vẫn chuyển tab), nút ẩn/khoá/thêm layer, *+ trang*, *Từ mẫu*, Auto layout, Group, các mục sửa trong
  menu dự án / More / Share. Vẫn dùng được: chuyển trang, zoom, góc camera, 2D/3D, Present, minimap, chọn đối tượng để xem.
- **Trang quản trị không gọi lại API khi thu gọn rồi mở lại**: dữ liệu đã tải (cài đặt riêng, phiên đăng nhập của người dùng,
  nhóm, nhật ký…) được giữ trong lúc bảng quản trị đang mở; bất kỳ thay đổi nào (lưu, khoá, xoá…) làm mới toàn bộ, mở lại bảng
  quản trị cũng đọc mới. Trạng thái hệ thống vẫn luôn đọc trực tiếp.
- **Biểu tượng trong Trang quản trị**: mũi tên mở/đóng nhóm vẽ lại (to, cân, xoay khi mở) thay cho ký tự ▸ ▾ nhỏ lệch; danh sách
  bật/tắt shape theo người dùng / nhóm có **hình shape** như mục Shapes chung, danh sách mẫu có **ảnh xem trước**; dấu chấm
  bật/tắt nằm ở góc hình. Hàng *Tất cả* nằm trong khung cuộn nên công tắc thẳng hàng với các hàng dưới.
- Thanh thao tác hàng loạt (*N người đã chọn*) không còn che phần cài đặt của người dùng đang mở: khi mở một người, thanh nằm
  cuối danh sách thay vì nổi.
- **Sub-process không còn làm lệch canvas**: vào sub-process rồi quay lại, các panel (Thư viện / Inspector / Timeline) giữ nguyên
  như đang mở thay vì mỗi trang nhớ một kiểu — trước đây panel tự đóng/mở khi đổi trang nên bản vẽ bị đẩy sang ngang.
  Mỗi trang vẫn nhớ camera, vùng chọn, bộ lọc tag và 2D/3D.
- Ctrl/⌘ + click vào khối có liên kết mở liên kết ngay cả khi chuột đang ở trên tay nắm nối dây; presence không còn thử kết nối
  lại liên tục khi không có quyền; thông báo lỗi từ server hiện bằng tiếng Việt.
- E2E: helper chọn dropdown (`e2e/helpers.ts`) cho Select tuỳ biến, thời gian chờ dài hơn cho WebGL phần mềm.

## 1.20.3 — Đầu nối đăng nhập trong Trang quản trị

- Mục mới **Đăng nhập & kết nối** trong Trang quản trị: ô tổng quan trạng thái (Bật / Chưa cấu hình / Dùng khoá .env) và cấu
  hình đầy đủ cho từng đầu nối — **lưu là chạy ngay**, không khởi động lại, không sửa `.env`:
  - **Keycloak / OpenID Connect** (chuyển từ mục Bảo mật sang đây; vẫn hỗ trợ Entra ID, Okta, Google Workspace…).
  - **Google, GitHub, Facebook**: Client ID / secret nhập trong Admin (secret chỉ hiện dạng che), Redirect URI để sao chép,
    hướng dẫn lấy khoá; tắt được từng nhà cung cấp. Ô để trống thì dùng khoá `.env` như cũ.
  - **LDAP / Active Directory** (mới): địa chỉ `ldaps://` hoặc `ldap://` + StartTLS, kiểm tra chứng chỉ, tài khoản dịch vụ,
    Base DN, bộ lọc người dùng (`{username}` được escape chống chèn bộ lọc), thuộc tính e-mail / tên, tên miền e-mail dự phòng,
    nhóm từ `memberOf` hoặc tìm kiếm nhóm + ánh xạ sang nhóm trong app, tự tạo tài khoản, đồng bộ nhóm, *chỉ đăng nhập công ty*.
    Điền sẵn cho Active Directory / OpenLDAP. Nút **Kiểm tra kết nối** chạy từng bước và báo lỗi dễ hiểu, không tạo gì.
- Hộp thoại đăng nhập: tab **{tên LDAP}** (tên đăng nhập + mật khẩu công ty) bên cạnh tab Email; nút Google / GitHub /
  Facebook theo đúng cấu hình hiện tại (đổi trong Admin là hộp thoại đổi theo). Lỗi đăng nhập LDAP hiện bằng tiếng Việt.
- Server: `POST /api/auth/ldap`, `POST /api/admin/ldap/test`; `/api/config` trả thêm `ldap` và `providers`. Thư viện `ldapts`
  (Node ≥ 20). Đã thử với OpenLDAP thật (overlay memberof) và một directory giả lập trong test (`ldapjs`, chỉ dùng khi test).
- Test server mới: đăng nhập Google từ cấu hình Admin (không restart), LDAP (đăng nhập, tạo tài khoản, ánh xạ nhóm, sai mật
  khẩu, mật khẩu rỗng, chèn bộ lọc, kiểm tra kết nối, chỉ đăng nhập công ty).

## 1.20.2

- **Sắp xếp sơ đồ CSDL không còn làm nhảy màn hình**: chọn kiểu sắp xếp giữ nguyên mức zoom và vị trí camera; sơ đồ mới bắt đầu
  đúng góc trên-trái của sơ đồ cũ (chỉ khi không còn bảng nào trên màn hình mới tự đưa vào khung nhìn).
- Nút *Sắp xếp* ở đáy canvas (và nút trên khung DBML) bấm lần hai thì **đóng** bảng chọn (trước đây đóng rồi mở lại ngay);
  chữ trên nút khi đang mở không còn màu trắng khó đọc.
- **Lịch sử phiên bản tải dần**: mỗi lần 30 bản, cuộn tới cuối danh sách thì tải tiếp (có nút *Tải thêm bản cũ* dự phòng);
  danh sách cuộn bên trong hộp thoại, phần lưu / so sánh luôn ở trên. API `GET /api/projects/:id/versions?limit=&offset=`
  trả thêm `next` (gọi không tham số vẫn như cũ).
- **Admin → Người dùng**: tích chọn người không còn đẩy danh sách xuống — thanh thao tác hàng loạt nằm dưới danh sách và luôn
  hiện ở đáy khung, thông báo kết quả cũng hiện ở đó.
- **Bật bảo trì nhanh**: nút *Bảo trì* trên đầu Trang quản trị — bật ngay (30 phút / 1 giờ / 2 giờ / đến khi tắt, kèm nội dung),
  tắt, hoặc thêm 30 phút; lưu luôn, không cần qua mục Bảo trì & *Lưu thay đổi*. Nút đổi màu khi đang / sắp bảo trì.
- **Chọn ngày giờ theo style của app** thay cho bảng chọn mặc định của trình duyệt: lịch tháng (tuần bắt đầu thứ Hai), giờ / phút,
  nút +30' / +1h / +2h, *Bây giờ*, *Xoá*, *Xong*. Dùng cho giờ bắt đầu / kết thúc bảo trì và bộ lọc ngày của Nhật ký.
- Bấm vào canvas không còn hiện **viền xanh** quanh canvas (viền focus bàn phím).
- **Thông báo chung (banner)**: thêm tuỳ chọn *Người dùng được đóng thông báo*. Tắt đi thì banner luôn hiện (kể cả sau F5);
  bật thì banner đã đóng sẽ không hiện lại cho tới khi nội dung đổi (như trước). Thông báo bảo trì thật (nút Bảo trì) luôn hiện
  trong giờ bảo trì; thông báo lịch sắp tới đóng được nhưng sẽ hiện lại sau F5.

## 1.20.1

- **Chọn thuật toán sắp xếp cho sơ đồ CSDL** (như dbdiagram): nút *Sắp xếp* ở giữa đáy canvas (trang CSDL), nút Tự sắp xếp
  trên khung DBML và menu chuột phải → *Sắp xếp bảng* mở bảng chọn, phím **1–4**:
  - **Trái-phải**: theo khoá ngoại, bảng được tham chiếu đứng trước (như trước đây).
  - **Pipeline**: theo luồng dữ liệu (Dep); mỗi TableGroup là một chặng — một cột, các bảng xếp dọc; nhóm không có lineage xếp
    lần lượt từ trái sang phải.
  - **Snowflake**: bảng nhiều quan hệ nhất ở giữa, bảng liên quan thành vòng quanh nó (mỗi nhánh một góc), phần rời và bảng lẻ
    xếp gọn bên cạnh.
  - **Gọn gàng**: xếp thành khối chữ nhật vừa màn hình rộng, bảng liên quan nằm gần nhau.
  Lựa chọn được nhớ theo trang (cả khi dán schema mới), một bước Undo, nút ↻ để xếp lại; không bảng nào đè lên nhau.
- **Tắt / bật thước đo nhanh**: mục *Ẩn thước đo / Hiện thước đo* ngay ở menu chuột phải của canvas (Alt+R), nút **×** ở góc
  thước đo, và nút thước đo ở thanh dưới (cạnh nút lưới).
- **Hộp thoại đăng nhập gọn hơn**: ghi chú chế độ khách lên đầu (dịch đủ tiếng Việt), đăng nhập công ty tách riêng kèm chú
  thích, các nút Google / Facebook / GitHub chỉ hiện khi server đã cấu hình và nằm trên một hàng.

## 1.20.0 — Trang quản trị cho vận hành

- **Project & chia sẻ** (mục mới): xem mọi project trên server (tìm, lọc theo chủ / trạng thái, sắp xếp theo lần sửa,
  dung lượng, tên); **chuyển quyền sở hữu** (chủ cũ vẫn được sửa / chỉ xem / mất quyền); chuyển vào thùng rác, khôi phục,
  xoá vĩnh viễn. Tab **Link chia sẻ**: mọi link (quyền, người tạo, hạn), sao chép, thu hồi từng link / nhiều link / mọi link
  của một người, dọn link đã hết hạn.
- **Người dùng**: *Thêm người* (link mời 7 ngày, hoặc đặt mật khẩu; chọn vai trò, nhóm — server không có SMTP thì hiện link
  để gửi tay), *Nhập CSV* (email, tên, nhóm; có dòng tiêu đề tiếng Anh / Việt, tự tạo nhóm thiếu), **chọn nhiều người** để
  khoá / mở khoá / đăng xuất mọi nơi / thêm hoặc bỏ khỏi nhóm. Trong *Quản lý*: **thiết bị đang đăng nhập** (trình duyệt, IP,
  lần hoạt động cuối) với nút đăng xuất từng máy hoặc tất cả; **"Xem họ được gì"** — tính năng, giới hạn, mức dùng sau mọi
  công tắc chung / nhóm / cá nhân; **xoá người dùng kèm chuyển project** cho người khác; hạn mức AI / tháng riêng (cả cho nhóm).
- **Đăng nhập công ty (SSO, OpenID Connect)** ở *Bảo mật & đăng nhập*: Microsoft Entra ID, Keycloak, Okta, Google Workspace,
  ADFS… (PKCE, state, nonce, kiểm chữ ký ID token bằng khoá công bố của nhà cung cấp). Điền sẵn theo nhà cung cấp, nút
  *Kiểm tra nhà cung cấp*, Redirect URI để sao chép; client secret chỉ nằm trên server (Admin chỉ thấy dạng che). Tự tạo
  tài khoản ở lần đăng nhập đầu, **ánh xạ nhóm** thư mục → nhóm trong app (trùng tên tự khớp, tuỳ chọn gỡ khi thư mục
  không còn liệt kê), tuỳ chọn **chỉ đăng nhập công ty** (admin vẫn giữ mật khẩu). SAML chưa hỗ trợ — Entra ID và Keycloak
  đều dùng được OIDC.
- **Git sync**: danh sách **Git host được phép** (vd. chỉ GitLab nội bộ) và công tắc *Đồng bộ Git* / *Trợ lý AI cho CSDL*
  trong Tính năng (theo người / nhóm được).
- **AI: mức dùng & giới hạn**: lượt / giờ, lượt / tháng (0 = không giới hạn), chọn model; bảng mức dùng tháng này theo người
  (lượt gọi, token vào / ra, % hạn mức) và các lượt gọi gần đây.
- **Trạng thái hệ thống**: CSDL, cache (Redis / bộ nhớ), email, AI, sửa trực tiếp, phiên bản, thời gian chạy, bộ nhớ; người
  hoạt động 24 giờ / 7 / 30 ngày; biểu đồ tài khoản mới, project mới, lỗi trình duyệt; người dùng nhiều dung lượng nhất.
  Tự làm mới 15 giây.
- **Bảo trì & email**: chế độ bảo trì có lịch (bắt đầu / kết thúc, nội dung) — trước giờ bắt đầu mọi người thấy thanh đếm
  ngược; trong giờ bảo trì app chỉ cho xem (server trả 503 với mọi thao tác ghi, admin vẫn làm việc), xong thì tự mở lại và lưu
  phần còn chờ. Nút **gửi email thử**.
- **Nhật ký**: lọc theo ngày, **tải CSV**; tab **Lịch sử cấu hình** — mỗi lần lưu cấu hình (200 lần gần nhất) với bảng so sánh
  trước / sau và **khôi phục** về bất kỳ lần nào.
- Thanh bên Admin xếp lại: Trạng thái hệ thống, Project & chia sẻ, AI, Bảo trì & email là mục riêng.
- Server: migration `011_admin_ops.sql` (thiết bị của phiên, lần hoạt động cuối, `ai_usage`, `settings_history`); 17 bài test
  mới (admin ops trên memory và PostgreSQL, SSO với nhà cung cấp OIDC giả lập).

## 1.19.5

- **Admin → Mẫu có sẵn** (mới): bật / tắt các template như thư viện shape — công tắc tổng, theo loại (Kiến trúc, Lưu đồ, Chung,
  Cơ sở dữ liệu) và từng mẫu (có ảnh xem trước), kèm tìm kiếm, "Bật tất cả", "Tắt mọi loại". **Người dùng** và **Nhóm** có thêm
  mục "Mẫu cho người dùng / nhóm này" (Kế thừa / Bật / Tắt cho tất cả, từng loại, từng mẫu; Bật mở được cả mẫu đang tắt với mọi
  người; nhiều nhóm thì Tắt thắng Bật; công tắc riêng của người dùng thắng nhóm). Áp dụng ở hộp thoại Mẫu, nút mẫu trên thanh
  trang / Inspector / thanh bên (ẩn khi không còn mẫu nào), và dự án mới (mẫu bị tắt thì bắt đầu trang trống). Tính năng "Mẫu"
  ở mục Tính năng vẫn là trần; mục mới báo và có nút bật khi tính năng đó đang tắt.
- Thẻ "Toàn bộ thư viện shapes" trong Admin giờ rộng bằng lưới nhóm bên dưới.
- Ảnh thu nhỏ shape **Actor (UML)** bị trống trong thư viện và Admin — nay là hình người que (đã quét cả 547 shape, không còn ô trống).
- Hộp thoại **Câu SELECT**: danh sách bảng và khung câu lệnh lấp đầy chiều cao hộp thoại (trước đây chừa một khoảng trống lớn).

## 1.19.4

- **Bảng bị trắng sau khi dán code**: bảng nằm ngoài màn hình được ẩn chữ để đỡ tốn tài nguyên, nhưng khi kéo (pan) canvas tới thì
  không được vẽ lại (chỉ khi zoom) — nên bảng hiện ra trắng trơn dù code đúng. Nay kéo canvas cũng vẽ lại chữ.
- **Dán code nhanh hơn**: dán (Ctrl+V / kéo thả) vẽ ngay, không chờ 350 ms như khi gõ; không bật danh sách gợi ý sau khi dán.
- **Dán cả schema**: khi code dán vào thay toàn bộ bảng cũ, sơ đồ được tự xếp lại và đưa vào màn hình (trước đây các bảng mới
  xếp thành một cột dài, phần lớn nằm ngoài màn hình). Dán thêm từ 3 bảng trở lên: xếp thành một khối bên phải các bảng cũ,
  bảng cũ giữ nguyên chỗ.
- **Dán SQL vào khung DBML**: đoạn `CREATE TABLE …` (kể cả `ALTER TABLE … FOREIGN KEY`) được đổi sang DBML ngay khi dán, có thông
  báo; phần code còn lại giữ nguyên. Ctrl+Z để quay lại.

## 1.19.3

- **Layer của sơ đồ CSDL có cột**: mỗi bảng (biểu tượng bảng + số cột) mở ra danh sách cột: tên (trường lồng nhau thụt vào),
  kiểu, PK / FK / NN / U, khoá / liên kết. Rê chuột lên một cột thì quan hệ của cột đó sáng trên canvas; bấm để tới bảng; nhấp
  đúp để sửa cột ngay trên bảng. Ô lọc tìm cả theo tên / kiểu cột (bảng tự mở ra đúng các cột khớp). Bảng mặc định đóng để
  schema lớn vẫn gọn; chân panel đếm thêm số bảng.

## 1.19.2

- **Kéo shape từ thư viện**: trên canvas giờ hiện đúng hình sẽ được thả (2D và 3D, đúng kích thước, bám lưới); khung chứa bên
  dưới sáng lên và hình được đưa vào khung khi thả. Ngoài canvas, ảnh thu nhỏ của shape đi theo con trỏ thay cho nhãn tên.
  Kéo ra khỏi canvas hoặc bấm Esc là huỷ; thả là một bước Undo. Giữ Alt để không bám lưới.
- **Popup không còn viền đen**: thông báo, gợi ý trong khung mã DBML, ô tìm bảng, ô đổi tên, danh sách @nhắc tên, bình luận,
  xem trước trang con, thanh trình chiếu và các hộp thoại dùng viền nhạt + bóng mềm giống menu (cả giao diện tối).

## 1.19.1

- **Tab Vấn đề (Kiểm tra sơ đồ) làm lại**: trước đây chỉ bắt vài lỗi tham chiếu nên gần như luôn báo "không có vấn đề", bấm nút
  cũng không thấy gì thay đổi, và trong 3D báo nhầm nhãn đè nhau. Nay có ba mức Lỗi / Cảnh báo / Gợi ý: hình đè nhau, hình lòi
  khỏi khung, đường nối trùng, khối chưa nối, bước chưa có tên, nhánh quyết định thiếu nhãn, cùng kết quả Kiểm tra schema trên
  trang CSDL; kiểm tra chữ trên màn hình theo đúng hình dạng nhãn (hết báo nhầm trong 3D) và tự kiểm tra lại sau mỗi lần sửa;
  có giờ kiểm tra, nút Xem / sửa nhanh / Ẩn (lưu trong sơ đồ), phạm vi Trang này / Tất cả trang; dịch đủ tiếng Việt.
  Mẫu "Studio showcase" có một thẻ đè lên nút quay lại — đã dời.
- **Sửa bảng ngay trên canvas**: nhấp đúp tiêu đề → đổi tên bảng; nhấp đúp một dòng → sửa `tên kiểu` của cột đó, ô nhập nằm đúng
  trên dòng (2D và 3D), bảng vẫn hiện đủ khi đang sửa; Tab / Shift+Tab sang dòng khác, Tab ở dòng cuối thêm cột; trường lồng nhau
  đổi tên kéo theo trường con; ghi ngược vào DBML. Trước đây ô nhập nằm giữa bảng, cả bảng bị ẩn chữ và không sửa được cột.
- **Cache (server)** — kiểm tra với PostgreSQL 16 + Redis 7 thật, hai instance:
  - Khoá tài khoản, admin đổi mật khẩu / reset 2FA, đặt lại mật khẩu, xoá tài khoản: phiên đăng nhập trong Redis bị xoá ngay
    (trước đây còn dùng được tới 10 phút).
  - Khôi phục bản sao lưu: xoá cache project / danh sách / phiên (trước đây project cũ còn hiện tới 1 giờ), đóng phòng sửa chung
    trên **mọi** instance, tài khoản bị khoá trong bản sao lưu bị đăng xuất.
  - Xoá tài khoản: project của họ biến khỏi danh sách đã cache của các thành viên.
  - Lệnh xoá cache gửi lúc Redis mất kết nối được ghi lại và chạy ngay khi kết nối lại (trước đây mất luôn, dữ liệu cũ sống tới hết
    TTL); server chờ Redis sẵn sàng lúc khởi động.
- **Cache (trình duyệt / offline)**: service worker lưu toàn bộ bản build ngay lần mở đầu tiên (`precache.json`), nên phần chưa mở
  bao giờ (khung DBML, hộp thoại, xuất file) vẫn chạy offline; file của bản build cũ được dọn.

## 1.19.0

Nâng cấp sơ đồ cơ sở dữ liệu theo những gì còn thiếu so với dbdiagram.io và những gì người dùng dbdiagram đang xin:

- **Kiểm tra schema** (nút ⚠ ở chân ô mã / *Công cụ*): bảng thiếu khoá chính, khoá ngoại thiếu index (Oracle: khoá cả bảng
  khi xoá dòng cha), kiểu khoá ngoại lệch, quan hệ trỏ tới cột không unique, tiền lưu bằng số thực, varchar thiếu độ dài
  (MySQL), tên trùng từ khoá / quá dài theo hệ CSDL, tên lệch kiểu đặt, index trùng, enum thừa, bảng lẻ, khoá đa hình thiếu
  index (type, id), Cassandra / DynamoDB thiếu partition key. Bấm để tới mã; **sửa một chạm** (thêm index, đổi kiểu, thêm
  khoá chính, đổi tên ở mọi nơi, xoá index thừa) — mỗi lần một bước Undo.
- **Tìm bảng / cột** ngay trên ô mã; **Bảng liên quan** (1–3 bước, cả lineage) từ nút *Liên quan* hoặc menu chuột phải.
- **So sánh trên sơ đồ**: hộp thoại Migration → *Tô màu trên sơ đồ* — bảng / cột mới xanh lá, đổi vàng, đổi tên xanh dương,
  phần bị xoá ghi ở thanh trên mã.
- **Đọc database đang chạy** không cần kết nối: query catalog cho PostgreSQL, MySQL / MariaDB, SQL Server, Oracle 12c+ và 11g;
  dán kết quả (tab, CSV, bảng psql / mysql, JSON) → bảng, cột, khoá, unique, index, khoá ngoại (on delete), comment, enum;
  vào trang mới hoặc thay mã trang hiện tại (giữ bố cục).
- **Code ứng dụng**: entity JPA (Spring Boot 3 / Hibernate 6, Lombok tuỳ chọn, quan hệ, enum, khoá ghép, timestamp), migration
  Laravel, model Eloquent (casts, quan hệ, morphTo / morphMany), changelog Liquibase. **Nhập** entity `.java` (kể cả
  `@MappedSuperclass`) và migration Laravel `.php`.
- **Định dạng migration**: SQL, **Flyway** (`V…__ten.sql`), **Liquibase YAML** (mỗi thay đổi một changeSet), **Laravel** (có `down()`).
- **Oracle**: thêm **Oracle 11g** (SEQUENCE + TRIGGER thay IDENTITY, JSON → CLOB); thiết lập bảng `tablespace`, `partition_by`,
  `synonym`; nhập DDL đọc được trigger + sequence, `DEFAULT seq.NEXTVAL`, tablespace, partition, synonym.
- **Cú pháp**: kiểu nhiều từ (`int unsigned`, `double precision`, `character varying(255)`, `timestamp with time zone`) —
  MySQL dump giữ `unsigned`; **quan hệ đa hình** `[polymorphic: 'Post']`: nét chấm có nhãn, không tạo khoá ngoại.
- **Câu SELECT** cho các bảng chọn, tự JOIN qua bảng trung gian (LIMIT / TOP / FETCH FIRST / ROWNUM theo hệ CSDL).
- **Dữ liệu mẫu**: records hợp lý cho mọi bảng (tên, email, điện thoại, ngày, tiền, enum, khoá ngoại khớp bảng cha, khoá đa hình
  khớp loại); tiếng Việt khi giao diện tiếng Việt.
- **Trợ lý AI cho schema** (`/api/ai/dbml`, khoá AI nằm trên server): mô tả thay đổi → xem danh sách thay đổi → áp dụng.
- **Đồng bộ Git**: kéo / đẩy file `.dbml` với GitHub, GitLab (cả bản tự cài), phát hiện xung đột theo phiên bản file; token
  chỉ nằm trong trình duyệt.
- **Schema lớn**: ô mã chỉ tô màu / vẽ số dòng cho phần đang hiện, không ghi lại cả textarea mỗi phím, phân tích khi ngừng gõ,
  gợi ý chỉ đọc câu lệnh quanh con trỏ — với 600 bảng, mỗi phím từ ~0,9 giây xuống vài chục mili-giây.
- Kiểm thử: 23 test mới (cú pháp, gợi ý, tô màu theo dòng, kiểm tra schema + sửa, bảng liên quan, catalog, SELECT, dữ liệu mẫu,
  JPA / Laravel hai chiều, Liquibase / Laravel / Flyway, Oracle 11g, Git) và 1 test server cho `/api/ai/dbml`.

## 1.18.0

Thêm **Oracle** và **CSDL NoSQL** (MongoDB, Cassandra / ScyllaDB, DynamoDB, Elasticsearch) cho trang sơ đồ cơ sở dữ liệu:

- **Oracle**
  - Xuất SQL: `NUMBER(10)` / `VARCHAR2` / `CLOB` / `BINARY_DOUBLE` / `RAW(16)`…, `GENERATED BY DEFAULT AS IDENTITY`, ràng buộc có tên
    (`users_pkey`, `users_email_key`) để migration xoá được, enum và boolean thành `CHECK … IN`, `now()` → `CURRENT_TIMESTAMP`,
    `gen_random_uuid()` → `SYS_GUID()`, `COMMENT ON`, mỗi dòng `records` một lệnh INSERT.
  - Nhập DDL Oracle: `NUMBER(p,s)`, `VARCHAR2` / `NVARCHAR2`, identity, `SYSDATE` / `SYSTIMESTAMP`, `CHECK (col IN …)` thành Enum.
  - Migration: `ADD ( … )`, `MODIFY (cột kiểu | NOT NULL | DEFAULT)`, `DROP PRIMARY KEY`, `DROP TABLE … CASCADE CONSTRAINTS`.
- **Mô hình NoSQL bằng DBML** — `database_type` trong `Project` chọn loại CSDL.
  - **Document lồng nhau**: trường con viết bằng dấu chấm (`address.city`), `[]` cho mảng (`items object[]` + `items[].sku`,
    `tags string[]`); sơ đồ thụt trường con dưới trường cha (2D, 3D, SVG). Đổi tên trường cha (F2) đổi cả các trường con.
  - Kiểu chung `list<text>`, `set<uuid>`, `map<text, int>`, `frozen<udt>`.
  - Khoá: `[partition key]`, `[clustering key: desc]`, `[static]` (Cassandra), `[partition key]`, `[sort key]` (DynamoDB) — dấu
    P / C↓ / C↑ / S / ST trên bảng. Index phụ `type: gsi | lsi` + `projection` (DynamoDB), `type: text | 2dsphere | hashed` +
    `expireAfterSeconds`… (MongoDB); tham số mapping Elasticsearch viết như thiết lập cột.
  - Gợi ý khi gõ theo loại CSDL: kiểu dữ liệu, khoá, loại index, giá trị `database_type`.
  - Mẫu mới *Sơ đồ CSDL NoSQL* với 4 mô hình mẫu: MongoDB (document lồng, TTL, text index), Cassandra (bảng theo truy vấn,
    clustering, static, counter), DynamoDB (single-table, GSI / LSI, TTL), Elasticsearch (nested, object, geo_point).
- **Xuất NoSQL** (menu *Xuất* của ô mã, hộp thoại Xuất → *NoSQL*): MongoDB mongosh (collection + validator `$jsonSchema` + index),
  Mongoose, JSON Schema 2020-12, CQL (keyspace, user-defined type cho document, khoá phức hợp, clustering order, index),
  DynamoDB CloudFormation / AWS CLI, mapping Elasticsearch (nested, object, settings).
- **Nhập NoSQL** (Ctrl+O, dán hoặc mở file — tự nhận dạng): document MongoDB (JSON, Extended JSON, NDJSON; suy ra kiểu, trường
  bắt buộc, document lồng nhau, tham chiếu `x_id`), script mongosh / `$jsonSchema` / JSON Schema, Mongoose, CQL (UDT thành trường
  con), DynamoDB (CLI, CloudFormation, NoSQL Workbench), mapping Elasticsearch (Kibana `PUT`, `GET _mapping`). Ví dụ *MongoDB* và
  *CQL* trong hộp thoại Nhập.
- **Migration NoSQL** (*Xuất → Script migration…*, chọn CSDL đích; mặc định theo `database_type`): MongoDB `collMod` +
  `$rename` / `$unset` / `$set` (giá trị mặc định cho trường bắt buộc mới, cả trong mảng) / `$convert` + index;
  CQL `ALTER TABLE ADD / DROP / RENAME`, `ALTER TYPE ADD`, kế hoạch khi đổi khoá hay kiểu; DynamoDB `create-table` /
  `update-table` (GSI) / `delete-table`; Elasticsearch `PUT _mapping` hoặc index mới + `_reindex`. Ô *Từ* nhận cả schema
  NoSQL dán vào (mongosh, CQL, DynamoDB, mapping).
- Kiểm thử: 20 test mới (Oracle, phân tích / xuất / nhập / nhận dạng / migration NoSQL, mẫu và trang NoSQL).

## 1.17.0

Nâng cấp tiếp sơ đồ cơ sở dữ liệu (DBML), theo các tính năng dbdiagram.io có trong năm 2026 và thêm một số thứ dbdiagram chưa có:

- **DiagramView** — `DiagramView tên { Tables { … } TableGroups { … } Schemas { … } Notes { * } }`; chọn view ở ô *Tất cả bảng*
  trên ô mã thì chỉ các bảng của view hiện ra (nhóm không còn bảng nào cũng ẩn, quan hệ sang bảng ẩn ẩn theo). Rời view thì
  mọi thứ hiện lại; bảng ẩn tay khi không chọn view vẫn giữ. *+ View mới từ các bảng đang chọn* viết khối `DiagramView` vào mã.
- **Data lineage (`Dep`)** — dạng ngắn `Dep: a -> b` / `b <- a`, dạng khối `Dep tên [color] { a.x -> b.y … note: … }` và dạng
  viết ngay trên cột / bảng `[dep: <- nguồn.cột]`; đầu mút là bảng hoặc cột. Vẽ bằng nét đứt tím có chấm chạy từ dòng sang
  dòng, ghi chú của bước trong tooltip. Rê chuột lên một cột: cả chuỗi phía trước lẫn phía sau sáng lên (bước cấp bảng mang
  theo cả bảng). Xoá / kéo đầu nối của lineage trên canvas sửa lại `Dep` trong mã. *Tự sắp xếp* đặt bảng nguồn trước bảng đích.
- **Editor thông minh**
  - Gợi ý khi gõ (và Ctrl+Space): từ khoá có khung mẫu, kiểu dữ liệu + enum, thiết lập đúng chỗ (`[pk, not null…]` cho cột,
    `headercolor` cho bảng, `delete / update` → `cascade…` cho Ref), tên bảng, cột sau `bảng.`, toán tử `> < - <>` / `-> <-`,
    nội dung của TableGroup / DiagramView / Metadata / indexes. Không bật lên trong chuỗi và chú thích.
  - **Ctrl/⌘+click** hoặc **F12** tới chỗ định nghĩa (đang ở định nghĩa bảng thì chọn bảng đó trên canvas).
  - **F2 đổi tên** bảng, cột, enum, nhóm ở mọi nơi: Ref, index, TableGroup, DiagramView, Dep, Metadata, records, kiểu cột.
    Đổi tên trên canvas (tiêu đề bảng, cột trong tab *Cột*) cũng dùng cùng cách này — trước đây index và các chỗ khác bị bỏ sót.
  - **Shift+Alt+F định dạng**: thụt lề theo khối, các cột của bảng thẳng hàng (tên / kiểu / thiết lập), gọn khoảng trắng và
    dòng trống; chú thích và chuỗi `'''…'''` giữ nguyên; không bao giờ đổi nghĩa của mã. **Ctrl+/** bật tắt chú thích.
- **Hiển thị bảng**: *Đủ cột* / *Chỉ cột khoá* (PK, FK, unique) / *Chỉ tên bảng*; thu gọn từng bảng bằng nút − ở góc (cũng ở
  menu chuột phải, Alt+Shift+C, tab *Cột* — kể cả bảng ERD vẽ tay). Quan hệ của cột đang ẩn gắn vào dòng tiêu đề.
- **Ghi chú quan hệ là nhãn** trên đường nối; sửa nhãn trên canvas ghi lại `note` của `Ref`.
- **Thuộc tính tuỳ ý & Metadata** — mọi thiết lập không thuộc DBML (`[owner: "data-team", pii: true]`) và khối
  `Metadata Table|Column|TableGroup|Note|Ref|Dep tên { khoá: giá trị }` thành *Dữ liệu* của bảng / nhóm / ghi chú / quan hệ;
  sửa ở tab *Dữ liệu* ghi ngược vào mã (số, true/false, màu không có nháy). Thuộc tính của cột hiện trong tooltip.
- **Ràng buộc & dữ liệu mẫu** — `check: \`…\`` trên cột: dấu **CK** trên dòng, có trong tooltip, xuất thành `CHECK (…)` trong SQL.
  `records` hiện thành bảng *Dữ liệu mẫu* trong tab *Cột* (dòng ví dụ `[example]` được đánh dấu), cùng phần lineage của bảng.
- **Script migration** (*Xuất → Script migration (ALTER)…*) — so mã hiện tại với **mốc đã lưu** (*Lưu mốc từ mã hiện tại*), một
  trang CSDL khác, hoặc DBML / SQL dán vào: danh sách thay đổi (+ thêm, − xoá, ~ sửa, → đổi tên; cảnh báo thao tác mất dữ liệu)
  và script ALTER cho PostgreSQL / MySQL / SQL Server theo thứ tự an toàn (bỏ khoá ngoại → đổi tên → tạo → sửa cột → xoá →
  index → khoá ngoại). Bảng / cột biến mất mà đúng một bảng / cột cùng hình dạng xuất hiện được hiểu là đổi tên (không xoá dữ
  liệu). Enum thêm giá trị (`ALTER TYPE … ADD VALUE`, MySQL sửa cột enum), đổi kiểu, null / not null, default, unique, khoá
  chính, CHECK, index, khoá ngoại.
- **SQL xuất ra đặt tên khoá** cho SQL Server và MySQL (`CONSTRAINT [bảng_pkey]`, `[bảng_cột_key]`, `[bảng_cột_fkey]`) để script
  migration xoá được chúng theo tên; PostgreSQL giữ tên mặc định của nó (trùng tên script dùng).
- **Tài liệu CSDL kiểu dbdocs** (*Xuất → Tài liệu CSDL*, cũng trong hộp thoại Xuất): một file HTML chạy offline — ô tìm bảng / cột,
  ghi chú Project (markdown cơ bản), ghi chú dính, sơ đồ, mỗi bảng có cột, kiểu, thiết lập, ghi chú, thuộc tính, index, CHECK,
  quan hệ hai chiều, lineage, dữ liệu mẫu, enum; tự theo nền tối của máy. Hoặc Markdown cho README / wiki.
- **Nhập Prisma và Rails**: mở / kéo thả / dán `schema.prisma` hoặc `schema.rb` thành trang CSDL (model / `create_table`, `@map`,
  `@@map`, `@id`, `@unique`, `@default`, `@db.*`, `///` ghi chú, quan hệ 1-1 / n-1 / n-n ngầm, `@@index`, `@@unique`, `@@id`,
  `t.timestamps`, `t.index`, `add_foreign_key` với `on_delete`…).
- Thanh trạng thái của ô mã đếm thêm số bước lineage và view đang xem; mẫu *Sơ đồ cơ sở dữ liệu* có thêm bảng báo cáo
  `daily_sales` với lineage, một view, một nhãn quan hệ và thuộc tính `pii`.
- Phần mới chỉ tải khi mở trang CSDL (chunk riêng), hộp thoại migration và phần dữ liệu mẫu trong Inspector tải khi mở.
- Hướng dẫn sử dụng: thêm *Bước 17 — CSDL nâng cao*.
- Kiểm thử mới: `tests/core/dbml-lineage.test.ts` (15 ca: Dep / view / Metadata / thuộc tính, vẽ lineage, chuỗi lineage khi rê
  chuột, view ẩn / hiện, chế độ hiện bảng, thu gọn, Dữ liệu ↔ thuộc tính, nhãn ↔ note, xoá / kéo lineage, đổi tên lan khắp nơi,
  xoá bảng kéo theo lineage / view / Metadata, F12 / F2) và `tests/core/dbml-tools.test.ts` (14 ca: gợi ý, định dạng, chú thích,
  danh sách thay đổi + script ba hệ CSDL, tên khoá, tài liệu HTML / Markdown, nhập Prisma / Rails).

## 1.16.0

**Sơ đồ cơ sở dữ liệu bằng mã DBML** (giống [dbdiagram.io](https://dbdiagram.io)), viết trong tool và chạy cả 2D lẫn 3D:

- **Ô mã DBML cạnh canvas** — trang cơ sở dữ liệu giữ lược đồ dưới dạng mã; sơ đồ tự vẽ lại 350 ms sau khi ngừng gõ.
  Tô màu cú pháp, số dòng, Tab / Enter tự thụt lề, gõ `}` tự lùi, Ctrl+S ghi ngay. Lỗi cú pháp hiện ở chân ô mã
  (bằng tiếng Việt, bấm vào để nhảy tới dòng) và đánh dấu đỏ ở số dòng; sơ đồ giữ bản đúng gần nhất. Cảnh báo
  vàng cho bảng / cột không tồn tại trong `Ref`. Chọn một bảng trên canvas thì đoạn mã của nó sáng lên; đặt con trỏ
  trong một bảng thì bảng đó nổi lên. Kéo cạnh phải để đổi độ rộng ô mã; nút ✕ ẩn, nút **DBML** mở lại.
- **Ngôn ngữ**: `Project`, `Table` (schema, alias, `headercolor`, `note`), cột `[pk, not null, unique, increment,
  default, note, ref]`, `indexes` (nhiều cột, biểu thức, pk/unique/name/type), `checks`, `records`, `TablePartial`,
  `Ref` (ngắn, dài, inline, nhiều cột; `<` `>` `-` `<>`, `?` một đầu tuỳ chọn; `delete` / `update` / `color`),
  `Enum`, `TableGroup` (màu, ghi chú), ghi chú dính `Note`, chú thích `//` `/* */`, chuỗi nhiều dòng `'''…'''`.
- **Nối đúng dòng cột + chân gà** — đường nối gắn vào đúng dòng của cột ở mặt hướng về bảng kia; đầu mút kiểu chân
  gà (một, nhiều, 0..1, 0..n, 1..n, đúng một) có trong 3D, 2D, xuất SVG và draw.io; cũng chọn được cho mọi đường
  nối trong Inspector / menu chuột phải. Dòng cột hiện biểu tượng khoá PK / liên kết FK, nhãn NN / U, dấu ghi chú.
- **Rê chuột làm nổi quan hệ** — rê lên một cột: các quan hệ của cột đó và các dòng ở đầu kia sáng màu ngọc;
  tooltip ghi kiểu, PK, FK → bảng.cột, not null, unique, increment, default, giá trị enum, ghi chú.
- **Hai chiều** — sửa trên canvas được ghi vào đúng chỗ trong mã (giữ nguyên chú thích và định dạng phần còn lại),
  cùng một bước Undo: đổi tên bảng (cập nhật cả `Ref` và `TableGroup`), sửa cột trong tab *Cột* (tên, kiểu, nút
  PK / NN / U mới, thêm / xoá cột), màu đầu bảng, ghi chú bảng, kéo bảng vào / ra nhóm, sửa ghi chú dính, xoá bảng
  hoặc quan hệ, nối dây từ một cột sang bảng khác (thành `Ref`), thả bảng mới từ thư viện (thành `Table`), đổi đầu
  mút / màu / nét đứt của quan hệ (thành `<>`, `?`, `[color: …, inactive]`). Kéo, đổi kích thước bảng không đụng
  vào mã. Mã đang lỗi thì không bị sửa.
- **Bố cục** — lần đầu (và nút *Tự sắp xếp*) bảng được xếp theo chiều quan hệ, mỗi `TableGroup` thành một container;
  sau đó giữ nguyên chỗ bạn kéo. Đổi tên bảng trong mã vẫn giữ vị trí.
- **Xuất / nhập** — menu *Xuất* trong ô mã và hộp thoại Xuất (Ctrl+E): file `.dbml`, sao chép DBML, SQL DDL cho
  PostgreSQL / MySQL / SQL Server (enum, tự tăng, khoá chính nhiều cột, index, khoá ngoại có ON DELETE / UPDATE,
  bảng nối cho quan hệ nhiều-nhiều, INSERT từ `records`, chú thích). Mở / kéo thả `.dbml` hoặc `.sql` thành trang
  cơ sở dữ liệu (SQL được chuyển sang DBML: CREATE TYPE / ENUM, CREATE TABLE, khoá ngoại, ALTER TABLE, CREATE INDEX,
  COMMENT ON).
- **Tạo** — *Trang mới từ mẫu → Sơ đồ cơ sở dữ liệu (DBML)* (mẫu cửa hàng có Enum, nhóm, ghi chú), Ctrl+Shift+D (trên trang
  cơ sở dữ liệu thì ẩn / hiện ô mã; trên trang có bảng vẽ tay thì chuyển trang đó sang mã), hoặc Ctrl+K. Trang ERD vẽ tay: chọn bảng → tab *Cột* → *Sửa bảng bằng mã (DBML)*. Trên màn hình dưới 1 800 px, thư viện
  khối tự đóng để nhường chỗ cho ô mã.
- **Làm việc nhóm** — mã DBML đồng bộ trực tiếp từng ký tự giữa các người sửa (Yjs, như nhãn); máy chủ 0.12.0 nhận
  trường mới.
- Mã DBML chỉ tải khi mở trang cơ sở dữ liệu (chunk riêng ~25 KB gzip), không làm nặng lúc mở app.
- Hướng dẫn sử dụng có thêm *Bước 16 — Sơ đồ cơ sở dữ liệu (DBML)*.
- Kiểm thử mới (`tests/core/dbml.test.ts`, 17 ca): phân tích cú pháp đủ ngôn ngữ và lỗi, SQL ba hệ + đi vòng
  DBML → SQL → DBML + nhập MySQL, dựng sơ đồ (id ổn định, giữ vị trí, đổi tên giữ khối, nhóm, ghi chú, gắn đúng
  dòng cột), và mọi kiểu sửa canvas → mã.

## 1.15.0

Sáu tối ưu đo được ở 1.14, làm hết:

- **Ảnh ra khỏi tài liệu** — mỗi ảnh lưu **một lần** trong kho ảnh theo khoá SHA-256 (bảng `blobs`, migration
  `010_blobs_updates.sql`); tài liệu, trạng thái Yjs, bản lưu IndexedDB và bản cứu hộ chỉ còn giữ khoá.
  - Sơ đồ 300 khối + 6 ảnh × 800 KB: JSON 5 043 KB → **356 KB**, trạng thái Yjs 5 135 KB → **448 KB**.
  - Người thêm ảnh tải nó lên một lần (`PUT /api/blobs/<khoá>`, máy chủ kiểm khoá khớp nội dung); người khác
    lấy theo khoá (`GET /api/blobs/<khoá>`, cache vĩnh viễn) và lưu vào IndexedDB của mình. Ảnh tới trước khi
    kịp tải lên thì trình duyệt tự thử lại.
  - Ảnh trong dự án cũ được gán khoá lặng lẽ khi mở (không thành một bước hoàn tác); máy chủ tự tách ảnh
    nhúng ở mọi lối vào (lưu REST, khôi phục phiên bản, phòng mở lần đầu, trình duyệt đời cũ).
  - Ảnh tính vào dung lượng của người tải lên; sao lưu/khôi phục trong trang quản trị gồm cả kho ảnh.
  - Thư viện "My shapes" dùng ảnh thu nhỏ ≤ 88 px thay cho bản sao cả ảnh.
- **Máy chủ lưu từng phần** — mỗi thay đổi được **nối thêm** vào bảng `project_updates` (~0,4 s sau thao tác,
  vài chục byte cho một lần đổi màu); bản đầy đủ (`projects.ydoc` + JSON `data`) chỉ ghi lại khi gom nhật ký:
  sau 1 phút, 300 dòng hoặc 1 MB, khi phòng đóng, khi tắt máy chủ, hay khi REST / xuất / phiên bản cần đọc.
  Gom và xoá các dòng đã gom nằm trong cùng một câu lệnh, so-và-đặt theo `version`.
- **Kéo thả không còn ghi vào lịch sử Yjs** — trong lúc kéo, người khác thấy khối di chuyển qua *bản xem
  trước* (~16 lần/giây, không lưu ở đâu cả); chỉ vị trí lúc thả được ghi, một lần. Một phút kéo 10 khối trên
  trang 500 khối trước làm trạng thái Yjs phình +179 KB, giờ **+0,2 KB**. Người kéo mất kết nối / đóng tab giữa
  chừng thì bản xem trước tự biến mất. Đổi lại, lúc kéo mỗi khung xem trước nặng hơn (~1,5 KB cho 10 khối,
  so với ~0,26 KB trước đây) — chỉ truyền qua, không lưu.
- **Mở dự án tải một lần** — trình duyệt đọc thẳng trạng thái Yjs (`GET /api/projects/:id/state`, nhị phân)
  và phiên trực tiếp tiếp tục từ đó, không tải JSON rồi lại đồng bộ cả tài liệu lần nữa. Link chia sẻ khi đã
  đăng nhập dùng `?lite=1` rồi tải trạng thái. Máy chủ nén gzip các phản hồi > 1,4 KB.
- **Tự lưu trên máy từng phần** — IndexedDB giữ một bản đầy đủ của trạng thái Yjs rồi chỉ nối thêm phần
  thay đổi mỗi lần tự lưu (bảng `ystates` / `yupdates`, Dexie v2 tự chuyển dữ liệu cũ); bản đầy đủ được viết
  lại sau 40 lần nối hoặc khi một lần ghi lỗi.
- **Kiểm tra luật chỉ khi có khối/trang mới** — máy chủ không còn đọc lại cả tài liệu và quét luật sau mỗi
  cập nhật: chỉ chạy khi có khối, trang hoặc ảnh được thêm. Trang 2 000 khối: 1,45 ms → **0,04 ms** mỗi cập nhật.
- **Docker: chọn nơi tải image** — biến `IMAGE_REGISTRY` trong `.env` (mặc định Docker Hub). Mạng chặn Docker Hub
  (lỗi `TLS handshake timeout` khi build) thì đặt `IMAGE_REGISTRY=public.ecr.aws/docker/library/` hoặc
  `mirror.gcr.io/library/`: cùng image chính thức `node`, `postgres`, `redis` (cùng digest).
- **Sửa: nhấp đúp vào nút khoá / ẩn trong bảng Layers** không còn mở ô sửa nhãn trên canvas (trước đó nhãn của
  khối biến mất và hiện ô sửa chữ). Nhấp đúp vào tên vẫn sửa nhãn như cũ, trừ khi khối đang bị khoá. Một lần sửa
  nhãn mà khối bị khoá / bị xoá giữa chừng cũng tự kết thúc, nhãn không còn bị ẩn.
- **Container 3D có hoạt ảnh khi rê chuột** — container và swimlane nổi lên như các khối khác, mang theo mọi thứ bên
  trong và đường nối giữa chúng; vẫn nổi khi con trỏ đi từ sàn lên một khối bên trong (không nhấp nhô), khối đó
  nổi thêm. Đường nối đi ra khỏi vùng nổi theo đầu cao hơn, nên sàn không che mất đường (lý do trước đây tắt
  tính năng này). Vùng đang chứa khối được chọn thì đứng yên để tay nắm khớp hình. Rời con trỏ khỏi canvas
  (sang bảng bên) thì mọi thứ hạ xuống — trước đây khối cuối cùng cứ nổi mãi. Tab *Hoạt ảnh* giải thích thêm
  phần *Khi rê chuột*.
- **Dropdown đồng bộ một kiểu**: mọi dropdown trong trang quản trị (và ô "Giây mỗi điểm dừng" của Tour) dùng
  dropdown của app thay cho dropdown của trình duyệt — cùng màu theme (cả tối), khung 1,5 px và bóng lệch như ô
  nhập bên cạnh. Mũi tên dropdown là icon SVG như các icon khác (trước là ký tự "⌄" lệch, mỗi font một kiểu),
  xoay lên khi mở. Phím mũi tên / Esc trong dropdown không còn di chuyển khối đang chọn hay đóng hộp thoại.
- Sửa dịch: góc camera *Back* là "Sau" (trước bị dịch thành "Trước", trùng *Front*); nút *Back* là "Quay lại".
- **Trang quản trị gọn lại**:
  - Dùng font giao diện Inter như phần còn lại của app (trước đây vẫn là font mono, dấu tiếng Việt bị lệch).
  - Menu bên trái rộng hơn (252 px), chữ 13,5 px — "Mẫu & thư viện tổ chức", "Giao diện & thông báo" nằm trên một dòng.
  - Form *Phát hành* (Mẫu & thư viện tổ chức): nút chọn Mẫu / Thư viện khối một hàng riêng, các ô theo hai cột,
    Mô tả và "Ai được thấy" (nhãn đi liền danh sách nhóm) trải hết chiều ngang; một cột trên màn hình hẹp.
  - Nút chọn kiểu dạng "tab" (Mẫu / Thư viện khối, Kiểu banner) không còn bị kéo giãn thành hộp to có viền thừa.
- **Sửa: thông báo "Đã lưu"** (Lưu nhóm, Người dùng, Tài nguyên tổ chức…) nằm cùng dòng với dấu ✓ và nút bấm, không
  còn rơi xuống dòng dưới.
- **Sửa: luồng `/api/events` bị huỷ ngay khi mở app** (dòng đỏ *(canceled)* trong DevTools) — luồng được mở trước khi
  biết phiên đăng nhập rồi đóng–mở lại khi `/api/auth/me` trả về. Giờ chỉ mở một lần, sau khi biết phiên; vẫn mở lại
  khi đăng nhập / đăng xuất.
- **Sửa build Docker** — bước `npm run build` trong image kiểm tra kiểu cả thư mục `tests/`, mà test lại dùng
  code server (`pg`, `ioredis`, kiểu Node) chưa được cài ở bước đó → lỗi TS2307/TS2591. Giờ `npm run build`
  chỉ kiểm tra `src/` (`tsconfig.app.json`); `npm run typecheck` vẫn kiểm tra cả test. CI cài thêm gói của
  server trước khi chạy test web.
- Kiểm thử mới: kho ảnh (khoá, tải một lần, thử lại, gán khoá ảnh cũ), xem trước khi kéo (gửi, nhận, huỷ,
  người kéo rời đi), tự lưu từng phần, mở từ trạng thái đã tải, máy chủ lưu từng phần + gom + mở lại, REST
  ảnh/gzip/`lite`; E2E hai trình duyệt thêm bước kéo và ảnh. Chạy trên cả PostgreSQL thật.

## 1.14.0

Sửa các hạn chế của 1.13.0:

- **Gõ chung một ô chữ không còn mất chữ** — tên khối, phụ đề, nhãn đường nối, tooltip, tên trang/layer,
  bình luận và giá trị trong *Data* giờ là văn bản cộng tác (Y.Text): hai người gõ cùng lúc vào cùng một
  tiêu đề (người đầu câu, người cuối câu) thì cả hai đều giữ chữ của mình, theo từng ký tự.
  - Ô nhập trong Inspector giữ nguyên vị trí con trỏ khi chữ của người khác chen vào (không nhảy về cuối).
  - Ô sửa nhãn ngay trên canvas (nhấp đúp) gộp 3 chiều khi bấm Enter: người khác sửa chỗ khác trong lúc
    bạn đang gõ thì cả hai đều được giữ.
  - Phòng đã lưu bởi 1.13 tự chuyển chữ sang dạng mới khi mở lần đầu; không cần làm gì.
  - Các thuộc tính không phải chữ (màu, vị trí, kích thước…) vẫn là "người sửa sau thắng" như mọi editor.
- **Nhiều server API không cần Redis** — thiếu `REDIS_URL` thì các tiến trình nói chuyện qua
  **PostgreSQL LISTEN/NOTIFY** trên chính CSDL đang dùng (`server/src/bus.ts`): thao tác nhỏ (gõ phím, kéo
  khối) tới tiến trình kia ngay, chưa cần lưu; thao tác lớn (dán nhiều khối, ảnh) đi qua CSDL — tiến trình
  giữ nó lưu ngay rồi báo, các tiến trình khác nạp lại. Mất kết nối thì tự nối lại và tự bù phần đã lỡ;
  thêm một lần kiểm tra phiên bản định kỳ làm lưới an toàn. Presence (con trỏ, ai đang online) cũng đi qua kênh này.
- **Lưu qua REST không còn làm "đổi thế hệ" tài liệu Yjs** — bản lưu cả tài liệu (trình duyệt không có kênh
  trực tiếp, khôi phục phiên bản) được ghi vào chính trạng thái Yjs, nên phòng ở tiến trình khác và thay đổi
  offline trên máy người dùng vẫn gộp bình thường.
- **Không cần nới giới hạn WebSocket ở proxy** — khung lớn (lần đồng bộ đầu của sơ đồ nhiều ảnh) được cắt
  thành mảnh ~192 KB và ghép lại ở đầu kia (`chunks.ts`). Máy chủ giờ từ chối khung > 2 MB.
- **Yjs không còn nằm trong gói khởi động** — chỉ tải (~29 KB gzip) khi một dự án được mở trực tiếp; gói chính
  trở lại cỡ như trước 1.13.
- Sửa test `timeline-layout` (test cũ còn chờ khoá `width`, code đã lưu `widthPx`). Toàn bộ test client đạt.
- CI chạy thêm test server trên **PostgreSQL thật** (migration, cột `ydoc`, hai tiến trình qua LISTEN/NOTIFY).

## 1.13.0

- **Cộng tác chuyển sang Yjs (CRDT)** — nhiều người sửa cùng lúc không còn bị báo “Someone else changed this
  project”. Trước đây mỗi trình duyệt gửi bản vá JSON và lưu cả tài liệu bằng `baseVersion`, nên hai người
  sửa đồng thời hay lệch nhau rồi đụng 409. Giờ mỗi project đang mở có một **phòng Yjs** trên máy chủ:
  - Hai người sửa **các trường khác nhau của cùng một khối** (một người đổi tên, người kia đổi màu / kéo) đều
    giữ được thay đổi. Cùng một trường thì người ghi sau thắng — **không còn hộp thoại xung đột**.
  - Thêm / xoá / đổi thứ tự khối, trang, layer, bình luận… cùng lúc đều gộp đúng; không nhân đôi, không mất khối.
  - **Kéo khối giữa lúc người khác sửa**: hoàn tác (Ctrl+Z) chỉ bỏ thao tác của bạn, giữ thay đổi của họ.
  - **Mất mạng vẫn sửa tiếp**: thay đổi được giữ trên máy (cả trạng thái Yjs trong IndexedDB) và tự gộp khi có
    mạng lại — kể cả khi đã đóng tab trước khi kịp gửi.
  - Đường nối tới một khối vừa bị người khác xoá được ẩn đi (không vỡ hình); hoàn tác việc xoá thì nó hiện lại.
  - Người chỉ xem nhận cập nhật trực tiếp; mọi thứ họ gửi lên bị máy chủ bỏ qua.
  - Máy chủ áp cùng luật như khi lưu: shape bị admin tắt thành hình cơ bản, giới hạn số trang.
- **Máy chủ**: `server/src/collab.ts` (phòng Yjs trên cùng WebSocket presence — khung nhị phân theo y-protocols),
  lưu sau ~1,2 s (tối đa 6 s) cả JSON `data` lẫn trạng thái Yjs (`projects.ydoc`, migration `009_yjs.sql`),
  so-và-đặt theo `version`; nhiều tiến trình API đồng bộ qua Redis (`isodraw:collab:v1`) và tự gộp bản lưu
  của nhau. `GET` project / link chia sẻ / lưu phiên bản đọc bản mới nhất của phòng. Khôi phục phiên bản hiện
  ngay cho mọi người đang mở.
- **Tương thích ngược**: trình duyệt bản cũ (hoặc khi admin tắt *Cùng sửa trực tiếp*) vẫn lưu cả tài liệu
  qua REST; khi phòng đang mở, bản lưu đó được gộp theo phiên bản gốc của nó thay vì ghi đè người đang sửa.
- `/api/metrics` thêm `liveRooms` (`isodraw_live_rooms`, `isodraw_live_editors`).
- Sửa lỗi bản vá đổi thứ tự (`docdiff`) làm rơi khối do người khác vừa thêm.
- Kiểm thử: mô hình Yjs (gộp ngẫu nhiên 3 người), phòng máy chủ qua WebSocket (quyền xem, REST cũ, mở lại,
  hai tiến trình), provider trình duyệt (kéo + hoàn tác, offline, đóng tab), E2E hai trình duyệt thật.

## 1.12.0

- **Kiểm tra tự động (CI)** — `.github/workflows/ci.yml`: typecheck + build, test client, test server, Docker
  build, luồng E2E, và **so ảnh 3D với renderer three.js thật** (`e2e/visual.spec.ts`, 8 cảnh: kiến trúc 2D/3D,
  theme tối, hover container, sketch + icon, khổ A4, xem trước sub-process) — lỗi kiểu "mất icon khi sketch"
  hay "vỡ build" sẽ bị chặn trước khi tới tay người dùng. Thêm `e2e/perf.spec.ts` (1.000 khối).
- **Lỗi trình duyệt về Admin**: lỗi JS / promise bị bỏ sót được gửi về máy chủ (giới hạn, bỏ trùng, che token),
  xem ở *Nhật ký → Lỗi trình duyệt* và thẻ "Lỗi trình duyệt gần đây" ở Tổng quan. Lỗi khi vẽ giao diện
  hiện màn hình "Có lỗi xảy ra — Tải lại" thay vì trang trắng.
- **Hiệu năng**: bộ nhập/xuất draw.io, PDF/HTML, thư viện, PNG chỉ tải khi dùng (gói khởi động nhẹ hơn);
  trang trên 600 khối tự bỏ bóng đổ và hạ độ phân giải vẽ; lệnh "Trang kiểm tra hiệu năng (1.000 khối)".
- **Sao lưu PostgreSQL bật mặc định**, mỗi bản sao lưu được **thử khôi phục** vào CSDL tạm rồi xoá;
  `scripts/restore-check.sh` để diễn tập khôi phục bằng tay.
- **Máy chủ chặn shape bị tắt** khi lưu khối mới (khối có sẵn không bị ảnh hưởng); nhập file / mẫu / dán
  tự đổi khối dùng shape bị tắt thành hình cơ bản và báo số lượng.
- **Tách file lớn**: `app.css` → 8 phần theo khu vực (`src/styles/parts/`), `AdminDialog` → `src/ui/admin/*`,
  route admin của máy chủ → `server/src/routes/admin.ts`.
- **Mẫu & thư viện của tổ chức** (*Admin → Mẫu & thư viện tổ chức*): đăng một trang làm mẫu, hoặc một thư viện
  (từ dự án đang mở hay tệp .xml/.drawiolib/.json); chọn cho mọi người hoặc từng nhóm người dùng; người dùng
  thấy ngay không cần F5.
- **@nhắc tên trong bình luận + chuông thông báo**: gợi ý người cùng dự án khi gõ `@`, thông báo trực tiếp
  (và email nếu có SMTP), bấm để mở đúng dự án/trang/bình luận.
- **Nhúng sơ đồ bằng iframe**: nút `</> Nhúng` cạnh link chỉ xem; bản nhúng chỉ xem, giao diện tối giản, không
  tạo tài khoản khách và không ghi đè dữ liệu trình duyệt; admin giới hạn trang được nhúng.
- **Điện thoại/máy tính bảng**: chạm một lần vào block có sub-process để xem trước, có nút "Mở trang".

## 1.11.0

- **Admin → Shapes & nhóm shapes** (mục mới trong Trang quản trị):
  - **Công tắc tổng** cho toàn bộ thư viện (547 shapes), **công tắc từng nhóm** (36 nhóm: Cloud & Hạ tầng,
    Kubernetes, BPMN…) và **ô tick từng shape** (có hình thu nhỏ). Một shape chỉ hiện khi cả ba đều bật.
  - Ô tìm shape/nhóm, nút Bật tất cả / Tắt mọi nhóm / Bật hết – Tắt hết trong một nhóm, bộ đếm "x/547 bật".
  - Lưu bằng nút "Lưu thay đổi" như các mục khác; người đang mở web nhận ngay, không cần F5.
- **Shapes theo từng người dùng / từng nhóm người dùng**: Người dùng → Quản lý → "Shapes cho người này",
  Nhóm → Quản lý → "Shapes cho nhóm này". Mỗi mục (tất cả / nhóm shape / từng shape) chọn **Theo chung · Bật · Tắt**.
  - Khác với tính năng, ở đây **Bật được cả shape đang tắt chung** (vd. tắt Kubernetes cho mọi người, bật riêng cho team DevOps).
  - Thứ tự ưu tiên: công tắc chung → nhóm người dùng (một nhóm Tắt thắng nhóm khác Bật) → công tắc riêng của người đó.
    Trong cùng một cấp, mục cụ thể thắng mục chung (shape > nhóm shape > tất cả).
  - Máy chủ lưu và kiểm tra khoá hợp lệ (tối đa 2000), nhật ký ghi rõ shape nào được bật/tắt.
- Shape bị tắt sẽ biến khỏi: thư viện bên trái (kèm thông báo khi không còn shape nào), menu chuột phải
  (thêm nhanh, Chèn, Đổi shape), bảng "Thêm khối nối tiếp", Inspector → Đổi shape, bảng lệnh Ctrl+K, và nút
  công cụ (Hình chữ nhật, Thoi, Chữ, Khung) trên thanh trái. Thêm bằng đường khác sẽ báo "đã bị quản trị viên tắt".
  Shape đã có trong sơ đồ vẫn hiển thị và sửa được.
- **Xem trước sub-process khi hover**: rê chuột lên block có liên kết sang trang khác (sub-process / sub-diagram),
  sau ~0,3 s hiện một thẻ nhỏ với hình thu nhỏ của trang đó, tên trang, số khối/đường nối và gợi ý "Ctrl/⌘ + click để mở".
  Thẻ đứng yên khi rê trong block, tự lật để không tràn màn hình, ẩn khi rời block / bấm / cuộn; hợp theme tối.

## 1.10.1

- **Sửa lỗi build Docker** (`TS2554` ở `CloudDialogs.tsx`): `useRef()` không có giá trị đầu không còn
  hợp lệ với kiểu React 19 — đã truyền `undefined` tường minh.
- **Icon trong khối có thể kéo thả và chỉnh cỡ**:
  - Trên canvas, khi chọn một khối có icon: ô nét đứt nhỏ ở góc trên-trái icon để **kéo icon** sang
    chỗ khác, chấm tròn ở góc dưới-phải để **đổi cỡ** (30 %–400 %). Phần giữa khối vẫn kéo cả khối
    như cũ; khi thu nhỏ màn hình, hai tay nắm tự đẩy ra xa để không che khối.
  - Inspector → Biểu tượng: thanh **Cỡ icon**, ô **Icon X / Icon Y** (px), nút **Đặt lại vị trí & cỡ icon**.
  - Vị trí tính theo khung của khối (xoay khối thì icon xoay theo); áp dụng cả khi xuất SVG/PDF/PNG.
    Hoàn tác được ("Di chuyển icon", "Đổi cỡ icon").
- **Icon không còn mất khi bật Sketch cho khối 3D**: trình vẽ từng ghi đè thứ tự vẽ của mọi phần
  trong khối, làm mặt gạch sketch phủ lên icon. Giờ chỉ đặt thứ tự cho nhóm, icon giữ thứ tự riêng.
- **Thanh trang (tab) dưới cùng khi có nhiều trang**: tab nào không vừa sẽ gom vào nút **⋯ +N**;
  bấm để xem danh sách tất cả trang (có ô tìm khi trên 8 trang, phím ↑/↓/Enter, chuột phải để đổi
  tên/xoá…). Trang đang mở luôn hiện trên thanh. Tab hiển thị "Trang N" theo ngôn ngữ.
- **Tắt web đột ngột vẫn giữ trạng thái**:
  - Ngoài lưu tự động (0,8 s) và bản khôi phục, giờ còn ghi ngay khi tab bị ẩn / chuyển ứng dụng
    (`visibilitychange`, `freeze`) — điện thoại vuốt tắt app thường không kịp gửi `pagehide`.
  - Chữ đang gõ dở trong ô sửa nhãn (chưa Enter) cũng được ghi trước khi trang đóng.
  - Mở lại sẽ báo "Đã khôi phục các thay đổi chưa kịp lưu" khi bản khôi phục mới hơn bản đã lưu.
  - Dự án chia sẻ/đồng bộ máy chủ: mở lại link mà máy này còn thay đổi chưa kịp gửi lên → giữ bản
    trên máy rồi đồng bộ; nếu người khác đã lưu trong lúc đó thì hiện lựa chọn xung đột như thường lệ,
    không mất dữ liệu. Không còn báo xung đột giả khi máy chủ đã có đúng nội dung của mình.

## 1.10.0

- **Responsive cho điện thoại, máy gập và iPad** (đã chụp kiểm tra ở 344 px — màn ngoài Galaxy Z Fold,
  390/412 px điện thoại, 717 px màn trong Z Fold, iPad mini/Air/Pro dọc và ngang, điện thoại xoay ngang):
  - Sửa lỗi lớn nhất: khi có dòng thông báo (announcement), vùng vẽ bị co lại chỉ còn một dải mỏng —
    khung ứng dụng giờ là cột linh hoạt, dòng thông báo chỉ chiếm đúng chiều cao của nó.
  - Điện thoại / máy gập: **công cụ vẽ** (chọn, hình, chữ, đường nối, bút, ảnh, bình luận, 2D/3D…)
    nằm thành một dải cuộn ngang dưới thanh trên cùng — trước đây bị ẩn hẳn nên không vẽ được.
  - Thanh trên cùng gọn lại theo độ rộng: tên project giãn theo chỗ trống; ở ≤ 480 px chỉ giữ tên,
    hoàn tác, người online, tài khoản và menu "…" (2D/3D ở dải công cụ, Trình chiếu ở thanh dưới) —
    trước đây menu "…" bị đẩy ra ngoài màn hình.
  - Bảng Định dạng / Layer / Khối dạng tấm trượt từ dưới lên, mỗi tấm dùng trọn chỗ; xoay ngang thì
    thành ngăn kéo hai bên. Mở app trên điện thoại không còn bị tấm Khối che sẵn.
  - Thanh trang + zoom: các tab trang cuộn ngang, nút − / + / vừa màn hình luôn hiện (trước đây bị ẩn
    hết khi dùng tiếng Việt).
  - iPad / máy gập mở: thư viện và Inspector nổi trên canvas, **mỗi lúc chỉ mở một** để còn thấy sơ đồ.
  - Hộp thoại gần toàn màn hình, nút ở chân hộp thoại tự xuống dòng; menu và bảng chọn không tràn mép.
  - Trang quản trị: menu mục thành dải tab cuộn ngang, nội dung dùng toàn bộ chiều rộng; danh sách
    người dùng, nhật ký, thống kê xếp lại cho màn hẹp.
  - Thanh trình chiếu vừa màn hình điện thoại; bản đồ thu nhỏ, timeline gọn hơn; vùng bấm lớn hơn trên
    màn cảm ứng.
- **3D – hover**: vùng lớn (container/swimlane) không còn "nảy" khi hover (làm sàn vùng che mất đường
  nối); lưới nền luôn vẽ dưới mọi khối trong suốt (hết cảm giác khối "lún" xuống thấy cả ô caro);
  đường nối giữa các khối cùng nổi lên (hiệu ứng bập bềnh/nảy của vùng) giờ nổi theo.
- **Chia sẻ**: bấm *Sao chép* thì chính nút đổi thành "✓ Đã sao chép" rồi trở lại; nút tạo link hiện
  "✓ Đã tạo & sao chép link". Thông báo dạng toast giờ nổi trên hộp thoại (trước bị nằm sau lớp mờ).
  Danh sách link được dịch đầy đủ ("Chỉ xem · tạo vừa xong"). Hộp thoại giữ nguyên vị trí khi thêm link
  (trước mỗi lần tạo link hộp thoại lại bị đẩy lên trên).
- **Banner thông báo**:
  - Sửa lỗi banner không hiện trên máy tính: khung cũ ép banner còn vài pixel và bị canvas che.
  - **Hiện ngay cho mọi người đang mở app, không cần F5**: server đẩy sự kiện (`/api/events`, Server-Sent
    Events) khi admin đổi cài đặt (banner, bật/tắt tính năng, quyền riêng của người dùng/nhóm); các tab
    tự tải lại cấu hình. Dự phòng: tự kiểm tra mỗi phút và khi quay lại tab.
  - Banner có ngay từ khung hình đầu khi F5 (nhớ cấu hình lần trước), không còn bật ra đẩy canvas xuống;
    đã tắt banner thì F5 vẫn tắt (đến khi admin đổi nội dung).
- **F5 bị nháy**: trang không còn tự tải lại lần thứ hai sau mỗi F5. Nguyên nhân: cài đặt giao diện lưu
  trong PostgreSQL (jsonb) trả về với thứ tự khoá khác nên bị coi là "khác" và trang tải lại để áp dụng.
  Theme được áp trước khi vẽ khung hình đầu.
- **Zoom**: bấm vào số % ở góc dưới để gõ trực tiếp (8–800 %), Enter để áp dụng, Esc để huỷ.
- **Chia sẻ cho người cụ thể**: trong hộp thoại Chia sẻ, gõ email của người đã có tài khoản, chọn Chỉ xem /
  Được sửa → họ có quyền ngay, sơ đồ nằm trong "Được chia sẻ với tôi" (không cần gửi link). Đổi quyền
  từng người ngay trong danh sách "Người có quyền truy cập". Có SMTP thì họ nhận thêm email báo. Ghi vào
  nhật ký admin.
- **Nút "← Quay lại"** giữa các trang liên kết: đi theo link về trang tổng (hoặc bấm tab trang tổng) thì
  không còn hiện "Quay lại Sub-process…" ở trang tổng — đường đi được rút ngắn đúng như khi bấm Back.
  Nút không còn nhảy sang chỗ khác khi rê chuột (hiệu ứng hover ghi đè phép căn giữa).
- **Khoá trang bằng Ctrl+L**: khi không chọn khối nào, Ctrl+L khoá / mở khoá cả trang; menu chuột phải
  trên canvas có thêm "Khoá cả trang" / "Mở khoá trang".
- **Kéo đầu đường nối**: khi đang chọn một đường nối, chấm "điểm nối tự do" của khối không còn hiện đè
  lên tay nắm ở hai đầu — kéo đầu source/target sang khối khác hoặc cạnh khác giờ hoạt động (trước đó bấm
  vào lại vẽ ra đường nối mới).

## 1.9.2

- **Canvas**:
  - Bỏ bảng "Thêm khối tại đây" khi nhấp đúp chỗ trống (đã có trong menu chuột phải).
  - **Kéo đường nối ra chỗ trống → hiện bảng chọn khối** ngay tại điểm thả: chọn là khối mới được
    tạo sát đầu đường nối và nối vào luôn (1 lần hoàn tác); Esc / bấm ra ngoài thì giữ đường nối tự do.
  - Nút "…" trên thanh công cụ đen: bấm lần nữa là đóng menu.
  - Thanh công cụ đen không còn nháy ở góc trên bên trái trước khi về đúng chỗ.
  - Khối "Nhiều lớp": icon chỉ còn ở lớp trước, không lặp ở các lớp phía sau.
- **Bảng Layer**: kéo thanh ngăn giữa Inspector và Layer để đổi chiều cao (nhấp đúp để về mặc định,
  được nhớ theo tài khoản); ô lọc có khoảng cách với hàng trên; ô tìm shape/lọc chỉ còn 1 viền focus.
- **Thư viện shape**: nhóm đã thu gọn/mở được giữ sau F5 (kể cả F5 ngay sau khi bấm). Cài đặt giao
  diện đồng bộ theo tài khoản giờ lấy bản **mới hơn** (trước đây bản cũ trên server có thể ghi đè).
- **Link chia sẻ**: mở link không còn rơi về trang bắt đầu với sơ đồ mẫu — link được giữ trên thanh
  địa chỉ đến khi sơ đồ mở xong và trong lúc đang xem (F5 vẫn ở đúng sơ đồ); khách mở link không còn
  tự đẩy sơ đồ mẫu lên server. Server có `PUBLIC_URL=localhost` mà trang đang mở bằng IP/tên miền
  khác thì nút *Sao chép* dùng địa chỉ đang mở.
- **Cộng tác**:
  - "Đang online" đếm **người**, không đếm tab (3 tab cùng tài khoản = 1); không hiện con trỏ / thông
    báo vào-ra của chính mình ở tab khác.
  - Bớt giật khi nhiều người cùng sửa: thay đổi của người khác được gộp và áp 1 lần mỗi khung hình;
    bản sao khôi phục khẩn cấp (localStorage) ghi tối đa 1 lần/giây thay vì mỗi thay đổi; khi người
    khác lưu mà nội dung đã giống bản đang xem thì không tải lại toàn bộ sơ đồ; chuyển động của người
    khác mượt hơn (~14 lần/giây).
- **Admin**:
  - Tài khoản đang khoá: phần giới hạn, tính năng và tài khoản chỉ xem, có dòng nhắc "Bấm Kích hoạt để
    chỉnh sửa". Xoá người dùng vẫn làm được.
  - Thông báo "Đã lưu" hiện cạnh nút vừa bấm (hoặc nổi ở góc), không đẩy nội dung xuống.
  - Mọi nút lưu/tạo/xoá/sao lưu chỉ chạy 1 lần: bấm liên tục bị bỏ qua cho tới khi có kết quả.
  - Nhật ký: tải từng trang 40 dòng, tự tải tiếp khi cuộn tới cuối; bảng cuộn trong khung riêng.

## 1.9.1

- **3D – khối gọn, sạch hơn**:
  - Nhãn chữ trong khối không còn bị kéo dài khi xem 3D (thẻ nhãn giữ đúng chiều rộng nội dung).
  - Khối góc vuông (tắt bo tròn) hết các mảng đen ở góc; viền mực bao khối hết "vòng/mảng đen"
    (ví dụ các đốt queue), bỏ 2 vệt bóng trắng và các đường kẻ đậm trên thân khối.
  - Hover vào vùng lớn / bật hiệu ứng (bập bềnh, nảy, nhịp, xoay, lắc…) cho vùng: các khối con
    chuyển động cùng vùng, không còn bị "lún" xuống.
- **Ctrl/⌘ + bấm mở liên kết**: không còn bật menu chuột phải ở trang con và khi quay về trang
  tổng; giữ Ctrl/⌘ trên khối có liên kết thì hiện con trỏ bàn tay.
- **Giao diện**: màu trạng thái "đang chọn" thống nhất giữa thanh công cụ và các nút bật/tắt;
  nút hover/bấm đổi màu theo theme ở mọi nhóm nút. Bấm hoặc kéo shape từ thư viện không còn để
  lại bóng mờ (placeholder) trên thư viện.
- **Xuất PNG (2D và 3D)**: nhãn được vẽ lại từ đúng giao diện trên màn hình (góc nghiêng mặt khối,
  nền/viền/bo góc nhãn, ngắt dòng, bóng chữ, gạch chân) nên hết vỡ chữ; nền ảnh theo màu trang.
- **Xuất video**: 2 nút tách riêng *Xuất video 2D* / *Xuất video 3D*, chỉ nút đang quay hiện
  "Đang quay N%". Video 3D có nền giấy (trước bị đen) và đủ nhãn; video 2D hết nền đen.
  Trình duyệt hỗ trợ thì lưu **MP4** (mở được bằng QuickTime/Keynote/PowerPoint), không thì WebM.
  Video tour cũng vậy.
- **Khổ giấy hoạt động như draw.io**: chọn khổ (A4, A3, Letter…) thì canvas hiện các tờ giấy
  trắng (2D và 3D) với đường ngắt trang nét đứt; sơ đồ vượt khổ thì **tự nối thêm tờ** sang
  phải/xuống dưới. In và PDF ra mỗi tờ một trang, tỉ lệ 100 %. Inspector báo số tờ (ví dụ
  "2 × 1"). *Vừa với bản vẽ* giữ cách cũ (không có tờ giấy).
- **Timeline**: chiều rộng lưu theo px — thu/mở panel trái/phải không làm timeline co giãn theo
  khi vẫn còn chỗ; chỉ co lại khi vùng vẽ hẹp hơn timeline.
- **Phác thảo (sketch) rõ ràng**: nét viền run tay vẽ 2 lượt, tô kiểu gạch chéo (hachure) bằng
  màu khối – cả trên canvas 3D/2D lẫn khi xuất SVG/PNG/PDF.
- **Trang → Canvas**: thêm ô *Hiện thước đo (2D)*.
- **Sửa: chọn khổ giấy không hiện tờ giấy** (bản 1.9.1 đầu): nhóm tờ giấy bị tách khỏi cảnh ngay lần
  dựng đầu tiên. Trang trống chọn khổ thì canvas tự căn vào tờ giấy; nút *Vừa màn hình* trên trang
  trống cũng căn vào tờ.
- **"N đang online" chuyển lên thanh trên cùng** (cạnh trạng thái lưu): chấm xanh + chữ cái đầu tên
  người đang cùng xem + số người; bấm để xem ai đang làm gì. Canvas chỉ còn con trỏ của người khác.

## 1.9.0

- **Mẫu mới "Quy trình có quy trình con"** (Order to cash, 4 trang liên kết): trang tổng quan có 3 khối quy trình con (Kiểm tra tín dụng, Thực hiện đơn, Hoá đơn & thanh toán), mỗi khối mở trang chi tiết riêng; mỗi trang con có liên kết quay về tổng quan.
- **Sửa lỗi build** `prefs.ts(92,53): Property 'key' does not exist on type 'Event'`.
- **Shapes mới**: nhóm *Sơ đồ tuần tự* (participant, actor, lifeline, activation, khung
  loop / alt / opt, note), *Dịch vụ đám mây (ô màu)* (20 ô kiểu DNS, LB, CDN, compute,
  function, K8s, DB, cache, queue, monitoring, secrets…), *Vùng ranh giới* (hệ thống,
  tài khoản cloud, region, mạng ảo, subnet, security group).
- **Nhập Mermaid `sequenceDiagram`**: participant/actor, message (nét liền/đứt, tự gọi),
  note, khung loop/alt/opt/par… Message gắn vào lifeline nên kéo lifeline thì message đi theo.
- **Nhập Markdown → sơ đồ tư duy (kiểu markmap)**: tiêu đề và danh sách lồng nhau thành
  cây trái→phải, mỗi nhánh một màu, đường cong cùng màu; `[chữ](url)` giữ thành liên kết.
- **Liên kết cho mọi khối, kể cả khối chữ**: Inspector → Chữ → *Liên kết* (trang khác,
  web/mail, hoặc tạo trang con mới). Ctrl/⌘ + bấm để mở trên canvas; nút *Mở liên kết*
  trên thanh công cụ nổi.
- **Sơ đồ con (sub-diagram)**: chọn nhiều khối → *Tạo sơ đồ con* (Inspector → Sắp xếp,
  hoặc chuột phải): các khối chuyển sang trang riêng, để lại một khối xếp chồng có liên kết;
  connector đi ra ngoài được nối lại vào khối đó. Có nút *← Quay lại* khi đi vào trang con.
  Một lần hoàn tác. Trình chiếu và bản HTML cũng bấm vào được.
- **Khổ giấy cho từng trang** (Inspector → Trang → *Khổ giấy*): A3/A4/A5/Letter/Legal/
  Tabloid/tuỳ chỉnh, dọc/ngang, lề. Xuất PDF và in dùng khổ này (bản vẽ tự thu vừa, căn giữa).
- **Inspector**:
  - Ổ khoá khoá/mở khoá ngay ở đầu Inspector (giống Layers).
  - *Tuỳ chọn khối*: Bo tròn, Đổ bóng, Kính, Phác thảo, Nhiều lớp + **Độ trong suốt**.
  - *Tuỳ chọn chữ*: Ngắt dòng, chiều rộng nhãn, nền nhãn, viền nhãn, bóng chữ, khoảng cách
    từng cạnh. Xuất SVG/PDF tự ngắt dòng theo chiều rộng nhãn.
- **Rà soát phân quyền & công tắc tính năng**:
  - "Đăng ký tài khoản" giờ chặn cả tài khoản mới tạo qua Google/GitHub (trước đây lọt);
    danh sách tên miền được phép cũng áp dụng cho đăng nhập qua nhà cung cấp.
  - Tắt "Đăng nhập OAuth" chặn cả đường dẫn đăng nhập trực tiếp, không chỉ ẩn nút.
  - Tắt "Link chia sẻ" làm các link đã phát trước đó ngừng hoạt động.
  - Tắt "Lịch sử phiên bản" chặn cả khôi phục phiên bản.
  - Phím tắt (Ctrl+K, trình chiếu, 3D, xuất, nhập, bố cục…) không còn mở được tính năng đã tắt.
  - Các công tắc chỉ có nghĩa ở cấp máy chủ (đăng ký, khách, OAuth, đặt lại mật khẩu,
    xác minh email) không còn hiện trong phần ghi đè theo người dùng/nhóm (trước đây bật/tắt
    ở đó không có tác dụng). Mô tả công tắc ghi rõ tác dụng khi tắt.

## 1.8.0 — giao diện

- **Một ngôn ngữ thiết kế isometric thống nhất**: mọi thẻ, nút, menu, hộp thoại,
  minimap, timeline dùng chung bóng "khối nổi" đổ xuống phải (cùng hướng bóng
  của khối 3D); rê chuột thì nổi lên, bấm thì lún xuống. Bảng màu gọn: nền giấy,
  xanh ngọc làm màu nhấn (chọn, focus, tab), xanh lá chanh cho logo và nút chính.
  Bo góc, cỡ chữ, khoảng cách theo một thang chung; sáng/tối/tương phản cao.
- **Chữ**: giao diện dùng Inter (đóng gói sẵn trong app, đủ dấu tiếng Việt —
  trước đây font mono hiển thị dấu tiếng Việt bị lệch); mono chỉ còn cho số và mã.
  Font mặc định của khối cũng là Inter; vẫn chọn được "Chữ đơn cách" trong phần Chữ.
- **Bộ màu sơ đồ** (Inspector → Trang, hoặc Kiểu → Bộ màu cho vùng chọn): Pastel,
  Bản vẽ xanh, Bạc hà & san hô, Mực trên giấy, Đêm neon — tô lại theo vai trò
  khối (máy chủ, dữ liệu, mạng…), một bước hoàn tác.
- **Canvas 3D**: lưới nền mờ dần ra rìa khung nhìn; khối nhấc lên nhẹ khi rê chuột.
- **Chuyển động nhỏ**: menu/hộp thoại/thanh công cụ mở mượt, ô thư viện nổi khi rê;
  tôn trọng cài đặt "giảm chuyển động" của hệ điều hành.
- **Thanh trên gọn hơn**: trạng thái lưu là một chấm màu (chữ chỉ hiện khi có lỗi),
  nút Nhóm chỉ hiện khi chọn ≥2 khối (Bỏ nhóm nằm trong menu ⋯), nút xoay chỉ hiện
  ở chế độ 3D, nút Trình chiếu gọn một dòng.
- **Minh hoạ isometric cho màn hình trống**: chưa có project, chưa ai chia sẻ,
  thùng rác trống, không tìm thấy khối, chưa có bình luận.
- Sửa: xuất SVG có font chứa dấu ngoặc kép làm hỏng ảnh xem trước mẫu; hộp thoại
  Chia sẻ không còn lỗi khi máy chủ trả về danh sách rỗng.

## 1.7.0

- **Định tuyến connector nhanh hơn ~10 lần**: A* tính sẵn ô/bước bị chặn một
  lần cho mỗi lần tìm đường, dùng mảng định kiểu thay cho Map — 750 connector:
  ≈1,4 s → ≈0,13–0,17 s. Kết quả giống hệt bản cũ (đã so 2.216 đường).
- **Kéo khối mượt hơn**: connector không bị ảnh hưởng được dùng lại ngay, không
  cần truy vấn hay băm lại — mỗi khung kéo (600 khối) ≈31 ms → ≈15 ms; một lần
  sửa ≈50–66 ms → ≈14 ms. Có test đối chiếu với tính lại từ đầu.
- **Xuất SVG/HTML/PDF lần đầu** ≈1,8 s → ≈0,4 s (định dạng số nhanh hơn).
- **Canvas chỉ vẽ lại khi có thay đổi**: khi đứng yên không còn vẽ WebGL + bóng
  đổ + nhãn 60 lần/giây mà chỉ 4 lần/giây (đỡ nóng máy, đỡ pin); khi xoay/zoom/
  kéo hoặc có hiệu ứng, luồng chạy vẫn vẽ đủ khung.
- **Sơ đồ lớn (≥150 nhãn)**: nhãn nằm ngoài màn hình được ẩn khỏi trang.
- Đồng hồ FPS hiển thị thêm số lần vẽ lại mỗi giây.

## 1.6.0

- **Bố cục "Tự nhiên" nhanh hơn**: thuật toán Barnes–Hut (O(n log n)) cho sơ đồ
  trên 150 khối — 600 khối: ≈4,9 s → ≈0,5–0,7 s, chất lượng tương đương bản
  chính xác. Chạy trong Web Worker; nếu quá 30 s sẽ dừng và báo, không còn tự
  chạy lại trên luồng chính (gây treo giao diện).
- **Định tuyến connector**: khoá bộ nhớ đệm dùng hàm băm thay vì JSON; canvas và
  mọi lệnh xuất dùng chung một bộ nhớ đệm → xuất SVG/HTML/PDF sau khi đã mở
  sơ đồ trên canvas: ≈2 s → ≈0,4 s (600 khối / 750 connector).
- **File SVG nhỏ hơn ≈37%** (4,24 MB → 2,66 MB ở bài đo): đường nối dùng toạ độ
  tương đối h/v/l, icon ghi một lần (`<symbol>` + `<use>`), làm tròn số, bỏ thuộc
  tính mặc định. Hình xuất ra không đổi.
- **3D/2D: giảm chi tiết nhãn khi thu nhỏ** — dưới 45% ẩn phụ đề & badge
  thường, dưới 22% ẩn nhãn (badge DOWN luôn hiện).
- **Đồng hồ FPS** (Cài đặt hoặc menu chuột phải → Đồng hồ FPS): FPS thực, khung
  chậm nhất, thời gian vẽ mỗi khung, số khối/đường nối — để đo trên máy thật.
- **Giữ nhật ký có thời hạn** (`auditRetentionDays`, mặc định 365 ngày).
- **Nhiều instance**: đổi cấu hình phát qua Redis pub/sub, instance khác thấy ngay.
- **Đồng bộ trạng thái làm việc theo sự kiện**: chỉ gửi khi có thay đổi (gộp
  trong 1,5 s), không còn hỏi server mỗi 2 giây; tự thử lại khi mất mạng.
- **Mã QR khi thiết lập 2 lớp** (bộ mã hoá QR tự viết, không thêm thư viện).
- **Tải theo nhu cầu**: Trang quản trị, hộp thoại AI, bộ nhập Visio/Gliffy/
  Compose/K8s và xuất video tách thành gói riêng — ≈67 KB (đã nén) không còn
  nằm trong lần tải đầu.

## 1.5.0

- **Trạng thái làm việc theo tài khoản (DB)**: tab, panel, khối thu/mở, cỡ panel,
  timeline, cài đặt cá nhân… lưu ở bảng `user_prefs` và theo bạn sang mọi
  trình duyệt; lần đầu mở ở máy mới sẽ tự khôi phục (tải lại trang một lần).
- **Nhật ký quản trị (audit log)**: mọi thao tác admin/trưởng nhóm (khoá, sửa,
  đặt mật khẩu, đổi vai trò, xoá user, đổi cấu hình kèm từng giá trị cũ → mới,
  nhóm, sao lưu/khôi phục, bật/tắt 2 lớp) — tab Nhật ký có lọc, tìm, xem chi tiết.
- **Nhóm người dùng**: tạo nhóm, thêm thành viên, đặt trưởng nhóm (★); thành
  viên kế thừa công tắc tính năng + giới hạn của nhóm (tắt ở đâu cũng thắng;
  giới hạn: cá nhân > rộng nhất trong các nhóm > chung).
- **Phân quyền 3 cấp**: Admin (ADMIN_EMAILS hoặc vai trò Admin cấp trong panel)
  · Trưởng nhóm (khoá/đổi tên/đặt mật khẩu cho thành viên nhóm mình) · Người dùng.
- **Xác thực 2 lớp (TOTP)** cho mọi tài khoản: thiết lập trong Tài khoản, đăng
  nhập 2 bước (cả qua OAuth), admin đặt lại 2 lớp cho user mất điện thoại, tuỳ
  chọn bắt buộc 2 lớp với admin.
- **Sao lưu & khôi phục từ giao diện**: tải toàn bộ dữ liệu thành 1 file JSON,
  khôi phục lên server bất kỳ (ghi đè mục trùng id, giữ phần còn lại).
- **Hiệu ứng Cảnh báo**: khối nhấp nháy đỏ khi trạng thái DOWN hoặc mức tải
  chạm ngưỡng (mặc định 80%) — chạy cùng dữ liệu sống.
- **Chế độ tối cho xuất SVG / PDF vector / HTML viewer** (viewer có nút sáng/tối).
- **Hiệu năng sơ đồ lớn**: bộ nhớ đệm định tuyến connector — sửa một khối trong
  sơ đồ 600 khối / 750 connector chỉ định tuyến lại phần bị ảnh hưởng
  (≈1,3 s → ≈0,24 s mỗi lần sửa); thêm bài đo hiệu năng tự động.
- `MAX_BODY_MB` có trong docker-compose/.env.example (giới hạn file khôi phục).

## 1.4.0

- **Trang quản trị bố cục lại**: mỗi mục nằm trong thẻ nền nổi + đổ bóng thay vì
  trôi trên nền chung; phần Tính năng dàn lưới 2 cột, mỗi nhóm thu gọn được
  (▾) và tự cuộn khi dài hơn ~10 dòng; sửa lỗi bảng Quản lý người dùng bị cắt
  (các phần sửa tên/email, đặt mật khẩu, xoá đều hiển thị đủ).
- **Nhóm tính năng mới "Các bảng Inspector"**: bật/tắt từng tab của bảng định
  dạng bên phải (Style, Chữ, Sắp xếp, Dữ liệu, Hành động, Hoạt ảnh, Component,
  Vấn đề) — toàn cục và theo từng người dùng.
- **Giới hạn mới**: thời hạn phiên đăng nhập, số link chia sẻ tối đa mỗi
  project, tự xoá tài khoản khách không dùng sau N ngày.
- **Bảo mật mới**: chỉ cho đăng ký từ các tên miền email cho phép; số lần thử
  đăng nhập mỗi IP/15 phút.
- **Giao diện mới**: link cho banner thông báo; mặc định phong cách 3D
  (paper/anime), lưới, hít theo lưới cho người dùng mới.
- Hộp Chia sẻ: danh sách link dài tự cuộn; tiêu đề dịch tiếng Việt; thanh
  điều khiển timeline không còn đẩy nút Export ra ngoài khi mở Inspector.

## 1.3.0

- **Cấu hình theo từng người dùng** (bảng `user_settings`): admin tắt riêng bất
  kỳ tính năng nào cho một người (cấu hình chung vẫn là trần — đã tắt toàn cục
  thì không bật riêng được) và đặt giới hạn riêng: số project, dung lượng (MB).
  `/api/config` trả cờ hiệu lực theo đúng người đang đăng nhập; server chặn
  theo từng người (link chia sẻ, AI, thùng rác, giới hạn project/dung lượng…).
- **Quản lý người dùng đầy đủ**: khoá/mở, **sửa tên & email**, **admin đặt lại
  mật khẩu** (đăng xuất mọi phiên của họ), **xoá tài khoản** (kèm toàn bộ
  project) với xác nhận hai bước — admin không xoá/khoá được admin khác.
- **Giới hạn toàn cục mới**: số trang tối đa mỗi project, chu kỳ snapshot tự
  động (phút), số ngày giữ thùng rác, dung lượng mỗi tài khoản (MB).
- **Bố cục trang quản trị**: nội dung canh giữa, phần Tính năng dàn lưới 2 cột
  kín màn hình; hàng người dùng mở rộng thành bảng điều khiển riêng.

## 1.2.0

- **Trang quản trị thiết kế lại** theo đúng phong cách giấy vẽ tay của tool:
  công tắc & checkbox đồng nhất, nhóm có viền + bóng lệch, chạy đẹp cả paper
  lẫn dark mode.
- **Cây tính năng phân cấp, lưu trong DB**: 8 nhóm với công tắc tổng và 38
  công tắc con cho từng chức năng nhỏ nhất — Tài khoản & đăng nhập (đăng ký,
  khách, OAuth, đặt lại/đổi mật khẩu, xác minh email), Chia sẻ & cộng tác
  (link xem, link sửa, mời email, hiện diện, cùng sửa trực tiếp, bình luận,
  nhật ký hoạt động), Phiên bản & dữ liệu (lịch sử, snapshot tự động, thùng
  rác), Vẽ & chỉnh sửa (mẫu, shape tuỳ chỉnh, scratchpad, bố cục tự động, gắn
  dữ liệu, dữ liệu sống), Trình chiếu & hoạt ảnh (trình chiếu, tour, timeline,
  hiệu ứng connector, xuất video), AI, Nhập & xuất (nhập file, PNG/SVG/PDF,
  HTML, draw.io, JSON), Giao diện & công cụ (3D, minimap, thước, bảng lệnh,
  hướng dẫn).
- Công tắc tổng của nhóm đè toàn bộ bên trong; server chặn API tương ứng
  (đặt lại mật khẩu, link sửa bị ép về xem, thùng rác, snapshot, WebSocket
  hiện diện/cùng sửa…), client ẩn đúng các nút.

## 1.1.0

- **Trang quản trị toàn màn hình**: thống kê server, tìm kiếm & khoá người dùng,
  và toàn bộ cấu hình ứng dụng chỉnh được ngay trong app.
- **Cấu hình lưu trong database** (`app_settings`): bật/tắt 14 tính năng
  (đăng ký, khách, OAuth, AI, link chia sẻ, mời email, phiên bản, bình luận,
  cộng tác, tour, timeline, mẫu, shape tuỳ chỉnh, gắn dữ liệu), giới hạn
  (project/tài khoản, số snapshot, hạn link), tên ứng dụng, banner thông báo
  toàn hệ thống, ngôn ngữ & giao diện mặc định, yêu cầu xác minh email khi
  chia sẻ. Server chặn ở API, client ẩn UI — áp dụng ngay không cần restart.
- `GET /api/config` công khai cho client; `GET/PUT /api/admin/settings` cho admin.
- Sửa dark mode: hover menu/nút không còn bị nền sáng chữ sáng.
- i18n triệt để: ~300 chuỗi còn sót đã dịch (menu Bố cục, panel Khối, Inspector,
  Layer, bình luận, gắn dữ liệu, timeline, dialog tài khoản/chia sẻ…).

## 1.0.0 — 02 Dec 2026

Bản phát hành đầy đủ đầu tiên.

**Cộng tác & tài khoản**
- Guest session tự động: mọi trình duyệt đồng bộ vào PostgreSQL không cần đăng ký; đăng ký/OAuth nâng cấp tại chỗ, giữ nguyên project.
- Đăng nhập Google / Facebook / GitHub (authorization-code, không SDK).
- Quên mật khẩu + đổi mật khẩu (SMTP client tự viết, fallback in log); xác minh email trước khi tạo share link.
- Live co-editing: thao tác truyền dưới dạng delta patch qua WebSocket (~0.1 s), con trỏ + vùng chọn + bảng hoạt động realtime.
- **Undo op-based**: hoàn tác áp dụng patch nghịch đảo lên tài liệu hiện tại — chỉ lùi thao tác của mình, giữ nguyên chỉnh sửa của người khác; lịch sử không còn bị xoá khi nhận bản mới từ server.
- Mời chia sẻ qua email (link 30 ngày, thu hồi được); trang Admin (`ADMIN_EMAILS`): thống kê, danh sách user, disable/enable.

**Trải nghiệm vẽ**
- 513 shapes / 33 nhóm + shape riêng từ SVG/PNG ("My shapes").
- Toàn bộ lịch sử Undo/Redo sống qua F5 (delta-encoding, IndexedDB ~24 MB + bản dự phòng localStorage).
- Phong cách isometric anime (cel shading, viền mực, mặt nhân vật) với toggle Anime/Paper; trang >300 khối tự chuyển chế độ nhẹ.
- Nhãn + badge kéo-thả và đổi cỡ được ở cả 2D/3D; vị trí lưu vào tài liệu.
- Command palette Ctrl+K; tìm kiếm + ghim ★ trong hộp Projects; template gallery có preview thật (+ mẫu Kubernetes, CI/CD).

**Trình bày & dữ liệu**
- Tour fly-through: điểm dừng camera đa trang, Play trong present mode, tự chạy, **xuất video WebM**.
- Live data bindings: badge %, trạng thái, màu, tiêu đề tự cập nhật từ REST endpoint.
- Import: draw.io, VSDX, Gliffy, Mermaid, CSV, SQL, **docker-compose.yml**, **Kubernetes manifests**; AI sinh sơ đồ từ mô tả (Anthropic/OpenAI, key nằm trên server).

**Nền tảng**
- Song ngữ English / Tiếng Việt (~600 chuỗi), guide trong app có cả hai thứ tiếng.
- PWA cài được + offline; touch (chụm zoom, chạm-giữ).
- Vận hành: access log từng request, `/api/metrics` (JSON + Prometheus, `METRICS_TOKEN`), security headers (CSP…), backup pg_dump hằng ngày + đồng bộ remote qua rclone (`--profile backup-sync`), guide deploy HTTPS đầy đủ.
- Kiểm thử: 25 test server, ~110 test core, 9 spec E2E Playwright.

## 0.x — Nov 2026

Các bản dựng ban đầu: editor 2D/3D isometric, pages/layers/containers/swimlanes, connector router, inspector đầy đủ, comments, rulers & guides, timeline animation, xuất PNG/SVG/PDF/HTML/draw.io, server Node + PostgreSQL + Redis với share link, version history, trash.
