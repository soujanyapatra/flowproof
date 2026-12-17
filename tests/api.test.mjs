// End-to-end API test against the real handlers and a real (in-process) Postgres. Run: npm test
process.env.AUTH_SECRET = 'test-auth-secret-0123456789abcdef';
process.env.SECRETS_KEY = 'test-secrets-key-0123456789abcdef';
process.env.INVITE_CODE = 'let-me-in';
// Default: an in-memory Postgres. TEST_DATABASE_URL runs the same tests through the standard `pg` driver.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
else delete process.env.DATABASE_URL;
delete process.env.PGLITE_DIR;

const { createServer } = await import('../scripts/dev-server.mjs');
const { getDb, closeDb } = await import('../lib/db.js');

const server = createServer();
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

class Client {
  constructor() { this.cookie = ''; this.bearer = ''; }
  async req(method, path, body, { csrf = true, headers = {} } = {}) {
    const h = { ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (this.cookie) h.cookie = this.cookie;
    if (this.bearer) h.authorization = 'Bearer ' + this.bearer;
    if (csrf && this.cookie && method !== 'GET') h['x-fp-csrf'] = '1';
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0].startsWith('fp_session=;') || /Max-Age=0/.test(sc) ? '' : sc.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty */ }
    return { status: res.status, data, res };
  }
}

const alice = new Client();
const bob = new Client();

// ---------------------------------------------------------------- health + sign-up
let r = await alice.req('GET', '/api/health');
ok(r.status === 200 && r.data.ok && r.data.configured.inviteCode, 'health check reports database and configuration');

r = await alice.req('POST', '/api/auth/register', { username: 'alice', password: 'password123' });
ok(r.status === 403, 'sign-up without the invite code is refused');
r = await alice.req('POST', '/api/auth/register', { username: 'alice', password: 'password123', invite: 'wrong' });
ok(r.status === 403, 'sign-up with a wrong invite code is refused');
r = await alice.req('POST', '/api/auth/register', { username: 'a b', password: 'password123', invite: 'let-me-in' });
ok(r.status === 400, 'invalid username is refused');
r = await alice.req('POST', '/api/auth/register', { username: 'alice', password: 'short', invite: 'let-me-in' });
ok(r.status === 400, 'short password is refused');
r = await alice.req('POST', '/api/auth/register', { username: 'Alice', password: 'password123', invite: 'let-me-in' });
ok(r.status === 201 && r.data.user.username === 'alice' && r.data.user.isAdmin === true, 'sign-up works; usernames are lower-cased; the first user is admin');
ok(/HttpOnly/i.test(r.res.headers.get('set-cookie') || '') && /SameSite=Lax/i.test(r.res.headers.get('set-cookie') || ''), 'session cookie is HttpOnly and SameSite=Lax');
r = await bob.req('POST', '/api/auth/register', { username: 'alice', password: 'password123', invite: 'let-me-in' });
ok(r.status === 409, 'duplicate username is refused');
r = await bob.req('POST', '/api/auth/register', { username: 'bob', password: 'password456', invite: 'let-me-in' });
ok(r.status === 201 && r.data.user.isAdmin === false, 'second user can sign up and is not admin');

// ---------------------------------------------------------------- the database never holds a plain password
const db = await getDb();
const urow = (await db.query("SELECT password_hash FROM users WHERE username = 'alice'"))[0];
ok(urow.password_hash.startsWith('$2') && !urow.password_hash.includes('password123'), 'passwords are stored as bcrypt hashes');

// ---------------------------------------------------------------- login, limits, csrf
const anon = new Client();
r = await anon.req('GET', '/api/me');
ok(r.status === 401, 'API needs a login');
r = await anon.req('POST', '/api/auth/login', { username: 'alice', password: 'nope' });
ok(r.status === 401 && /Wrong username or password/.test(r.data.error), 'wrong password is refused with a generic message');
r = await anon.req('POST', '/api/auth/login', { username: 'nobody', password: 'nope' });
ok(r.status === 401 && /Wrong username or password/.test(r.data.error), 'unknown user gets the same message (no user enumeration)');
for (let i = 0; i < 10; i++) await anon.req('POST', '/api/auth/login', { username: 'carol', password: 'x' });
r = await anon.req('POST', '/api/auth/login', { username: 'carol', password: 'x' });
ok(r.status === 429, 'after 10 failed logins the account is locked for 15 minutes');
r = await anon.req('POST', '/api/auth/login', { username: 'alice', password: 'password123' });
ok(r.status === 200 && anon.cookie.startsWith('fp_session='), 'login works');
r = await anon.req('GET', '/api/me');
ok(r.status === 200 && r.data.user.username === 'alice', 'session cookie identifies the user');
r = await anon.req('POST', '/api/projects', { name: 'X' }, { csrf: false });
ok(r.status === 403, 'cookie session without the CSRF header is blocked');
r = await anon.req('POST', '/api/auth/logout', {});
r = await anon.req('GET', '/api/me');
ok(r.status === 401, 'logout ends the session');

