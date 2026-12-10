/** The app's Vietnamese words (loaded with the language, see src/i18n.ts).
 *  One file per feature; a key lives in exactly one of them (tests/core/i18n-complete.test.ts checks). */
import { VI_MOTION } from './motion';
import { VI_DATABASE } from './database';
import { VI_CLOUD } from './cloud';
import { VI_SHAPES } from './shapes';
import { VI_DATA } from './data';
import { VI_HELP } from './help';
import { VI_EDITOR } from './editor';
import { VI_AI } from './ai';
import { VI_COMMON } from './common';

export const VI_PARTS: Record<string, Record<string, string>> = { motion: VI_MOTION, database: VI_DATABASE, cloud: VI_CLOUD, shapes: VI_SHAPES, data: VI_DATA, help: VI_HELP, editor: VI_EDITOR, ai: VI_AI, common: VI_COMMON };
export const VI: Record<string, string> = Object.assign({}, ...Object.values(VI_PARTS));
