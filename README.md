# Iso Draw Studio

A draw.io-style diagram editor whose main view is **3D isometric** (Three.js), with a 2D top view for precise editing. Visual style: cream paper, monospace type, pastel shapes and a lime accent.

```bash
# A) everything in Docker: web app + API + PostgreSQL + Redis
cp .env.example .env && docker compose up --build      # → http://localhost:8787

# B) frontend dev (works offline, data stays in the browser)
npm ci
npm run dev        # http://localhost:5173  (proxies /api → :8787 when the server runs)

# C) API server locally (run from the repository root)
npm ci --prefix server
npm run dev:server   # uses in-memory adapters unless DATABASE_URL / REDIS_URL are configured

# For cloud sync while developing, run B and C in separate terminals.
# Check http://localhost:8787/api/health: db must be true.
# In-memory mode is for testing; use Docker (A) or set DATABASE_URL for persistent data.

# Verification (run from the repository root; needs both `npm ci` and `npm ci --prefix server`,
# because the client tests drive the real server room)
npm run typecheck
npm test
npm run test:server   # + TEST_DATABASE_URL=postgres://… to include the PostgreSQL tests (live rooms over LISTEN/NOTIFY)
npm run build         # type-checks src/ only (what the Docker image runs), then bundles
npx playwright install chromium && npm run e2e
```

Requires Node 20 or later.

Large diagrams use a shared DOM label translation during pure pan, a cached minimap outline, and lower WebGL pixel ratio/no dynamic shadows above 200 objects. Table fields remain visible when zooming. Use **Alt + Shift + F** to measure actual FPS on your hardware. The table Inspector lists DBML indexes; edit them in the page DBML source.


To open the complete sample, choose **Templates → General → Loan Origination Studio**.
It adds three connected pages: an executive journey, risk decisions and a 3D
systems map. Use the page tabs or enter Present mode and click the navigation
cards to switch pages. The journey has sample
data bindings, linked design tokens, a reusable milestone component, comments,
routes and a playable Timeline. Open **Timeline** below the canvas and press
**Play timeline**: every stage remains visible as the active route lights up.
During timeline preview, tracked connectors animate only while playback moves
through their keyframes. When playback completes, their own Animated packets
setting resumes; outside preview, connector settings apply normally. New shapes have three connection ports
per side; existing shapes with the original four default ports gain the extra
anchors when opened in this version.
**Loan Journey Timeline** is also available as a smaller standalone sample.

For an existing Docker deployment, keep the same project directory, `.env`, and published port. Update the source files, run `docker compose up -d --build`, and check `docker compose ps`. Keeping the same Compose project name retains its PostgreSQL volume. Open the app at the same address to retain locally saved projects in that browser.

---

## Server: database and cache (`server/`)

| Item | Choice |
|---|---|
| Runtime | Node 20+, plain `node:http` router; runtime dependencies: `pg`, `ioredis`, `ws`, `yjs` + `y-protocols` (live co-editing) |
| Database | PostgreSQL: `users`, `sessions`, `projects` (JSONB, `version` for optimistic concurrency, soft delete), `project_members`, `project_versions`, `share_links` — see `server/migrations/001_init.sql`. Migrations run automatically on start |
| Cache | Redis (cache-aside): session (10 min), project by id (1 h, ETag/304), project list per user (5 min), login/write rate limits. If Redis goes down, the API keeps working from PostgreSQL |
| Auth | scrypt password hashing, random session token in an HttpOnly + SameSite=Lax cookie, only the SHA-256 of the token is stored. CSRF: every write needs `X-Requested-With: isodraw` + Origin check + JSON content type. Rate limits on register/login/share |
| Permissions | owner / edit / view. Strangers get 404 (ids do not leak). View links open signed out; opening an edit link while signed in adds you as a member |
| Versions | Automatic snapshot when the last one is ≥10 min old, named snapshots on demand, restore creates a new version; the newest 100 are kept |
| Trash | Soft delete, restore, delete forever; the hourly sweep removes items older than 30 days and expired sessions |

