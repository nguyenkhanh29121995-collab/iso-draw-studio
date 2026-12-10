/** AI diagram generation: turns a plain-language description into a Mermaid
 * flowchart via Anthropic or OpenAI. The API key stays on the server
 * (AI_API_KEY env); the browser only ever talks to /api/ai/*. */

export interface AiConfig {
  provider: 'anthropic' | 'openai';
  apiKey: string;
  model?: string;
  /** override for self-hosted gateways and tests */
  baseUrl?: string;
  /** told the model used and the tokens each call took (Admin → AI usage) */
  onUsage?: (u: { model: string; input: number; output: number }) => void;
}

/** token counts of a provider reply (Anthropic: usage.input/output_tokens, OpenAI: prompt/completion_tokens) */
function report(cfg: AiConfig, model: string, data: Record<string, unknown>) {
  const u = (data.usage ?? {}) as Record<string, number | undefined>;
  cfg.onUsage?.({ model, input: Number(u.input_tokens ?? u.prompt_tokens ?? 0) || 0, output: Number(u.output_tokens ?? u.completion_tokens ?? 0) || 0 });
}

const SYSTEM = `You convert a short description of a system, process or architecture into one Mermaid flowchart.

Rules:
- Output ONLY the Mermaid code. No prose, no explanations, no code fences.
- First line: "flowchart TB" (or "flowchart LR" when the description reads left-to-right, like pipelines).
- Node shapes: [(Name)] for databases/storage, ((Name)) for start/end, {Name} for decisions, [Name] for everything else.
- Use subgraph ... end to group related parts (clusters, VPCs, teams, phases).
- Edge labels where they add meaning: A -->|label| B. Use -.-> for async/optional flows.
- Keep ids short ASCII (a1, db, api); put the human-readable text in the bracket label.
- 25 nodes maximum. Prefer clarity over completeness.`;

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: controller.signal });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try { data = text ? JSON.parse(text) : {}; } catch { /* non-JSON error body */ }
    if (!res.ok) {
      const detail = (data as { error?: { message?: string } }).error?.message ?? text.slice(0, 200);
      throw new Error(`AI provider answered ${res.status}: ${detail}`);
    }
    return data;
  } finally { clearTimeout(timeout); }
}

/** Pulls the flowchart out of the model's reply (fences and chatter tolerated). */
export function extractMermaid(raw: string): string {
  let text = raw.trim();
  const fence = /```(?:mermaid)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) text = fence[1].trim();
  const start = text.search(/^\s*(flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/im);
  if (start < 0) throw new Error('The AI reply did not contain a Mermaid flowchart — try rephrasing the description');
  text = text.slice(start).trim();
  // cut anything after the diagram (closing chatter)
  const lines = text.split('\n');
  const keep: string[] = [];
  for (const line of lines) {
    if (keep.length && /^[A-Z][a-z].*[.!?]$/.test(line.trim()) && !/-->|---|\bsubgraph\b|\bend\b/.test(line)) break;
    keep.push(line);
  }
  return keep.join('\n').trim();
}

const DBML_SYSTEM = `You are a database designer working on a schema written in DBML (dbdiagram.io's Database Markup Language).
You receive the current DBML and a request. Reply with the COMPLETE revised DBML only — no prose, no explanations, no code fences.

Rules:
- Keep everything the request does not ask to change exactly as it is: names, order, comments, notes, settings, Project, Enum, TableGroup, Note, DiagramView, Dep and Metadata blocks.
- Valid DBML only: Table name { column type [settings] }, settings like [pk, increment, not null, unique, default: 1, note: '…', ref: > other.id], indexes { (a, b) [unique, name: 'x'] }, Ref: a.b > c.d [delete: cascade], Enum name { value }.
- Follow the schema's conventions (naming style, id types, timestamps) and its database_type.
- New relationships use the key types of the column they point at.
- If the code is empty, write a new schema for the request with a Project block.`;

/** The revised schema: the whole DBML back, fences and chatter removed. */
export function extractDbml(raw: string): string {
  let text = raw.trim();
  const fence = /```(?:dbml|sql|text)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) text = fence[1].trim();
  const start = text.search(/^\s*(\/\/|Project\b|Table\b|Enum\b|Ref\b|TableGroup\b|Note\b|TablePartial\b|DiagramView\b|Dep\b|Metadata\b)/im);
  if (start < 0) throw new Error('The AI reply did not contain DBML — try rephrasing the request');
  return text.slice(start).trim() + '\n';
}

export async function reviseDbml(cfg: AiConfig, prompt: string, dbml: string): Promise<string> {
  const user = `Current DBML:\n\n${dbml.trim() || '(empty)'}\n\nRequest: ${prompt}`;
  if (cfg.provider === 'anthropic') {
    const data = await post(
      `${(cfg.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`,
      { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
      { model: cfg.model ?? 'claude-sonnet-4-5', max_tokens: 16000, system: DBML_SYSTEM, messages: [{ role: 'user', content: user }] }
    );
    report(cfg, cfg.model ?? 'claude-sonnet-4-5', data);
    const block = (data as { content?: { type?: string; text?: string }[] }).content?.find((b) => b.type === 'text');
    return extractDbml(block?.text ?? '');
  }
  const data = await post(
    `${(cfg.baseUrl ?? 'https://api.openai.com').replace(/\/$/, '')}/v1/chat/completions`,
    { Authorization: 'Bearer ' + cfg.apiKey },
    { model: cfg.model ?? 'gpt-4o-mini', max_tokens: 16000, messages: [{ role: 'system', content: DBML_SYSTEM }, { role: 'user', content: user }] }
  );
  report(cfg, cfg.model ?? 'gpt-4o-mini', data);
  const content = (data as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content;
  return extractDbml(content ?? '');
}

export async function generateMermaid(cfg: AiConfig, prompt: string): Promise<string> {
  if (cfg.provider === 'anthropic') {
    const data = await post(
      `${(cfg.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`,
      { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
      { model: cfg.model ?? 'claude-sonnet-4-5', max_tokens: 2000, system: SYSTEM, messages: [{ role: 'user', content: prompt }] }
    );
    report(cfg, cfg.model ?? 'claude-sonnet-4-5', data);
    const block = (data as { content?: { type?: string; text?: string }[] }).content?.find((b) => b.type === 'text');
    return extractMermaid(block?.text ?? '');
  }
  const data = await post(
    `${(cfg.baseUrl ?? 'https://api.openai.com').replace(/\/$/, '')}/v1/chat/completions`,
    { Authorization: 'Bearer ' + cfg.apiKey },
    { model: cfg.model ?? 'gpt-4o-mini', max_tokens: 2000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] }
  );
  report(cfg, cfg.model ?? 'gpt-4o-mini', data);
  const content = (data as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content;
  return extractMermaid(content ?? '');
}
