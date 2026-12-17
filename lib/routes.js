// All API routes in one place. Entry points: api/[...path].js (Vercel) and scripts/dev-server.mjs (local).
import crypto from 'node:crypto';
import { getDb } from './db.js';
import { HttpError, readBody, send, now, num, str } from './http.js';
import { hashPassword, verifyPassword, signToken, sessionCookie, clearCookie, userFromRequest, safeEqual, USERNAME_RE } from './auth.js';
import { encryptSteps, decryptSteps, maskSteps } from './secrets.js';

const uuid = () => crypto.randomUUID();
const MAX_STEPS = 500;
const KEEP_RUNS = 25;
const MAX_SHOT = 700_000;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

// ------------------------------------------------------------------ mappers

const mapProject = (r) => ({
  id: r.id,
  name: r.name,
  baseUrl: r.base_url,
  color: r.color,
  ownerId: r.owner_id,
  created: num(r.created_at),
  role: r.role || undefined,
  members: r.members != null ? Number(r.members) : undefined,
});

const mapTest = (r, steps) => ({
  id: r.id,
  projectId: r.project_id,
  name: r.name,
  startUrl: r.start_url,
  steps,
  created: num(r.created_at),
  updated: num(r.updated_at),
  lastRun: r.last_status ? { status: r.last_status, at: num(r.last_at), durationMs: num(r.last_duration), error: r.last_error || '' } : null,
});

const mapSuite = (r) => ({ id: r.id, projectId: r.project_id, name: r.name, testIds: r.test_ids || [], created: num(r.created_at) });

const mapRun = (r, results) => ({
  id: r.id,
  projectId: r.project_id,
  kind: r.kind,
  name: r.name,
  at: num(r.at),
  durationMs: num(r.duration),
  results,
  createdBy: r.created_by,
});

// --------------------------------------------------------------- validation

function cleanSteps(steps) {
  if (!Array.isArray(steps)) throw new HttpError(400, 'steps must be a list');
  if (steps.length > MAX_STEPS) throw new HttpError(400, `A test can have at most ${MAX_STEPS} steps`);
  return steps.map((s) => {
    if (!s || typeof s !== 'object' || typeof s.type !== 'string') throw new HttpError(400, 'Invalid step');
    if (JSON.stringify(s).length > 30_000) throw new HttpError(400, 'A step is too large');
    return s;
  });
}

