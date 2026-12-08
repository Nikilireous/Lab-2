import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
const require = createRequire(new URL('../node-backend/package.json', import.meta.url));
const { WebSocket } = require('ws');
const { Client } = require('pg');
const base = 'http://127.0.0.1:15501';
const host = '127.0.0.1';
const port = 15434;
const database = process.env.DB_NAME;
const owner = new Client({ host, port, database, user: process.env.DB_USER, password: process.env.DB_PASSWORD });
const reader = new Client({ host, port, database, user: 'node_service', password: process.env.NODE_DB_PASSWORD });
const writer = new Client({ host, port, database, user: 'java_service', password: process.env.JAVA_DB_PASSWORD });
const sockets = [];
const suffix = Date.now().toString(36);
const user = 'check_' + suffix;
const password = 'Test-only-check-42!';
const ids = new Set();
while (ids.size < 3) ids.add(String(randomInt(100000, 1000000)));
const [createId, importId, rollbackId] = ids;

function api(path, { method = 'GET', body, session, csv = false } = {}) {
  const headers = { ...session };
  if (body !== undefined) headers['Content-Type'] = csv ? 'text/csv' : 'application/json';
  return fetch(base + path, { method, headers, body: body === undefined || csv ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10000) });
}

async function session(path, body, status) {
  const response = await api('/api/auth/' + path, { method: 'POST', body });
  assert.equal(response.status, status);
  const pairs = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
  return { Cookie: pairs.join('; '), 'X-XSRF-TOKEN': pairs.find((c) => c.startsWith('XSRF-TOKEN=')).slice(11) };
}

async function socketFor(session) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin: base, headers: { Cookie: session.Cookie } });
  sockets.push(ws);
  const events = [];
  ws.on('message', (raw) => {
    const message = JSON.parse(raw);
    if (message.type === 'student.changed') events.push(message.event);
  });
  await once(ws, 'open');
  return events;
}

const student = (isuId) => ({
  isuId, fullName: 'Проверочный Студент', group: 'P3212', dormitory: 1, room: 101,
  settlementDate: '2025-09-01', isForeign: false, notes: '',
});

async function history(session, query = '') {
  const response = await api('/api/audit' + query, { session });
  assert.equal(response.status, 200);
  return response.json();
}

try {
  await owner.connect();
  const marker = await owner.query("SELECT current_setting('cluster_name') AS name");
  assert.equal(marker.rows[0].name, 'lab6-audit-check', 'Use the isolated test stack only');
  await Promise.all([reader.connect(), writer.connect()]);
  const admin = await session('login', { username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD }, 200);
  const regular = await session('register', { username: user, email: user + '@example.test', password }, 201);
  const admin2Name = user + '_admin';
  await session('register', { username: admin2Name, email: admin2Name + '@example.test', password }, 201);
  await owner.query("UPDATE public.app_users SET role = 'ADMIN' WHERE username = $1", [admin2Name]);
  const admin2 = await session('login', { username: admin2Name, password }, 200);
  const [first, second] = await Promise.all([socketFor(admin), socketFor(admin2)]);
  const rejected = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin: base, headers: { Cookie: regular.Cookie } });
  rejected.on('error', () => {});
  const [request, denial] = await once(rejected, 'unexpected-response');
  assert.equal(denial.statusCode, 403);
  denial.resume();
  request.destroy();
  rejected.terminate();
  assert.equal((await api('/api/audit', { session: regular })).status, 403);
  assert.equal((await api('/api/audit?before=bad', { session: admin })).status, 400);

  const collection = '/api/students/';
  const record = collection + createId + '/';
  assert.equal((await api(collection, { method: 'POST', body: student(createId), session: admin })).status, 201);
  assert.equal((await api(record, { method: 'PATCH', body: { room: 102 }, session: admin })).status, 200);
  assert.equal((await api(collection, { method: 'QUERY', body: { room: 102, group: 'P3212', isuId: createId }, session: regular })).status, 200);
  assert.equal((await api(collection + 'export', { session: admin })).status, 200);
  const csv = 'isuId,fullName,group,dormitory,room,settlementDate,isForeign,notes\n' +
    [createId, importId].map((id) => [id, 'Проверочный Студент', 'P3212', 1, 101, '2025-09-01', false, ''].join(',')).join('\n');
  const response = await api(collection + 'import', { method: 'POST', body: csv, csv: true, session: admin });
  assert.equal(response.status, 207);
  assert.deepEqual(await response.json(), { created: 1, conflicts: 1, invalid: 0, errors: [] });
  assert.equal((await api(record, { method: 'DELETE', session: admin })).status, 204);

  await owner.query(`ALTER TABLE audit.student_event ADD CONSTRAINT test_rollback CHECK (object_id <> '${rollbackId}')`);
  try {
    assert.equal((await api(collection, { method: 'POST', body: student(rollbackId), session: admin })).status, 500);
    assert.equal((await api(collection + rollbackId, { session: admin })).status, 404);
  } finally { await owner.query('ALTER TABLE audit.student_event DROP CONSTRAINT test_rollback'); }

  const entries = (await history(admin)).filter((entry) => ids.has(entry.isuId));
  assert.deepEqual(entries.map((entry) => entry.action), ['deleted', 'imported', 'updated', 'created']);
  assert(entries.every((entry) => entry.actor === process.env.ADMIN_USERNAME && entry.actorId && entry.objectType === 'student'));
  assert.equal(entries[2].before.room, 101);
  assert.equal(entries[2].after.room, 102);
  assert.equal(entries[0].after, null);
  const next = await history(admin, '?limit=1&before=' + entries[0].id);
  assert.equal(next[0].id, entries[1].id);
  for (let retry = 0; retry < 30 && (first.length < 4 || second.length < 4); retry++) await delay(100);
  await delay(250);
  for (const events of [first, second]) {
    assert.deepEqual(events.map((event) => event.id), entries.map((entry) => entry.id).reverse());
  }

  for (const sql of [
    'DELETE FROM audit.student_event WHERE false', 'UPDATE audit.student_event SET actor = actor WHERE false',
    'INSERT INTO audit.student_event DEFAULT VALUES', 'SELECT * FROM public.app_users',
    'CREATE TABLE public.permission_probe (id int)',
  ]) await assert.rejects(reader.query(sql), { code: '42501' });
  await assert.rejects(writer.query('SELECT * FROM audit.student_event'), { code: '42501' });
  await assert.rejects(writer.query('DELETE FROM audit.student_event WHERE false'), { code: '42501' });
  const roles = await owner.query(`SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
    FROM pg_roles WHERE rolname IN ('java_service', 'node_service')`);
  assert.equal(roles.rowCount, 2);
  assert(roles.rows.every(({ rolname, ...flags }) => Object.values(flags).every((flag) => !flag)));
  console.log('PASS: CRUD, QUERY, CSV, history, rollback, two administrators, ordinary user denial, duplicate prevention, SQL permissions.');
} finally {
  for (const socket of sockets) socket.terminate();
  await Promise.allSettled([reader.end(), writer.end(), owner.end()]);
}
