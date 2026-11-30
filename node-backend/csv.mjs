import { parse } from 'csv-parse';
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

export function parseStudent(row) {
  if (!/^\d+$/.test(row.dormitory)) throw new Error('Общежитие: нужен номер от 1 до 20.');
  if (!/^\d+$/.test(row.room)) throw new Error('Комната: нужен номер от 100 до 599.');
  if (!/^(true|false)$/.test(row.isForeign)) throw new Error('Иностранный студент: укажите true или false.');
  return {
    isuId: row.isuId,
    fullName: row.fullName,
    group: row.group,
    dormitory: Number(row.dormitory),
    room: Number(row.room),
    settlementDate: row.settlementDate,
    isForeign: row.isForeign === 'true',
    notes: row.notes,
  };
}

export async function exportCsv(response, fetchPage) {
  response.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="students.csv"',
    'Cache-Control': 'private, no-store',
  });
  async function* rows() {
    yield `\uFEFF${csvLine(columns)}`;
    for (let page = 1; ; page++) {
      const students = await fetchPage(page);
      for (const student of students) yield csvLine(columns.map((name) => student[name]));
      if (students.length < 100) break;
    }
  }
  await pipeline(Readable.from(rows()), response);
}

export async function importCsv(request, createStudent) {
  const summary = { created: 0, conflicts: 0, invalid: 0, errors: [] };
  let line = 1;
  const parser = parse({ bom: true, skip_empty_lines: true, max_record_size: 4096,
    columns(header) {
      if (header.join(',') !== columns.join(','))
        throw new Error(`Ожидаются столбцы: ${columns.join(', ')}`);
      return header;
    },
  });
  request.pipe(parser);
  try {
    for await (const row of parser) {
      line++;
      try {
        const result = await createStudent(parseStudent(row));
        if (result.status === 201) summary.created++;
        else if (result.status === 409) summary.conflicts++;
        else {
          summary.invalid++;
          if (summary.errors.length < 20) summary.errors.push({ line, message: result.message });
        }
      } catch (error) {
        summary.invalid++;
        if (summary.errors.length < 20) summary.errors.push({ line, message: error.message });
      }
    }
  } catch (error) {
    summary.errors.push({ line, message: `CSV: ${error.message}` });
    summary.invalid++;
  }
  return summary;
}
