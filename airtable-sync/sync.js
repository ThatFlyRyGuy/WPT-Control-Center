#!/usr/bin/env node
// Airtable ↔ Record Monitor sync. Runs beside the Record Monitor on the same PC.
//
//   In  (Airtable → monitor): today's record day (show, plan, load, offload status) shown on the Control
//       page and used in the Format load check; the source label of each deck from the day's tape list;
//       optionally the show name.
//   Out (monitor → Airtable): one row in the Monitors table (State, Last polled, Problem), and optionally
//       today's Offload status from "Not yet" to "Recording" when the decks roll.
//
// It never sends Record, Stop or Format, never changes a setting, and never sets a day to
// "Ready to offload" (that status emails the DIT). If Airtable or the internet is down, the monitor
// carries on exactly as before and says the plan is out of date.
//
// No dependencies: Node 18.15 or newer.   node sync.js --help
'use strict';
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

const DEFAULTS = {
  monitorUrl: 'http://127.0.0.1:3000',
  airtable: { baseId: '', apiUrl: 'https://api.airtable.com/v0', tokenFile: 'airtable-token.txt' },
  tables: {
    recordDays: { table: 'Record days', fields: { name: 'Record day', run: 'Run', dayNo: 'Day no', date: 'Date', show: 'Show', plan: 'Record plan', load: 'Tape load', offload: 'Offload' } },
    plans: { table: 'Record plans', fields: { name: 'Plan' } },
    loads: { table: 'Tape loads', fields: { name: 'Load' } },
    tapes: { table: 'Tape assignments', fields: { tapeNo: 'Tape no', plan: 'Record plan', records: 'Records' } },
    monitors: { table: 'Monitors', fields: { name: 'Name', state: 'State', lastPolled: 'Last polled', problem: 'Problem' }, row: 'Record monitor' },
  },
  run: '',                 // only days of this run (the Run field), e.g. "Wynn December 2026"; empty = any
  dayStartsAt: '06:00',    // a record day runs from this time to the same time next morning (PC clock)
  pullMinutes: 15,         // how often the plan is read from Airtable
  heartbeatMinutes: 10,    // how often the Monitors row is written when nothing has changed
  labels: { set: true, onlyWhenStopped: true, clearUnassigned: false, tapeToDeck: {} },
  showName: { set: false, template: '{show}' },
  status: { heartbeat: true, markRecording: false },
  offload: { safe: ['Offloaded', 'No record'], notStarted: 'Not yet', recording: 'Recording', never: ['Ready to offload'] },
  holdDays: 14,            // how far back a day that isn't offloaded still counts
};

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(def, got) {
  const out = Array.isArray(def) ? def.slice() : Object.assign({}, def);
  for (const [k, v] of Object.entries(isObj(got) ? got : {})) out[k] = isObj(v) && isObj(def[k]) ? merge(def[k], v) : v;
  return out;
}
const stamp = () => new Date().toTimeString().slice(0, 8);
const say = (...a) => console.log(stamp(), ...a);
const pad = n => String(n).padStart(2, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// nothing that looks like an address, a link or a key may go into Airtable's Problem field
const plain = t => String(t || '').replace(/https?:\/\/\S+/gi, '(address)').replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, '(address)').replace(/\b(pat|key)[A-Za-z0-9.]{10,}\b/g, '(key)').slice(0, 300);

