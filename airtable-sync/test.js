// node --test        (from this folder; or: npm test)
// Runs the sync against a mock Airtable and the Record Monitor in demo mode, both on 127.0.0.1.
// Nothing here reaches the real base, the internet or a real deck.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const S = require('./sync');
const mock = require('./mock-airtable');

const MON_DIR = path.join(__dirname, '..', 'record-monitor');
const PORT = 3190 + Math.floor(Math.random() * 200);
const MON = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-sync-test-'));
let monitor;
const J = { 'Content-Type': 'application/json' };
const post = (p, b) => fetch(MON + p, { method: 'POST', headers: J, body: JSON.stringify(b) }).then(r => r.json());
const state = () => fetch(MON + '/api/state').then(r => r.json());
const sleep = ms => new Promise(r => setTimeout(r, ms));
// run sync.js as a program (not spawnSync: the mock Airtable lives in this process and must keep answering)
const run = (argv, env) => new Promise(resolve => {
  const c = spawn(process.execPath, [path.join(__dirname, 'sync.js'), ...argv], { env });
  let stdout = '', stderr = '';
  c.stdout.on('data', d => { stdout += d; }); c.stderr.on('data', d => { stderr += d; });
  c.on('close', status => resolve({ status, stdout, stderr }));
});
const quiet = async fn => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };

function cfgFor(at, over = {}) {
  return S.merge(S.merge(S.DEFAULTS, { monitorUrl: MON, airtable: { baseId: 'appTESTTESTTEST00', apiUrl: at.url }, pullMinutes: 15, heartbeatMinutes: 10 }), over);
}
const syncFor = (at, over, opts = {}) => { const cfg = cfgFor(at, over); return new S.Sync(cfg, new S.Airtable(cfg, 'test-token', !!opts.dry), new S.Monitor(MON, !!opts.dry), opts); };

