/** The Admin panel's Vietnamese words (loaded with the panel, on top of the app's).
 *  One file per feature; a key lives in exactly one of them (tests/core/i18n-complete.test.ts checks). */
import { VI_PEOPLE } from './people';
import { VI_PROJECTS } from './projects';
import { VI_AUDIT } from './audit';
import { VI_OPERATIONS } from './operations';
import { VI_INTEGRATIONS } from './integrations';
import { VI_SHELL } from './shell';

export const VI_ADMIN_PARTS: Record<string, Record<string, string>> = { people: VI_PEOPLE, projects: VI_PROJECTS, audit: VI_AUDIT, operations: VI_OPERATIONS, integrations: VI_INTEGRATIONS, shell: VI_SHELL };
export const VI_ADMIN: Record<string, string> = Object.assign({}, ...Object.values(VI_ADMIN_PARTS));
