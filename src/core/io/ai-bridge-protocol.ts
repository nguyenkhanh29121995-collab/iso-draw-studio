/**
 * v1.36 — the messages between the Iso Draw Studio MCP server (mcp/) and an editor tab on the same
 * computer. The MCP process listens on 127.0.0.1; a tab whose person switched on "Let AI assistants
 * draw here" connects to it, and the AI's drawings arrive as new pages in that tab's project.
 *
 *   tab → mcp   hello   who is connected (project and page names, so the assistant can say where it drew)
 *   tab → mcp   focus   this tab was just used — drawings go to the tab used last
 *   mcp → tab   draw    a diagram spec (see ai-spec.ts); the tab builds the page itself
 *   tab → mcp   drawn   the outcome of one draw: the new page, or why not
 */
import type { AiDiagramSpec } from './ai-spec';

/** default port of the local bridge (change with ISODRAW_BRIDGE_PORT on the MCP side and the matching
 *  setting in the editor) */
export const AI_BRIDGE_PORT = 47821;
export const AI_BRIDGE_PROTOCOL = 1;

export type TabMessage =
  | { type: 'hello'; protocol: number; app: 'iso-draw-studio'; version: string; project: string; page: string }
  | { type: 'focus'; project: string; page: string }
  | { type: 'drawn'; id: string; ok: true; page: { id: string; name: string }; project: string; warnings: string[] }
  | { type: 'drawn'; id: string; ok: false; error: string };

export type BridgeMessage =
  | { type: 'welcome'; protocol: number }
  | { type: 'draw'; id: string; spec: AiDiagramSpec };

export const isTabMessage = (m: unknown): m is TabMessage =>
  !!m && typeof m === 'object' && ['hello', 'focus', 'drawn'].includes((m as { type?: string }).type ?? '');
export const isBridgeMessage = (m: unknown): m is BridgeMessage =>
  !!m && typeof m === 'object' && ['welcome', 'draw'].includes((m as { type?: string }).type ?? '');
