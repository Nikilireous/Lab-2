import assert from 'node:assert/strict';
import test from 'node:test';
import { csvLine } from './csv.mjs';

test('CSV export preserves separators, quotes and newlines', () => {
  assert.equal(csvLine(['123456', 'Иванов, Иван', 'строка\n"текст"', false]),
    '123456,"Иванов, Иван","строка\n""текст""",false\r\n');
});
