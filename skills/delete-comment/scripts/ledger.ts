// Builds the sweep's ledger from the sorted batches, before anything is
// deleted: every comment with its category and text, and the excuse and
// decision records to turn into issues and ADRs.
//
//   bun scripts/ledger.ts [--work <dir>]

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readArgs, readJson } from './files';

type Site = { file: string; lines: number[] };
type Entry = { title: string; sites: Site[] } & Record<string, unknown>;
type Sorted = {
  T?: Record<string, number[]>;
  S?: { file: string; line: number; note: string }[];
  E?: Entry[];
  D?: Entry[];
};
type Manifest = {
  root: string;
  files: { file: string; blocks: { line: number; endLine: number }[] }[];
};

const { work } = readArgs(process.argv.slice(2), 'ledger.ts [--work <dir>]');
const indexPath = join(work, 'shards', 'index.json');
if (!existsSync(indexPath)) {
  console.log(`no batches in ${work}: run list.ts first`);
  process.exit(2);
}
const cell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
const total = {
  T: 0,
  S: 0,
  E: 0,
  D: 0,
  comments: 0,
  'excuse records': 0,
  'decision records': 0,
};
const unsorted: string[] = [];
const broken: string[] = [];
const ledger: unknown[][] = [];
const records: Record<'E' | 'D', object[]> = { E: [], D: [] };
const sources = new Map<string, string[]>();
const linesOf = (root: string, file: string) => {
  const key = join(root, file);
  if (!sources.has(key))
    sources.set(key, readFileSync(key, 'utf8').split('\n'));
  return sources.get(key) ?? [];
};

for (const entry of readJson<{ id: string }[]>(indexPath)) {
  const sortedPath = join(work, 'sorted', `${entry.id}.json`);
  if (!existsSync(sortedPath)) {
    unsorted.push(entry.id);
    continue;
  }
  const checked = spawnSync(
    process.execPath,
    [join(import.meta.dir, 'check-sort.ts'), entry.id, '--work', work],
    { encoding: 'utf8' },
  );
  if (checked.status !== 0) {
    broken.push(
      `${entry.id}: ${checked.stdout.trim().split('\n').slice(0, 3).join('; ')}`,
    );
    continue;
  }
  const manifest = readJson<Manifest>(join(work, 'shards', `${entry.id}.json`));
  const sorted = readJson<Sorted>(sortedPath);
  const placed = new Map<string, { category: string; note: string }>();
  for (const [file, lines] of Object.entries(sorted.T ?? {}))
    for (const line of lines)
      placed.set(`${file}:${line}`, { category: 'T', note: '' });
  for (const stale of sorted.S ?? [])
    placed.set(`${stale.file}:${stale.line}`, {
      category: 'S',
      note: stale.note,
    });
  for (const category of ['E', 'D'] as const) {
    (sorted[category] ?? []).forEach((record, i) => {
      const id = `${entry.id}-${category}${i + 1}`;
      records[category].push({ id, ...record });
      total[category === 'E' ? 'excuse records' : 'decision records']++;
      for (const site of record.sites ?? []) {
        if (!Array.isArray(site.lines)) {
          broken.push(`${id}: site ${site.file} has no "lines" array`);
          continue;
        }
        for (const line of site.lines)
          placed.set(`${site.file}:${line}`, {
            category,
            note: `${id}: ${record.title}`,
          });
      }
    });
  }
  for (const file of manifest.files) {
    const lines = linesOf(manifest.root, file.file);
    for (const block of file.blocks) {
      const got = placed.get(`${file.file}:${block.line}`) ?? {
        category: '?',
        note: 'not sorted',
      };
      ledger.push([
        file.file,
        block.line,
        block.endLine,
        got.category,
        got.note,
        lines.slice(block.line - 1, block.endLine).join('\n'),
      ]);
      total.comments++;
      if (got.category in total) total[got.category as 'T' | 'S' | 'E' | 'D']++;
      else if (!unsorted.includes(entry.id)) unsorted.push(entry.id);
    }
  }
}
const result = join(work, 'result');
writeFileSync(
  join(result, 'ledger.csv'),
  `file,line,end_line,category,record_or_note,comment\n${ledger.map((row) => row.map(cell).join(',')).join('\n')}\n`,
);
writeFileSync(join(result, 'excuses.json'), JSON.stringify(records.E, null, 1));
writeFileSync(
  join(result, 'decisions.json'),
  JSON.stringify(records.D, null, 1),
);
console.table(total);
console.log(
  `written to ${result}: ledger.csv (every comment, its category and its text), excuses.json, decisions.json`,
);
if (broken.length)
  console.log(
    `BATCHES check-sort.ts REFUSES (not in the ledger):\n  ${broken.join('\n  ')}`,
  );
console.log(
  unsorted.length
    ? `NOT SORTED YET: ${unsorted.join(', ')} (run check-sort.ts on each)`
    : broken.length
      ? 'some batches are not sorted yet'
      : 'every batch is sorted',
);
console.log(
  'run this BEFORE strip.ts: the ledger copies each comment from the files',
);
process.exit(unsorted.length || broken.length ? 1 : 0);
