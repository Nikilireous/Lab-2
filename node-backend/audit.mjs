import { Client, Pool } from 'pg';

const config = { connectionTimeoutMillis: 5000, statement_timeout: 5000, keepAlive: true };
const pool = new Pool({ ...config, max: 5 });
pool.on('error', () => console.error('Соединение чтения журнала потеряно.'));
const fields = 'id, action, object_type AS "objectType", object_id AS "isuId", actor_id::text AS "actorId", actor, occurred_at AS at';
export const isEventId = (id) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id ?? '');

export async function list(limit, before) {
  const { rows } = await pool.query(`
    SELECT ${fields}, before_state AS before, after_state AS after
    FROM audit.student_event
    WHERE $1::uuid IS NULL OR (occurred_at, id) <
        (SELECT occurred_at, id FROM audit.student_event WHERE id = $1)
    ORDER BY occurred_at DESC, id DESC LIMIT $2
  `, [before, limit]);
  return rows;
}

export async function exportPage(after) {
  const { rows } = await pool.query(`
    SELECT isu_id AS "isuId", full_name AS "fullName", group_name AS "group",
           dormitory, room, settlement_date::text AS "settlementDate", is_foreign AS "isForeign", notes
    FROM audit.student_export WHERE isu_id > $1 ORDER BY isu_id LIMIT 100
  `, [after]);
  return rows;
}

export function listen(onEvent, onReconnect) {
  let client;
  let retry;
  let stopped = false;
  let connectedBefore = false;
  async function connect() {
    const current = new Client(config);
    client = current;
    function disconnected() {
      if (stopped || client !== current) return;
      client = undefined;
      void current.end().catch(() => {});
      retry = setTimeout(connect, 2000);
    }
    current.on('error', disconnected);
    current.on('end', disconnected);
    current.on('notification', ({ payload }) => {
      if (!isEventId(payload)) return;
      void current.query(`SELECT ${fields} FROM audit.student_event WHERE id = $1`, [payload])
        .then(({ rows }) => { if (!stopped && current === client && rows.length) onEvent(rows[0]); })
        .catch(disconnected);
    });
    try {
      await current.connect();
      await current.query('LISTEN student_event');
      if (connectedBefore) onReconnect();
      connectedBefore = true;
    } catch { disconnected(); }
  }
  void connect();
  return async () => {
    stopped = true;
    clearTimeout(retry);
    await Promise.all([client?.end(), pool.end()]);
  };
}