function cleanUrl(v) {
  const u = str(v, 'Website address', { required: false, max: 500 });
  if (u && !/^https?:\/\//i.test(u)) throw new HttpError(400, 'Website address must start with http:// or https://');
  return u;
}

async function roleOf(db, projectId, userId) {
  const r = await db.query('SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2', [projectId, userId]);
  return r.length ? r[0].role : null;
}
async function requireMember(c, projectId) {
  const role = await roleOf(c.db, projectId, c.user.id);
  if (!role) throw new HttpError(404, 'Project not found');
  return role;
}
async function requireOwner(c, projectId) {
  const role = await requireMember(c, projectId);
  if (role !== 'owner') throw new HttpError(403, 'Only the project owner can do this');
}
async function getTestRow(c, id) {
  const r = await c.db.query(
    'SELECT t.* FROM tests t JOIN project_members m ON m.project_id = t.project_id AND m.user_id = $2 WHERE t.id = $1',
    [id, c.user.id]
  );
  if (!r.length) throw new HttpError(404, 'Test not found');
  return r[0];
}

// --------------------------------------------------------------------- auth

async function register(c) {
  const invite = process.env.INVITE_CODE;
  if (!invite) throw new HttpError(503, 'Sign-up is not configured. The server owner must set INVITE_CODE.');
  const username = String(c.body.username || '').trim().toLowerCase();
  const password = String(c.body.password || '');
  if (!safeEqual(String(c.body.invite || ''), invite)) throw new HttpError(403, 'The invite code is not correct');
  if (!USERNAME_RE.test(username)) throw new HttpError(400, 'Username must be 3 to 32 characters: letters, numbers, dot, dash or underscore');
  if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be at least 8 characters');
  const taken = await c.db.query('SELECT 1 FROM users WHERE username = $1', [username]);
  if (taken.length) throw new HttpError(409, 'That username is already taken');
  const count = Number((await c.db.query('SELECT count(*)::int AS n FROM users'))[0].n);
  const id = uuid();
  try {
    await c.db.query('INSERT INTO users (id, username, password_hash, is_admin, created_at) VALUES ($1, $2, $3, $4, $5)', [id, username, await hashPassword(password), count === 0, now()]);
  } catch (e) {
    if (String(e.code) === '23505' || /duplicate key|unique/i.test(String(e.message))) throw new HttpError(409, 'That username is already taken');
    throw e;
  }
  const user = { id, username, isAdmin: count === 0 };
  const token = await signToken(user, 'web');
  return [201, { user: { id, username, isAdmin: user.isAdmin } }, { 'set-cookie': sessionCookie(token, c.req) }];
}

async function authenticate(c) {
  const username = String(c.body.username || '').trim().toLowerCase();
  const password = String(c.body.password || '');
  const recent = Number((await c.db.query('SELECT count(*)::int AS n FROM login_attempts WHERE username = $1 AND at > $2', [username, now() - 15 * 60_000]))[0].n);
  if (recent >= 10) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');
  const rows = await c.db.query('SELECT id, username, password_hash, is_admin FROM users WHERE username = $1', [username]);
  const ok = rows.length && (await verifyPassword(password, rows[0].password_hash));
  if (!ok) {
    const ip = String(c.req.headers['x-forwarded-for'] || c.req.socket?.remoteAddress || '').split(',')[0].trim().slice(0, 64);
    await c.db.query('INSERT INTO login_attempts (username, ip, at) VALUES ($1, $2, $3)', [username.slice(0, 64), ip, now()]);
    throw new HttpError(401, 'Wrong username or password');
  }
  await c.db.query('DELETE FROM login_attempts WHERE username = $1', [username]);
  return { id: rows[0].id, username: rows[0].username, isAdmin: !!rows[0].is_admin };
}

async function login(c) {
  const user = await authenticate(c);
  return [200, { user }, { 'set-cookie': sessionCookie(await signToken(user, 'web'), c.req) }];
}
async function extToken(c) {
  const user = await authenticate(c);
  return [200, { user, token: await signToken(user, 'ext') }];
}
const logout = async () => [200, { ok: true }, { 'set-cookie': clearCookie() }];
const me = async (c) => [200, { user: { id: c.user.id, username: c.user.username, isAdmin: c.user.isAdmin } }];

// ----------------------------------------------------------------- projects

async function listProjects(c) {
  const rows = await c.db.query(
    `SELECT p.*, m.role, (SELECT count(*) FROM project_members x WHERE x.project_id = p.id) AS members
       FROM projects p JOIN project_members m ON m.project_id = p.id AND m.user_id = $1 ORDER BY p.created_at`,
    [c.user.id]
  );
  return [200, { projects: rows.map(mapProject) }];
}

async function createProject(c) {
  const name = str(c.body.name, 'Project name', { max: 80 });
  const baseUrl = cleanUrl(c.body.baseUrl);
  const color = COLOR_RE.test(c.body.color || '') ? c.body.color : '#2563eb';
  const id = uuid();
  await c.db.query(
    `WITH p AS (INSERT INTO projects (id, name, base_url, color, owner_id, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id)
     INSERT INTO project_members (project_id, user_id, role) SELECT id, $5, 'owner' FROM p`,
    [id, name, baseUrl, color, c.user.id, now()]
  );
  return [201, { project: { id, name, baseUrl, color, ownerId: c.user.id, role: 'owner', members: 1, created: now() } }];
}

async function updateProject(c) {
  await requireOwner(c, c.params.id);
  const b = c.body;
  const sets = [];
  const vals = [c.params.id];
  const add = (col, v) => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  };
  if (b.name !== undefined) add('name', str(b.name, 'Project name', { max: 80 }));
  if (b.baseUrl !== undefined) add('base_url', cleanUrl(b.baseUrl));
  if (b.color !== undefined && COLOR_RE.test(b.color)) add('color', b.color);
  if (sets.length) await c.db.query(`UPDATE projects SET ${sets.join(', ')} WHERE id = $1`, vals);
  return [200, { ok: true }];
}

async function deleteProject(c) {
  await requireOwner(c, c.params.id);
  await c.db.query('DELETE FROM projects WHERE id = $1', [c.params.id]);
  return [200, { ok: true }];
}