API: `POST /api/auth/register|login|logout`, `GET /api/auth/me`, `GET|POST /api/projects`, `GET|PUT|DELETE /api/projects/:id` (PUT needs `baseVersion` → 409 + `currentVersion` on conflict), `POST /api/projects/:id/restore`, `DELETE /api/projects/:id/purge`, `GET|POST /api/projects/:id/versions`, `GET /api/projects/:id/versions/:vid`, `POST …/versions/:vid/restore`, `GET|POST /api/projects/:id/shares`, `DELETE …/shares/:sid`, `DELETE …/members/:uid`, `GET /api/share/:token`, `GET /api/health`.

The client (`src/state/cloud.ts`) is local-first: IndexedDB is always written. When signed in and the project is open live, edits go through Yjs (`src/collab/provider.ts`, loaded on demand; model in `src/collab/ymodel.ts` + `textmerge.ts` + `chunks.ts`, copied verbatim to `server/src/`) and the server saves the room. Without the live channel (older server, *coEditing* switched off) the open project is pushed (debounced 1.5 s) with `baseVersion`; a conflict there shows **Load their version** or **Keep mine**. Without a server the app runs in local mode.

Online presence uses a WebSocket at `/api/projects/:id/presence` (same session cookie and project permissions as the API). It sends cursor coordinates only when the pointer moves and broadcasts joins, departures and new project versions to connected tabs. In development, Vite proxies the WebSocket to port 8787. With a separate reverse proxy, enable WebSocket Upgrade on `/api/`; the HTTP API and PostgreSQL still have to be running. The old POST presence endpoint remains for older clients.

## Architecture

```
React UI (TopBar · ToolRail · ShapeLibrary · Inspector · Layers · Dialogs · PresentBar)
      │ actions / commands (ShortcutRegistry)
      ▼
Zustand store ── History (Command pattern, transactions) ──► DiagramDocument (pure data, JSON)
      │                                                          │
      ▼ setState(doc, page, selection, mode…)                    ├─ Dexie (IndexedDB) autosave + localStorage recovery
SceneRenderer (Three.js, signature diff) ◄── InteractionController (pointer state machine)
      ▲                                                          └─ IO: draw.io · Mermaid · CSV · SQL · SVG · PNG · PDF · HTML · JSON
      └─ routing (A* orthogonal) · SpatialIndex · layout (Web Worker)
```

**Core principles**

- The **document is pure data** (`src/core/types.ts`, schema v5). It contains no Three.js objects, and positions are in px like draw.io (`x, y` = top-left on the ground plane, `z` = elevation, `depth` = block height).
- **Every change goes through a Command** (`src/core/history.ts`, `src/core/ops.ts`), which makes undo/redo exact:
  - A drag, resize, rotate or slider change is one transaction (`begin → preview… → commit`), so it is one history entry.
  - Esc cancels the gesture and leaves no entry.
- **Graph integrity:**
  - Deleting a node also deletes its descendants and the connectors attached to them.
  - Copy/paste remaps every ID (nodes, parents, edges, interaction targets).
  - Nested groups recompute their bounds from the bottom up.
  - Containers grow automatically when a shape is dropped into them.
- **The renderer only reads** the document. It diffs nodes and edges by signature and rebuilds only what changed.
- Picking combines the spatial index with an analytic ray/box test. Labels are CSS2D, and their font size scales with zoom (`--z`).

## Folders

| Folder | Contents |
|---|---|
| `src/core` | types, model, history/commands, ops, routing, layout, spatial index, schema + migrations, shapes (~55), icons, templates, shortcuts |
| `src/core/dbml` | (1.19: `lint.ts` schema check, `catalog.ts` reading a running database, `query.ts` SELECT builder and sample data, `codegen.ts` / `code-import.ts` JPA and Laravel, `migrate-formats.ts` Flyway / Liquibase / Laravel) DBML parser and printer, DBML → diagram (reconcile), canvas → code patches, renames, suggestions, formatter, SQL export (PostgreSQL / MySQL / SQL Server / Oracle), migrations (diff), documentation, SQL / Prisma / Rails → DBML import; NoSQL models (`nosql.ts` export, `nosql-import.ts`, `nosql-migrate.ts`) for MongoDB, Cassandra / ScyllaDB, DynamoDB and Elasticsearch |
| `src/core/io` | XML parser, draw.io import/export (compressed and uncompressed), Mermaid/CSV/SQL, SVG, HTML viewer, PDF writer, JSON |
| `src/render` | `SceneRenderer` (camera, iso/2D, labels, edges + flow packets, overlay, export PNG) and `shapes3d` (geometry per shape) |
| `src/interaction` | `InteractionController`: select, marquee, drag + smart guides, resize, rotate, connect, reconnect, waypoints, pan/pinch/orbit, long-press |
| `src/state` | Zustand store, actions, command registry + keyboard, Dexie persistence |
| `src/ui` | React components |
| `src/workers` | layout worker |
| `tests/core` | Unit and integration tests for editing, routing, timeline and import/export |
| `server/` | API (src/), SQL migrations, 12 API tests |
| `e2e` | Playwright spec |

