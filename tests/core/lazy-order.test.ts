/** v1.36: in development Vite turns `import { lazy } from 'react'` into a `const lazy = …` at the place
 *  of that import line, so a `lazy(...)` written above it throws "Cannot access 'lazy' before
 *  initialization" and the app does not start (the production build hoists imports and hides it). */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []; });

test('every lazy(...) comes after the line that imports lazy from react', () => {
  const wrong: string[] = [];
  for (const f of files('src')) {
    const lines = readFileSync(f, 'utf8').split('\n');
    const imp = lines.findIndex((l) => /^import\s*\{[^}]*\blazy\b[^}]*\}\s*from\s*'react'/.test(l));
    const use = lines.findIndex((l) => !l.startsWith('import') && /\blazy\(/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l));
    if (use >= 0 && (imp < 0 || use < imp)) wrong.push(`${f}:${use + 1}`);
  }
  expect(wrong).toEqual([]);
});