const ext = new Client();
r = await ext.req('POST', '/api/auth/token', { username: 'alice', password: 'password123' });
ok(r.status === 200 && r.data.token, 'extension can exchange username and password for a token');
ext.bearer = r.data.token;
r = await ext.req('GET', '/api/me');
ok(r.status === 200 && r.data.user.username === 'alice', 'bearer token works without cookies');

// ---------------------------------------------------------------- projects and sharing
r = await alice.req('POST', '/api/projects', { name: 'Customer shop', baseUrl: 'https://shop.example.com', color: '#2563eb' });
ok(r.status === 201 && r.data.project.role === 'owner', 'project is created and the creator is the owner');
const pid = r.data.project.id;
r = await alice.req('POST', '/api/projects', { name: 'Bad', baseUrl: 'ftp://x' });
ok(r.status === 400, 'invalid website address is refused');
r = await bob.req('GET', '/api/projects');
ok(r.status === 200 && r.data.projects.length === 0, 'another user does not see the project');
r = await bob.req('GET', `/api/projects/${pid}/tests`);
ok(r.status === 404, 'a non-member cannot read project data');
r = await alice.req('POST', `/api/projects/${pid}/members`, { username: 'nobody-here' });
ok(r.status === 404, 'adding an unknown username is refused');
r = await alice.req('POST', `/api/projects/${pid}/members`, { username: 'bob' });
ok(r.status === 200, 'owner can add a member by username');
r = await bob.req('GET', '/api/projects');
ok(r.data.projects.length === 1 && r.data.projects[0].role === 'member' && r.data.projects[0].members === 2, 'the member now sees the project');
r = await bob.req('PATCH', `/api/projects/${pid}`, { name: 'Hacked' });
ok(r.status === 403, 'a member cannot edit the project');
r = await bob.req('DELETE', `/api/projects/${pid}`);
ok(r.status === 403, 'a member cannot delete the project');
r = await bob.req('POST', `/api/projects/${pid}/members`, { username: 'alice' });
ok(r.status === 403, 'a member cannot manage members');
r = await alice.req('PATCH', `/api/projects/${pid}`, { name: 'Customer website' });
ok(r.status === 200, 'owner can rename the project');

// ---------------------------------------------------------------- tests (with an encrypted password)
const steps = [
  { id: 'a', type: 'goto', tab: 'T1', value: 'https://shop.example.com/login', label: 'x' },
  { id: 'b', type: 'type', tab: 'T1', label: 'Password', value: 'S3cretPass!', secret: true, sel: [] },
  { id: 'c', type: 'click', tab: 'T1', label: 'Sign in', sel: [] },
];
r = await bob.req('POST', `/api/projects/${pid}/tests`, { name: 'Login', startUrl: 'https://shop.example.com/login', steps });
ok(r.status === 201, 'a member can create a test');
const tid = r.data.test.id;
const raw = (await db.query('SELECT steps FROM tests WHERE id = $1', [tid]))[0].steps;
ok(!JSON.stringify(raw).includes('S3cretPass!') && raw[1].value.startsWith('enc:v1:'), 'typed passwords are encrypted in the database');
r = await alice.req('GET', `/api/projects/${pid}/tests`);
ok(r.data.tests.length === 1 && r.data.tests[0].steps[1].value === '', 'the test list never exposes secret values');
r = await alice.req('GET', `/api/projects/${pid}/tests?full=1`);
ok(r.data.tests[0].steps[1].value === 'S3cretPass!', 'full export (used for running) decrypts secret values for members');
r = await alice.req('GET', `/api/tests/${tid}`);
ok(r.data.test.steps[1].value === 'S3cretPass!' && r.data.test.name === 'Login', 'a single test can be read by any member');
r = await anon.req('GET', `/api/tests/${tid}`);
ok(r.status === 401, 'a test cannot be read without a login');
const eve = new Client();
await eve.req('POST', '/api/auth/register', { username: 'eve', password: 'password789', invite: 'let-me-in' });
r = await eve.req('GET', `/api/tests/${tid}`);
ok(r.status === 404, 'a non-member cannot read a test by its id');
r = await alice.req('PUT', `/api/tests/${tid}`, { name: 'Login v2', steps: [...steps, { id: 'd', type: 'assert', kind: 'text', expected: 'Dashboard', tab: 'T1', label: 'c', sel: [] }] });
ok(r.status === 200, 'a test can be edited');
r = await alice.req('GET', `/api/tests/${tid}`);
ok(r.data.test.name === 'Login v2' && r.data.test.steps.length === 4 && r.data.test.steps[1].value === 'S3cretPass!', 'edits are saved and the secret survives a re-save');
r = await alice.req('PUT', `/api/tests/${tid}`, { steps: (await alice.req('GET', `/api/projects/${pid}/tests`)).data.tests[0].steps });
r = await alice.req('GET', `/api/tests/${tid}`);
ok(r.data.test.steps[1].value === 'S3cretPass!', 'saving the masked list version of a test does not erase a stored password');
r = await alice.req('PUT', `/api/tests/${tid}`, { steps: 'nope' });
ok(r.status === 400, 'invalid steps are refused');
r = await alice.req('POST', '/api/projects', { name: 'Admin panel' });
const pid2 = r.data.project.id;
r = await bob.req('PUT', `/api/tests/${tid}`, { projectId: pid2 });
ok(r.status === 404 || r.status === 403, 'a test cannot be moved into a project you do not belong to');
r = await alice.req('PUT', `/api/tests/${tid}`, { projectId: pid2 });
ok(r.status === 200, 'a test can be moved to another of your projects');
r = await alice.req('PUT', `/api/tests/${tid}`, { projectId: pid });
r = await alice.req('POST', `/api/projects/${pid}/tests`, { name: 'Second', startUrl: '', steps: [] });
const tid2 = r.data.test.id;

