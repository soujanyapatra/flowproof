// Browser test of the website: sign-up, projects, tests, reports, members and the extension bridge.
process.env.AUTH_SECRET = 'test-auth-secret-0123456789abcdef';
process.env.SECRETS_KEY = 'test-secrets-key-0123456789abcdef';
process.env.INVITE_CODE = 'let-me-in';
delete process.env.DATABASE_URL; delete process.env.PGLITE_DIR;
import fs from 'node:fs'; import { spawn } from 'node:child_process';
const { createServer } = await import('../scripts/dev-server.mjs');
const { closeDb } = await import('../lib/db.js');
const out = process.argv[2]; if (out) fs.mkdirSync(out, { recursive: true });
const server = createServer(); await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9335', '--user-data-dir=/tmp/fp-web-profile', '--window-size=1360,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let ws, id = 0; const pend = new Map(); const errors = [];
for (let i = 0; i < 40; i++) { try { const l = await (await fetch('http://127.0.0.1:9335/json')).json(); const p = l.find((t) => t.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception ? d.params.exceptionDetails.exception.description : d.params.exceptionDetails.text); }; break; } } catch {} await sleep(250); }
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails)); return r.result.result.value; };
const waitFor = async (expr, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await ev(expr)) return true; } catch {} await sleep(120); } return false; };
const shot = async (name) => { if (!out) return; const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
const nav = async (url) => { await cdp('Page.navigate', { url }); await sleep(700); };
const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
const setv = (sel, v) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
const fpApi = (method, path, body) => ev(`fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'content-type':'application/json','x-fp-csrf':'1'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}}).then(async r=>({status:r.status,data:await r.json()}))`);
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
try {
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 900, deviceScaleFactor: 1, mobile: false });
  await nav(base + '/');
  ok(await waitFor(`!document.querySelector('#auth').hidden && document.querySelector('#authForm')`), 'signed-out visitors see the sign-in screen');
  await shot('01-signin');
  await click('[data-action=authMode][data-m=register]');
  ok(await waitFor(`!!document.querySelector('#ai')`), 'the create-account form asks for an invite code');
  await shot('02-register');
  await ev(`(()=>{const f=document.querySelector('#authForm');f.username.value='alice';f.password.value='password123';f.invite.value='wrong';f.requestSubmit()})()`);
  ok(await waitFor(`!document.querySelector('#authErr').hidden && /invite code/i.test(document.querySelector('#authErr').textContent)`), 'a wrong invite code shows an error');
  await ev(`(()=>{const f=document.querySelector('#authForm');f.invite.value='let-me-in';f.requestSubmit()})()`);
  ok(await waitFor(`!document.querySelector('#app').hidden && /Create your first project/.test(document.querySelector('#page').textContent)`), 'after sign-up the user is asked to create a first project');
  await shot('03-first-project');
  await setv('#npName', 'Customer shop'); await setv('#npUrl', 'https://shop.example.com');
  await click('[data-action=createFirstProject]');
  ok(await waitFor(`/Record test/.test(document.querySelector('#page').textContent) && /Customer shop/.test(document.querySelector('#projBtn').textContent)`), 'the project is created and becomes active');
  const pid = await ev(`localStorage.getItem('fp.active')`);

  // seed data through the API
  const steps = [{ id: 's1', type: 'goto', tab: 'T1', host: 'shop.example.com', value: 'https://shop.example.com/login', label: 'https://shop.example.com/login' }, { id: 's2', type: 'type', tab: 'T1', host: 'shop.example.com', label: 'Email address', value: 'qa@example.com', sel: [] }, { id: 's3', type: 'type', tab: 'T1', host: 'shop.example.com', label: 'Password', value: 'Sup3rSecret!', secret: true, sel: [] }, { id: 's4', type: 'click', tab: 'T1', host: 'shop.example.com', label: 'Sign in', sel: [] }, { id: 's5', type: 'assert', kind: 'text', tab: 'T1', host: 'shop.example.com', expected: 'Dashboard', label: 'Text visible: Dashboard', sel: [] }];
  const t1 = (await fpApi('POST', `/api/projects/${pid}/tests`, { name: 'Login as customer', startUrl: 'https://shop.example.com/login', steps })).data.test;
  const t2 = (await fpApi('POST', `/api/projects/${pid}/tests`, { name: 'Create order, check in admin', startUrl: 'https://shop.example.com/login', steps: [...steps, { id: 's6', type: 'switch', tab: 'T2', host: 'admin.example.com', value: 'https://admin.example.com/login', label: 'Switch to T2 (admin.example.com)' }] })).data.test;
  await fpApi('POST', `/api/projects/${pid}/suites`, { name: 'Smoke tests', testIds: [t1.id, t2.id] });
  const res = (t, st, err) => ({ testId: t.id, name: t.name, startUrl: t.startUrl, status: st, startedAt: Date.now() - 60000, durationMs: 6400, error: err || '', finalUrl: 'https://admin.example.com/orders', steps: t.steps.map((s, i) => ({ type: s.type, kind: s.kind || '', label: s.label, tab: s.tab, host: s.host, status: err && i === t.steps.length - 1 ? 'failed' : 'passed', ms: 300 + i * 200, ...(err && i === t.steps.length - 1 ? { error: err } : {}) })), hasShot: !!err });
  const run = (await fpApi('POST', `/api/projects/${pid}/runs`, { kind: 'suite', name: 'Smoke tests', at: Date.now() - 60000, durationMs: 21000, results: [res(t1, 'passed'), res(t2, 'failed', 'Expected text "Pending" but the element shows "Approved"')] })).data;
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await fpApi('POST', `/api/runs/${run.id}/shots`, { testId: t2.id, data: tinyPng });
  await cdp('Page.reload'); await sleep(900); await nav(base + '/#/tests');
  ok(await waitFor(`document.querySelectorAll('#list .trow').length === 2`), 'the test list shows the saved tests');
  ok(await ev(`!document.body.innerText.includes('Sup3rSecret!') && !document.documentElement.innerHTML.includes('Sup3rSecret!')`), 'typed passwords never appear in the test list page');
  await shot('04-tests');
  await ev(`document.querySelector('[data-action=openTest][data-id="${t1.id}"]').click()`);
  ok(await waitFor(`!!document.querySelector('.steps') && document.querySelectorAll('.step').length >= 5`), 'opening a test shows its steps');
  ok(await ev(`[...document.querySelectorAll('.step input[type=password]')].some(i=>i.value==='Sup3rSecret!')`), 'the test page loads the decrypted password into a masked field for editing');
  await shot('05-test-detail');
  // edit the title and a step, then reload and check it was saved
  await setv('#title', 'Customer login'); await sleep(500);
  await setv('.step input[data-act=value][data-i="1"]', 'changed@example.com'); await sleep(700);
  const saved = (await fpApi('GET', `/api/tests/${t1.id}`)).data.test;
  console.log('   saved:', saved.name, '|', saved.steps[1].value, '|', saved.steps[2].value);
  ok(saved.name === 'Customer login' && saved.steps[1].value === 'changed@example.com' && saved.steps[2].value === 'Sup3rSecret!', 'edits are saved to the server and the password is kept');

  // runs and reports
  await nav(base + '/#/runs');
  ok(await waitFor(`document.querySelectorAll('#page .trow').length === 1`), 'the runs page lists the report');
  await click('#page .trow');
  ok(await waitFor(`!!document.querySelector('.report') && document.querySelector('.shot')`), 'the report page shows results and the failure screenshot');
  ok(await ev(`/Expected text "Pending"/.test(document.querySelector('.report').innerText)`), 'the report shows why the test failed');
  await shot('06-report');
  await nav(base + '/#/suites');
  ok(await waitFor(`/Smoke tests/.test(document.querySelector('#page').innerText)`), 'the suite is listed');
  await shot('07-suites');

  // sharing: add a member
  const bob = await ev(`fetch('/api/auth/register',{method:'POST',credentials:'omit',headers:{'content-type':'application/json'},body:JSON.stringify({username:'bob',password:'password456',invite:'let-me-in'})}).then(r=>r.status)`);
  await nav(base + '/#/settings');
  ok(await waitFor(`!!document.querySelector('#memberName')`), 'the owner sees the members section');
  await setv('#memberName', 'bob'); await click('[data-action=addMember]');
  ok(await waitFor(`/bob/.test(document.querySelector('#page').innerText)`), 'the owner can add a member by username');
  await shot('08-settings');

  // the extension is not installed: actions explain what to do
  await nav(base + '/#/tests');
  await waitFor(`document.querySelector('#list')`);
  await click('[data-action=newTest]');
  await setv('#mName', 'New flow'); await click('[data-mi="1"]');
  ok(await waitFor(`!document.querySelector('#modal').hidden && /Install the FlowProof extension/.test(document.querySelector('#modal').innerText)`, 7000), 'recording without the extension explains how to install and connect it');
  await shot('09-extension-help');
  await click('[data-mi="0"]');

  // fake extension: answers the same postMessage protocol as the real content script
  await ev(`(()=>{window.__cmds=[];window.addEventListener('message',e=>{const d=e.data;if(e.source!==window||!d||d.fp!=='req')return;window.__cmds.push({cmd:d.cmd,payload:d.payload});let res={ok:true};if(d.cmd==='ping')res={ok:true,installed:true,version:'0.8.0',connected:true,serverMatches:true,user:'alice'};if(d.cmd==='status')res={ok:true,recording:window.__rec||null,run:window.__run||null,error:''};window.postMessage({fp:'res',id:d.id,res},location.origin)})})()`);
  ok(await waitFor(`/Extension connected as alice/.test(document.querySelector('#extState').innerText)`, 5000), 'the sidebar shows when the extension is connected');
  await click('[data-action=newTest]'); await setv('#mName', 'Flow A'); await setv('#mUrl', 'https://shop.example.com/'); await click('[data-mi="1"]');
  await waitFor(`window.__cmds.some(c=>c.cmd==='record')`);
  const rec = await ev(`window.__cmds.find(c=>c.cmd==='record').payload`);
  ok(rec.projectId === pid && rec.name === 'Flow A' && rec.url === 'https://shop.example.com/', 'Record test asks the extension to record for this project');
  await ev(`window.__rec={name:'Flow A',steps:3}`);
  ok(await waitFor(`!document.querySelector('#banner').hidden && /Recording “Flow A”/.test(document.querySelector('#banner').innerText)`, 5000), 'the recording banner appears while the extension records');
  await shot('10-recording');
  await ev(`window.__rec=null`);
  await sleep(2200);
  await ev(`document.querySelector('[data-action=run][data-id="${t2.id}"]') || document.querySelector('#list .trow')`);
  await nav(base + '/#/tests');
  await waitFor(`document.querySelector('#list')`);
  await ev(`document.querySelector('[data-action=run][data-id="${t1.id}"]').click()`);
  await waitFor(`window.__cmds.some(c=>c.cmd==='run')`, 6000);
  const runCmd = await ev(`window.__cmds.find(c=>c.cmd==='run').payload`);
  ok(runCmd.projectId === pid && runCmd.kind === 'single' && runCmd.tests.length === 1 && runCmd.tests[0].id === t1.id, 'Run sends the test to the extension with its project');
  ok(runCmd.tests[0].steps.find((s) => s.secret).value === 'Sup3rSecret!', 'the extension receives the decrypted password to type');
  ok(runCmd.settings.timeout === 10 && runCmd.settings.clearSession === true, 'run settings are passed along');
  await ev(`window.__run={testId:'${t1.id}',name:'Customer login',current:2,index:0,total:1,results:[{status:'passed'},{status:'passed'},{status:'running'},{status:'pending'},{status:'pending'}]}`);
  ok(await waitFor(`!document.querySelector('#banner').hidden && /Running “Customer login”/.test(document.querySelector('#banner').innerText)`, 5000), 'the running banner shows live progress from the extension');
  await ev(`window.__run=null`);

  // sign out and back in
  await click('#acctBtn'); await click('#menu [data-mk="1"]');
  ok(await waitFor(`!document.querySelector('#auth').hidden`), 'sign out returns to the sign-in screen');
  await nav(base + '/#/tests');
  ok(await waitFor(`!document.querySelector('#auth').hidden`), 'protected pages need a sign-in after signing out');
  await ev(`(()=>{const f=document.querySelector('#authForm');f.username.value='alice';f.password.value='wrong-pass';f.requestSubmit()})()`);
  ok(await waitFor(`/Wrong username or password/.test(document.querySelector('#authErr').textContent)`), 'wrong password shows an error');
  await ev(`(()=>{const f=document.querySelector('#authForm');f.password.value='password123';f.requestSubmit()})()`);
  ok(await waitFor(`!document.querySelector('#app').hidden && document.querySelectorAll('#list .trow').length === 2`), 'signing in again restores the tests');
  // a second user sees only shared projects
  const b = await ev(`fetch('/api/auth/logout',{method:'POST',headers:{'x-fp-csrf':'1'}}).then(()=>fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'bob',password:'password456'})})).then(r=>r.status)`);
  await cdp('Page.reload'); await sleep(900); await nav(base + '/#/settings');
  ok(await waitFor(`!document.querySelector('#app').hidden && /Customer shop/.test(document.querySelector('#projBtn').innerText)`), 'a member sees the shared project');
  ok(await ev(`!document.querySelector('[data-action=delProject]') && !document.querySelector('#memberName')`), 'a member cannot delete the project or add members');
  await shot('11-member-settings');
} catch (e) { console.log('ERROR', e.message); fails++; }
console.log('page errors:', errors.length ? errors.join(' | ') : 'none'); if (errors.length) fails++;
chrome.kill(); server.close(); await closeDb(); console.log(fails ? `${fails} FAILURE(S)` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
