// Writes db/schema.sql from the same definitions the app uses, for creating the tables by hand in Supabase.
import fs from 'node:fs';
import { SCHEMA, TABLES } from '../lib/db.js';
const sql = [
  '-- FlowProof database tables. Paste into Supabase: SQL Editor > New query > Run. Safe to run more than once.',
  '',
  ...SCHEMA.map((s) => s.replace(/\s*\n\s+/g, '\n  ').trim() + ';'),
  '',
  '-- Keep the tables private to the website server (Supabase would otherwise expose them through its public REST API).',
  ...TABLES.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`),
  '',
].join('\n\n').replace(/\n{3,}/g, '\n\n');
fs.writeFileSync(new URL('../db/schema.sql', import.meta.url), sql);
console.log(`db/schema.sql written (${sql.split('\n').length} lines, ${TABLES.length} tables)`);
