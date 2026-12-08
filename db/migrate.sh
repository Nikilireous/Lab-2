#!/bin/sh
set -eu
psql -X -f /migration/lab6.sql
if [ -s /legacy/audit.jsonl ]; then
  # CSV control characters preserve every JSON escape and keep each record on one line.
  psql -X -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
CREATE TEMP TABLE legacy_events (line text);
\copy legacy_events FROM '/legacy/audit.jsonl' WITH (FORMAT csv, DELIMITER E'\x1f', QUOTE E'\x1e')
WITH legacy AS (
  SELECT line::jsonb AS event FROM legacy_events WHERE pg_input_is_valid(line, 'jsonb')
)
INSERT INTO audit.student_event (id, action, object_type, object_id, actor_id, actor, occurred_at, before_state, after_state)
SELECT (event->>'id')::uuid, event->>'action', 'student', event->>'isuId', NULL, event->>'actor',
       (event->>'at')::timestamptz, NULLIF(event->'before', 'null'), NULLIF(event->'after', 'null')
FROM legacy
WHERE event->>'isuId' IS NOT NULL
ON CONFLICT (id) DO NOTHING;
COMMIT;
SQL
fi
