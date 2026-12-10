/** v1.39.3 — copies the app's simulation and timeline readers to the server (server/src/shared/), so what
 *  Claude writes through MCP (set_simulation, set_timeline) is cleaned by the very code the editor uses.
 *  The server compiles only server/src, hence a copy; server/test/shared-core.test.ts fails when it is stale.
 *  Regenerate with:  npx tsx scripts/gen-server-core.ts */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** the server copy of one module, from the app's source text */
export function serverCopy(name: 'simulation' | 'timeline', source: string): string {
  const types = readFileSync(join(root, 'src/core/types.ts'), 'utf8');
  const effect = /export type ShapeEffect = [^;]+;/.exec(types)?.[0];
  if (!effect) throw new Error('ShapeEffect not found in src/core/types.ts');
  const body = source.replace("import type { ShapeEffect } from './types';", effect);
  if (/^import /m.test(body)) throw new Error(`src/core/${name}.ts imports more than ShapeEffect — extend scripts/gen-server-core.ts`);
  return `/** GENERATED from src/core/${name}.ts by scripts/gen-server-core.ts — do not edit by hand. */\n/* eslint-disable */\n// @ts-nocheck — the app's code, checked by the app's compiler\n${body}`;
}

export const MODULES = ['simulation', 'timeline'] as const;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(join(root, 'server/src/shared'), { recursive: true });
  for (const m of MODULES) {
    writeFileSync(join(root, `server/src/shared/${m}.ts`), serverCopy(m, readFileSync(join(root, `src/core/${m}.ts`), 'utf8')));
    console.log(`server/src/shared/${m}.ts`);
  }
}
