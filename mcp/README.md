# Iso Draw Studio — MCP server for Claude Desktop

Lets Claude Desktop read and edit your Iso Draw Studio diagrams. Every change goes into the live
diagram as **your** edit (with your rights), so you can watch it in the browser: blocks and connectors
appear as Claude adds them, and the **AI activity** panel (the "AI" chip in the top bar) lists each
call as it starts and ends, with its input, output, duration and status.

Only the tool calls Claude makes through MCP are shown. Claude's own reasoning does not go through MCP
and is not shown.

## Requirements

- Node.js 20.3 or newer on the computer that runs Claude Desktop.
- An Iso Draw Studio server, 1.38.0 or newer, with the **Claude Desktop (MCP)** feature on
  (one of the feature switches in the Admin panel, also per user; on by default).

## Setup

1. Install the dependencies once:

   ```sh
   cd iso-draw-studio/mcp
   npm install --omit=dev
   ```

2. In Iso Draw Studio, open the AI activity panel → **Connect Claude Desktop…** → **New token**.
   Copy the token (`imcp_…`); it is shown only once. A token acts with your rights: the projects and
   pages you can change. You can revoke it in the same place.

3. In Claude Desktop: **Settings → Developer → Edit config**. This opens `claude_desktop_config.json`
   (macOS: `~/Library/Application Support/Claude/`, Windows: `%APPDATA%\Claude\`). Add:

   ```json
   {
     "mcpServers": {
       "isodraw": {
         "command": "node",
         "args": ["/full/path/to/iso-draw-studio/mcp/index.mjs"],
         "env": {
           "ISODRAW_URL": "https://draw.example.com",
           "ISODRAW_TOKEN": "imcp_…"
         }
       }
     }
   }
   ```

   The panel shows this snippet with your server's address and the new token filled in.

4. Restart Claude Desktop. Open a project in the browser with the AI activity panel open, then ask
   Claude, for example: *"In Iso Draw, add a web shop architecture to project Online shop: users, CDN,
   web app, API, Postgres and Redis, connected, then lay it out left to right."*

| Variable | Meaning | Default |
|---|---|---|
| `ISODRAW_URL` | Address of your Iso Draw Studio | `http://localhost:8787` |
| `ISODRAW_TOKEN` | Personal MCP token | — (required) |
| `ISODRAW_CLIENT_NAME` | Name shown in the panel for this session | `Claude Desktop` |

## Tools

Read: `list_projects`, `get_project`, `get_page`, `find_blocks`, `list_shape_types`, `get_activity`.

Write: `edit_diagram`, `add_page`, `add_blocks`, `update_blocks`, `move_blocks`, `delete_blocks`,
`add_connectors`, `update_connectors`, `delete_connectors`, `auto_layout`.

`edit_diagram` (1.39) does several changes to one page in one call — one round trip for Claude, one row in
the panel, one Undo for you. For example, a whole diagram:

```json
{ "projectId": "…",
  "blocks": [{ "ref": "web", "type": "webapp", "title": "Web" }, { "ref": "api", "type": "api", "title": "API" },
             { "ref": "db", "type": "database", "title": "Orders DB" }],
  "connectors": [{ "source": "web", "target": "api" }, { "source": "api", "target": "db", "label": "SQL" }],
  "layout": "LR" }
```

`get_page` answers a table (columns once, one row per block) in parts of 300 blocks; `next` gives the
offset of the rest. A large page no longer fills Claude's context in one answer.

## What the person stays in control of

- **Approval:** deleting more than 5 blocks or connectors at once waits until you click Allow or Decline
  in the panel (declined after 2 minutes without an answer).
- **Stop / Resume:** after Stop, every call is refused and Claude is told to ask you before going on.
- **Undo / Redo** of a single action, **Retry** of a failed one, **Replay** of a successful one.
  Undo leaves alone anything that someone changed since, and says so.
- **Roll back session:** puts the project back as it was before the session first changed it.
  A version of the current state is saved first, so the rollback can be undone from the version history.
- **Rights and conflicts:** view-only projects, locked pages and shapes blocked by the admin are refused;
  a block that someone else has selected right now is not changed (Claude is told to wait or ask).
- Secrets in inputs and outputs (keys named like token, password, secret…) are masked in the panel.
  The history is kept for 30 days.

## Check the connection without Claude Desktop

```sh
npm install            # includes the MCP client used by the check
ISODRAW_URL=http://localhost:8787 ISODRAW_TOKEN=imcp_… npm run smoke
```

## Troubleshooting

| Message from the tool | What to do |
|---|---|
| `401` / token not valid | Make a new token; check `ISODRAW_TOKEN`. |
| feature is off | An admin turns on the **Claude Desktop (MCP)** feature in the Admin panel. |
| `stopped` | You pressed Stop in the panel; press Resume. |
| `conflict` | Someone has those blocks selected; Claude should wait or ask. |
| `forbidden` | Your role in that project is view-only, the page is locked, or the shape type is blocked. |
