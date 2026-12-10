/** Self-check: starts the MCP server the way Claude Desktop does (stdio), lists its tools and makes a few calls.
 *  ISODRAW_URL=… ISODRAW_TOKEN=imcp_… node smoke.mjs [projectId] */
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';

const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('./index.mjs', import.meta.url))],
  env: { ...process.env, ISODRAW_URL: process.env.ISODRAW_URL ?? '', ISODRAW_TOKEN: process.env.ISODRAW_TOKEN ?? '' }, stderr: 'inherit' });
const client = new Client({ name: 'isodraw-smoke', version: '1.0.0' });
await client.connect(transport);
const { tools } = await client.listTools();
console.log('tools:', tools.map((t) => t.name).join(', '));
const text = (r) => r.content.map((c) => c.text).join('\n');
const projects = await client.callTool({ name: 'list_projects', arguments: {} });
console.log('list_projects', projects.isError ? 'ERROR ' + text(projects) : text(projects).slice(0, 300));
const pid = process.argv[2] ?? projects.structuredContent?.projects?.[0]?.id;
if (pid) {
  const page = await client.callTool({ name: 'get_project', arguments: { projectId: pid } });
  console.log('get_project', page.isError ? 'ERROR ' + text(page) : text(page).slice(0, 300));
}
await client.close();
