// Checks one sorted batch against its manifest: every comment block sorted
// exactly once, and every excuse and decision record filled in.
//
//   bun scripts/check-sort.ts <batch> [--work <dir>]

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readArgs, readJson } from './files';

type Manifest = { files: { file: string; blocks: { line: number }[] }[] };
type Site = { file: string; lines?: number[] };
type Sorted = {
  shard?: string;
  T?: Record<string, unknown>;
  S?: { file: string; line: number; note?: string }[];
  E?: (Record<string, unknown> & { sites?: Site[] })[];
  D?: (Record<string, unknown> & { sites?: Site[] })[];
};

const { rest, work } = readArgs(
  process.argv.slice(2),
  'check-sort.ts <batch> [--work <dir>]',
);
const shard = rest[0];
const manifestPath = join(work, 'shards', `${shard}.json`);
const sortedPath = join(work, 'sorted', `${shard}.json`);
if (!shard || !existsSync(manifestPath)) {
  console.log(`no such batch: ${manifestPath}`);
  process.exit(2);
}
if (!existsSync(sortedPath)) {
  console.log(`missing ${sortedPath}`);
  process.exit(1);
}
const manifest = readJson<Manifest>(manifestPath);
let sorted: Sorted;
try {
  sorted = readJson<Sorted>(sortedPath);
} catch (error) {
  console.log(`${sortedPath} is not valid JSON: ${(error as Error).message}`);
  process.exit(1);
}

const problems: string[] = [];
const wanted = new Map<string, Set<number>>();
for (const file of manifest.files)
  wanted.set(file.file, new Set(file.blocks.map((block) => block.line)));
const seen = new Map<string, string>();
const mark = (file: string, line: number, category: string) => {
  if (!Number.isInteger(line))
    return problems.push(
      `${category}: ${file} has ${JSON.stringify(line)} where a line number goes`,
    );
  if (!wanted.has(file))
    return problems.push(`${category}: ${file} is not in this batch`);
  if (!wanted.get(file)?.has(line))
    return problems.push(
      `${category}: ${file}:${line} is not a block's first line`,
    );
  const key = `${file}:${line}`;
  if (seen.has(key))
    return problems.push(`${key} is in ${seen.get(key)} and ${category}`);
  seen.set(key, category);
};
const filled = (value: unknown) =>
  typeof value === 'string' && value.trim().length > 0;

if (sorted.shard !== shard) problems.push(`"shard" must be "${shard}"`);
for (const [file, lines] of Object.entries(sorted.T ?? {})) {
  if (!Array.isArray(lines))
    problems.push(`T["${file}"] must be an array of line numbers`);
  else for (const line of lines) mark(file, line, 'T');
}
if (sorted.S !== undefined && !Array.isArray(sorted.S))
  problems.push('"S" must be an array');
for (const stale of Array.isArray(sorted.S) ? sorted.S : []) {
  mark(stale.file, stale.line, 'S');
  if (!filled(stale.note))
    problems.push(`S ${stale.file}:${stale.line} needs a note`);
}
for (const category of ['E', 'D'] as const) {
  for (const [i, record] of (sorted[category] ?? []).entries()) {
    const where = `${category}[${i}]`;
    if (!Array.isArray(record.sites) || !record.sites.length) {
      problems.push(`${where} needs sites`);
      continue;
    }
    for (const site of record.sites) {
      if (!Array.isArray(site.lines)) {
        problems.push(
          `${where} site ${site.file} needs "lines", an array of first lines`,
        );
        continue;
      }
      for (const line of site.lines) mark(site.file, line, category);
    }
    const fields =
      category === 'E'
        ? ['title', 'hack', 'fix', 'area']
        : ['title', 'decision', 'why', 'area'];
    for (const field of fields)
      if (!filled(record[field])) problems.push(`${where} needs "${field}"`);
    if (category === 'D' && !Array.isArray(record.refs))
      problems.push(`${where} needs "refs" (an array, may be empty)`);
    if (category === 'D' && !('existingAdr' in record))
      problems.push(`${where} needs "existingAdr" (a string or null)`);
  }
}
const unsorted: string[] = [];
for (const [file, lines] of wanted)
  for (const line of lines)
    if (!seen.has(`${file}:${line}`)) unsorted.push(`${file}:${line}`);
if (unsorted.length)
  problems.push(
    `${unsorted.length} block(s) not sorted: ${unsorted.slice(0, 40).join(', ')}${unsorted.length > 40 ? ', …' : ''}`,
  );

if (problems.length) {
  console.log(problems.slice(0, 60).join('\n'));
  if (problems.length > 60) console.log(`… and ${problems.length - 60} more`);
  process.exit(1);
}
const counts = { T: 0, S: 0, E: 0, D: 0 };
for (const category of seen.values()) counts[category as keyof typeof counts]++;
console.log(`OK ${JSON.stringify(counts)}`);