## Features

**Canvas and editing**
- 3D with free orbit (Orbit button + drag, right-drag, or Alt-drag) and 90° view turns (Q/E) and a 2D top view (key `3`). Zoom with the wheel or pinch; pan with Space, the middle button or two fingers.
- Selection: click, Shift/Ctrl, marquee, Ctrl+A. Nudge with the arrow keys (Shift = 50 px). Snap to the 10 px grid, plus smart guides that snap to other shapes' edges and centres.
- Resize with eight projected handles and drag the circular handle to rotate a block. Right-click a block or open Arrange to set Width, Length, Height and Rotation. The Text tab controls font size and text angle separately. Resizing a group scales its children, and resizing a swimlane scales its lanes.
- Rotate freely (Shift snaps to 15° steps). Raise or lower elevation with PageUp/PageDown.
- Connecting:
  - Hover a shape to show blue arrows. Drag onto another shape to connect it. Click an arrow or drop it onto the canvas to choose a new shape or duplicate the source.
  - Shapes have three ports on each of the n/e/s/w sides, and connectors can also use floating anchors.
  - Dropping a connector on empty canvas creates a new shape there.
- Editing connectors: drag an end to reconnect, drag the body to bend it (creates waypoints), double-click to add a label.
- Routers: orthogonal (A* that avoids obstacles), straight, curved, manual.
- Arrowheads: arrow, triangle, diamond, circle (start and end), and ER crow's-foot ends (one, many, zero-or-one, zero-or-many, one-or-many, exactly one). Line styles: dashed, dotted. Flow animation with adjustable speed.
- Groups nest to any depth: Ctrl+G and Ctrl+Shift+G, click selects the outermost group, double-click goes inside.
- Containers, swimlanes (horizontal/vertical, lanes are editable) and ERD tables (PK/FK columns).
- Copy/cut/paste/duplicate, also to and from the system clipboard. Copy/paste style. A scratchpad holds reusable shapes. You can insert images by pasting, dragging or picking a file.
- z-order (front, back, forward, backward), align in 6 directions, distribute evenly, lock.

**Right-click menu (draw.io style, with submenus)**
- **Right-click a shape:**
  - Editing: edit text, Edit style (JSON), Edit data, link/tooltip, cut/copy/paste here/duplicate, copy as image.
  - Fill colour row.
  - Format ▸: line, border, shadow, glow, gradient, label position, Healthy/Down status, load meter, copy/paste style.
  - Arrange ▸: z-order, raise/lower 3D, rotate 90°, align, distribute, match size, layout of the selection.
  - Group / ungroup / wrap in container / lock.
  - Select ▸: children, same type, same colour, connectors, neighbours, everything downstream.
  - Connect ▸: clone & connect in 4 directions.
  - Change shape ▸, Move to layer ▸, Export selection ▸ (PNG clipboard, SVG, 3D PNG), open link, delete.
- **Right-click a connector:**
  - Router, line, width, start/end arrow, colour, flow.
  - Add a waypoint at the clicked point, reset waypoints, reverse direction.
  - Select source/target.
- **Right-click empty canvas:**
  - Paste here, add a quick shape, Insert ▸, undo/redo with step names, History.
  - Select ▸, Auto layout ▸, View ▸ (2D/3D, reset view angle, grid, snap, guides, flow, minimap), Page ▸ (new, template, background colour).
  - Find, Export, Present.
- Right-drag orbits freely in 3D (it pans in 2D); the menu opens only when the right button was not dragged.
- Keyboard: ↑ ↓ Home End to move, → to open a submenu, ← / Esc to go back.
- On touch screens, long-press opens the same menu.

