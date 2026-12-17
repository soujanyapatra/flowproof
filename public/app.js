// FlowProof website: accounts, shared projects, tests, suites and reports.
// Recording and running tests is done by the FlowProof Chrome extension, which this page talks to.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const COLORS = ['#2563eb', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed'];

const svg = (d, s = 18) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  tests: svg('<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>'),
  suites: svg('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>'),
  runs: svg('<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>'),
  settings: svg('<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>'),
  search: svg('<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>', 16),
  dots: svg('<circle cx="12" cy="5" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/>', 16),
  chev: svg('<polyline points="6 9 12 15 18 9"/>', 16),
  back: svg('<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>', 14),
  up: svg('<polyline points="18 15 12 9 6 15"/>', 16),
  down: svg('<polyline points="6 9 12 15 18 9"/>', 16),
  x: svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 16),
  user: svg('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>', 16),
};

const S = {
  user: null,
  projects: [],
  active: null,
  tests: {},
  suites: [],
  runs: [],
  runFull: {},
  detail: {},
  members: [],
  run: null,
  recording: null,
  extError: '',
  ext: { state: 'unknown', user: null, version: '' },
  settings: { timeout: 10, clearSession: true },
};
try {
  Object.assign(S.settings, JSON.parse(localStorage.getItem('fp.settings') || '{}'));
} catch (e) {
  /* ignore */
}
const ui = { q: '', filter: 'all', tab: 'steps', authMode: 'login' };

// ------------------------------------------------------------- helpers

const P = () => S.projects.find((p) => p.id === S.active) || null;
const isOwner = () => !!P() && P().role === 'owner';
const projectTests = () => Object.values(S.tests);

function fmtDur(ms) {
  if (ms == null) return '';
  if (ms < 1000) return ms + ' ms';
  const s = ms / 1000;
  if (s < 60) return s.toFixed(1) + ' s';
  return Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s';
}
const fmtDate = (ts) => new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 604800) return Math.floor(s / 86400) + ' d ago';
  return fmtDate(ts);
}
const slug = (s) => (s || 'file').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'file';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const hostOf = (u) => {
  try {
    return new URL(u).host;
  } catch (e) {
    return u || '';
  }
};
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

let toastTimer = null;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="undoBtn">Undo</button>' : ''}`;
  t.classList.add('show');
  if (undo)
    $('#undoBtn').onclick = () => {
      undo();
      t.classList.remove('show');
    };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 6000 : 3200);
}

// ------------------------------------------------------------------ API

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-fp-csrf': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    /* empty */
  }
  if (res.status === 401 && S.user) {
    S.user = null;
    showAuth('Your session ended. Please sign in again.');
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// -------------------------------------------------- the Chrome extension

const pending = new Map();
window.addEventListener('message', (e) => {
  const d = e.data;
  if (e.source !== window || !d || d.fp !== 'res') return;
  const f = pending.get(d.id);
  if (f) {
    pending.delete(d.id);
    f(d.res);
  }
});
function extCall(cmd, payload = {}, timeout = 2500) {
  return new Promise((resolve) => {
    const id = uid() + uid();
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, error: 'extension-unreachable' });
    }, timeout);
    pending.set(id, (r) => {
      clearTimeout(timer);
      resolve(r || { ok: false, error: 'extension-unreachable' });
    });
    window.postMessage({ fp: 'req', id, cmd, payload }, location.origin);
  });
}

let extSig = '';
async function pollExtension() {
  if (document.hidden || !S.user) return;
  const p = await extCall('ping', {}, 1500);
  let ext;
  let recording = null;
  let run = null;
  let error = '';
  if (!p.ok && p.error === 'extension-unreachable') ext = { state: 'missing' };
  else if (!p.ok) ext = { state: 'missing' };
  else if (!p.connected) ext = { state: 'signedout', version: p.version };
  else if (!p.serverMatches) ext = { state: 'otherserver', version: p.version };
  else {
    const st = await extCall('status');
    ext = { state: 'ready', user: p.user, version: p.version };
    if (st.ok) {
      recording = st.recording;
      run = st.run;
      error = st.error || '';
    }
  }
  const sig = JSON.stringify([ext, recording, run && [run.testId, run.current, run.index, run.total], error]);
  if (sig === extSig) return;
  const prevRec = S.recording;
  const prevRun = S.run;
  extSig = sig;
  S.ext = ext;
  S.recording = recording;
  S.run = run;
  S.extError = error;
  if ((prevRec && !recording) || (prevRun && !run)) await loadProject().catch(() => {});
  if (error) toast(error);
  if (!typing()) render();
  else pendingRender = true;
}

function extHelp(state, reason) {
  const origin = location.origin;
  const body =
    state === 'missing'
      ? `<p class="muted" style="margin:4px 0 10px">FlowProof records and runs tests in your browser with its Chrome extension, and it was not found on this page.</p>
        <ol class="steplist"><li>Install the extension: unzip <b>flowproof-extension.zip</b>, open <span class="mono">chrome://extensions</span>, turn on Developer mode and choose <b>Load unpacked</b>.</li>
        <li>Click the extension icon and sign in with this website's address and your account.</li><li>Reload this page.</li></ol>
        <div class="field" style="margin-top:12px"><label>This website's address</label><div class="copyline"><input type="text" readonly value="${esc(origin)}" id="copyOrigin"><button class="btn ghost" data-action="copyOrigin">Copy</button></div></div>`
      : `<p class="muted" style="margin:4px 0 10px">${reason ? esc(reason) : 'The extension is not signed in to this website.'}</p>
        <ol class="steplist"><li>Click the FlowProof extension icon in the Chrome toolbar.</li><li>Enter this website's address and your account, then press Connect.</li></ol>
        <div class="field" style="margin-top:12px"><label>This website's address</label><div class="copyline"><input type="text" readonly value="${esc(origin)}" id="copyOrigin"><button class="btn ghost" data-action="copyOrigin">Copy</button></div></div>`;
  modal({ title: state === 'missing' ? 'Install the FlowProof extension' : 'Connect the extension', body, actions: [{ label: 'Close', cls: 'ghost', onClick: closeModal }, { label: 'Check again', primary: true, onClick: async () => { closeModal(); extSig = ''; await pollExtension(); toast(S.ext.state === 'ready' ? 'Extension connected' : 'Still not connected'); } }] });
}

function extError(r) {
  if (r.ok) return false;
  if (r.error === 'extension-unreachable') extHelp('missing');
  else if (/not the server/.test(r.error || '')) extHelp('signedout', r.error);
  else toast(r.error || 'The extension reported an error');
  return true;
}

// ----------------------------------------------------------------- overlays

let modalActions = [];
function modal({ title, body, actions }) {
  const m = $('#modal');
  modalActions = actions;
  m.hidden = false;
  m.innerHTML = `<div class="modal" role="dialog" aria-label="${esc(title)}"><h2>${esc(title)}</h2><div class="body">${body}</div>
    <div class="foot">${actions.map((a, i) => `<button class="btn ${a.cls || ''}" data-mi="${i}">${a.label}</button>`).join('')}</div></div>`;
  const first = m.querySelector('input[type=text]:not([readonly])');
  if (first) setTimeout(() => (first.value ? first.select() : first.focus()), 30);
}
function closeModal() {
  const m = $('#modal');
  m.hidden = true;
  m.innerHTML = '';
}
let menuItems = [];
function menu(anchor, items) {
  const m = $('#menu');
  menuItems = items;
  m.innerHTML = items
    .map((it, i) => (it === '-' ? '<hr>' : it.head ? `<div class="mh">${esc(it.head)}</div>` : `<button class="${it.cls || ''}" data-mk="${i}">${it.icon || ''}<span>${esc(it.label)}</span></button>`))
    .join('');
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.left)) + 'px';
  m.style.top = (r.bottom + mh + 12 > window.innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6) + 'px';
}
const closeMenu = () => ($('#menu').hidden = true);

