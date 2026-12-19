// A stand-in for Airtable's web API, for tests: it answers on 127.0.0.1 only, holds made-up rows in memory
// and remembers every write. The real base is never touched by a test.
//   const { start } = require('./mock-airtable');  const at = await start({ token: 'test-token', tables });
'use strict';
const http = require('http');

const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayFrom = (now, n) => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));

// a small run of record days around "today": names and plans are invented
function sampleTables(now = new Date()) {
  const rec = (id, fields) => ({ id, fields });
  return {
    'Record plans': [rec('recPlanFull000001', { Plan: 'Full Load' }), rec('recPlanStream0001', { Plan: 'Stream Day' })],
    'Tape loads': [rec('recLoad0000000001', { Load: 'Load 1' }), rec('recLoad0000000002', { Load: 'Load 2' })],
    'Record days': [
      rec('recDay00000000001', { 'Record day': 'Day 1', Run: 'Test run', 'Day no': 1, Date: dayFrom(now, -2), Show: 'Main Event Day 1', 'Record plan': ['recPlanFull000001'], 'Tape load': ['recLoad0000000002'], Offload: 'Offloaded' }),
      rec('recDay00000000002', { 'Record day': 'Day 2', Run: 'Test run', 'Day no': 2, Date: dayFrom(now, -1), Show: 'Main Event Day 2', 'Record plan': ['recPlanFull000001'], 'Tape load': ['recLoad0000000001'], Offload: 'Not yet' }),
      rec('recDay00000000003', { 'Record day': 'Day 3', Run: 'Test run', 'Day no': 3, Date: dayFrom(now, 0), Show: 'Main Event Day 3', 'Record plan': ['recPlanStream0001'], 'Tape load': ['recLoad0000000002'], Offload: 'Not yet' }),
      rec('recDay00000000004', { 'Record day': 'Day 4', Run: 'Test run', 'Day no': 4, Date: dayFrom(now, 1), Show: 'Final Table', 'Record plan': ['recPlanFull000001'], 'Tape load': ['recLoad0000000001'], Offload: 'Not yet' }),
    ],
    'Tape assignments': [
      rec('recTape0000000001', { 'Tape no': 1, 'Record plan': ['recPlanStream0001'], Records: 'Camera 1 · Wide' }),
      rec('recTape0000000002', { 'Tape no': 2, 'Record plan': ['recPlanStream0001'], Records: 'Camera 2 · Dealer' }),
      rec('recTape0000000003', { 'Tape no': 3, 'Record plan': ['recPlanStream0001'], Records: 'Camera 3 · Flop' }),
      rec('recTape0000000004', { 'Tape no': 4, 'Record plan': ['recPlanStream0001'] }), // nothing recorded on tape 4 in this plan
      rec('recTape0000000011', { 'Tape no': 1, 'Record plan': ['recPlanFull000001'], Records: 'Camera 10 · Jib' }),
    ],
    Monitors: [rec('recMon00000000001', { Name: 'Uplinks', State: 'Off' }), rec('recMon00000000002', { Name: 'Record monitor', State: 'Off' })],
  };
}

function start({ port = 0, token = 'test-token', tables = sampleTables(), pageSize = 3 } = {}) {
  const writes = [], calls = [];
  let fail = 0; // set to a status (429, 500 …) to make the next call fail once
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      calls.push(`${req.method} ${parts.slice(2).join('/')}`);
      if (api.fail) { const code = api.fail; api.fail = 0; return send(code, { error: { type: 'MOCK_FAILURE', message: 'made to fail once' } }); }
      if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: { type: 'AUTHENTICATION_REQUIRED', message: 'Authentication required' } });
      if (parts[0] !== 'v0' || !parts[2]) return send(404, { error: 'NOT_FOUND' });
      const rows = tables[parts[2]];
      if (!rows) return send(404, { error: { type: 'TABLE_NOT_FOUND', message: `Could not find table ${parts[2]}` } });
      if (req.method === 'GET') {
        const want = u.searchParams.getAll('fields[]'), size = Math.min(+u.searchParams.get('pageSize') || 100, pageSize), from = +u.searchParams.get('offset') || 0;
        const known = new Set(rows.flatMap(r => Object.keys(r.fields)).concat(api.fieldNames[parts[2]] || []));
        const bad = want.find(f => !known.has(f));
        if (bad) return send(422, { error: { type: 'UNKNOWN_FIELD_NAME', message: `Unknown field name: "${bad}"` } });
        const page = rows.slice(from, from + size).map(r => ({ id: r.id, createdTime: '2026-01-01T00:00:00.000Z', fields: want.length ? Object.fromEntries(Object.entries(r.fields).filter(([k]) => want.includes(k))) : r.fields }));
        return send(200, Object.assign({ records: page }, from + size < rows.length ? { offset: String(from + size) } : {}));
      }
      let j; try { j = JSON.parse(body || '{}'); } catch { return send(422, { error: 'INVALID_REQUEST_BODY' }); }
      if (req.method === 'PATCH' && parts[3]) {
        const r = rows.find(x => x.id === parts[3]);
        if (!r) return send(404, { error: 'NOT_FOUND' });
        Object.assign(r.fields, j.fields || {});
        writes.push({ method: 'PATCH', table: parts[2], id: r.id, fields: j.fields || {} });
        return send(200, { id: r.id, fields: r.fields });
      }
      if (req.method === 'POST' && !parts[3]) {
        const r = { id: 'recNew' + String(rows.length).padStart(11, '0'), fields: j.fields || {} };
        rows.push(r); writes.push({ method: 'POST', table: parts[2], id: r.id, fields: r.fields });
        return send(200, r);
      }
      send(405, { error: 'METHOD_NOT_ALLOWED' });
    });
  });
  const api = { server, tables, writes, calls, fail, fieldNames: { Monitors: ['Name', 'State', 'Last polled', 'Problem'] }, close: () => new Promise(r => server.close(r)) };
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => { api.url = `http://127.0.0.1:${server.address().port}/v0`; resolve(api); }));
}

module.exports = { start, sampleTables, dayFrom };
if (require.main === module) start({ port: +process.argv[2] || 18200, pageSize: 100 }).then(a => console.log(`Mock Airtable on ${a.url} (token: test-token, base: any app… ID). Ctrl+C to stop.`));