test.before(async () => {
  const c = JSON.parse(fs.readFileSync(path.join(MON_DIR, 'config.example.json'), 'utf8'));
  c.httpPort = PORT;
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify(c, null, 2));
  monitor = spawn(process.execPath, [path.join(MON_DIR, 'server.js'), path.join(tmp, 'config.json'), '--demo'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await state(); return; } catch { await sleep(200); } }
  throw new Error('the monitor did not start in demo mode');
});
test.after(() => { if (monitor) monitor.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

// ---------- the plan, worked out from the tables ----------
const rows = (t, map) => t.map(r => ({ id: r.id, f: Object.fromEntries(Object.entries(map).map(([k, n]) => [k, r.fields[n]])) }));
function dataFrom(tables) {
  const T = S.DEFAULTS.tables;
  return { days: rows(tables['Record days'], T.recordDays.fields), plans: rows(tables['Record plans'], T.plans.fields), loads: rows(tables['Tape loads'], T.loads.fields), tapes: rows(tables['Tape assignments'], T.tapes.fields) };
}

test('a record day runs past midnight: 02:00 still belongs to the day before', () => {
  assert.equal(S.showDate(new Date(2026, 11, 19, 23, 30), '06:00'), '2026-12-19');
  assert.equal(S.showDate(new Date(2026, 11, 20, 2, 0), '06:00'), '2026-12-19');
  assert.equal(S.showDate(new Date(2026, 11, 20, 6, 0), '06:00'), '2026-12-20');
});

test("today's day, its load and tapes; an earlier day not offloaded holds its load; today doesn't until it rolls", () => {
  const now = new Date(); now.setHours(14, 0, 0, 0);
  const p = S.buildPlan(dataFrom(mock.sampleTables(now)), S.DEFAULTS, now);
  assert.equal(p.day.name, 'Day 3'); assert.equal(p.day.plan, 'Stream Day'); assert.equal(p.day.load, 2); assert.equal(p.day.offload, 'Not yet');
  assert.deepEqual(p.holds, [{ load: 1, day: 'Day 2', status: 'Not yet' }]);
  assert.deepEqual(p.tapes.map(t => t.tapeNo), [1, 2, 3, 4]); assert.equal(p.tapes[3].records, '');
  const t2 = mock.sampleTables(now); t2['Record days'][2].fields.Offload = 'Recording';
  assert.deepEqual(S.buildPlan(dataFrom(t2), S.DEFAULTS, now).holds.map(h => h.day), ['Day 3', 'Day 2']);
});

test('nothing that looks like an address, a link or a key goes into the Problem field', () => {
  const t = S.plain('HD 01 at 172.16.20.31:9993 see http://10.0.0.5:3000/control token patAbCdEfGhIjKlMn.0123456789');
  assert.ok(!/\d+\.\d+\.\d+\.\d+/.test(t) && !/http/.test(t) && !/patAbC/.test(t), t);
});

// ---------- against the monitor (demo) and the mock Airtable ----------
test('one round: plan on the monitor, labels on stopped decks only, status row written, nothing else', async () => {
  const at = await mock.start();
  try {
    await post('/api/cmd', { action: 'stop', targets: [{ id: 'hd01' }, { id: 'hd02' }] });
    await sleep(600);
    const sync = syncFor(at);
    await quiet(() => sync.round({ pullNow: true, force: true }));
    const s = await state();
    assert.equal(s.plan.source, 'Airtable'); assert.equal(s.plan.day.name, 'Day 3'); assert.equal(s.plan.day.load, 2);
    assert.deepEqual(s.plan.holds, [{ load: 1, day: 'Day 2', status: 'Not yet' }]);
    const label = id => s.devices.find(d => d.id === id).label;
    assert.equal(label('hd01'), 'CAMERA 1 · WIDE'); assert.equal(label('hd02'), 'CAMERA 2 · DEALER');
    assert.equal(label('hd03'), '', 'HD 03 is recording: its label waits');
    assert.equal(label('hd04'), '', 'tape 4 records nothing in this plan');
    // Airtable: exactly one write, to the Record monitor row
    assert.equal(at.writes.length, 1);
    const w = at.writes[0];
    assert.equal(w.table, 'Monitors'); assert.equal(w.id, 'recMon00000000002'); assert.equal(w.fields.State, 'On');
    assert.ok(!Number.isNaN(Date.parse(w.fields['Last polled'])));
    assert.match(w.fields.Problem, /in alarm|Check|Drives show/); assert.ok(!/\d+\.\d+\.\d+\.\d+/.test(w.fields.Problem), w.fields.Problem);
    assert.equal(at.tables['Record days'][2].fields.Offload, 'Not yet', 'the day is not touched unless markRecording is on');
    // the Format check on the monitor now warns about the load that isn't offloaded (the demo drives show Load 1)
    const usb = s.devices.find(d => d.id === 'hd01').slots.find(x => x.mounted);
    const check = await post('/api/format/check', { filesystem: 'exFAT', load: 2, targets: [{ id: 'hd01', slots: [{ device: usb.device, name: 'DCK01_LOAD2' }] }] });
    assert.ok(check.warnings.some(x => x.key.startsWith('plan-hold:1:Day 2')), JSON.stringify(check.warnings));

    // second round: HD 03 has stopped, so its label goes on; a label typed by hand is left alone
    await post('/api/cmd', { action: 'stop', targets: [{ id: 'hd03' }] });
    await post('/api/label', { id: 'hd02', label: 'my own name' });
    await sleep(600);
    await quiet(() => sync.round({ pullNow: true }));
    const s2 = await state();
    assert.equal(s2.devices.find(d => d.id === 'hd03').label, 'CAMERA 3 · FLOP');
    assert.equal(s2.devices.find(d => d.id === 'hd02').label, 'MY OWN NAME');
  } finally { await at.close(); await post('/api/cmd', { action: 'record', targets: [{ id: 'hd01' }, { id: 'hd02' }, { id: 'hd03' }] }); for (const id of ['hd01', 'hd02', 'hd03']) await post('/api/label', { id, label: '' }); }
});

test('markRecording: "Not yet" becomes "Recording" once, when decks are rolling, and never anything else', async () => {
  const at = await mock.start();
  try {
    const sync = syncFor(at, { status: { markRecording: true }, labels: { set: false } });
    await quiet(() => sync.round({ pullNow: true, force: true }));
    await quiet(() => sync.round({ pullNow: true }));
    const dayWrites = at.writes.filter(w => w.table === 'Record days');
    assert.deepEqual(dayWrites.map(w => [w.id, w.fields]), [['recDay00000000003', { Offload: 'Recording' }]]);
    for (const w of at.writes) assert.ok(!JSON.stringify(w.fields).includes('Ready to offload'));
    await assert.rejects(() => sync.at.update('recordDays', 'recDay00000000003', { offload: 'Ready to offload' }), /never sets/);
  } finally { await at.close(); }
});

test('dry run changes nothing, on Airtable or on the monitor', async () => {
  const at = await mock.start();
  try {
    await post('/api/plan', { clear: true });
    await post('/api/cmd', { action: 'stop', targets: [{ id: 'hd05' }] }); await sleep(500);
    const sync = syncFor(at, { status: { markRecording: true } }, { dry: true });
    await quiet(() => sync.round({ pullNow: true, force: true }));
    assert.equal(at.writes.length, 0);
    const s = await state();
    assert.equal(s.plan, null); assert.equal(s.devices.find(d => d.id === 'hd05').label, '');
  } finally { await at.close(); await post('/api/cmd', { action: 'record', targets: [{ id: 'hd05' }] }); }
});

test('Airtable down or the token wrong: the monitor is told the plan could not be checked; nothing throws', async () => {
  const at = await mock.start();
  try {
    const cfg = cfgFor(at), sync = new S.Sync(cfg, new S.Airtable(cfg, 'wrong-token', false), new S.Monitor(MON, false));
    await quiet(() => sync.round({ pullNow: true, force: true }));
    assert.match(sync.atError, /refused the token/);
    const s = await state();
    assert.match(s.plan.problem, /refused the token/); assert.equal(s.plan.day, null);
    const usb = s.devices.find(d => d.id === 'hd01').slots.find(x => x.mounted);
    const check = await post('/api/format/check', { filesystem: 'exFAT', load: 2, targets: [{ id: 'hd01', slots: [{ device: usb.device, name: 'DCK01_LOAD2' }] }] });
    assert.ok(check.warnings.some(x => x.key.startsWith('plan-unknown')), JSON.stringify(check.warnings));
    assert.equal(at.writes.length, 0);
  } finally { await at.close(); await post('/api/plan', { clear: true }); }
});

test('the monitor not running: Airtable is told so in plain words', async () => {
  const at = await mock.start();
  try {
    const cfg = cfgFor(at, { monitorUrl: 'http://127.0.0.1:9' });
    const sync = new S.Sync(cfg, new S.Airtable(cfg, 'test-token', false), new S.Monitor(cfg.monitorUrl, false));
    await quiet(() => sync.round({ pullNow: true, force: true }));
    assert.equal(at.writes.length, 1);
    assert.equal(at.writes[0].fields.Problem, 'The Record Monitor is not answering on its PC.');
  } finally { await at.close(); }
});

test('no "Record monitor" row: nothing is written until --setup adds it', async () => {
  const tables = mock.sampleTables(); tables.Monitors.pop();
  const at = await mock.start({ tables });
  try {
    const sync = syncFor(at, { labels: { set: false } });
    await quiet(() => sync.round({ pullNow: true, force: true }));
    assert.equal(at.writes.length, 0);
    fs.writeFileSync(path.join(tmp, 'sync-config.json'), JSON.stringify({ monitorUrl: MON, airtable: { baseId: 'appTESTTESTTEST00', apiUrl: at.url } }));
    const r = await run(['--config', path.join(tmp, 'sync-config.json'), '--setup'], Object.assign({}, process.env, { AIRTABLE_TOKEN: 'test-token' }));
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Added the "Record monitor" row/);
    assert.deepEqual(at.writes.map(w => [w.method, w.table, w.fields]), [['POST', 'Monitors', { Name: 'Record monitor', State: 'Off' }]]);
  } finally { await at.close(); await post('/api/plan', { clear: true }); }
});

test('the command line: --once reads the plan, writes the row On and then Off, and exits 0', async () => {
  const at = await mock.start();
  try {
    fs.writeFileSync(path.join(tmp, 'sync-config3.json'), JSON.stringify({ monitorUrl: MON, airtable: { baseId: 'appTESTTESTTEST00', apiUrl: at.url }, labels: { set: false } }));
    const r = await run(['--config', path.join(tmp, 'sync-config3.json'), '--once'], Object.assign({}, process.env, { AIRTABLE_TOKEN: 'test-token' }));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /Airtable: Day 3 · Main Event Day 3 · Stream Day · Load 2 · Not yet/);
    assert.deepEqual(at.writes.map(w => w.fields.State), ['On', 'Off']);
    assert.ok(!r.stdout.includes('test-token'), 'the token is never printed');
  } finally { await at.close(); await post('/api/plan', { clear: true }); }
});

test('the command line: --once with no token says what to do and changes nothing', async () => {
  fs.writeFileSync(path.join(tmp, 'sync-config2.json'), JSON.stringify({ monitorUrl: MON, airtable: { baseId: 'appTESTTESTTEST00', tokenFile: 'nope.txt' } }));
  const env = Object.assign({}, process.env); delete env.AIRTABLE_TOKEN;
  const r = await run(['--config', path.join(tmp, 'sync-config2.json'), '--once'], env);
  assert.equal(r.status, 1); assert.match(r.stderr, /No Airtable token/);
});