// -------------------------------------------------------------------- auth

function showAuth(note) {
  $('#app').hidden = true;
  const a = $('#auth');
  a.hidden = false;
  const reg = ui.authMode === 'register';
  a.className = 'auth';
  a.innerHTML = `<div class="auth-card"><div class="brand"><img src="/icon48.png" alt="" width="30" height="30"><span>FlowProof</span></div>
    <h1>${reg ? 'Create your account' : 'Sign in'}</h1>
    <p class="lead">${reg ? 'Use the invite code you were given.' : 'Record and run browser tests with your team.'}</p>
    ${note ? `<div class="errbox" style="margin-top:0">${esc(note)}</div>` : ''}
    <form id="authForm" autocomplete="on"><div class="field"><label for="au">Username</label><input type="text" id="au" name="username" autocomplete="username" autocapitalize="none" required></div>
      <div class="field"><label for="ap">Password</label><input type="password" id="ap" name="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required></div>
      ${reg ? '<div class="field"><label for="ai">Invite code</label><input type="text" id="ai" name="invite" autocomplete="off" required></div>' : ''}
      <div class="errbox" id="authErr" hidden></div>
      <button class="btn" type="submit" id="authGo">${reg ? 'Create account' : 'Sign in'}</button></form>
    <div class="auth-switch">${reg ? 'Already have an account? <a data-action="authMode" data-m="login">Sign in</a>' : 'New here? <a data-action="authMode" data-m="register">Create an account</a>'}</div>
    ${reg ? '<p class="auth-note">Passwords cannot be reset. Choose one you will remember. If you lose it, ask the person who runs this server to set a new one.</p>' : ''}</div>`;
  setTimeout(() => $('#au') && $('#au').focus(), 30);
}

async function submitAuth(form) {
  const err = $('#authErr');
  err.hidden = true;
  const reg = ui.authMode === 'register';
  const body = { username: form.username.value.trim(), password: form.password.value };
  if (reg) body.invite = form.invite.value.trim();
  $('#authGo').disabled = true;
  try {
    const r = await api('POST', reg ? '/api/auth/register' : '/api/auth/login', body);
    S.user = r.user;
    await boot();
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    $('#authGo').disabled = false;
  }
}

// -------------------------------------------------------------------- data

async function loadProjects() {
  S.projects = (await api('GET', '/api/projects')).projects;
  const saved = localStorage.getItem('fp.active');
  S.active = S.projects.some((p) => p.id === saved) ? saved : S.projects[0] ? S.projects[0].id : null;
  if (S.active) await loadProject();
  else {
    S.tests = {};
    S.suites = [];
    S.runs = [];
  }
}

async function loadProject() {
  const id = S.active;
  if (!id) return;
  const [t, s, r] = await Promise.all([api('GET', `/api/projects/${id}/tests`), api('GET', `/api/projects/${id}/suites`), api('GET', `/api/projects/${id}/runs`)]);
  if (S.active !== id) return;
  const keep = S.detail;
  S.tests = Object.fromEntries(t.tests.map((x) => [x.id, keep[x.id] && S.tests[x.id] ? S.tests[x.id] : x]));
  S.suites = s.suites;
  S.runs = r.runs;
}

async function setActive(id) {
  S.active = id;
  localStorage.setItem('fp.active', id);
  S.tests = {};
  S.suites = [];
  S.runs = [];
  S.detail = {};
  S.members = [];
  await loadProject();
}

// Load whatever the current address needs (a test that was just recorded, a report with screenshots, members).
async function ensureRoute() {
  const r = route();
  try {
    if (r.page === 'tests' && r.id && !S.detail[r.id]) {
      const { test } = await api('GET', '/api/tests/' + r.id);
      if (test.projectId !== S.active) {
        await setActive(test.projectId);
        S.projects = (await api('GET', '/api/projects')).projects;
      }
      S.tests[test.id] = test;
      S.detail[test.id] = true;
    }
    if (r.page === 'runs' && r.id && !S.runFull[r.id]) {
      const { run } = await api('GET', '/api/runs/' + r.id);
      if (run.projectId !== S.active) await setActive(run.projectId);
      S.runFull[run.id] = run;
    }
    if (r.page === 'settings' && S.active) S.members = (await api('GET', `/api/projects/${S.active}/members`)).members;
  } catch (e) {
    if (e.status === 404) r.id && (S.missing = r.id);
  }
}

// --------------------------------------------------------------------- routing

