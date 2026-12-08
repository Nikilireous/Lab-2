import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const columns = ['isuId', 'fullName', 'group', 'dormitory', 'room', 'settlementDate', 'isForeign', 'notes'];

export function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvLine(values) {
  return `${values.map(csvCell).join(',')}\r\n`;
}

export async function exportCsv(response, firstPage, fetchPage) {
  response.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="students.csv"',
    'Cache-Control': 'private, no-store',
  });
  async function* rows() {
    yield `\uFEFF${csvLine(columns)}`;
    for (let students = firstPage; ; students = await fetchPage(students.at(-1).isuId)) {
      for (const student of students) yield csvLine(columns.map((name) => student[name]));
      if (students.length < 100) break;
    }
  }
  await pipeline(Readable.from(rows()), response);
}
