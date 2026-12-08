import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(new URL('../node-backend/package.json', import.meta.url));
const { Client } = require('pg');
const { WebSocket } = require('ws');
const base = 'http://127.0.0.1:15501';
const port = 15434;
const origin = base.replace('http:', 'ws:');
const project = 'lab6-independent';
const container = (name) => project + '-' + name + '-1';
const db = new Client({
  host: '127.0.0.1', port, database: process.env.DB_NAME,
  user: process.env.DB_USER, password: process.env.DB_PASSWORD,
});
const reader = new Client({
  host: '127.0.0.1', port, database: process.env.DB_NAME,
  user: 'node_service', password: process.env.NODE_DB_PASSWORD,
});
const env = { ...process.env, DB_VOLUME_NAME: 'lab6_independence_pg', AUDIT_VOLUME_NAME: 'lab6_independence_legacy',
  FRONTEND_PORT: '15501', DB_HOST_PORT: String(port), PUBLIC_ORIGINS: base };
const docker = (...args) => execFileSync('docker', args, { env, encoding: 'utf8' }).trim();
const compose = (...args) => docker('compose', '-p', project, '-f', 'compose.lab6.yaml', '--profile', 'extras', ...args);
const started = () => ['api', 'db', 'frontend', 'gateway'].map((name) =>
  docker('inspect', '-f', '{{.State.StartedAt}}', container(name)));
const sockets = [];
const expected = [];
const used = new Set();

async function call(path, { method = 'GET', body, session, csv = false } = {}) {
  const headers = { ...session };
  if (body !== undefined) headers['Content-Type'] = csv ? 'text/csv' : 'application/json';
  return fetch(base + path, { method, headers, body: body === undefined || csv ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10000) });
}

async function login() {
  const response = await call('/api/auth/login', { method: 'POST',
    body: { username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD } });
  assert.equal(response.status, 200);
  const pairs = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
  return { Cookie: pairs.join('; '), 'X-XSRF-TOKEN': pairs.find((c) => c.startsWith('XSRF-TOKEN=')).slice(11) };
}

async function nextId() {
  for (;;) {
    const id = String(randomInt(100000, 1000000));
    if (used.has(id)) continue;
    const { rowCount } = await db.query('SELECT 1 FROM public.students WHERE isu_id=$1', [id]);
    if (rowCount === 0) { used.add(id); return id; }
  }
}

async function core() {
  const session = await login();
  const id = await nextId();
  const imported = await nextId();
  const data = { isuId: id, fullName: 'Проверочный Студент', group: 'P3212', dormitory: 1,
    room: 101, settlementDate: '2025-09-01', isForeign: false, notes: '' };
  const path = '/api/students/';
  assert.equal((await call(path, { method: 'POST', body: data, session })).status, 201);
  assert.equal((await call(path + id, { session })).status, 200);
  assert.equal((await call(path + id, { method: 'PATCH', body: { room: 103 }, session })).status, 200);
  const query = await call(path, { method: 'QUERY', body: { isuId: id, room: 103, group: 'P3212' }, session });
  assert.equal(query.status, 200);
  assert.equal((await query.json())[0].room, 103);
  const list = await call(path + '?search=Проверочный&group=P3212&sort=isuId&order=desc&page=1&size=1', { session });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).length, 1);
  assert.equal(list.headers.get('x-page-size'), '1');
  const csv = '\uFEFFisuId,fullName,group,dormitory,room,settlementDate,isForeign,notes\r\n'
    + `${imported},Проверочный Студент,P3212,1,101,2025-09-01,false,"запятая,\nстрока"\r\n`
    + `${id},Проверочный Студент,P3212,1,101,2025-09-01,false,дубликат\r\n`;
  const result = await call(path + 'import', { method: 'POST', body: csv, csv: true, session });
  assert.equal(result.status, 207);
  assert.deepEqual(await result.json(), { created: 1, conflicts: 1, invalid: 0, errors: [] });
  assert.equal((await call(path + id, { method: 'DELETE', session })).status, 204);
  const events = await db.query(
    'SELECT id, action, object_id FROM audit.student_event WHERE object_id = ANY($1) ORDER BY occurred_at', [[id, imported]],
  );
  assert.deepEqual(events.rows.map((row) => row.action), ['created', 'updated', 'imported', 'deleted']);
  expected.push(...events.rows.map((row) => row.id));
  const html = await (await call('/students/' + imported, { session })).text();
  assert(html.includes('Проверочный Студент'));
  return session;
}

