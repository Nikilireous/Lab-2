import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { createAudit } from './audit.mjs';
import { exportCsv, importCsv } from './csv.mjs';

const javaUrl = process.env.JAVA_API_URL?.replace(/\/+$/, '');
const auditFile = process.env.AUDIT_FILE;
const origins = new Set((process.env.PUBLIC_ORIGINS || '').split(',').filter(Boolean));
if (!javaUrl || !auditFile || !origins.size) throw new Error('JAVA_API_URL, AUDIT_FILE и PUBLIC_ORIGINS обязательны.');
const audit = await createAudit(auditFile);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function headers(request, json = false) {
  const result = {};
  for (const name of ['cookie', 'x-xsrf-token', 'accept'])
    if (request.headers[name]) result[name] = request.headers[name];
  if (json) result['content-type'] = 'application/json';
  else if (request.headers['content-type']) result['content-type'] = request.headers['content-type'];
  return result;
}

async function java(path, request, method = 'GET', body) {
  return fetch(`${javaUrl}${path}`, {
    method,
    headers: headers(request, body !== undefined),
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(30000),
  });
}

async function admin(request, response) {
  const result = await java('/api/auth/me', request);
  if (result.status === 401) { send(response, 401, { error: 'Войдите в систему.' }); return null; }
  if (!result.ok) { send(response, 503, { error: 'Java API недоступен.' }); return null; }
  const user = await result.json();
  if (user.role !== 'ADMIN') { send(response, 403, { error: 'Требуются права администратора.' }); return null; }
  return user;
}

async function bodyOf(request) {
  const parts = [];
  let length = 0;
  for await (const part of request) {
    length += part.length;
    if (length > 1024 * 1024) throw new Error('Запрос превышает 1 МБ.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

function broadcast(entry) {
  const message = JSON.stringify({ type: 'student.changed', event: {
    id: entry.id, action: entry.action, isuId: entry.isuId, actor: entry.actor, at: entry.at,
  } });
  for (const socket of sockets.clients) {
    if (socket.readyState !== WebSocket.OPEN) continue;
    if (socket.bufferedAmount > 1024 * 1024) { socket.terminate(); continue; }
    socket.send(message);
  }
}

async function forward(request, response, path) {
  const method = request.method;
  const changing = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  const user = changing ? await admin(request, response) : null;
  if (changing && !user) return;
  const match = /^\/api\/students\/([1-9]\d{5})\/?$/.exec(new URL(path, 'http://local').pathname);
  let before = null;
  if (changing && match && method !== 'POST') {
    const previous = await java(`/api/students/${match[1]}/`, request);
    if (previous.ok) before = await previous.json();
  }
  const body = ['GET', 'HEAD'].includes(method) ? undefined : await bodyOf(request);
  const result = await java(path, request, method, body);
  const data = Buffer.from(await result.arrayBuffer());
  if (changing && result.ok) {
    const after = data.length ? JSON.parse(data.toString()) : null;
    const entry = {
      id: randomUUID(), at: new Date().toISOString(), actor: user.username,
      action: { POST: 'created', PUT: 'updated', PATCH: 'updated', DELETE: 'deleted' }[method],
      isuId: after?.isuId || match?.[1], before, after,
    };
    try { await audit.append(entry); }
    catch {
      send(response, 503, { error: 'Изменение выполнено, но журнал недоступен. Не повторяйте запрос без проверки записи.' });
      return;
    }
    broadcast(entry);
  }
  const outgoing = { 'Cache-Control': 'no-store' };
  for (const name of ['content-type', 'x-total-count', 'x-page', 'x-page-size']) {
    const value = result.headers.get(name);
    if (value) outgoing[name] = value;
  }
  response.writeHead(result.status, outgoing);
  response.end(data);
}

async function handle(request, response) {
  const url = new URL(request.url, 'http://local');
  if (url.pathname === '/health') { send(response, 200, { status: 'ok' }); return; }
  if (url.pathname === '/api/audit' && request.method === 'GET') {
    if (!await admin(request, response)) return;
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    send(response, 200, await audit.list(limit, url.searchParams.get('before')));
    return;
  }
  if (url.pathname === '/api/students/export' && request.method === 'GET') {
    if (!await admin(request, response)) return;
    await exportCsv(response, async (page) => {
      const result = await java(`/api/students/?page=${page}&size=100`, request);
      if (!result.ok) throw new Error(`Java API вернул ${result.status} при экспорте.`);
      return result.json();
    });
    return;
  }
  if (url.pathname === '/api/students/import' && request.method === 'POST') {
    const user = await admin(request, response);
    if (!user) return;
    if (!request.headers['x-xsrf-token'] || !request.headers['content-type']?.startsWith('text/csv')) {
      send(response, 415, { error: 'Нужны CSV и заголовок X-XSRF-TOKEN.' }); return;
    }
    const summary = await importCsv(request, async (student) => {
      const result = await java('/api/students/', request, 'POST', JSON.stringify(student));
      const data = await result.json().catch(() => ({}));
      if (result.status === 201) {
        const entry = { id: randomUUID(), at: new Date().toISOString(), actor: user.username,
          action: 'imported', isuId: data.isuId, before: null, after: data };
        await audit.append(entry);
        broadcast(entry);
      }
      const details = data.errors || data;
      const message = Object.entries(details).map(([field, value]) => `${field}: ${value}`).join('; ');
      return { status: result.status, message: message || `HTTP ${result.status}` };
    });
    send(response, summary.conflicts || summary.invalid ? 207 : 200, summary);
    return;
  }
  if (url.pathname.startsWith('/api/students/') || url.pathname === '/api/students') {
    await forward(request, response, `${url.pathname}${url.search}`);
    return;
  }
  send(response, 404, { error: 'Маршрут не найден.' });
}

const server = http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    if (response.headersSent) { response.destroy(error); return; }
    send(response, 503, { error: error.message || 'Сервис недоступен.' });
  });
});

server.on('upgrade', async (request, socket, head) => {
  if (new URL(request.url, 'http://local').pathname !== '/ws' || !origins.has(request.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return;
  }
  try {
    const result = await java('/api/auth/me', request);
    if (!result.ok || (await result.json()).role !== 'ADMIN') {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      sockets.emit('connection', client);
    });
  } catch { socket.destroy(); }
});

sockets.on('connection', (socket) => {
  socket.isAlive = true;
  socket.on('pong', () => { socket.isAlive = true; });
  socket.on('message', (raw) => {
    let message;
    try { message = JSON.parse(raw.toString()); } catch { message = {}; }
    if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', requestId: message.requestId || null }));
    else socket.send(JSON.stringify({ type: 'error', requestId: message.requestId || null, message: 'Неизвестная команда.' }));
  });
  socket.send(JSON.stringify({ type: 'ready' }));
});
const heartbeat = setInterval(() => {
  for (const socket of sockets.clients) {
    if (!socket.isAlive) { socket.terminate(); continue; }
    socket.isAlive = false;
    socket.ping();
  }
}, 30000);

server.listen(Number(process.env.PORT || 3001), '0.0.0.0');
process.on('SIGTERM', async () => {
  clearInterval(heartbeat);
  for (const socket of sockets.clients) socket.close(1001, 'Сервис перезапускается');
  server.close();
  await audit.close();
});
