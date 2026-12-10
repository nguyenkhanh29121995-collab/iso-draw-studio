/** The server path: with a personal diagram token (Account → AI assistants) the MCP server reads and
 *  writes its owner's cloud projects through the normal API, so every sharing rule, page lock and
 *  limit applies, and anyone with the project open sees the new page arrive live. */
import { createDocument } from '../../src/core/model';
import type { DiagramDocument, DiagramPage } from '../../src/core/types';

export interface CloudOptions { url: string; token: string; fetch?: typeof fetch }
export interface ProjectSummary { id: string; name: string; pages: number; role: string; updatedAt: number }

export class CloudError extends Error { constructor(message: string, readonly status: number) { super(message); } }

export class Cloud {
  private base: string;
  private f: typeof fetch;
  constructor(private o: CloudOptions) { this.base = o.url.replace(/\/+$/, ''); this.f = o.fetch ?? fetch; }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.f(this.base + path, {
      method,
      headers: { Authorization: 'Bearer ' + this.o.token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: unknown = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      const msg = (json as { error?: string } | null)?.error ?? (text.slice(0, 200) || res.statusText);
      throw new CloudError(res.status === 401 ? `The token is unknown, expired or revoked — make a new one in Iso Draw Studio (Account → AI assistants). (${msg})` : msg, res.status);
    }
    return json as T;
  }

  link(projectId: string) { return `${this.base}/?project=${encodeURIComponent(projectId)}`; }
  me() { return this.call<{ user: { name: string; email: string } }>('GET', '/api/auth/me'); }
  async projects(): Promise<ProjectSummary[]> {
    const r = await this.call<{ projects: (ProjectSummary & { deletedAt?: number | null })[] }>('GET', '/api/projects');
    return r.projects.filter((p) => !p.deletedAt).map(({ id, name, pages, role, updatedAt }) => ({ id, name, pages, role, updatedAt }));
  }

  /** Add the page to an existing project: read, append, write against the version read. If someone
   *  saved in between (409), read again and retry — the page is only ever added once. */
  async addPage(projectId: string, page: DiagramPage): Promise<{ project: string; name: string }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const p = await this.call<{ name: string; data: DiagramDocument; version: number; role: string }>('GET', `/api/projects/${encodeURIComponent(projectId)}`);
      if (p.role === 'view') throw new CloudError(`You can only view "${p.name}" — ask its owner for edit access, or draw into a new project`, 403);
      const data = { ...p.data, pages: [...p.data.pages, page] };
      try {
        await this.call('PUT', `/api/projects/${encodeURIComponent(projectId)}`, { data, baseVersion: p.version, activity: `AI assistant drew "${page.name}"` });
        return { project: projectId, name: p.name };
      } catch (e) {
        if (e instanceof CloudError && e.status === 409 && attempt < 2) continue;
        throw e;
      }
    }
    throw new CloudError('The project kept changing — try again', 409);
  }

  /** A new project whose only page is the drawing. */
  async newProject(name: string, page: DiagramPage): Promise<{ project: string; name: string }> {
    const doc = createDocument(name);
    doc.pages = [page];
    const r = await this.call<{ id: string }>('POST', '/api/projects', { name, data: doc });
    return { project: r.id, name };
  }
}