**Shape library: 204 shapes in 14 groups**
- Groups: Cloud & Infrastructure, Application, Data & Analytics, Security & Identity, General, Basic Shapes (polygons, star, heart, callout…), Arrows, Flowchart (all classic symbols), BPMN (events, tasks, gateways, pool), UML (class/interface/enum as tables, component, package, state, lifeline…), Network, People & Devices, Mockup / UI (browser, phone, button, input, modal…), Containers.
- Generic `poly` geometry: any outline given as normalised points, drawn in 3D, SVG and thumbnails.
- More draw.io styles are recognised on import.
- Custom libraries: import/export Iso Draw JSON and draw.io `<mxlibrary>` files (including image items); the scratchpad shows previews.

**More draw.io features**
- **Editable PNG**: exported PNGs carry the project (zTXt `isodraw`) plus draw.io XML (tEXt `mxfile`). Opening or dropping the PNG imports the diagram; diagrams.net can open it too.
- **Placeholders** `%key%` in labels, resolved from the shape's data → parent containers → built-ins (`%page%`, `%pagenumber%`, `%project%`, `%date%`…).
- **Collapsible containers** (−/+ button, Alt+Shift+C): children are hidden and connectors re-attach to the container.
- **Find & Replace** (Ctrl+H): match case, whole word, data properties; all pages; one undo step.
- **Constrain proportions**: lock aspect ratio, Shift while resizing; Alt resizes from the centre.
- Re-importing a file never collides (pages and shapes get new ids).

**Comments, rulers and guides**
- Comments:
  - Comment tool (K) or right-click → Add comment (Ctrl+Alt+M) to pin a comment on a shape (the pin follows the shape) or on the canvas.
  - Threads support reply, resolve/reopen, edit and delete.
  - The Comments tab in the side panel lists threads, filterable Open/Resolved/All.
  - The author name comes from Settings.
- Rulers and guides:
  - 2D rulers (Alt+R) highlight the selection extent and mark the cursor position.
  - Drag from a ruler to create a guide; drag a guide to move it; drag it back onto the ruler or double-click it to delete it.
  - Shapes snap to guides.
  - Guides are stored per page and also show on the ground in 3D.

**Step-by-step user guide**
- In the app: ⋯ → Hướng dẫn sử dụng, or the book icon on the tool rail. It opens automatically on first run.
- In the repo: `docs/HUONG-DAN-SU-DUNG.md`, generated from the same content as the in-app guide.

**History, Edit style, Edit data**
- History panel (Ctrl+Alt+H): lists every step; click one to jump back or forward.
- Edit style (Ctrl+Alt+E): validated JSON of the style; applies to the whole selection.
- Edit data (Ctrl+M): ID, tooltip, link, tags and properties.

**Inspector**
- **Style:** fill (with opacity %), gradient, stroke, line, opacity, corner radius, shadow, depth, lift, glow, Healthy/Down status, load meter, icon, change shape, table/lane editors.
- **Text:** title and subtitle, size, bold, italic, colour, alignment, position (inside/top/below/above/hidden), pill badge.
- **Arrange:** X/Y/W/H/rotation/Z, align and distribute, order, group, lock, layer, ports.
- **Data:** copy the ID, tooltip, tags, link (`https://…` or `#page:Name`), key/value properties, Present-mode interactions:
  - Triggers: click or hover.
  - Actions: highlight, focus, open link, go to page, toggle layer, toggle flow, pulse.

**Layers and outline**
- A tree of layers containing groups, containers and shapes.
- Per-row controls: show/hide, lock, rename, move up/down, duplicate, delete, set the active layer.
- Filter by name, tag, type or ID; filter by tag.

**Pages and projects**
- Multiple pages: new, from template, duplicate, rename, reorder, delete.
- Multiple projects stored in IndexedDB, with a recent list, autosave and recovery when a tab closes unexpectedly. Reopen in the same browser and URL to restore the active page, camera, mode, selection and panel settings.
- Templates: System Architecture, Horizontal Scaling, Flowchart, Swimlane, Network, Org chart, ERD, Database diagram (DBML), NoSQL database diagram (MongoDB / Cassandra / DynamoDB / Elasticsearch), Blank.