async function listMembers(c) {
  await requireMember(c, c.params.id);
  const rows = await c.db.query('SELECT u.id, u.username, m.role FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 ORDER BY m.role DESC, u.username', [c.params.id]);
  return [200, { members: rows }];
}

async function addMember(c) {
  await requireOwner(c, c.params.id);
  const username = String(c.body.username || '').trim().toLowerCase();
  const u = await c.db.query('SELECT id, username FROM users WHERE username = $1', [username]);
  if (!u.length) throw new HttpError(404, 'No user with that username. They need to sign up first.');
  await c.db.query("INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING", [c.params.id, u[0].id]);
  return [200, { member: { id: u[0].id, username: u[0].username, role: 'member' } }];
}

async function removeMember(c) {
  await requireOwner(c, c.params.id);
  const role = await roleOf(c.db, c.params.id, c.params.userId);
  if (role === 'owner') throw new HttpError(400, 'The owner cannot be removed');
  await c.db.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [c.params.id, c.params.userId]);
  return [200, { ok: true }];
}

// -------------------------------------------------------------------- tests

async function listTests(c) {
  await requireMember(c, c.params.id);
  const rows = await c.db.query('SELECT * FROM tests WHERE project_id = $1 ORDER BY created_at DESC', [c.params.id]);
  const full = c.query.get('full') === '1';
  return [200, { tests: rows.map((r) => mapTest(r, full ? decryptSteps(r.steps) : maskSteps(r.steps))) }];
}

async function createTest(c) {
  await requireMember(c, c.params.id);
  const name = str(c.body.name, 'Test name', { max: 120 });
  const steps = encryptSteps(cleanSteps(c.body.steps || []));
  const startUrl = str(c.body.startUrl, 'Start page', { required: false, max: 500 });
  const id = uuid();
  const t = now();
  await c.db.query('INSERT INTO tests (id, project_id, name, start_url, steps, created_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7)', [id, c.params.id, name, startUrl, JSON.stringify(steps), c.user.id, t]);
  return [201, { test: { id, projectId: c.params.id, name, startUrl, steps: decryptSteps(steps), created: t, updated: t, lastRun: null } }];
}

async function getTest(c) {
  const r = await getTestRow(c, c.params.id);
  return [200, { test: mapTest(r, decryptSteps(r.steps)) }];
}