async function available(path, session) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await call(path, { session });
    if (response.status === 200) return response;
    await response.body?.cancel();
    await sleep(250);
  }
  assert.fail('Optional route did not recover: ' + path);
}

async function extras(session) {
  const history = await available('/api/audit?limit=100', session);
  const ids = (await history.json()).map((entry) => entry.id);
  assert(expected.every((id) => ids.includes(id)));
  const csv = await available('/api/students/export', session);
  assert((await csv.text()).includes('Проверочный Студент'));
}

async function unavailable(session) {
  for (const [path, method] of [['/api/audit', 'GET'], ['/api/students/export', 'HEAD']]) {
    assert.equal((await call(path, { session, method })).status, 503);
  }
}

async function notifications(session) {
  const ws = new WebSocket(origin + '/ws', { origin: base, headers: { Cookie: session.Cookie } });
  sockets.push(ws);
  const events = [];
  let ready = false;
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'ready') ready = true;
    if (msg.type === 'student.changed') events.push(msg.event.id);
  });
  ws.on('error', () => {});
  for (let i = 0; i < 50 && !ready; i++) await sleep(100);
  assert(ready, 'WebSocket did not become ready');
  return events;
}

try {
  assert.equal(docker('inspect', '-f', '{{index .Config.Labels "com.docker.compose.project"}}', container('db')), project);
  await Promise.all([db.connect(), reader.connect()]);
  let session = await core(); // D: start the four core services before running this script.
  await unavailable(session);
  const original = started();
  console.log('D: cold core start, CRUD, QUERY, pagination, CSV import and PostgreSQL audit');

  compose('up', '-d', '--no-deps', '--build', '--wait', 'node');
  await extras(session);
  const events = await notifications(session);
  const start = expected.length;
  session = await core();
  await extras(session);
  await sleep(300);
  assert.deepEqual(events, expected.slice(start));
  console.log('A: core and extras, CSV export and exactly one WebSocket frame per committed operation');

  compose('stop', 'node');
  session = await core();
  await unavailable(session);
  console.log('B: Compose stop; core and SQL audit continue');

  docker('start', container('node'));
  docker('kill', container('node'));
  session = await core();
  await unavailable(session);
  console.log('C: SIGKILL; core and SQL audit continue');

  docker('start', container('node'));
  await extras(session);
  assert.deepEqual(started(), original);
  console.log('E: history includes offline changes; core container startup times unchanged');

  docker('pause', container('node'));
  try {
    const slow = call('/api/audit', { session }).then((response) => response.status);
    const t = performance.now();
    const status = (await call('/api/students/?size=1', { session })).status;
    const elapsed = Math.round(performance.now() - t);
    assert.equal(status, 200);
    assert(elapsed < 2500, 'core request exceeded 2.5 seconds');
    assert.equal(await slow, 503);
    console.log(`F: paused Node.js timed out; Java list responded in ${elapsed} ms`);
  } finally { docker('unpause', container('node')); }

  await assert.rejects(reader.query('SELECT * FROM public.app_users'), { code: '42501' });
  await assert.rejects(reader.query('SELECT * FROM public.students'), { code: '42501' });
  await assert.rejects(reader.query('DELETE FROM audit.student_event WHERE false'), { code: '42501' });
  await assert.rejects(reader.query('UPDATE audit.student_export SET notes = notes WHERE false'), { code: '42501' });
  assert.deepEqual(started(), original);
  console.log('SQL privileges verified');
} finally {
  for (const socket of sockets) socket.terminate();
  await Promise.allSettled([db.end(), reader.end()]);
}
