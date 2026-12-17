// Database access. Production: Neon Postgres over HTTP (DATABASE_URL). Local dev and tests: in-process Postgres (PGlite).
export const SCHEMA = [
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

export const TABLES = ['users', 'projects', 'project_members', 'tests', 'suites', 'runs', 'run_shots', 'login_attempts'];

// Reads postgresql://USER:PASSWORD@HOST:PORT/DATABASE without choking on passwords that contain / # ? @ : %
// (a standard URL parser cuts the address at the first of those characters). Returns null when the shape is wrong.
export function parseDatabaseUrl(raw) {
  const s = String(raw || '').trim().replace(/^["']+|["']+$/g, '').trim();
  const m = /^(postgres(?:ql)?):\/\/([^:@/?#]*)(?::(.*))?@([^@/?#:]+)(?::(\d+))?(?:\/([^?#]*))?(?:[?#].*)?$/i.exec(s);
  if (!m) return null;
  const dec = (v) => {
    try {
      return decodeURIComponent(v);
    } catch (e) {
      return v;
    }
  };
  return { cleaned: s, user: dec(m[2] || ''), password: dec(m[3] || ''), host: m[4], port: m[5] || '5432', database: dec(m[6] || 'postgres') };
}

let dbPromise = null;

// Neon has its own HTTP driver; every other Postgres (Supabase, a local database...) uses the standard driver.
export function databaseUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

async function ensureSchema(db) {
  const have = await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1::text[])", [TABLES]);
  if (Number(have[0].n) === TABLES.length) return;
  for (const stmt of SCHEMA) await db.query(stmt);
  // Supabase exposes the "public" schema through its REST API. Row level security with no policies keeps these
  // tables private to this server (the server's own database role is not affected by it).
  for (const t of TABLES) await db.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
}

async function connect() {
  const url = databaseUrl();
  const info = parseDatabaseUrl(url);
  let db;
  if (url && !info) {
    throw new Error('DATABASE_URL is not in the form postgresql://USER:PASSWORD@HOST:PORT/DATABASE');
  } else if (info && /\.neon\.tech$/i.test(info.host)) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(info.cleaned);
    db = { kind: 'neon', query: async (text, params = []) => sql.query(text, params) };
  } else if (info) {
    const { default: pg } = await import('pg');
    const local = ['localhost', '127.0.0.1', '::1'].includes(info.host);
    // Managed Postgres (Supabase) presents its own certificate authority, which Node does not know. The connection is
    // still encrypted; set DATABASE_CA to your provider's CA certificate (PEM) to also verify the server.
    const ssl = local ? false : process.env.DATABASE_CA ? { ca: process.env.DATABASE_CA.replace(/\\n/g, '\n') } : { rejectUnauthorized: false };
    // One connection per serverless instance; the pooler in front of the database shares the real connections.
    const pool = new pg.Pool({ host: info.host, port: Number(info.port), user: info.user, password: info.password, database: info.database, ssl, max: 1, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
    pool.on('error', () => {});
    db = { kind: 'postgres', query: async (text, params = []) => (await pool.query(text, params)).rows, close: () => pool.end() };
  } else {
    // Local development / tests only. The module name is built at run time so Vercel does not bundle PGlite.
    const mod = '@electric-sql/pglite';
    const { PGlite } = await import(mod);
    const pg = new PGlite(process.env.PGLITE_DIR || undefined);
    db = { kind: 'pglite', query: async (text, params = []) => (await pg.query(text, params)).rows, close: () => pg.close() };
  }
  try {
    await ensureSchema(db);
  } catch (e) {
    await ensureSchema(db); // two instances starting together can race on CREATE; the second try finds the tables
  }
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
