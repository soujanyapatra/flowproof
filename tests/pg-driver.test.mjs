// Runs the whole API test through the standard `pg` driver (the one used for Supabase), against a real Postgres
// server speaking the network protocol (PGlite behind a socket).   npm run test:pg
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port: 54329, host: '127.0.0.1' });
await server.start();
process.env.TEST_DATABASE_URL = 'postgres://postgres:8/a#b?c@d@127.0.0.1:54329/postgres'; // a password full of special characters
console.log('Using the standard pg driver over TCP:', process.env.TEST_DATABASE_URL);
await import('./api.test.mjs');