// ---------------------------------------------------------------- suites
r = await alice.req('POST', `/api/projects/${pid}/suites`, { name: 'Smoke', testIds: [tid, tid2, 'not-a-test'] });
ok(r.status === 201 && r.data.suite.testIds.length === 2, 'suite keeps only real tests of the project');
const sid = r.data.suite.id;
r = await bob.req('PUT', `/api/suites/${sid}`, { name: 'Smoke tests', testIds: [tid] });
ok(r.status === 200, 'a member can edit a suite');
r = await alice.req('DELETE', `/api/tests/${tid}`);
r = await alice.req('GET', `/api/projects/${pid}/suites`);
ok(r.data.suites[0].testIds.length === 0, 'deleting a test removes it from suites');
r = await alice.req('DELETE', `/api/suites/${sid}`);
ok(r.status === 200, 'a suite can be deleted');

// ---------------------------------------------------------------- runs, screenshots, retention
const result = (id, status) => ({ testId: id, name: 'Second', status, startedAt: 1000, durationMs: 2500, error: status === 'failed' ? 'Step 2: Element not found' : '', steps: [{ type: 'click', label: 'x', status: 'passed' }], screenshot: 'data:image/jpeg;base64,SHOULDBESTRIPPED' });
r = await ext.req('POST', `/api/projects/${pid}/runs`, { kind: 'all', name: 'All tests', at: 5000, durationMs: 3000, results: [result(tid2, 'failed')] });
ok(r.status === 201, 'the extension can upload a run report (Bearer token)');
const rid = r.data.id;
r = await alice.req('GET', `/api/projects/${pid}/tests`);
ok(r.data.tests[0].lastRun && r.data.tests[0].lastRun.status === 'failed' && /not found/.test(r.data.tests[0].lastRun.error), 'the test shows the result of its latest run');
r = await ext.req('POST', `/api/runs/${rid}/shots`, { testId: tid2, data: 'data:text/html;base64,AAAA' });
ok(r.status === 400, 'only image data is accepted as a screenshot');
r = await ext.req('POST', `/api/runs/${rid}/shots`, { testId: tid2, data: 'data:image/jpeg;base64,/9j/AAAA' });
ok(r.status === 201, 'a screenshot can be uploaded');
r = await alice.req('GET', `/api/runs/${rid}`);
ok(r.data.run.results[0].screenshot === 'data:image/jpeg;base64,/9j/AAAA', 'the report shows the uploaded screenshot (and not one smuggled into the results)');
r = await alice.req('GET', `/api/projects/${pid}/runs`);
ok(r.data.runs.length === 1 && !JSON.stringify(r.data.runs).includes('data:image'), 'the run list is light (no screenshots)');
r = await eve.req('GET', `/api/runs/${rid}`);
ok(r.status === 404, 'a non-member cannot read a report');
for (let i = 0; i < 27; i++) await ext.req('POST', `/api/projects/${pid}/runs`, { kind: 'single', name: 'r' + i, at: 6000 + i, durationMs: 1, results: [] });
r = await alice.req('GET', `/api/projects/${pid}/runs`);
ok(r.data.runs.length === 25, 'only the latest 25 reports are kept per project');
const shotsLeft = (await db.query('SELECT count(*)::int AS n FROM run_shots'))[0].n;
ok(shotsLeft === 0, 'screenshots of reports that were pruned are deleted with them');
r = await alice.req('DELETE', `/api/runs/${r.data.runs[0].id}`);
ok(r.status === 200, 'a report can be deleted');

// ---------------------------------------------------------------- project deletion cascades
r = await alice.req('DELETE', `/api/projects/${pid}`);
ok(r.status === 200, 'owner can delete the project');
const left = (await db.query('SELECT (SELECT count(*) FROM tests WHERE project_id = $1)::int AS t, (SELECT count(*) FROM runs WHERE project_id = $1)::int AS r', [pid]))[0];
ok(left.t === 0 && left.r === 0, 'deleting a project deletes its tests and reports');

// ---------------------------------------------------------------- unknown routes
r = await alice.req('GET', '/api/nope');
ok(r.status === 404, 'unknown route gives 404');
r = await alice.req('PUT', '/api/projects');
ok(r.status === 405, 'wrong method gives 405');

server.close();
await closeDb();
console.log(fails ? `${fails} FAILURE(S)` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