function route() {
  const [page, id] = location.hash.replace(/^#\/?/, '').split('/');
  const known = ['tests', 'suites', 'runs', 'settings'];
  return { page: known.includes(page) ? page : 'tests', id: id || null };
}
const go = (hash) => (location.hash === '#/' + hash ? render() : (location.hash = '#/' + hash));
window.addEventListener('hashchange', async () => {
  if (!S.user) return;
  ui.tab = 'steps';
  S.missing = null;
  render();
  window.scrollTo(0, 0);
  await ensureRoute();
  render();
});

let pendingRender = false;
const typing = () => {
  const a = document.activeElement;
  return a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && a.closest('#page, #modal');
};
document.addEventListener('focusout', () => {
  if (pendingRender) {
    pendingRender = false;
    setTimeout(render, 80);
  }
});

// -------------------------------------------------------------------- render

function render() {
  if (!S.user) return;
  $('#auth').hidden = true;
  $('#app').hidden = false;
  const r = route();
  renderSide(r);
  renderBanner();
  const page = $('#page');
  if (!S.projects.length) {
    page.innerHTML = pageNoProject();
    return;
  }
  let html;
  if (r.page === 'tests') html = r.id ? pageTest(r.id) : pageTests();
  else if (r.page === 'suites') html = pageSuites();
  else if (r.page === 'runs') html = r.id ? pageRun(r.id) : pageRuns();
  else html = pageSettings();
  page.innerHTML = html;
}

function renderSide(r) {
  const p = P();
  $('#projBtn').hidden = !S.projects.length;
  if (p)
    $('#projBtn').innerHTML = `<span class="pdot" style="background:${p.color}">${esc((p.name || '?')[0].toUpperCase())}</span>
      <span class="grow"><div class="pn ellipsis">${esc(p.name)}</div><div class="pl">${plural(S.projects.length, 'project')}</div></span>${I.chev}`;
  const items = S.projects.length
    ? [
        ['tests', 'Tests', I.tests, Object.keys(S.tests).length],
        ['suites', 'Suites', I.suites, S.suites.length],
        ['runs', 'Runs', I.runs, S.runs.length],
        ['settings', 'Settings', I.settings, null],
      ]
    : [];
  $('#nav').innerHTML = items.map(([k, label, icon, n]) => `<button class="nav-item ${r.page === k ? 'active' : ''}" data-action="nav" data-to="${k}">${icon}<span>${label}</span>${n ? `<span class="count">${n}</span>` : ''}</button>`).join('');
  const e = S.ext;
  const label = e.state === 'ready' ? `Extension connected${e.user ? ' as ' + esc(e.user) : ''}` : e.state === 'missing' ? 'Extension not detected' : e.state === 'unknown' ? 'Checking extension…' : 'Extension not signed in';
  $('#extState').className = 'extstate ' + (e.state === 'ready' ? 'ok' : e.state === 'unknown' ? '' : 'bad');
  $('#extState').innerHTML = `<span class="d"></span><span>${label}</span>${e.state !== 'ready' && e.state !== 'unknown' ? '<a class="link" data-action="extHelp" style="margin-left:auto;color:var(--accent);cursor:pointer">Fix</a>' : ''}`;
  $('#acctBtn').innerHTML = `${I.user}<span class="grow ellipsis">${esc(S.user.username)}</span>${I.chev}`;
}

function renderBanner() {
  const b = $('#banner');
  if (S.recording) {
    b.className = 'rec';
    b.hidden = false;
    b.innerHTML = `<span class="pulse"></span><span>Recording “${esc(S.recording.name)}” · ${plural(S.recording.steps, 'step')}</span>
      <span class="grow"></span><button class="btn ghost sm" data-action="focusRec">Go to recording tab</button><button class="btn sm" data-action="stopRec">Stop and save</button>`;
  } else if (S.run) {
    const done = S.run.results.filter((x) => x.status === 'passed').length;
    const pct = Math.round((done / Math.max(1, S.run.results.length)) * 100);
    b.className = 'run';
    b.hidden = false;
    b.innerHTML = `<span>Running “${esc(S.run.name)}”${S.run.total > 1 ? ` · test ${S.run.index + 1} of ${S.run.total}` : ''} · step ${S.run.current + 1} of ${S.run.results.length}</span>
      <div class="meter"><i style="width:${pct}%"></i></div><button class="btn ghost sm" data-action="stopRun">Stop</button>`;
  } else b.hidden = true;
}

function pageNoProject() {
  return `<div class="ph"><h1>Create your first project</h1></div>
    <div class="emptybox"><div class="empty"><h3>Projects keep your tests organised</h3>
      <p>Create one project for each website or product you test. You can invite teammates to a project afterwards.</p>
      <div class="field"><label>Project name</label><input type="text" id="npName" placeholder="For example: Customer website"></div>
      <div class="field"><label>Website address (optional)</label><input type="text" id="npUrl" placeholder="https://your-site.com"></div>
      <div class="errbox" id="npErr" hidden></div>
      <button class="btn" data-action="createFirstProject">Create project</button></div></div>`;
}

// ---------------------------------------------------------------- tests

const statusOf = (t) => (S.run && S.run.testId === t.id ? 'running' : t.lastRun ? t.lastRun.status : '');

function pageTests() {
  const all = projectTests().sort((a, b) => b.created - a.created);
  const head = `<div class="ph"><h1>Tests</h1><span class="sub">${all.length} in ${esc(P().name)}</span>
    <div class="actions">${all.length ? `<button class="btn ghost" data-action="runAll" ${S.run || S.recording ? 'disabled' : ''}>Run all</button>` : ''}
    <button class="btn" data-action="newTest" ${S.recording ? 'disabled' : ''}>Record test</button></div></div>`;
  if (!all.length)
    return head + `<div class="emptybox"><div class="empty"><h3>No tests yet</h3><p>Record a flow in your browser. FlowProof saves it as a test that you and your team can replay at any time, with a step-by-step report.</p>
      <button class="btn" data-action="newTest">Record test</button></div></div>`;
  const counts = { all: all.length, failed: all.filter((t) => t.lastRun && t.lastRun.status === 'failed').length, passed: all.filter((t) => t.lastRun && t.lastRun.status === 'passed').length, new: all.filter((t) => !t.lastRun).length };
  return (
    head +
    `<div class="toolbar"><div class="search">${I.search}<input type="text" id="q" placeholder="Search tests" value="${esc(ui.q)}"></div>
      <div class="filters">${[['all', 'All'], ['failed', 'Failed'], ['passed', 'Passed'], ['new', 'Not run']].map(([k, l]) => `<button data-action="filter" data-f="${k}" class="${ui.filter === k ? 'on' : ''}">${l}<span class="n">${counts[k]}</span></button>`).join('')}</div></div>
    <div class="tbl"><div class="thead cols-tests"><span>Name</span><span>Status</span><span>Steps</span><span>Last run</span><span></span></div><div id="list">${listRows(all)}</div></div>`
  );
}

function listRows(all) {
  const q = ui.q.trim().toLowerCase();
  const rows = all.filter((t) => {
    if (q && !(t.name + ' ' + (t.startUrl || '')).toLowerCase().includes(q)) return false;
    const s = t.lastRun ? t.lastRun.status : 'new';
    return ui.filter === 'all' || s === ui.filter;
  });
  if (!rows.length) return '<div class="nomatch">No tests match.</div>';
  return rows
    .map((t) => {
      const st = statusOf(t);
      const failed = t.lastRun && t.lastRun.status === 'failed';
      return `<div class="trow cols-tests" data-action="openTest" data-id="${t.id}" tabindex="0">
        <div class="grow"><div class="name ellipsis">${esc(t.name)}</div>
          <div class="small ellipsis ${failed ? '' : 'muted'}" ${failed ? `style="color:var(--red)" title="${esc(t.lastRun.error)}"` : ''}>${failed ? esc(t.lastRun.error) : '<span class="mono">' + esc(hostOf(t.startUrl)) + '</span>' + (multiTab(t.steps) ? ' · multi-tab' : '')}</div></div>
        <span><span class="badge ${st || 'plain'}">${st ? st[0].toUpperCase() + st.slice(1) : 'Not run'}</span></span>
        <span class="muted">${t.steps.length}</span>
        <span class="muted">${t.lastRun ? ago(t.lastRun.at) : '—'}</span>
        <div class="acts"><button class="btn ghost sm" data-action="run" data-id="${t.id}" ${S.run || S.recording ? 'disabled' : ''}>Run</button>
          <button class="iconbtn" data-action="testMenu" data-id="${t.id}" aria-label="More actions">${I.dots}</button></div></div>`;
    })
    .join('');
}

const ACTION = { goto: 'Open page', switch: 'Switch tab', click: 'Click', type: 'Type', select: 'Select', key: 'Press Enter', assert: 'Check', wait: 'Wait' };
const KIND_LABEL = { text: 'Text is visible', exists: 'Element exists', notexists: 'Element is not on page', url: 'URL contains' };
const multiTab = (steps) => new Set(steps.map((s) => s.tab || 'T1')).size > 1;
const tabTag = (s) => `<span class="tabtag" title="${esc(s.host || '')}">${esc(s.tab || 'T1')}${s.host ? ' · ' + esc(s.host) : ''}</span>`;

function stepCard(t, s, i, st, multi) {
  let lbl = '';
  let fields = '';
  const val = (type = 'text') => `<input type="${s.secret ? 'password' : type}" data-act="value" data-i="${i}" value="${esc(s.value)}" aria-label="Value" ${s.secret ? 'autocomplete="new-password"' : ''}>`;
  switch (s.type) {
    case 'goto':
    case 'switch':
      fields = val();
      break;
    case 'type':
      lbl = s.label;
      fields = val();
      break;
    case 'select':
      lbl = (s.label || '').split(' = ')[0];
      fields = val();
      break;
    case 'wait':
      fields = val('number');
      break;
    case 'assert':
      fields = `<select data-act="kind" data-i="${i}">${Object.entries(KIND_LABEL)
        .map(([k, v]) => `<option value="${k}"${s.kind === k ? ' selected' : ''}>${v}</option>`)
        .join('')}</select>${s.kind === 'text' || s.kind === 'url' ? `<input type="text" data-act="expected" data-i="${i}" value="${esc(s.expected)}" placeholder="Expected text">` : `<span class="muted ellipsis">${esc((s.label || '').replace(/^Element exists: /, ''))}</span>`}`;
      break;
    default:
      lbl = s.label || '';
  }
  return `<div class="step ${st ? 's-' + st : ''}"><span class="n">${i + 1}</span>${multi ? tabTag(s) : ''}
    <span class="act ${s.type === 'assert' ? 'check' : ''}">${esc(ACTION[s.type] || s.type)}</span>
    ${lbl ? `<span class="lbl ellipsis" title="${esc(lbl)}">${esc(lbl)}</span>` : ''}<div class="fields">${fields}</div>
    <div class="ctl"><button class="iconbtn" data-act="up" data-i="${i}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${I.up}</button>
      <button class="iconbtn" data-act="down" data-i="${i}" aria-label="Move down" ${i === t.steps.length - 1 ? 'disabled' : ''}>${I.down}</button>
      <button class="iconbtn del" data-act="del" data-i="${i}" aria-label="Delete step">${I.x}</button></div></div>`;
}

function historyFor(id) {
  const out = [];
  for (const b of S.runs) for (const r of b.results) if (r.testId === id) out.push({ b, r });
  return out;
}

function pageTest(id) {
  const t = S.tests[id];
  if (!t || !S.detail[id]) {
    if (S.missing === id) return `<a class="crumb" href="#/tests">${I.back} Tests</a><div class="emptybox"><div class="empty"><h3>Test not found</h3><p>It may have been deleted, or you may not have access to it.</p></div></div>`;
    return '<div class="loading">Loading…</div>';
  }
  const live = S.run && S.run.testId === id ? S.run.results : null;
  const st = statusOf(t);
  const multi = multiTab(t.steps);
  const hist = historyFor(id);
  let body;
  if (ui.tab === 'history') {
    body = hist.length
      ? `<div class="tbl"><div class="thead cols-hist"><span>Run</span><span>Duration</span><span>Result</span></div>${hist
          .map(({ b, r }) => `<div class="trow cols-hist" data-action="openRun" data-id="${b.id}" tabindex="0"><div class="grow"><div class="name">${fmtDate(r.startedAt)}</div>
            ${r.error ? `<div class="small ellipsis" style="color:var(--red)" title="${esc(r.error)}">${esc(r.error)}</div>` : ''}</div>
            <span class="muted">${fmtDur(r.durationMs)}</span><span><span class="badge ${r.status}">${r.status[0].toUpperCase() + r.status.slice(1)}</span></span></div>`)
          .join('')}</div>`
      : '<div class="emptybox"><div class="empty"><h3>No runs yet</h3><p>Press “Run test” to create the first report.</p></div></div>';
  } else {
    body = `<div class="steps">${t.steps.map((s, i) => stepCard(t, s, i, live && live[i] ? live[i].status : '', multi)).join('')}</div>
      <div style="margin-top:10px"><button class="btn ghost sm" data-action="addStep">Add step</button></div>
      <p class="footnote">Variables for typed values: <code>{{random:6}}</code> random digits, <code>{{text:6}}</code> random letters, <code>{{timestamp}}</code>. They give a new value on every run. Typed passwords are stored encrypted.</p>`;
  }
  return `<a class="crumb" href="#/tests">${I.back} Tests</a>
    <div class="ph" style="margin-bottom:6px"><input class="title-input" id="title" value="${esc(t.name)}" aria-label="Test name">
      <div class="actions"><button class="btn" data-action="run" data-id="${id}" ${S.run || S.recording ? 'disabled' : ''}>Run test</button>
      <button class="btn ghost icon" data-action="testMenu" data-id="${id}" aria-label="More actions">${I.dots}</button></div></div>
    <div class="meta"><span class="badge ${st || 'plain'}">${st ? st[0].toUpperCase() + st.slice(1) : 'Not run'}</span><span class="mono">${esc(hostOf(t.startUrl))}</span>
      <span>${plural(t.steps.length, 'step')}</span>${multi ? '<span>Multi-tab</span>' : ''}${t.lastRun ? `<span>Last run ${ago(t.lastRun.at)} · ${fmtDur(t.lastRun.durationMs)}</span>` : ''}</div>
    <div class="tabs"><button data-action="tab" data-t="steps" class="${ui.tab === 'steps' ? 'on' : ''}">Steps</button>
      <button data-action="tab" data-t="history" class="${ui.tab === 'history' ? 'on' : ''}">Run history${hist.length ? ' (' + hist.length + ')' : ''}</button></div>${body}`;
}

// ---------------------------------------------------------------- suites

function pageSuites() {
  const tests = S.tests;
  const head = `<div class="ph"><h1>Suites</h1><span class="sub">Run several tests together</span>
    <div class="actions"><button class="btn" data-action="newSuite">New suite</button></div></div>`;
  if (!S.suites.length)
    return head + `<div class="emptybox"><div class="empty"><h3>No suites yet</h3><p>A suite is a named group of tests, for example “Smoke tests”. Run it in one click and get a single report.</p>
      <button class="btn" data-action="newSuite">New suite</button></div></div>`;
  return (
    head +
    `<div class="tbl"><div class="thead cols-suites"><span>Suite</span><span>Tests</span><span></span></div>${S.suites
      .map((s) => {
        const ids = s.testIds.filter((id) => tests[id]);
        return `<div class="trow cols-suites"><div class="grow"><div class="name ellipsis">${esc(s.name)}</div>
          <div class="small muted ellipsis">${ids.map((id) => esc(tests[id].name)).join(', ') || 'No tests'}</div></div>
          <span class="muted">${ids.length}</span>
          <div class="acts"><button class="btn ghost sm" style="opacity:1" data-action="runSuite" data-id="${s.id}" ${S.run || S.recording || !ids.length ? 'disabled' : ''}>Run</button>
            <button class="iconbtn" data-action="suiteMenu" data-id="${s.id}" aria-label="More actions">${I.dots}</button></div></div>`;
      })
      .join('')}</div>`
  );
}

function suiteModal(existing) {
  const tests = projectTests().sort((a, b) => a.name.localeCompare(b.name));
  const sel = new Set(existing ? existing.testIds : []);
  modal({
    title: existing ? 'Edit suite' : 'New suite',
    body: `<div class="field"><label>Suite name</label><input type="text" id="sName" value="${esc(existing ? existing.name : '')}" placeholder="For example: Smoke tests"></div>
      <div class="field"><label>Tests in this suite</label>${tests.length ? `<div class="checklist">${tests.map((t) => `<label><input type="checkbox" value="${t.id}" ${sel.has(t.id) ? 'checked' : ''}> <span class="ellipsis">${esc(t.name)}</span></label>`).join('')}</div>` : '<p class="muted">Record a test first.</p>'}</div>`,
    actions: [
      { label: 'Cancel', cls: 'ghost', onClick: closeModal },
      {
        label: existing ? 'Save' : 'Create suite',
        primary: true,
        onClick: async () => {
          const name = $('#sName').value.trim();
          if (!name) return $('#sName').focus();
          const ids = [...document.querySelectorAll('.checklist input:checked')].map((c) => c.value);
          try {
            if (existing) {
              await api('PUT', '/api/suites/' + existing.id, { name, testIds: ids });
              Object.assign(existing, { name, testIds: ids });
            } else S.suites.push((await api('POST', `/api/projects/${S.active}/suites`, { name, testIds: ids })).suite);
            closeModal();
            toast(existing ? 'Suite saved' : 'Suite created');
            render();
          } catch (e) {
            toast(e.message);
          }
        },
      },
    ],
  });
}

// ------------------------------------------------------------------ runs

const batchTitle = (b) => b.name || (b.kind === 'all' ? 'All tests' : b.results[0] ? b.results[0].name : 'Test run');
const kindLabel = (b) => (b.kind === 'all' ? 'All tests' : b.kind === 'suite' ? 'Suite' : 'Single test');

function pageRuns() {
  const head = `<div class="ph"><h1>Runs</h1><span class="sub">${plural(S.runs.length, 'report')} · latest 25 are kept</span></div>`;
  if (!S.runs.length) return head + '<div class="emptybox"><div class="empty"><h3>No runs yet</h3><p>Run a test and its report will appear here.</p></div></div>';
  return (
    head +
    `<div class="tbl"><div class="thead cols-runs"><span>Run</span><span>Result</span><span>Tests</span><span>Duration</span></div>${S.runs
      .map((b) => {
        const failed = b.results.filter((r) => r.status === 'failed').length;
        return `<div class="trow cols-runs" data-action="openRun" data-id="${b.id}" tabindex="0"><div class="grow"><div class="name ellipsis">${esc(batchTitle(b))}</div>
          <div class="small muted">${kindLabel(b)} · ${fmtDate(b.at)}</div></div>
          <span><span class="badge ${failed ? 'failed' : 'passed'}">${failed ? failed + ' failed' : 'All passed'}</span></span>
          <span class="muted">${b.results.length}</span><span class="muted">${fmtDur(b.durationMs)}</span></div>`;
      })
      .join('')}</div>`
  );
}

function stepRowHtml(s, i, multi) {
  const target = s.type === 'assert' ? (KIND_LABEL[s.kind] ? `${KIND_LABEL[s.kind]}: ${(s.label || '').replace(/^(Text visible: |URL contains |Element exists: )/, '')}` : s.label) : s.label;
  const note =
    (s.desc ? `<div class="muted small">Used ${esc(s.desc)}</div>` : '') +
    (s.healed ? `<div class="note-heal">Found using ${esc(s.via)} (the page changed since recording)</div>` : '') +
    (s.warn ? `<div class="note-heal">${esc(s.warn)}</div>` : '') +
    (s.error ? `<div class="errbox sm">${esc(s.error)}</div>` : '');
  return `<tr><td class="num">${i + 1}</td><td><span class="act-tag ${s.type === 'assert' ? 'check' : ''}">${esc(ACTION[s.type] || s.type)}</span></td>
    <td>${multi ? tabTag(s) + ' ' : ''}${esc(target)}${note}</td><td><span class="badge ${s.status}">${esc(s.status)}</span></td><td class="time">${s.ms != null ? fmtDur(s.ms) : ''}</td></tr>`;
}

function reportHtml(batch, { open = false } = {}) {
  const total = batch.results.length;
  const passed = batch.results.filter((r) => r.status === 'passed').length;
  const failed = total - passed;
  const rate = total ? Math.round((passed / total) * 100) : 0;
  const cases = batch.results
    .map((r) => {
      const ok = r.steps.filter((s) => s.status === 'passed').length;
      const multi = multiTab(r.steps);
      return `<details class="case" ${r.status === 'failed' || open ? 'open' : ''}>
        <summary><span class="badge ${r.status}">${r.status[0].toUpperCase() + r.status.slice(1)}</span><span class="name">${esc(r.name)}</span>
          <span class="muted small">${ok}/${r.steps.length} steps · ${fmtDur(r.durationMs)}</span></summary>
        <div class="case-body"><div class="muted small" style="margin-top:10px">Started ${fmtDate(r.startedAt)}${r.startUrl ? ' · <span class="mono">' + esc(r.startUrl) + '</span>' : ''}</div>
          ${r.error ? `<div class="errbox"><b>Failure:</b> ${esc(r.error)}</div>` : ''}
          <table><thead><tr><th>#</th><th>Action</th><th>Target</th><th>Result</th><th>Time</th></tr></thead><tbody>${r.steps.map((s, i) => stepRowHtml(s, i, multi)).join('')}</tbody></table>
          ${r.screenshot ? `<div class="shot-cap">Screen at failure${r.finalUrl ? ' · <span class="mono">' + esc(r.finalUrl) + '</span>' : ''}</div><img class="shot" src="${r.screenshot}" alt="Screenshot">` : ''}</div></details>`;
    })
    .join('');
  return `<div class="report"><div class="rhead"><h2>${esc(batchTitle(batch))}</h2><div class="muted">${kindLabel(batch)} · ${fmtDate(batch.at)} · FlowProof</div></div>
    <div class="stats"><div class="stat"><span>Tests</span><b>${total}</b></div><div class="stat pass"><span>Passed</span><b>${passed}</b></div>
    <div class="stat fail"><span>Failed</span><b>${failed}</b></div><div class="stat"><span>Pass rate</span><b>${rate}%</b></div><div class="stat"><span>Duration</span><b>${fmtDur(batch.durationMs)}</b></div></div>
    ${cases || '<div class="muted">No results in this run.</div>'}</div>`;
}

function pageRun(id) {
  const b = S.runFull[id];
  if (!b) {
    if (S.missing === id) return `<a class="crumb" href="#/runs">${I.back} Runs</a><div class="emptybox"><div class="empty"><h3>Report not found</h3><p>Only the latest 25 reports are kept.</p></div></div>`;
    return '<div class="loading">Loading…</div>';
  }
  return `<a class="crumb" href="#/runs">${I.back} Runs</a>
    <div class="rtools ph" style="margin-bottom:0"><span class="grow"></span>
      <button class="btn" data-action="rerun" data-id="${id}" ${S.run || S.recording ? 'disabled' : ''}>Run again</button>
      <button class="btn ghost" data-action="dlHtml" data-id="${id}">HTML</button><button class="btn ghost" data-action="dlCsv" data-id="${id}">CSV</button>
      <button class="btn ghost" data-action="print">Print / PDF</button><button class="btn danger" data-action="delRun" data-id="${id}">Delete</button></div>
    ${reportHtml(b)}`;
}

async function buildReportDoc(batch) {
  const css = await fetch('/style.css').then((r) => r.text());
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(batchTitle(batch))} - report</title><style>${css}</style></head><body class="export">${reportHtml(batch, { open: true })}</body></html>`;
}
function buildCsv(batch) {
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const rows = [['Test', 'Test result', 'Test duration (s)', 'Step', 'Tab', 'Action', 'Target', 'Step result', 'Step time (ms)', 'Notes']];
  for (const r of batch.results)
    r.steps.forEach((s, i) => rows.push([r.name, r.status, (r.durationMs / 1000).toFixed(1), i + 1, s.tab || 'T1', ACTION[s.type] || s.type, s.label, s.status, s.ms == null ? '' : s.ms, s.error || (s.healed ? 'Found using ' + s.via : '')]));
  return rows.map((r) => r.map(cell).join(',')).join('\n');
}

// -------------------------------------------------------------- settings

function pageSettings() {
  const p = P();
  const owner = isOwner();
  const dis = owner ? '' : 'disabled';
  const e = S.ext;
  const extText = e.state === 'ready' ? `Connected as <b>${esc(e.user || '')}</b> · version ${esc(e.version)}` : e.state === 'missing' ? 'Not detected in this browser.' : e.state === 'unknown' ? 'Checking…' : 'Installed, but not signed in to this website.';
  return `<div class="ph"><h1>Settings</h1></div>
    <div class="sect"><div><h3>Project</h3><p>Each project keeps its own tests, suites and reports. ${owner ? '' : 'Only the owner can change these settings.'}</p></div>
      <div><div class="field"><label>Name</label><input type="text" data-pf="name" value="${esc(p.name)}" ${dis}></div>
      <div class="field"><label>Website address</label><input type="text" data-pf="baseUrl" value="${esc(p.baseUrl || '')}" placeholder="https://your-site.com" ${dis}><span class="muted small">Used as the default start page when recording.</span></div>
      <div class="field"><label>Colour</label><div class="swatches">${COLORS.map((c) => `<button class="sw ${p.color === c ? 'on' : ''}" style="background:${c}" data-action="color" data-c="${c}" aria-label="Colour ${c}" ${dis}></button>`).join('')}</div></div>
      ${owner ? `<div class="btnrow"><button class="btn danger" data-action="delProject">Delete project</button></div>` : ''}</div></div>
    <div class="sect"><div><h3>Members</h3><p>People who can see and edit this project's tests and reports.</p></div>
      <div>${S.members.map((m) => `<div class="member"><span class="grow"><b>${esc(m.username)}</b>${m.id === S.user.id ? ' <span class="muted">(you)</span>' : ''}</span><span class="muted">${m.role === 'owner' ? 'Owner' : 'Member'}</span>
        ${owner && m.role !== 'owner' ? `<button class="btn ghost sm" data-action="removeMember" data-id="${m.id}">Remove</button>` : ''}</div>`).join('') || '<span class="muted">Loading…</span>'}
      ${owner ? `<div class="addrow"><input type="text" id="memberName" placeholder="Username to add" autocapitalize="none"><button class="btn" data-action="addMember">Add member</button></div><span class="muted small">They need to create an account first.</span>` : ''}</div></div>
    <div class="sect"><div><h3>Running tests</h3><p>Applies to runs started from this browser.</p></div>
      <div><div class="field"><label>Wait for each element up to (seconds)</label><input type="number" id="setTimeout" min="1" max="120" value="${S.settings.timeout}" style="width:100px"></div>
      <label class="checkline"><input type="checkbox" id="setClear" ${S.settings.clearSession ? 'checked' : ''}><span>Start every test logged out<br><span class="muted small">Clears the cookies of the sites in the test. Turn this off only if a test must start with an existing login, for example when the site requires OTP or CAPTCHA.</span></span></label></div></div>
    <div class="sect"><div><h3>Chrome extension</h3><p>Recording and running tests happens in your browser through the extension.</p></div>
      <div><p style="margin:0 0 10px">${extText}</p>${e.state === 'ready' ? '' : '<button class="btn ghost" data-action="extHelp">How to connect</button>'}</div></div>
    <div class="sect"><div><h3>Backup and sharing</h3><p>Export this project's tests and suites to a file, or import tests from one. Typed passwords are not included in exports.</p></div>
      <div class="btnrow"><button class="btn ghost" data-action="exportProject">Export project</button><button class="btn ghost" data-action="import">Import tests</button></div></div>`;
}

// ---------------------------------------------------------------- actions

function newTestModal() {
  modal({
    title: 'Record a new test',
    body: `<div class="field"><label>Test name</label><input type="text" id="mName" placeholder="For example: Create order and check it in admin"></div>
      <div class="field"><label>Start page</label><input type="text" id="mUrl" value="${esc((P() && P().baseUrl) || '')}" placeholder="https://your-site.com/login"></div>
      <p class="muted small" style="margin:0 0 8px">A new tab opens on this page. The site's login is cleared first, so logging in becomes part of the test. When you stop, the test is saved to this project.</p>
      <div class="errbox" id="mErr" hidden></div>`,
    actions: [
      { label: 'Cancel', cls: 'ghost', onClick: closeModal },
      {
        label: 'Start recording',
        primary: true,
        onClick: async () => {
          const r = await extCall('record', { projectId: S.active, name: $('#mName').value, url: $('#mUrl').value.trim() });
          if (r.ok) return closeModal();
          if (r.error === 'extension-unreachable' || /not the server/.test(r.error || '')) {
            closeModal();
            return extError(r);
          }
          $('#mErr').hidden = false;
          $('#mErr').textContent = r.error;
        },
      },
    ],
  });
}

function projectModal() {
  modal({
    title: 'New project',
    body: `<div class="field"><label>Project name</label><input type="text" id="pName" placeholder="For example: Customer website"></div>
      <div class="field"><label>Website address (optional)</label><input type="text" id="pUrl" placeholder="https://your-site.com"></div><div class="errbox" id="pErr" hidden></div>`,
    actions: [
      { label: 'Cancel', cls: 'ghost', onClick: closeModal },
      { label: 'Create project', primary: true, onClick: () => createProject($('#pName').value, $('#pUrl').value, $('#pErr')) },
    ],
  });
}

async function createProject(name, baseUrl, errEl) {
  if (!name.trim()) return;
  try {
    const { project } = await api('POST', '/api/projects', { name, baseUrl: baseUrl.trim(), color: COLORS[S.projects.length % COLORS.length] });
    S.projects.push(project);
    await setActive(project.id);
    closeModal();
    go('tests');
    render();
    toast(`Project “${project.name}” created`);
  } catch (e) {
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = e.message;
    } else toast(e.message);
  }
}

function testMenu(anchor, id) {
  const t = S.tests[id];
  const others = S.projects.filter((p) => p.id !== t.projectId);
  menu(anchor, [
    { label: 'Duplicate', onClick: () => duplicateTest(id) },
    { label: 'Export', onClick: () => exportTests([t], `${slug(t.name)}.flowproof.json`) },
    ...(others.length ? ['-', { head: 'Move to project' }, ...others.map((p) => ({ label: p.name, onClick: () => moveTest(id, p.id) }))] : []),
    '-',
    { label: 'Delete', cls: 'danger', onClick: () => deleteTest(id) },
  ]);
}

async function fullTest(id) {
  return (await api('GET', '/api/tests/' + id)).test;
}

async function duplicateTest(id) {
  try {
    const t = await fullTest(id);
    const { test } = await api('POST', `/api/projects/${S.active}/tests`, { name: t.name + ' (copy)', startUrl: t.startUrl, steps: t.steps });
    S.tests[test.id] = test;
    render();
    toast('Duplicated');
  } catch (e) {
    toast(e.message);
  }
}
async function moveTest(id, projectId) {
  try {
    await api('PUT', '/api/tests/' + id, { projectId });
    delete S.tests[id];
    S.suites.forEach((s) => (s.testIds = s.testIds.filter((x) => x !== id)));
    if (route().id === id) go('tests');
    else render();
    toast(`Moved to ${S.projects.find((p) => p.id === projectId).name}`);
  } catch (e) {
    toast(e.message);
  }
}
async function deleteTest(id) {
  try {
    const t = await fullTest(id);
    await api('DELETE', '/api/tests/' + id);
    delete S.tests[id];
    S.suites.forEach((s) => (s.testIds = s.testIds.filter((x) => x !== id)));
    if (route().id === id) go('tests');
    else render();
    toast(`Deleted “${t.name}”`, async () => {
      try {
        const { test } = await api('POST', `/api/projects/${t.projectId}/tests`, { name: t.name, startUrl: t.startUrl, steps: t.steps });
        S.tests[test.id] = test;
        render();
      } catch (e) {
        toast(e.message);
      }
    });
  } catch (e) {
    toast(e.message);
  }
}

function exportTests(tests, file) {
  const clean = tests.map(({ id, name, startUrl, steps }) => ({ id, name, startUrl, steps: steps.map((s) => (s.secret ? { ...s, value: '' } : s)) }));
  download(file, JSON.stringify({ app: 'flowproof', version: 2, tests: clean }, null, 2), 'application/json');
}
function exportProject() {
  const clean = projectTests().map(({ id, name, startUrl, steps }) => ({ id, name, startUrl, steps: steps.map((s) => (s.secret ? { ...s, value: '' } : s)) }));
  const suites = S.suites.map((s) => ({ name: s.name, testIds: s.testIds }));
  download(`${slug(P().name)}.flowproof.json`, JSON.stringify({ app: 'flowproof', version: 2, project: { name: P().name, baseUrl: P().baseUrl }, tests: clean, suites }, null, 2), 'application/json');
}

async function importFile(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data.tests) ? data.tests : [];
    if (!list.length) throw new Error('No tests found in this file');
    const map = {};
    for (const t of list) {
      const { test } = await api('POST', `/api/projects/${S.active}/tests`, { name: t.name || 'Imported test', startUrl: t.startUrl || '', steps: t.steps || [] });
      map[t.id] = test.id;
      S.tests[test.id] = test;
    }
    for (const s of data.suites || []) S.suites.push((await api('POST', `/api/projects/${S.active}/suites`, { name: s.name, testIds: (s.testIds || []).map((x) => map[x]).filter(Boolean) })).suite);
    render();
    toast(`Imported ${plural(list.length, 'test')}`);
  } catch (err) {
    toast('Import failed: ' + err.message);
  }
}

// saving a test while editing it (typing is debounced)
const saveTimers = {};
function saveTest(id, now) {
  clearTimeout(saveTimers[id]);
  const run = async () => {
    const t = S.tests[id];
    if (!t) return;
    try {
      await api('PUT', '/api/tests/' + id, { name: t.name, startUrl: t.startUrl, steps: t.steps });
    } catch (e) {
      toast('Could not save: ' + e.message);
    }
  };
  if (now) return run();
  saveTimers[id] = setTimeout(run, 400);
}

function addStepMenu(anchor) {
  menu(anchor, [
    { head: 'Add a check or wait' },
    { label: 'Check text on the page', onClick: () => addStep({ type: 'assert', kind: 'text', sel: [], expected: '', label: 'Text visible on page' }) },
    { label: 'Check the URL contains…', onClick: () => addStep({ type: 'assert', kind: 'url', expected: '/', label: 'URL contains /' }) },
    { label: 'Wait', onClick: () => addStep({ type: 'wait', value: '2000', label: 'Wait 2000 ms' }) },
  ]);
}
function addStep(step) {
  const t = S.tests[route().id];
  if (!t) return;
  t.steps.push({ id: uid(), ...step });
  saveTest(t.id, true);
  render();
}

// running tests (through the extension)
async function runTests(ids, kind, name) {
  try {
    const { tests } = await api('GET', `/api/projects/${S.active}/tests?full=1`);
    const sel = ids.map((id) => tests.find((t) => t.id === id)).filter(Boolean);
    if (!sel.length) return toast('There are no tests to run');
    const r = await extCall('run', { projectId: S.active, tests: sel, kind, name, settings: S.settings }, 4000);
    if (extError(r)) return;
    toast('Run started. Watch it in the browser tab that opened.');
    extSig = '';
    setTimeout(pollExtension, 600);
  } catch (e) {
    toast(e.message);
  }
}

// ---------------------------------------------------------------- events

document.addEventListener('submit', (e) => {
  if (e.target.id === 'authForm') {
    e.preventDefault();
    submitAuth(e.target);
  }
});

document.addEventListener('click', async (e) => {
  if (!e.target.closest('#menu')) closeMenu();

  const mk = e.target.closest('[data-mk]');
  if (mk) {
    const it = menuItems[Number(mk.dataset.mk)];
    closeMenu();
    return it && it.onClick && it.onClick();
  }
  const mi = e.target.closest('[data-mi]');
  if (mi) {
    const a = modalActions[Number(mi.dataset.mi)];
    return a && a.onClick && a.onClick();
  }
  if (e.target === $('#modal')) return closeModal();

  if (e.target.closest('#projBtn')) {
    return menu($('#projBtn'), [
      { head: 'Switch project' },
      ...S.projects.map((p) => ({
        label: p.name + (p.id === S.active ? '  (current)' : '') + (p.role === 'member' ? '  · shared' : ''),
        icon: `<span class="pdot" style="background:${p.color};width:18px;height:18px;font-size:10px;border-radius:4px">${esc(p.name[0].toUpperCase())}</span>`,
        onClick: async () => {
          await setActive(p.id);
          go('tests');
          render();
        },
      })),
      '-',
      { label: 'New project…', onClick: projectModal },
      { label: 'Project settings', onClick: () => go('settings') },
    ]);
  }
  if (e.target.closest('#acctBtn')) {
    return menu($('#acctBtn'), [
      { head: 'Signed in as ' + S.user.username },
      {
        label: 'Sign out',
        onClick: async () => {
          await api('POST', '/api/auth/logout', {}).catch(() => {});
          S.user = null;
          S.projects = [];
          S.tests = {};
          extSig = '';
          ui.authMode = 'login';
          showAuth();
        },
      },
    ]);
  }

  // inline step editing buttons
  const sb = e.target.closest('[data-act]');
  if (sb && sb.tagName === 'BUTTON') {
    const t = S.tests[route().id];
    const i = Number(sb.dataset.i);
    if (!t) return;
    if (sb.dataset.act === 'del') {
      const removed = t.steps.splice(i, 1)[0];
      saveTest(t.id, true);
      render();
      return toast('Step deleted', () => {
        t.steps.splice(i, 0, removed);
        saveTest(t.id, true);
        render();
      });
    }
    if (sb.dataset.act === 'up' && i > 0) [t.steps[i - 1], t.steps[i]] = [t.steps[i], t.steps[i - 1]];
    else if (sb.dataset.act === 'down' && i < t.steps.length - 1) [t.steps[i + 1], t.steps[i]] = [t.steps[i], t.steps[i + 1]];
    else return;
    saveTest(t.id, true);
    return render();
  }

  const b = e.target.closest('[data-action]');
  if (!b) return;
  const id = b.dataset.id;
  switch (b.dataset.action) {
    case 'authMode':
      ui.authMode = b.dataset.m;
      return showAuth();
    case 'nav':
      return go(b.dataset.to);
    case 'openTest':
      return go('tests/' + id);
    case 'openRun':
      return go('runs/' + id);
    case 'newTest':
      return newTestModal();
    case 'newSuite':
      return suiteModal(null);
    case 'filter':
      ui.filter = b.dataset.f;
      return render();
    case 'tab':
      ui.tab = b.dataset.t;
      return render();
    case 'run':
      return runTests([id], 'single', (S.tests[id] || {}).name);
    case 'runAll':
      return runTests(projectTests().map((t) => t.id), 'all', 'All tests');
    case 'runSuite': {
      const s = S.suites.find((x) => x.id === id);
      return runTests(s.testIds.filter((x) => S.tests[x]), 'suite', s.name);
    }
    case 'rerun': {
      const bt = S.runFull[id];
      return runTests(bt.results.map((r) => r.testId).filter((x) => S.tests[x]), bt.kind, bt.name);
    }
    case 'stopRun':
      return extCall('stopRun');
    case 'stopRec':
      return extCall('stopRecording');
    case 'focusRec':
      return extCall('focusRecording');
    case 'extHelp':
      return extHelp(S.ext.state === 'missing' ? 'missing' : 'signedout', S.ext.state === 'otherserver' ? 'The extension is signed in to a different website.' : '');
    case 'copyOrigin': {
      const inp = $('#copyOrigin');
      inp.select();
      try {
        await navigator.clipboard.writeText(inp.value);
        toast('Copied');
      } catch (err) {
        /* selected for manual copy */
      }
      return;
    }
    case 'testMenu':
      return testMenu(b, id);
    case 'suiteMenu':
      return menu(b, [
        { label: 'Edit suite', onClick: () => suiteModal(S.suites.find((x) => x.id === id)) },
        {
          label: 'Delete suite',
          cls: 'danger',
          onClick: async () => {
            try {
              await api('DELETE', '/api/suites/' + id);
              S.suites = S.suites.filter((x) => x.id !== id);
              render();
              toast('Suite deleted');
            } catch (err) {
              toast(err.message);
            }
          },
        },
      ]);
    case 'addStep':
      return addStepMenu(b);
    case 'createFirstProject':
      return createProject($('#npName').value, $('#npUrl').value, $('#npErr'));
    case 'color':
      if (!isOwner()) return;
      P().color = b.dataset.c;
      render();
      return api('PATCH', '/api/projects/' + S.active, { color: b.dataset.c }).catch((err) => toast(err.message));
    case 'addMember': {
      const name = $('#memberName').value.trim();
      if (!name) return;
      try {
        await api('POST', `/api/projects/${S.active}/members`, { username: name });
        S.members = (await api('GET', `/api/projects/${S.active}/members`)).members;
        P().members = S.members.length;
        render();
        toast(`${name} added`);
      } catch (err) {
        toast(err.message);
      }
      return;
    }
    case 'removeMember':
      try {
        await api('DELETE', `/api/projects/${S.active}/members/${id}`);
        S.members = S.members.filter((m) => m.id !== id);
        P().members = S.members.length;
        render();
        toast('Member removed');
      } catch (err) {
        toast(err.message);
      }
      return;
    case 'delProject': {
      const p = P();
      return modal({
        title: `Delete “${p.name}”?`,
        body: '<p class="muted" style="margin:4px 0 8px">All tests, suites and reports in this project, for every member, will be permanently deleted. This cannot be undone.</p>',
        actions: [
          { label: 'Cancel', cls: 'ghost', onClick: closeModal },
          {
            label: 'Delete project',
            cls: 'stop',
            onClick: async () => {
              try {
                await api('DELETE', '/api/projects/' + p.id);
                S.projects = S.projects.filter((x) => x.id !== p.id);
                closeModal();
                if (S.projects.length) await setActive(S.projects[0].id);
                else S.active = null;
                go('tests');
                render();
                toast('Project deleted');
              } catch (err) {
                toast(err.message);
              }
            },
          },
        ],
      });
    }
    case 'exportProject':
      return exportProject();
    case 'import':
      return $('#importFile').click();
    case 'dlHtml': {
      const bt = S.runFull[id];
      return download(`report-${slug(batchTitle(bt))}-${new Date(bt.at).toISOString().slice(0, 10)}.html`, await buildReportDoc(bt), 'text/html');
    }
    case 'dlCsv': {
      const bt = S.runFull[id];
      return download(`report-${slug(batchTitle(bt))}-${new Date(bt.at).toISOString().slice(0, 10)}.csv`, buildCsv(bt), 'text/csv');
    }
    case 'print':
      document.querySelectorAll('details.case').forEach((d) => (d.open = true));
      return window.print();
    case 'delRun':
      try {
        await api('DELETE', '/api/runs/' + id);
        S.runs = S.runs.filter((x) => x.id !== id);
        delete S.runFull[id];
        go('runs');
        render();
        toast('Report deleted');
      } catch (err) {
        toast(err.message);
      }
      return;
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') {
    ui.q = e.target.value;
    $('#list').innerHTML = listRows(projectTests().sort((a, b) => b.created - a.created));
  }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'importFile') return importFile(el);
  if (el.id === 'setTimeout') {
    S.settings.timeout = Math.min(120, Math.max(1, Number(el.value) || 10));
    localStorage.setItem('fp.settings', JSON.stringify(S.settings));
    return toast('Saved');
  }
  if (el.id === 'setClear') {
    S.settings.clearSession = el.checked;
    localStorage.setItem('fp.settings', JSON.stringify(S.settings));
    return toast('Saved');
  }
  if (el.dataset.pf) {
    if (!isOwner()) return;
    const p = P();
    const v = el.value.trim();
    if (el.dataset.pf === 'name' && !v) return render();
    p[el.dataset.pf] = v;
    try {
      await api('PATCH', '/api/projects/' + S.active, { [el.dataset.pf]: v });
      render();
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  if (el.id === 'title') {
    const t = S.tests[route().id];
    if (t && el.value.trim()) {
      t.name = el.value.trim();
      saveTest(t.id, true);
    }
    return;
  }
  const act = el.dataset.act;
  if (!act) return;
  const t = S.tests[route().id];
  const step = t && t.steps[Number(el.dataset.i)];
  if (!step) return;
  if (act === 'value') {
    step.value = el.value;
    if (step.type === 'wait') step.label = `Wait ${el.value} ms`;
    if (step.type === 'goto') step.label = el.value;
    if (step.type === 'switch') step.label = `Switch to ${step.tab || 'T1'} (${hostOf(el.value)})`;
  }
  if (act === 'expected') {
    step.expected = el.value;
    step.label = (step.kind === 'url' ? 'URL contains ' : 'Text visible: ') + el.value.slice(0, 40);
  }
  if (act === 'kind') step.kind = el.value;
  saveTest(t.id, true);
  if (act === 'kind') render();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeMenu();
    if (!$('#modal').hidden) closeModal();
  }
  if (e.key === 'Enter' && !$('#modal').hidden && e.target.tagName === 'INPUT' && e.target.type === 'text') {
    const i = modalActions.findIndex((a) => a.primary);
    if (i >= 0) modalActions[i].onClick();
  }
  if (e.key === '/' && S.user && !typing() && $('#q')) {
    e.preventDefault();
    $('#q').focus();
  }
  if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('trow')) e.target.click();
  if (e.key === 'Enter' && e.target.id === 'title') e.target.blur();
});

// -------------------------------------------------------------------- start

async function boot() {
  try {
    if (!S.user) S.user = (await api('GET', '/api/me')).user;
  } catch (e) {
    S.user = null;
    return showAuth();
  }
  try {
    await loadProjects();
    await ensureRoute();
  } catch (e) {
    toast(e.message);
  }
  render();
  pollExtension();
}
setInterval(pollExtension, 1500);
document.addEventListener('visibilitychange', () => !document.hidden && pollExtension());
boot();