**Database diagrams (DBML, like dbdiagram.io)**
- Long tables show 10 fields by default. Drag a vertical resize handle to show more or fewer whole rows, up to the number of fields. The size is saved with the diagram. At distant zoom (40% and below), the renderer displays table titles and outlines; row detail returns at 50%. Scroll over a table or drag its right-hand scrollbar to reveal other rows; Ctrl/Meta+wheel zooms the canvas. DBML and JSON retain all fields, and selecting a field in Layers reveals its row. Static SVG/HTML previews show the first configured number of eligible rows with a remaining-field count; draw.io exports all rows.
- A database page keeps its schema as [DBML](https://dbml.dbdiagram.io/docs) code in a panel beside the canvas (Ctrl+Shift+D, or *New page from template → Database diagram (DBML)*). The diagram redraws 350 ms after you stop typing; syntax errors are listed under the code and the diagram keeps its last good version.
- Language: `Project`, `Table` (schema, alias, `headercolor`, `note`), column settings (`pk`, `not null`, `unique`, `increment`, `default`, `note`, inline `ref`), `indexes`, `checks`, `records`, `TablePartial`, `Ref` (short, long, inline, composite; `<` `>` `-` `<>`, `delete`/`update`/`color`), `Enum`, `TableGroup` and sticky `Note`.
- Relationships attach to the exact column rows and end in crow's feet (also in SVG and draw.io export). Hovering a column lights up its relationships.
- Two-way: renaming a table, editing columns (PK / NN / U), header colour, group membership, sticky notes, deleting tables or relationships, drawing a connector from a column, and changing a relationship's ends, colour or dash are written back into the code as one undo step. Moving tables never touches the code.
- Export `.dbml` or SQL DDL for PostgreSQL, MySQL, SQL Server or Oracle (many-to-many becomes a join table). Import `.dbml`, `.sql` (Oracle DDL included), `schema.prisma` (Prisma) or `schema.rb` (Rails) — all converted to DBML. The DBML code is synced live between editors like the rest of the page.
- `DiagramView` blocks: pick a view above the code to show only its tables (by table, group, schema; notes too). "+ New view from the selection" writes one.
- Data lineage (`Dep`, short / block / inline `[dep: <- t.c]`): dashed connectors with moving dots from row to row; hovering a column lights up the whole chain upstream and downstream.
- Editor: suggestions while typing (Ctrl+Space), Ctrl/⌘+click or F12 to a definition, F2 to rename a table / column / enum / group everywhere, Shift+Alt+F to format (columns lined up), Ctrl+/ to comment.
- Table display: all columns, key columns only or table names only; collapse one table to its header. A Ref's note is its connector's label; custom properties and `Metadata` blocks are the Data tab (two-way); `check:` constraints and `records` (sample data) show on the table and in the inspector.
- Migration scripts: the changes from a saved baseline, another page or a pasted schema (DBML, SQL, mongosh, CQL, DynamoDB, mapping) to the code now, as an ALTER script for PostgreSQL, MySQL, SQL Server or Oracle, or as a NoSQL migration (renames detected, drops flagged).
- dbdocs-style documentation: one offline HTML page (search, tables, keys, notes, relationships both ways, lineage, sample data, the diagram) or Markdown.
- Schema check (lint) with one-click fixes: missing primary keys, foreign keys without an index, key type mismatches, money in floating point, MySQL varchar without a length, reserved or too-long names, naming style, covered indexes, unused enums, lonely tables.
- Find a table; "Related tables" (1–3 steps); comparison colours on the diagram (added / changed / renamed tables and columns).
- Read a running database without connecting: catalog queries for PostgreSQL, MySQL, SQL Server, Oracle 12c+ / 11g; paste the result (TSV, CSV, psql / mysql output, JSON).
- Application code: JPA entities (Spring Boot 3, Lombok), Laravel migration, Eloquent models, Liquibase changelog; import JPA entities and Laravel migrations. Migration formats: SQL, Flyway, Liquibase YAML, Laravel.
- Oracle 11g (sequence + trigger), tablespace, partitioning, synonyms; multi-word types (`int unsigned`, `double precision`); polymorphic relationships (`[polymorphic: 'Post']`).
- SELECT builder (joins along relationships), sample data generator (records), AI assistant for the schema (server-side key), Git sync of the `.dbml` file (GitHub / GitLab REST, token kept in the browser).
- Large schemas: the code editor draws only the lines on screen and parses when typing pauses.

**NoSQL models (MongoDB, Cassandra / ScyllaDB, DynamoDB, Elasticsearch)**
- The same DBML, with `database_type` choosing the database. Nested documents are field paths (`address.city`, `items object[]` + `items[].sku`, `tags string[]`), drawn indented under their parent; generic types `list<text>`, `set<uuid>`, `map<text, int>`, `frozen<udt>`.
- Keys and indexes: `[partition key]`, `[clustering key: desc]`, `[static]` (Cassandra), `[partition key]`, `[sort key]` and `type: gsi | lsi` with `projection` (DynamoDB), `type: text | 2dsphere | hashed` with `expireAfterSeconds`… (MongoDB), mapping parameters as column settings (Elasticsearch). Suggestions follow the database.
- Export: mongosh (collections, `$jsonSchema` validators, indexes), Mongoose models, JSON Schema, CQL (keyspaces, user-defined types, compound keys, clustering order), DynamoDB CloudFormation or AWS CLI, Elasticsearch mappings.
- Import: MongoDB documents (JSON, Extended JSON, NDJSON — types, required fields, nesting and references inferred), mongosh / `$jsonSchema` / JSON Schema, Mongoose, CQL, DynamoDB (CLI, CloudFormation, NoSQL Workbench), Elasticsearch mappings.
- Migrations: MongoDB `collMod` + `$rename` / `$unset` / `$set` back-fills / `$convert` + indexes; CQL `ALTER TABLE` / `ALTER TYPE` with a plan for key or type changes; DynamoDB `update-table` for GSIs; Elasticsearch `PUT _mapping` or a new index + `_reindex`.

**Layout:** hierarchical, tree, radial, circle, grid and organic, run in a Web Worker. Scope: the selection, the children of the selected container, or the whole page.

**Import/export**
- Import: draw.io/diagrams.net (`.drawio`/`.xml`, including compressed files), Mermaid flowchart (with subgraphs), CSV (node list or edge list), DBML and SQL DDL (as a database page), MongoDB documents / schemas, Mongoose, CQL, DynamoDB, Elasticsearch mappings, JSON.
- Export: PNG (1–4×, transparent, whole page), SVG, multi-page PDF, interactive HTML viewer (pan/zoom/tooltip/link), draw.io, JSON; on database pages also DBML, SQL (PostgreSQL / MySQL / SQL Server / Oracle) and NoSQL schemas.

**Present:** hides the UI and gives page navigation, play/pause flow, a guided tour, reset view, 2D/3D, and runs the interactions. The document is never modified in this mode.

**Step simulations** (1.29–1.31)
- A page can carry an ordered list of steps that walks through the diagram: what each step changes on the blocks and connectors, which packets travel where, what it lights up, the camera it is seen from and the words the viewer reads.
- One playhead drives everything. Play, pause, step, scrub and replay are view state: previewing never edits the document and never enters the undo history.
- Any moment is rebuilt from the data, so scrubbing to a time gives exactly what playing to it would.
- Editing steps and flows undoes and redoes like the rest of the diagram; deleting a shape removes only what pointed at it.
- Packets travel whole routes as discrete, pooled meshes (ten kinds, each with its own colour and shape); broken links and down blocks stop them, overloaded blocks queue them, arrivals can ring or reply.
- Block effects: a glowing focus outline (colour selectable), a halo under overloaded blocks, and a choice of entrance — rise, pop, fade, after its connectors are drawn, or at once.
- Guide card, HUD numbers, packet legend and pinned notes over the canvas; Present steps with ← / → / Space; video export with captions.
- Templates: "Overload and scaling", "Cache and database", "Hash ring and queue" — their words follow the app's language.
- Editing (1.31): typing undoes as one step per burst; the step strip resizes steps by their edge, shows and moves the moments changes land and flows run, and reorders by drag (long press on touch) or Alt + ← →; routes can be drawn by clicking connectors on the canvas, are put in walking order automatically, and a broken one is flagged with a fix; focus outlines follow each block's own shape.
- Library blocks for explainers: Ring, Ghost block, Pad, Metrics panel. Two people can edit one simulation at once (steps are id-keyed in the shared document). Embedded diagrams can play their simulation (`&embed=1`, `&play=1`).

**Other**
- Find (Ctrl+F) across all pages.
- Rebindable shortcuts that warn about conflicts.
- Themes: Paper, Dark, High contrast.
- Responsive layout:
  - Left panel with Shapes / Layers / Comments tabs; the right panel is Format (the Inspector), with tabs that do not fit under ⋯.
  - Laptops below 1440 px: one side panel at a time (Settings can turn this off); the bottom bar folds its extra buttons into ⋯ when the window is narrow.
  - Tablet: panels slide over the canvas and the selection is kept clear of them.
  - Phone: bottom sheets for Shapes, Format and Layers, larger touch handles, long-press for the context menu; the selection pans above an open sheet.

## Milestones and acceptance criteria

| # | Milestone | Done when |
|---|---|---|
| M1 | Document model + history | Unit tests: undo/redo restores the exact document; a transaction = 1 entry; deletes cascade; random fuzz keeps integrity ✅ |
| M2 | Ops & graph | align/distribute, nested group/ungroup, z-order, containers, layers, style copy ✅ |
| M3 | Routing & layout | Orthogonal routes avoid obstacles; all 6 layouts produce no overlaps ✅ |
| M4 | IO | draw.io round-trip (including compressed), Mermaid/CSV/SQL, migration v1→v5 ✅ |
| M5 | Renderer + interaction | 3D/2D, drag/resize/rotate/connect/reconnect/waypoint, labels scale with zoom |
| M6 | UI shell | Full inspector, layers, dialogs, present, responsive (smoke-tested at 1440/1024/390 px) |
| M7 | Persistence & e2e | Reload restores the project; `e2e/flowchart.spec.ts` passes on desktop/tablet/phone |

## Common shortcuts

| Action | Keys |
|---|---|
| Undo / Redo | Ctrl+Z / Ctrl+Shift+Z, Ctrl+Y |
| Duplicate / Delete | Ctrl+D / Delete |
| Group / Ungroup | Ctrl+G / Ctrl+Shift+G |
| Edit text | F2, Enter, double-click |
| Tools | V select · R rect · D diamond · T text · C connector · F container (see `?`) |
| 2D/3D · orbit | 3 · Q / E |
| Fit · zoom to selection | Shift+1 · Shift+2 |
| Auto layout | Ctrl+Shift+L |
| Clone & connect | Alt+Shift+←↑→↓ |
| Comment tool · Add comment · Rulers | K · Ctrl+Alt+M · Alt+R |
| Toggle FPS meter | Alt+Shift+F |
| Wrap in container | Ctrl+Alt+G |
| Edit style / data / History | Ctrl+Alt+E / Ctrl+M / Ctrl+Alt+H |
| Copy as image · Select same type | Ctrl+Alt+C · Ctrl+Alt+A |
| Present · Find · Export | Ctrl+Enter · Ctrl+F · Ctrl+E |
| Database diagram (DBML) | Ctrl+Shift+D |

Press `?` in the app to see and rebind the full list.

## draw.io compatibility (subset)

- **Read:** `mxGraphModel`/`mxfile`, multiple pages, layers (cells whose parent is the root), `UserObject`/`object` with attributes (stored as data), groups and containers (relative to absolute coordinates), swimlanes, tables, `edgeStyle`, waypoints, edge labels, colours, dashes, arrowheads.
- **Write:** the same set back. Elevation and depth are stored in the style (`isoZ`, `isoDepth`), so a round-trip keeps the 3D information.
- **Partial:** common BPMN event, gateway and task variants and UML class/interface/enum stencils map to native shapes. Whole-label bold, italic, underline and simple colours can be imported. Mixed inline formatting, custom stencils and math/LaTeX remain limited.

## Known limitations

- Labels are DOM (CSS2D), which stays sharp but is slow with thousands of labels. For very large diagrams, use 2D mode or hide layers.
- Raster PDF downloads use JPEG. **Vector PDF** opens the browser print dialog with SVG pages. Choose **Save as PDF** for vector 2D output.
- Collaboration is a CRDT (Yjs) editor since 1.13: each open project has a live room on the server (`server/src/collab.ts`), fed over the authenticated presence WebSocket. Edits to different fields of one block, additions, deletions and re-orders from several people merge automatically; text fields (titles, subtitles, labels, names, comments, data values) are Y.Text, so two people typing in the same title both keep their characters; other values written at once keep the last write — there is no conflict dialog between live editors. Offline edits (kept with their Yjs state in IndexedDB) merge on reconnect. Several API processes relay updates through Redis, or through PostgreSQL LISTEN/NOTIFY when there is no Redis (`server/src/bus.ts`). The Yjs code loads only when a project opens live.
- Storage since 1.15: pictures are stored once by SHA-256 key (`blobs` table, `src/collab/blobs.ts` / `server/src/blobs.ts`) and documents carry only the key; the server appends each live change to `project_updates` and rewrites the full state only when it compacts the log; a drag is sent to the others as a preview and stored once, at the drop; a project opens from one download of its Yjs state (`/api/projects/:id/state`); the browser's IndexedDB copy of the live state is a base plus appended updates; the server checks shape rules only when blocks, pages or pictures are added.
- The new 3D WebM export composites the live Three.js scene with DOM labels. It requires MediaRecorder and browser support for SVG `foreignObject`; use the existing SVG-based 2D export when unavailable. Export follows the live 3D camera and timeline.

### Data Bindings and Issues

Select a shape or connector and open **Inspector → Data**. Open **Project data snapshot** to paste JSON or CSV, or load the **Loan sample**. Apply the snapshot to update all pages. For a CSV snapshot, use paths like `rows.0.risk_score`.

In **Data Bindings**, choose a target, enter a path like `loan.risk_score` and check its preview before saving. A missing or invalid value uses the optional fallback or the item's original property. Use **Label property (%key%)** to map several named fields and combine them in a title or subtitle. A snapshot update or binding edit is undoable. Snapshots are stored in the project, so include only data that can be shared with project viewers.

Open **Issues** to inspect missing or invalid binding values, missing ports, endpoints, parents and layers, and duplicate item IDs on the active page. Use **Focus** to locate the item on the canvas.

### Timeline, components and live data

- **Timeline** under the canvas: select a shape or connector, choose **Track selected items**, and add keyframes. Shape keys control scale and visibility. Connector keys reveal the connector and scrub its packets. Camera keys capture the current view. Use the playhead to preview and **Stop timeline** to restore the editor view. The same playback is available in Present and the offline HTML viewer. HTML camera playback uses a 2D pan/zoom view.
- **Inspector → Components**: create a reusable appearance from a regular shape, or attach other shapes to the master. Edit a linked shape and choose **Publish style to master** to propagate its appearance. Distinct local style values are kept; **Reset overrides** reapplies the master. Link fill, font and elevation tokens independently in the same panel.
- **Inspector → Data → Live data source**: submit a public JSON endpoint with CORS and a refresh interval. A failed refresh keeps the last good result and shows a stale status. Plain numeric titles or subtitles animate on refresh. The saved project snapshot remains the fallback.
- **Inspector → Text → Typography** enables Auto-fit for inside labels. **Style → 3D effects** exposes Bevel for supported geometries. **Arrange → Ports** adds multiple independently positioned ports per side. **Issues → Check canvas text layout** reports visible text overflow and overlap with suggestions.
- **Connector bends**: select a connector, Shift-click multiple bend handles, then drag one selected handle to move the set. Redirect endpoints separately.
- **Collaboration**: open the same server-backed project in two signed-in browsers with an edit share link. Same-page cursors and online counts update in the canvas; edits travel as Yjs updates and merge (same block, different fields: both kept; same title typed by both: both texts kept). Run the optional two-browser test with the API on 8787 and `ISODRAW_COLLAB_E2E=1 npm run e2e -- --project=desktop collaboration` (it also fires bursts of concurrent edits from both browsers and checks they converge with no conflict, that a drag shows at the other side before the drop without being stored, and that a picture travels by key).
- **Review**: Inspector → Issues → Validate diagram checks graph references, decision branches, timeline targets/keyframes, bindings and text layout. Version history can compare two saved versions or a saved version with the current diagram, listing changed fields per item.
- **3D export**: open Timeline in 3D and choose Export 3D video. The existing Export video (WebM) keeps the vector 2D rendering path.
