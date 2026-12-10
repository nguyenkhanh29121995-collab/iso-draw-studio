import { loadEnv } from './config.js';
import { PostgresStore } from './store/postgres.js';

const env = loadEnv();
if (!env.databaseUrl) { console.error('DATABASE_URL is not set'); process.exit(1); }
const s = new PostgresStore(env.databaseUrl);
await s.migrate(); await s.close();
console.log('migrations up to date');