// ---------- the record day ----------
// "today" for a show that runs past midnight: the date dayStartsAt ago
function showDate(now = new Date(), dayStartsAt = '06:00') {
  const m = /^(\d{1,2}):(\d\d)$/.exec(dayStartsAt) || [0, 6, 0];
  const d = new Date(now.getTime() - (+m[1] * 60 + +m[2]) * 60000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const loadNo = name => { const m = /(\d)\s*$/.exec(String(name || '')); return m ? +m[1] : null; };
const first = v => Array.isArray(v) ? v[0] : v;

// From the tables as read: today's day, the loads that still hold a day that isn't offloaded, and the
// label each tape of today's plan should carry. Pure: no network, so the tests can drive it.
function buildPlan(data, cfg, now = new Date()) {
  const today = showDate(now, cfg.dayStartsAt), o = cfg.offload;
  const planName = id => (data.plans.find(r => r.id === id) || { f: {} }).f.name || '';
  const loadName = id => (data.loads.find(r => r.id === id) || { f: {} }).f.name || '';
  const days = data.days.filter(r => r.f.date && (!cfg.run || String(r.f.run || '') === cfg.run))
    .map(r => ({ id: r.id, name: String(r.f.name || ''), dayNo: r.f.dayNo, date: String(r.f.date).slice(0, 10), show: String(r.f.show || ''),
      planId: first(r.f.plan) || '', plan: planName(first(r.f.plan)), load: loadNo(loadName(first(r.f.load))), offload: String(r.f.offload || '') }));
  const todays = days.filter(d => d.date === today);
  const day = todays[0] || null;
  const since = new Date(new Date(today + 'T12:00:00').getTime() - cfg.holdDays * 86400000).toISOString().slice(0, 10);
  // a load is held by every earlier day recorded on it that isn't offloaded, and by today once it has rolled
  const holds = days.filter(d => d.load && d.date <= today && d.date >= since && !o.safe.includes(d.offload) && !(d.date === today && (d.offload === o.notStarted || !d.offload)))
    .sort((a, b) => a.date < b.date ? 1 : -1).map(d => ({ load: d.load, day: d.name || d.date, status: d.offload || 'no status' }));
  const tapes = day ? data.tapes.filter(t => first(t.f.plan) === day.planId && Number.isFinite(+t.f.tapeNo))
    .map(t => ({ tapeNo: +t.f.tapeNo, records: String(t.f.records || '').trim() })).sort((a, b) => a.tapeNo - b.tapeNo) : [];
  return { today, day, more: todays.length > 1 ? todays.slice(1).map(d => d.name) : [], holds, tapes };
}

// which deck records which tape: an entry in labels.tapeToDeck, else the HyperDeck whose drive ID is the tape number
function deckForTape(tapeNo, devices, map) {
  const want = map && (map[tapeNo] || map[String(tapeNo)]);
  if (want) return devices.find(d => d.id === want || d.name === want) || null;
  return devices.find(d => d.type === 'hyperdeck' && /^\d+$/.test(String(d.driveId || '')) && +d.driveId === tapeNo) || null;
}
// the monitor keeps labels as upper case, 32 characters at most
const asLabel = t => String(t || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 32).toUpperCase();

// what to do about labels: [{ id, name, label }] to set, and notes for the ones left alone
function labelPlan(plan, state, cfg, lastSet) {
  const set = [], notes = [];
  for (const t of plan.tapes) {
    const d = deckForTape(t.tapeNo, state.devices, cfg.labels.tapeToDeck);
    if (!d) { if (t.records) notes.push(`Tape ${t.tapeNo} (${t.records}): no deck with drive ID ${t.tapeNo}`); continue; }
    const want = asLabel(t.records), have = d.label || '';
    if (!want && !cfg.labels.clearUnassigned) continue;
    if (want === have) continue;
    // a label typed on the Control page is left alone: only an empty one, or one this script set, is changed
    if (have && lastSet[d.id] !== have) { notes.push(`${d.name}: label "${have}" was set by hand, left alone (Airtable has "${want}")`); continue; }
    if (cfg.labels.onlyWhenStopped && d.recording) { notes.push(`${d.name}: label waits until it stops recording ("${want}")`); continue; }
    set.push({ id: d.id, name: d.name, label: want });
  }
  return { set, notes };
}

// one line for the Monitors row: empty when all is well
function problemText(state, plan, monitorDown, airtableNote) {
  if (monitorDown) return 'The Record Monitor is not answering on its PC.';
  const out = [];
  const sm = state.summary || {};
  if ((sm.alarms || []).length) out.push(`${sm.alarms.length} in alarm: ${sm.alarms.slice(0, 6).join(', ')}${sm.alarms.length > 6 ? ' …' : ''}`);
  else if ((sm.warns || []).length) out.push(`Check: ${sm.warns.slice(0, 6).join(', ')}${sm.warns.length > 6 ? ' …' : ''}`);
  const byp = (state.devices || []).filter(d => d.bypassed).map(d => d.name);
  if (byp.length) out.push(`Bypassed: ${byp.join(', ')}`);
  if (plan && plan.day && plan.day.load && state.drives) {
    const shown = Object.keys(state.drives.loads || {}).map(Number).sort();
    if (shown.length && !(shown.length === 1 && shown[0] === plan.day.load)) out.push(`Drives show Load ${shown.join(' and ')}; ${plan.day.name || 'today'} is planned on Load ${plan.day.load}`);
  }
  if (airtableNote) out.push(airtableNote);
  return plain(out.join('. '));
}

// ---------- Airtable ----------
class Airtable {
  constructor(cfg, token, dry) { this.c = cfg.airtable; this.t = cfg.tables; this.token = token; this.dry = dry; this.calls = 0; }
  byId(tbl) { return Object.values(tbl.fields).every(v => /^fld[A-Za-z0-9]{14}$/.test(v)); }
  async req(method, tbl, tail, body) {
    const url = `${this.c.apiUrl.replace(/\/$/, '')}/${this.c.baseId}/${encodeURIComponent(tbl.table)}${tail || ''}`;
    for (let tries = 0; ; tries++) {
      this.calls++;
      let r;
      try {
        r = await fetch(url, { method, headers: Object.assign({ Authorization: `Bearer ${this.token}` }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
      } catch (e) { throw new Error(`Airtable can't be reached (${e.name === 'TimeoutError' ? 'no answer in 20 s' : (e.cause && e.cause.code) || e.message})`); }
      if (r.status === 429 && tries < 2) { await sleep(31000); continue; } // Airtable asks for 30 s after a 429
      const j = await r.json().catch(() => ({}));
      if (r.ok) return j;
      const why = (j.error && (j.error.message || j.error.type || j.error)) || r.statusText;
      if (r.status === 401) throw new Error('Airtable refused the token (401). Check airtable-token.txt.');
      if (r.status === 403 || r.status === 404) throw new Error(`Airtable: "${tbl.table}" can't be read or written with this token (${r.status} ${why}). Check the base ID, the table name and the token's access.`);
      throw new Error(`Airtable answered ${r.status}: ${why}`);
    }
  }
  // every row of a table, as { id, f: { ourKey: value } }
  async list(key) {
    const tbl = this.t[key], byId = this.byId(tbl), rows = [];
    let offset = '';
    do {
      const q = `?pageSize=100${byId ? '&returnFieldsByFieldId=true' : ''}${Object.values(tbl.fields).map(f => `&fields%5B%5D=${encodeURIComponent(f)}`).join('')}${offset ? `&offset=${encodeURIComponent(offset)}` : ''}`;
      const j = await this.req('GET', tbl, q);
      for (const r of j.records || []) rows.push({ id: r.id, f: Object.fromEntries(Object.entries(tbl.fields).map(([k, name]) => [k, (r.fields || {})[name]])) });
      offset = j.offset || '';
    } while (offset);
    return rows;
  }
  fieldsOut(key, values) { const tbl = this.t[key]; return Object.fromEntries(Object.entries(values).filter(([k]) => tbl.fields[k]).map(([k, v]) => [tbl.fields[k], v])); }
  async update(key, id, values) {
    const never = this.neverValues || [];
    for (const v of Object.values(values)) if (never.includes(v)) throw new Error(`refused to write "${v}": this script never sets that status`);
    if (this.dry) return say(`  (dry run) would write to ${this.t[key].table}: ${JSON.stringify(values)}`);
    return this.req('PATCH', this.t[key], `/${id}`, { fields: this.fieldsOut(key, values), typecast: false });
  }
  async create(key, values) {
    if (this.dry) return say(`  (dry run) would add a row to ${this.t[key].table}: ${JSON.stringify(values)}`);
    return this.req('POST', this.t[key], '', { fields: this.fieldsOut(key, values) });
  }
}

// ---------- the monitor ----------
class Monitor {
  constructor(url, dry) { this.url = url.replace(/\/$/, ''); this.dry = dry; this.noPlan = false; }
  async state() {
    const r = await fetch(this.url + '/api/state', { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`the monitor answered ${r.status}`);
    return r.json();
  }
  async post(p, body) {
    if (this.dry) { say(`  (dry run) would send to the monitor ${p}: ${JSON.stringify(body).slice(0, 200)}`); return { status: 200, body: {} }; }
    const r = await fetch(this.url + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
}

// ---------- the sync ----------
class Sync {
  constructor(cfg, at, mon, opts = {}) {
    this.cfg = cfg; this.at = at; this.mon = mon; this.dry = !!opts.dry;
    this.stateFile = opts.stateFile || '';
    this.lastSet = {};        // deck id → the label this script set last (so a hand edit is left alone)
    this.data = null; this.plan = null; this.pulledAt = 0; this.atError = '';
    this.row = null; this.hbAt = 0; this.hbText = null; this.marked = '';
    this.said = new Set();
    this.at.neverValues = cfg.offload.never || [];
    if (this.stateFile) try { this.lastSet = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')).lastSet || {}; } catch {}
  }
  once(key, text) { if (this.said.has(key)) return; this.said.add(key); say(text); }
  saveState() { if (this.stateFile && !this.dry) try { fs.writeFileSync(this.stateFile, JSON.stringify({ lastSet: this.lastSet }, null, 2) + '\n'); } catch {} }

  // read the plan from Airtable. Plans and loads hardly ever change: read once, and again only if a day
  // names one that isn't known. Tapes are read when the day's plan changes, and once an hour.
  async pull(now = new Date()) {
    const d = this.data || { days: [], plans: null, loads: null, tapes: null, tapesFor: '', tapesAt: 0 };
    d.days = await this.at.list('recordDays');
    const need = (rows, field) => !rows || d.days.some(r => first(r.f[field]) && !rows.some(x => x.id === first(r.f[field])));
    if (need(d.plans, 'plan')) d.plans = await this.at.list('plans');
    if (need(d.loads, 'load')) d.loads = await this.at.list('loads');
    this.data = d;
    let plan = buildPlan(Object.assign({}, d, { tapes: d.tapes || [] }), this.cfg, now);
    const planId = plan.day ? plan.day.planId : '';
    if (planId && (d.tapesFor !== planId || Date.now() - d.tapesAt > 3600000)) {
      d.tapes = await this.at.list('tapes'); d.tapesFor = planId; d.tapesAt = Date.now();
      plan = buildPlan(d, this.cfg, now);
    }
    this.plan = plan; this.pulledAt = Date.now(); this.atError = '';
    const day = plan.day;
    const text = day ? `${day.name}${day.show ? ' · ' + day.show : ''}${day.plan ? ' · ' + day.plan : ''}${day.load ? ' · Load ' + day.load : ''}${day.offload ? ' · ' + day.offload : ''}` : `no record day dated ${plan.today}${this.cfg.run ? ` in "${this.cfg.run}"` : ''}`;
    if (text !== this.planText) { this.planText = text; say(`Airtable: ${text}${plan.holds.length ? `. Not offloaded: ${plan.holds.map(h => `Load ${h.load} (${h.day}, ${h.status})`).join(', ')}` : ''}`); }
    if (plan.more.length) this.once('more:' + plan.today, `Airtable: more than one record day is dated ${plan.today} (${plan.more.join(', ')} too): using ${day.name}. Set "run" in config.json if these are different runs.`);
  }

  // hand the monitor the plan, the labels and (if asked) the show name
  async push(state) {
    const plan = this.plan, cfg = this.cfg;
    const body = { source: 'Airtable', staleAfterSec: Math.round(cfg.pullMinutes * 60 * 2.5), problem: this.atError ? plain(this.atError) : '', day: null, holds: [] };
    if (plan) {
      if (plan.day) body.day = { name: plan.day.name, show: plan.day.show, date: plan.day.date, plan: plan.day.plan, load: plan.day.load, offload: plan.day.offload };
      body.holds = plan.holds.slice(0, 10);
    }
    if (plan || this.atError) {
      if (!this.mon.noPlan) {
        const r = await this.mon.post('/api/plan', body);
        if (r.status === 404) { this.mon.noPlan = true; this.once('noplan', "This Record Monitor has no /api/plan (it isn't the WPT copy): the day and the offload check aren't shown on it. Labels still work."); }
        else if (r.status !== 200) this.once('planerr:' + r.status, `The monitor refused the plan (${r.status} ${r.body.error || ''})`);
      }
    }
    if (!plan || !state) return;
    if (cfg.labels.set && plan.day) {
      const { set, notes } = labelPlan(plan, state, cfg, this.lastSet);
      for (const n of notes) this.once('note:' + n, '  ' + n);
      for (const x of set) {
        const r = await this.mon.post('/api/label', { id: x.id, label: x.label });
        if (r.status === 200) { this.lastSet[x.id] = this.dry ? this.lastSet[x.id] : (r.body.label ?? x.label); say(`  ${x.name}: label "${x.label}"`); }
        else this.once(`labelerr:${x.id}:${r.status}`, `  ${x.name}: the monitor refused the label (${r.status} ${r.body.error || ''})`);
      }
      if (set.length) this.saveState();
    }
    if (cfg.showName.set && plan.day) {
      const d = plan.day, name = String(cfg.showName.template || '{show}').replace(/\{(\w+)\}/g, (m, k) => ({ show: d.show, day: d.name, dayNo: d.dayNo ?? '', plan: d.plan, load: d.load ?? '', date: d.date }[k] ?? m)).trim().slice(0, 40);
      if (name && name !== state.showName) {
        if (state.edl && state.edl.active) this.once('show-wait:' + name, `  Show name "${name}" waits: the EDL is logging under "${state.showName}"`);
        else { const r = await this.mon.post('/api/show', { showName: name }); if (r.status === 200) say(`  Show name "${name}"`); }
      }
    }
  }

  // the Monitors row, and today's Offload status from "Not yet" to "Recording" when the decks roll
  async report(state, monitorDown, stateWord = 'On', force = false) {
    const cfg = this.cfg;
    if (cfg.status.heartbeat) {
      if (!this.row) {
        const rows = await this.at.list('monitors');
        this.row = rows.find(r => String(r.f.name || '') === cfg.tables.monitors.row) || null;
        if (!this.row) { this.once('norow', `Airtable: no row named "${cfg.tables.monitors.row}" in ${cfg.tables.monitors.table}, so no status is written. Add it by hand, or run:  node sync.js --setup`); }
      }
      if (this.row) {
        const text = problemText(state || {}, this.plan, monitorDown, '');
        const due = Date.now() - this.hbAt > cfg.heartbeatMinutes * 60000;
        const changed = text !== this.hbText && Date.now() - this.hbAt > 60000; // a change is written at once, but not more than once a minute
        const firstTime = this.hbText === null;
        if (force || due || changed || firstTime) {
          await this.at.update('monitors', this.row.id, { state: stateWord, lastPolled: new Date().toISOString(), problem: text });
          this.hbAt = Date.now(); this.hbText = text;
          if (changed || firstTime || force) say(`Airtable: ${cfg.tables.monitors.row} ${stateWord}${stateWord === 'Off' ? ' (the sync has stopped)' : text ? ' — ' + text : ', all well'}`);
        }
      }
    }
    const day = this.plan && this.plan.day, o = cfg.offload;
    if (cfg.status.markRecording && day && state && !monitorDown && day.offload === o.notStarted && this.marked !== day.id) {
      const rolling = (state.devices || []).filter(d => d.type === 'hyperdeck' && d.recording && d.online && !d.bypassed).length;
      if (rolling) {
        await this.at.update('recordDays', day.id, { offload: o.recording });
        this.marked = day.id; if (!this.dry) day.offload = o.recording;
        say(`Airtable: ${day.name} is now "${o.recording}" (${rolling} deck${rolling > 1 ? 's' : ''} rolling)`);
      }
    }
  }

  // one round: read the monitor, read Airtable if it's time, hand over, report. Nothing here throws.
  async round({ pullNow = false, stateWord = 'On', force = false } = {}) {
    let state = null, monitorDown = false;
    try { state = await this.mon.state(); this.said.delete('mondown'); }
    catch (e) { monitorDown = true; this.once('mondown', `The Record Monitor isn't answering at ${this.mon.url} (${e.message}). Is it running?`); }
    if (pullNow || Date.now() - this.pulledAt > this.cfg.pullMinutes * 60000) {
      try { await this.pull(); this.said.delete('aterr'); }
      catch (e) { this.atError = e.message; this.pulledAt = Date.now(); this.once('aterr', e.message + ' The monitor keeps running; trying again at the next pull.'); }
    }
    if (!monitorDown) try { await this.push(state); } catch (e) { this.once('pusherr:' + e.message, `Couldn't hand the plan to the monitor: ${e.message}`); }
    try { await this.report(state, monitorDown, stateWord, force); this.said.delete('reperr'); }
    catch (e) { this.once('reperr', `Couldn't write the status to Airtable: ${e.message}`); }
    return { state, monitorDown };
  }
}

// ---------- start ----------
function loadConfig(file) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(e.code === 'ENOENT' ? `No ${file}. Copy config.example.json to config.json and put your base ID in it.` : `${file} isn't valid JSON: ${e.message}`); }
  const cfg = merge(DEFAULTS, raw);
  if (!/^app[A-Za-z0-9]{14}$/.test(cfg.airtable.baseId)) throw new Error(`"airtable.baseId" in ${file} must be the base ID (it starts with app, 17 characters: it's in the base's address in the browser).`);
  for (const k of ['pullMinutes', 'heartbeatMinutes']) if (!(cfg[k] >= 1)) throw new Error(`"${k}" must be 1 or more`);
  for (const v of cfg.offload.never || []) if (v === cfg.offload.recording) throw new Error(`"offload.recording" can't be "${v}"`);
  return cfg;
}
function readToken(cfg, dir) {
  if (process.env.AIRTABLE_TOKEN) return process.env.AIRTABLE_TOKEN.trim();
  const f = path.resolve(dir, cfg.airtable.tokenFile || 'airtable-token.txt');
  try { const t = fs.readFileSync(f, 'utf8').trim(); if (t) return t; } catch {}
  throw new Error(`No Airtable token. Put a personal access token in ${f} (one line), or in the AIRTABLE_TOKEN environment variable.`);
}

async function main() {
  if (flag('--help') || flag('-h')) {
    console.log(['', 'Airtable ↔ Record Monitor sync', '',
      '  node sync.js                 run until Ctrl+C', '  node sync.js --once          one round, then stop',
      '  node sync.js --dry-run       read everything, change nothing (says what it would do)',
      '  node sync.js --setup         add the "Record monitor" row to the Monitors table if it is missing',
      '  node sync.js --config <file> another config file (default: config.json in this folder)', ''].join('\n'));
    return;
  }
  const file = path.resolve(opt('--config') || path.join(__dirname, 'config.json')), dir = path.dirname(file);
  const cfg = loadConfig(file), dry = flag('--dry-run');
  const at = new Airtable(cfg, readToken(cfg, dir), dry), mon = new Monitor(cfg.monitorUrl, dry);
  const sync = new Sync(cfg, at, mon, { dry, stateFile: path.join(dir, 'sync-state.json') });
  if (flag('--setup')) {
    const rows = await at.list('monitors'), name = cfg.tables.monitors.row;
    if (rows.some(r => String(r.f.name || '') === name)) say(`The "${name}" row is already in ${cfg.tables.monitors.table}.`);
    else { await at.create('monitors', { name, state: 'Off' }); say(`${dry ? 'Would add' : 'Added'} the "${name}" row to ${cfg.tables.monitors.table}.`); }
    return;
  }
  const perDay = Math.round(1440 / cfg.pullMinutes + (cfg.status.heartbeat ? 1440 / cfg.heartbeatMinutes : 0));
  say(`Airtable sync${dry ? ' (DRY RUN: nothing is changed)' : ''}: monitor at ${cfg.monitorUrl}; plan every ${cfg.pullMinutes} min, status every ${cfg.heartbeatMinutes} min (about ${perDay} Airtable calls a day while this runs)`);
  if (flag('--once')) {
    await sync.round({ pullNow: true, force: true });
    if (cfg.status.heartbeat && sync.row && !dry) await sync.report(null, false, 'Off', true).catch(() => {});
    process.exitCode = sync.atError ? 1 : 0;
    return;
  }
  let stopping = false;
  const stop = async () => {
    if (stopping) return; stopping = true;
    say('Stopping: marking the row Off');
    try { if (cfg.status.heartbeat && sync.row) await sync.at.update('monitors', sync.row.id, { state: 'Off', lastPolled: new Date().toISOString(), problem: '' }); } catch (e) { say(`Couldn't write Off: ${e.message}`); }
    process.exit(0);
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
  await sync.round({ pullNow: true, force: true });
  while (!stopping) { await sleep(15000); if (!stopping) await sync.round(); }
}

if (require.main === module) main().catch(e => { console.error(`\n${e.message}\n`); process.exit(1); });
else module.exports = { DEFAULTS, merge, showDate, loadNo, buildPlan, deckForTape, asLabel, labelPlan, problemText, plain, Airtable, Monitor, Sync, loadConfig };
