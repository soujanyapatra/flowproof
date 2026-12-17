// Database access. Production: Neon Postgres over HTTP (DATABASE_URL). Local dev and tests: in-process Postgres (PGlite).
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id text PRIMARY KEY,
     username text UNIQUE NOT NULL,
     password_hash text NOT NULL,
     is_admin boolean NOT NULL DEFAULT false,
     created_at bigint NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS projects (
     id text PRIMARY KEY,
     name text NOT NULL,
     base_url text NOT NULL DEFAULT '',
     color text NOT NULL DEFAULT '#2563eb',
     owner_id text NOT NULL REFERENCES users(id),
     created_at bigint NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS project_members (
     project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role text NOT NULL DEFAULT 'member',
     PRIMARY KEY (project_id, user_id))`,
  `CREATE INDEX IF NOT EXISTS project_members_user ON project_members(user_id)`,
  `CREATE TABLE IF NOT EXISTS tests (
     id text PRIMARY KEY,
     project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     name text NOT NULL,
     start_url text NOT NULL DEFAULT '',
     steps jsonb NOT NULL DEFAULT '[]'::jsonb,
     created_by text,
     created_at bigint NOT NULL,
     updated_at bigint NOT NULL,
     last_status text,
     last_at bigint,
     last_duration bigint,
     last_error text)`,
  `CREATE INDEX IF NOT EXISTS tests_project ON tests(project_id)`,
  `CREATE TABLE IF NOT EXISTS suites (
     id text PRIMARY KEY,
     project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     name text NOT NULL,
     test_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
     created_at bigint NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS suites_project ON suites(project_id)`,
  `CREATE TABLE IF NOT EXISTS runs (
     id text PRIMARY KEY,
     project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     kind text NOT NULL,
     name text NOT NULL DEFAULT '',
     at bigint NOT NULL,
     duration bigint NOT NULL DEFAULT 0,
     results jsonb NOT NULL DEFAULT '[]'::jsonb,
     created_by text)`,
  `CREATE INDEX IF NOT EXISTS runs_project ON runs(project_id, at DESC)`,
  `CREATE TABLE IF NOT EXISTS run_shots (
     run_id text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
     test_id text NOT NULL,
     data text NOT NULL,
     PRIMARY KEY (run_id, test_id))`,
  `CREATE TABLE IF NOT EXISTS login_attempts (
     id bigserial PRIMARY KEY,
     username text NOT NULL,
     ip text,
     at bigint NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_attempts_user ON login_attempts(username, at)`,
];

let dbPromise = null;

async function connect() {
  let db;
  if (process.env.DATABASE_URL) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(process.env.DATABASE_URL);
    db = { kind: 'neon', query: async (text, params = []) => sql.query(text, params) };
  } else {
    // Local development / tests only. The module name is built at run time so Vercel does not bundle PGlite.
    const mod = '@electric-sql/pglite';
    const { PGlite } = await import(mod);
    const pg = new PGlite(process.env.PGLITE_DIR || undefined);
    db = { kind: 'pglite', query: async (text, params = []) => (await pg.query(text, params)).rows, close: () => pg.close() };
  }
  for (const stmt of SCHEMA) await db.query(stmt);
  return db;
}

export function getDb() {
  if (!dbPromise) {
    dbPromise = connect().catch((e) => {
      dbPromise = null; // allow a retry on the next request
      throw e;
    });
  }
  return dbPromise;
}

export async function closeDb() {
  if (!dbPromise) return;
  const db = await dbPromise.catch(() => null);
  dbPromise = null;
  if (db && db.close) await db.close();
}
