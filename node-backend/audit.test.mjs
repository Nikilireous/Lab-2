import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createAudit } from './audit.mjs';

test('audit journal survives restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lab6-audit-'));
  try {
    const file = join(dir, 'audit.jsonl');
    const first = await createAudit(file);
    await first.append({ id: 'one', action: 'created' });
    await first.append({ id: 'two', action: 'deleted' });
    await first.close();
    const second = await createAudit(file);
    assert.deepEqual(second.recent(), [{ id: 'two', action: 'deleted' }, { id: 'one', action: 'created' }]);
    assert.deepEqual(await second.list(1, 'two'), [{ id: 'one', action: 'created' }]);
    await second.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
