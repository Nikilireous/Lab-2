import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { exportPage, isEventId, list, listen } from './audit.mjs';
import { exportCsv } from './csv.mjs';

const javaUrl = process.env.JAVA_API_URL?.replace(/\/+$/, '');
const origins = new Set((process.env.PUBLIC_ORIGINS || '').split(',').filter(Boolean));
if (!javaUrl || !origins.size || !process.env.PGPASSWORD) {
  throw new Error('Для профиля extras задайте JAVA_API_URL, PUBLIC_ORIGINS и NODE_DB_PASSWORD.');
}
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function session(request) {
  return fetch(`${javaUrl}/api/auth/me`, {
    headers: { Cookie: request.headers.cookie || '' },
    signal: AbortSignal.timeout(3000),
  });
}

async function admin(request, response) {
  const result = await session(request);
  if (result.status === 401) { send(response, 401, { error: 'Войдите в систему.' }); return null; }
  if (!result.ok) { send(response, 503, { error: 'Java API недоступен.' }); return null; }
  const user = await result.json();
  if (user.role !== 'ADMIN') { send(response, 403, { error: 'Требуются права администратора.' }); return null; }
  return user;
}

function broadcast(message) {
  const payload = JSON.stringify(message);
  for (const socket of sockets.clients) {
    if (socket.readyState !== WebSocket.OPEN) continue;
    if (socket.bufferedAmount > 1024 * 1024) { socket.terminate(); continue; }
    socket.send(payload);
  }
}

const stopListening = listen(
  (event) => broadcast({ type: 'student.changed', event }),
  () => broadcast({ type: 'history.refresh' }),
);

async function handle(request, response) {
  const url = new URL(request.url, 'http://local');
  const path = url.pathname.replace(/\/$/, '');
  if (path === '/health') { send(response, 200, { status: 'ok' }); return; }
  if (path === '/api/audit' && request.method === 'GET') {
    if (!await admin(request, response)) return;
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const before = url.searchParams.get('before');
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (before !== null && !isEventId(before))) {
      send(response, 400, { error: 'Укажите limit от 1 до 100 и UUID в before.' });
      return;
    }
    send(response, 200, await list(limit, before));
    return;
  }
  if (path === '/api/students/export' && ['GET', 'HEAD'].includes(request.method)) {
    if (!await admin(request, response)) return;
    const firstPage = await exportPage('');
    if (request.method === 'HEAD') { send(response, 200, null); return; }
    await exportCsv(response, firstPage, exportPage);
    return;
  }
  send(response, 404, { error: 'Маршрут не найден.' });
}

const server = http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    if (response.headersSent) { response.destroy(error); return; }
    console.error('Не удалось обработать запрос:', error.code || error.name);
    send(response, 503, { error: 'Сервис временно недоступен.' });
  });
});

server.on('upgrade', async (request, socket, head) => {
  if (new URL(request.url, 'http://local').pathname !== '/ws' || !origins.has(request.headers.origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return;
  }
  try {
    const result = await session(request);
    if (!result.ok || (await result.json()).role !== 'ADMIN') {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      sockets.emit('connection', client, request);
    });
  } catch { socket.destroy(); }
});

sockets.on('connection', (socket, request) => {
  socket.authRequest = request;
  socket.on('error', () => socket.terminate());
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
    void session(socket.authRequest)
      .then(async (result) => {
        if (!result.ok || (await result.json()).role !== 'ADMIN') socket.close(1008);
      })
      .catch(() => socket.close(1011));
  }
}, 30000);

server.listen(Number(process.env.PORT || 3001), '0.0.0.0');
process.on('SIGTERM', async () => {
  clearInterval(heartbeat);
  for (const socket of sockets.clients) socket.close(1001, 'Сервис перезапускается');
  server.close();
  await stopListening();
});