async function updateTest(c) {
  const row = await getTestRow(c, c.params.id);
  const b = c.body;
  const sets = ['updated_at = $2'];
  const vals = [c.params.id, now()];
  const add = (col, v, cast = '') => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}${cast}`);
  };
  if (b.name !== undefined) add('name', str(b.name, 'Test name', { max: 120 }));
  if (b.startUrl !== undefined) add('start_url', str(b.startUrl, 'Start page', { required: false, max: 500 }));
  if (b.steps !== undefined) {
    // the list endpoint hides typed passwords; a step saved with an empty secret keeps the value already stored
    const prev = new Map((row.steps || []).filter((x) => x && x.id).map((x) => [x.id, x]));
    const merged = cleanSteps(b.steps).map((x) => (x.secret === true && !x.value && prev.get(x.id) && prev.get(x.id).secret ? { ...x, value: prev.get(x.id).value } : x));
    add('steps', JSON.stringify(encryptSteps(merged)), '::jsonb');
  }
  if (b.projectId && b.projectId !== row.project_id) {
    await requireMember(c, b.projectId);
    add('project_id', b.projectId);
  }
  await c.db.query(`UPDATE tests SET ${sets.join(', ')} WHERE id = $1`, vals);
  return [200, { ok: true }];
}

async function deleteTest(c) {
  const row = await getTestRow(c, c.params.id);
  await c.db.query('DELETE FROM tests WHERE id = $1', [c.params.id]);
  // keep suites tidy
  const suites = await c.db.query('SELECT id, test_ids FROM suites WHERE project_id = $1', [row.project_id]);
  for (const s of suites) {
    if ((s.test_ids || []).includes(row.id)) await c.db.query('UPDATE suites SET test_ids = $2::jsonb WHERE id = $1', [s.id, JSON.stringify(s.test_ids.filter((x) => x !== row.id))]);
  }
  return [200, { ok: true }];
}

// ------------------------------------------------------------------- suites

async function validTestIds(c, projectId, ids) {
  if (!Array.isArray(ids)) throw new HttpError(400, 'testIds must be a list');
  if (!ids.length) return [];
  const rows = await c.db.query('SELECT id FROM tests WHERE project_id = $1 AND id = ANY($2::text[])', [projectId, ids.map(String)]);
  const ok = new Set(rows.map((r) => r.id));
  return ids.filter((x) => ok.has(x));
}

async function listSuites(c) {
  await requireMember(c, c.params.id);
  const rows = await c.db.query('SELECT * FROM suites WHERE project_id = $1 ORDER BY created_at', [c.params.id]);
  return [200, { suites: rows.map(mapSuite) }];
}
async function createSuite(c) {
  await requireMember(c, c.params.id);
  const name = str(c.body.name, 'Suite name', { max: 80 });
  const ids = await validTestIds(c, c.params.id, c.body.testIds || []);
  const id = uuid();
  await c.db.query('INSERT INTO suites (id, project_id, name, test_ids, created_at) VALUES ($1, $2, $3, $4::jsonb, $5)', [id, c.params.id, name, JSON.stringify(ids), now()]);
  return [201, { suite: { id, projectId: c.params.id, name, testIds: ids } }];
}
async function updateSuite(c) {
  const rows = await c.db.query('SELECT s.* FROM suites s JOIN project_members m ON m.project_id = s.project_id AND m.user_id = $2 WHERE s.id = $1', [c.params.id, c.user.id]);
  if (!rows.length) throw new HttpError(404, 'Suite not found');
  const name = c.body.name !== undefined ? str(c.body.name, 'Suite name', { max: 80 }) : rows[0].name;
  const ids = c.body.testIds !== undefined ? await validTestIds(c, rows[0].project_id, c.body.testIds) : rows[0].test_ids;
  await c.db.query('UPDATE suites SET name = $2, test_ids = $3::jsonb WHERE id = $1', [c.params.id, name, JSON.stringify(ids)]);
  return [200, { ok: true }];
}
async function deleteSuite(c) {
  const rows = await c.db.query('SELECT s.id FROM suites s JOIN project_members m ON m.project_id = s.project_id AND m.user_id = $2 WHERE s.id = $1', [c.params.id, c.user.id]);
  if (!rows.length) throw new HttpError(404, 'Suite not found');
  await c.db.query('DELETE FROM suites WHERE id = $1', [c.params.id]);
  return [200, { ok: true }];
}

// --------------------------------------------------------------------- runs

async function listRuns(c) {
  await requireMember(c, c.params.id);
  const rows = await c.db.query('SELECT * FROM runs WHERE project_id = $1 ORDER BY at DESC LIMIT $2', [c.params.id, KEEP_RUNS]);
  return [200, { runs: rows.map((r) => mapRun(r, r.results)) }];
}

async function createRun(c) {
  await requireMember(c, c.params.id);
  const b = c.body;
  const kind = ['single', 'all', 'suite'].includes(b.kind) ? b.kind : 'all';
  const results = Array.isArray(b.results) ? b.results.slice(0, 200).map((r) => {
    const { screenshot, ...rest } = r || {};
    return rest;
  }) : [];
  if (JSON.stringify(results).length > 900_000) throw new HttpError(413, 'The run report is too large');
  const id = uuid();
  const at = Number(b.at) || now();
  await c.db.query('INSERT INTO runs (id, project_id, kind, name, at, duration, results, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)', [id, c.params.id, kind, String(b.name || '').slice(0, 120), at, Number(b.durationMs) || 0, JSON.stringify(results), c.user.id]);
  for (const r of results) {
    if (!r.testId || !r.status) continue;
    await c.db.query('UPDATE tests SET last_status = $2, last_at = $3, last_duration = $4, last_error = $5 WHERE id = $1 AND project_id = $6', [r.testId, r.status, Number(r.startedAt) || at, Number(r.durationMs) || 0, String(r.error || '').slice(0, 500), c.params.id]);
  }
  await c.db.query('DELETE FROM runs WHERE project_id = $1 AND id NOT IN (SELECT id FROM runs WHERE project_id = $1 ORDER BY at DESC LIMIT $2)', [c.params.id, KEEP_RUNS]);
  return [201, { id }];
}

async function getRunRow(c, id) {
  const r = await c.db.query('SELECT r.* FROM runs r JOIN project_members m ON m.project_id = r.project_id AND m.user_id = $2 WHERE r.id = $1', [id, c.user.id]);
  if (!r.length) throw new HttpError(404, 'Report not found');
  return r[0];
}

async function getRun(c) {
  const row = await getRunRow(c, c.params.id);
  const shots = await c.db.query('SELECT test_id, data FROM run_shots WHERE run_id = $1', [row.id]);
  const byTest = Object.fromEntries(shots.map((s) => [s.test_id, s.data]));
  const results = (row.results || []).map((r) => (byTest[r.testId] ? { ...r, screenshot: byTest[r.testId] } : r));
  return [200, { run: mapRun(row, results) }];
}

async function uploadShot(c) {
  const row = await getRunRow(c, c.params.id);
  const testId = str(c.body.testId, 'testId', { max: 80 });
  const data = String(c.body.data || '');
  if (!/^data:image\/(jpeg|png);base64,/.test(data)) throw new HttpError(400, 'Screenshot must be a JPEG or PNG data URL');
  if (data.length > MAX_SHOT) throw new HttpError(413, 'Screenshot is too large');
  await c.db.query('INSERT INTO run_shots (run_id, test_id, data) VALUES ($1, $2, $3) ON CONFLICT (run_id, test_id) DO UPDATE SET data = EXCLUDED.data', [row.id, testId, data]);
  return [201, { ok: true }];
}

async function deleteRun(c) {
  const row = await getRunRow(c, c.params.id);
  await c.db.query('DELETE FROM runs WHERE id = $1', [row.id]);
  return [200, { ok: true }];
}

// ------------------------------------------------------------------- health

async function health(c) {
  let dbOk = false;
  let error = '';
  try {
    await c.db.query('SELECT 1');
    dbOk = true;
  } catch (e) {
    error = String(e.message || e);
  }
  return [dbOk ? 200 : 500, { ok: dbOk, db: c.db.kind, error: redact(error), configured: configured(), database: describeDbUrl(error) }];
}

// ------------------------------------------------------------- diagnostics

// Never let a password or a full connection string reach a response or a log.
function redact(text) {
  let t = String(text || '');
  const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
  try {
    const pw = new URL(raw).password;
    if (pw) t = t.split(pw).join('***').split(decodeURIComponent(pw)).join('***');
  } catch (e) {
    /* not a parseable address */
  }
  return t.replace(/(postgres(?:ql)?:\/\/)[^@\s/]*@/gi, '$1***@').slice(0, 400);
}

function describeDbUrl(errText = '') {
  const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
  if (!raw) return { set: false, hint: 'DATABASE_URL is not set. Add it in Vercel (Settings > Environment Variables) and redeploy.' };
  const out = { set: true };
  const hints = [];
  if (/\[[^\]]*\]/.test(raw) || /YOUR-PASSWORD/i.test(raw)) hints.push('The address still contains the [YOUR-PASSWORD] placeholder. Replace it, including the square brackets, with your database password.');
  try {
    const u = new URL(raw);
    out.host = u.hostname;
    out.port = u.port || '5432';
    out.user = u.username.replace(/^(.{0,12}).*$/, '$1') + (u.username.length > 12 ? '…' : '');
    if (/^db\.[a-z0-9]+\.supabase\.co$/i.test(u.hostname)) hints.push('This is the Direct connection. On Vercel use Supabase "Transaction pooler" instead (host ends in pooler.supabase.com, port 6543).');
    if (/pooler\.supabase\.com$/i.test(u.hostname) && !/^postgres\.[a-z0-9]+$/i.test(u.username)) hints.push('For the pooler the username must be postgres.<project-ref>, not just postgres.');
    if (/pooler\.supabase\.com$/i.test(u.hostname) && u.port && u.port !== '6543' && u.port !== '5432') hints.push('Use port 6543 for the Transaction pooler.');
  } catch (e) {
    hints.push('The address cannot be read. If the password contains characters such as @ : / # ? %, reset it in Supabase to letters and numbers only.');
  }
  if (/tenant\/user|tenant or user not found/i.test(errText)) hints.push('Supabase does not recognise this project on that pooler host. Copy the exact string again from Supabase: Connect > Transaction pooler. The region in the host (aws-0-<region>) must be your project\'s region, and the username must be postgres.<project-ref>.');
  if (/password authentication failed/i.test(errText)) hints.push('The database password is wrong. In Supabase open Project Settings > Database, reset the password (letters and numbers only), update DATABASE_URL in Vercel and redeploy.');
  if (/timeout|timed out/i.test(errText)) hints.push('The connection timed out. Make sure you are using the Transaction pooler string (port 6543), not the Direct connection.');
  if (hints.length) out.hint = hints.join(' ');
  return out;
}

const configured = () => ({ authSecret: (process.env.AUTH_SECRET || '').length >= 16, secretsKey: (process.env.SECRETS_KEY || process.env.AUTH_SECRET || '').length >= 16, inviteCode: !!process.env.INVITE_CODE });

// ------------------------------------------------------------------- router

const compile = (path) => {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:([a-zA-Z]+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
  return { re, keys };
};

const ROUTES = [
  ['GET', '/api/health', health, { auth: false }],
  ['POST', '/api/auth/register', register, { auth: false }],
  ['POST', '/api/auth/login', login, { auth: false }],
  ['POST', '/api/auth/token', extToken, { auth: false }],
  ['POST', '/api/auth/logout', logout, { auth: false }],
  ['GET', '/api/me', me],
  ['GET', '/api/projects', listProjects],
  ['POST', '/api/projects', createProject],
  ['PATCH', '/api/projects/:id', updateProject],
  ['DELETE', '/api/projects/:id', deleteProject],
  ['GET', '/api/projects/:id/members', listMembers],
  ['POST', '/api/projects/:id/members', addMember],
  ['DELETE', '/api/projects/:id/members/:userId', removeMember],
  ['GET', '/api/projects/:id/tests', listTests],
  ['POST', '/api/projects/:id/tests', createTest],
  ['GET', '/api/tests/:id', getTest],
  ['PUT', '/api/tests/:id', updateTest],
  ['DELETE', '/api/tests/:id', deleteTest],
  ['GET', '/api/projects/:id/suites', listSuites],
  ['POST', '/api/projects/:id/suites', createSuite],
  ['PUT', '/api/suites/:id', updateSuite],
  ['DELETE', '/api/suites/:id', deleteSuite],
  ['GET', '/api/projects/:id/runs', listRuns],
  ['POST', '/api/projects/:id/runs', createRun],
  ['GET', '/api/runs/:id', getRun],
  ['POST', '/api/runs/:id/shots', uploadShot, { limit: 1_000_000 }],
  ['DELETE', '/api/runs/:id', deleteRun],
].map(([method, path, fn, opts = {}]) => ({ method, ...compile(path), fn, auth: opts.auth !== false, limit: opts.limit || 1_000_000 }));

export async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const route = ROUTES.map((r) => ({ r, m: r.re.exec(url.pathname) })).find((x) => x.m && x.r.method === req.method);
    if (!route) {
      const pathExists = ROUTES.some((r) => r.re.test(url.pathname));
      throw new HttpError(pathExists ? 405 : 404, pathExists ? 'Method not allowed' : 'Not found');
    }
    const { r, m } = route;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    let db;
    try {
      db = await getDb();
    } catch (e) {
      console.error('Database connection failed:', redact(e && e.message));
      if (url.pathname.replace(/\/$/, '') === '/api/health') return send(res, 500, { ok: false, db: null, error: redact(e && e.message), configured: configured(), database: describeDbUrl(String((e && e.message) || '')) });
      throw new HttpError(503, 'The database could not be reached. Open /api/health to see why.');
    }
    const c = { req, res, db, params, query: url.searchParams, body: {}, user: null };
    if (r.auth) {
      c.user = await userFromRequest(req, db);
      if (!c.user) throw new HttpError(401, 'Please sign in');
      // Cookie sessions must prove the request came from our own page (extension Bearer tokens are exempt).
      if (c.user.via === 'cookie' && !['GET', 'HEAD'].includes(req.method) && req.headers['x-fp-csrf'] !== '1') throw new HttpError(403, 'Blocked request');
    }
    if (!['GET', 'HEAD', 'DELETE'].includes(req.method)) c.body = await readBody(req, r.limit);
    const [status, data, headers] = await r.fn(c);
    send(res, status, data, headers);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error('Unhandled error:', redact(e && (e.stack || e.message)));
    send(res, 500, { error: 'Server error' });
  }
}
