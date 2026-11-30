import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { columns, csvLine, importCsv } from './csv.mjs';

test('CSV preserves quoted commas and newlines and reports duplicates', async () => {
  const first = ['123456', 'Иванов Иван Иванович', 'P3212', 7, 315, '2025-09-01', false, 'этаж 3, блок А\nпереезд'];
  const second = ['123456', 'Петров Пётр Петрович', 'P3212', 7, 316, '2025-09-01', false, ''];
  const input = Readable.from([csvLine(columns), csvLine(first), csvLine(second)]);
  const seen = [];
  const result = await importCsv(input, async (student) => {
    seen.push(student);
    return { status: seen.length === 1 ? 201 : 409 };
  });
  assert.equal(seen[0].notes, first[7]);
  assert.deepEqual([result.created, result.conflicts, result.invalid], [1, 1, 0]);
});
