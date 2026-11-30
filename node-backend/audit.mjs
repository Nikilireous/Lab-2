import { createReadStream } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';

export async function createAudit(file) {
  await mkdir(dirname(file), { recursive: true });
  const recent = [];
  const reader = createInterface({ input: createReadStream(file, { flags: 'a+' }), crlfDelay: Infinity });
  for await (const line of reader) {
    try {
      recent.push(JSON.parse(line));
      if (recent.length > 100) recent.shift();
    } catch { /* An incomplete final line is ignored after a crash. */ }
  }
  const handle = await open(file, 'a');
  let pending = Promise.resolve();
  return {
    recent(limit = 50) { return recent.slice(-limit).reverse(); },
    async list(limit = 50, before) {
      const page = [];
      const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
      for await (const line of lines) {
        let entry;
        try { entry = JSON.parse(line); } catch { continue; }
        if (before && entry.id === before) break;
        page.push(entry);
        if (page.length > limit) page.shift();
      }
      return page.reverse();
    },
    append(entry) {
      const task = pending.then(async () => {
        await handle.writeFile(`${JSON.stringify(entry)}\n`);
        await handle.sync();
        recent.push(entry);
        if (recent.length > 100) recent.shift();
      });
      pending = task.catch(() => {});
      return task;
    },
    async close() { await pending; await handle.close(); },
  };
}
