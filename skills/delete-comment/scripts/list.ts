// Lists every comment in the repo, or in the paths named, as batches for
// sorting, and counts what a sweep would shed. Run it from the repo's root.
//
//   bun scripts/list.ts [paths…]          every comment, or only these paths
//   bun scripts/list.ts --baseline        only the files the lint baseline allows comments in
//   bun scripts/list.ts --ignore=<regex>  skip more files
//   bun scripts/list.ts --work <dir>      the sweep's scratch folder

import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { root } from './config';
import {
  ignored,
  keepPatterns,
  readArgs,
  repoName,
  scope,
  trackedFiles,
} from './files';
import { JS_EXT, parserFor, sortComments, toolCommentTest } from './js';
import { stripOther } from './other';

const MAX_LINES = 6000;
const MAX_BLOCKS = 320;

type Block = { line: number; endLine: number; head: string };
type Found = { line: number; endLine: number; whole: boolean; joins: boolean };
type Unit = {
  file: string;
  lines: number;
  blocks: Block[];
  readLines?: [number, number];
};
type Totals = { files: number; comments: number; kept: number; lines: number };

const {
  flags,
  ignore,
  rest: paths,
  work,
} = readArgs(
  process.argv.slice(2),
  'list.ts [paths…] [--baseline] [--ignore=<regex>] [--work <dir>]',
  ['baseline', 'ignore'],
);
const top = root();
const name = repoName();
const files = trackedFiles(
  scope(paths, flags.has('baseline')),
  ignored(ignore),
);
const parser = parserFor();
const missing = parser.missing(files);
if (missing) {
  console.error(missing);
  process.exit(2);
}
const toolComment = toolCommentTest();
const keep = keepPatterns();

const totals: Record<string, Totals> = {};
const count = (kind: string, key: keyof Totals, n: number) => {
  totals[kind] ??= { files: 0, comments: 0, kept: 0, lines: 0 };
  totals[kind][key] += n;
};
const unreadable: string[] = [];
const units: Unit[] = [];
let byHand = 0;

function blocksOf(comments: Found[], lines: string[]) {
  const blocks: (Block & { joins: boolean })[] = [];
  let last: (Block & { joins: boolean }) | null = null;
  for (const comment of comments) {
    const head = lines
      .slice(comment.line - 1, comment.endLine)
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s/*#<!-]+/, '')
      .slice(0, 70);
    if (
      last &&
      last.joins &&
      comment.joins &&
      comment.line === last.endLine + 1
    ) {
      last.endLine = comment.endLine;
      continue;
    }
    last = {
      line: comment.line,
      endLine: comment.endLine,
      head,
      joins: comment.joins,
    };
    blocks.push(last);
  }
  return blocks.map(({ line, endLine, head }) => ({ line, endLine, head }));
}

for (const file of files) {
  let text: string;
  try {
    text = readFileSync(join(top, file), 'utf8');
  } catch {
    continue;
  }
  const lines = text.split('\n');
  let comments: Found[];
  let kind: string;
  if (JS_EXT.has(extname(file))) {
    kind = 'js/ts';
    let ast;
    try {
      ast = parser.parse(text, file);
    } catch (error) {
      unreadable.push(`${file}: ${(error as Error).message.split('\n')[0]}`);
      continue;
    }
    const sorted = sortComments(
      ast,
      text,
      file,
      toolComment.test,
      keep,
      toolComment.licenceLines,
    );
    count(kind, 'kept', sorted.kept.length);
    comments = sorted.drop.map((comment) => {
      const before = lines[comment.loc.start.line - 1].slice(
        0,
        comment.loc.start.column,
      );
      const after = lines[comment.loc.end.line - 1].slice(
        comment.loc.end.column,
      );
      const whole = before.trim() === '' && after.trim() === '';
      return {
        line: comment.loc.start.line,
        endLine: comment.loc.end.line,
        whole,
        joins: whole && comment.type === 'Line',
      };
    });
  } else {
    let stripped;
    try {
      stripped = stripOther(file, text, keep);
    } catch (error) {
      unreadable.push(`${file}: ${(error as Error).message.slice(0, 160)}`);
      continue;
    }
    if (!stripped) continue;
    kind = stripped.kind;
    comments = stripped.failed
      ? []
      : stripped.removed.map((comment) => ({
          ...comment,
          joins: comment.whole && comment.line === comment.endLine,
        }));
    if (stripped.failed) unreadable.push(`${file}: ${stripped.proof}`);
    else if (stripped.byHand && stripped.kind === 'shell')
      unreadable.push(`${file}: ${stripped.proof}`);
    else if (stripped.byHand && comments.length) byHand++;
  }
  count(kind, 'files', 1);
  if (!comments.length) continue;
  const blocks = blocksOf(comments, lines);
  count(kind, 'comments', blocks.length);
  count(
    kind,
    'lines',
    comments.reduce((n, c) => n + (c.whole ? c.endLine - c.line + 1 : 0), 0),
  );
  if (lines.length <= MAX_LINES && blocks.length <= MAX_BLOCKS) {
    units.push({ file, lines: lines.length, blocks });
    continue;
  }
  const parts = Math.max(
    Math.ceil(lines.length / 4500),
    Math.ceil(blocks.length / 280),
  );
  const per = Math.ceil(blocks.length / parts);
  for (let i = 0; i < parts; i++) {
    const slice = blocks.slice(i * per, (i + 1) * per);
    if (!slice.length) continue;
    const from = i === 0 ? 1 : slice[0].line;
    const next = blocks[(i + 1) * per];
    const to = next ? next.line - 1 : lines.length;
    units.push({
      file,
      lines: to - from + 1,
      blocks: slice,
      readLines: [from, to],
    });
  }
}

for (const dir of ['shards', 'sorted'])
  for (const old of readdirSync(join(work, dir))) rmSync(join(work, dir, old));
const index: object[] = [];
let shard: { units: Unit[]; lines: number; blocks: number } | null = null;
let n = 0;
const id = (i: number) => `${name}-${String(i).padStart(3, '0')}`;
const flush = () => {
  if (!shard) return;
  n++;
  const manifest = {
    shard: id(n),
    root: top,
    files: shard.units.map((unit) => ({
      file: unit.file,
      ...(unit.readLines ? { readLines: unit.readLines } : {}),
      blocks: unit.blocks,
    })),
  };
  writeFileSync(
    join(work, 'shards', `${id(n)}.json`),
    JSON.stringify(manifest, null, 1),
  );
  index.push({
    id: id(n),
    root: top,
    files: shard.units.length,
    lines: shard.lines,
    blocks: shard.blocks,
  });
  shard = null;
};
for (const unit of units) {
  if (
    shard &&
    (shard.lines + unit.lines > MAX_LINES ||
      shard.blocks + unit.blocks.length > MAX_BLOCKS)
  )
    flush();
  shard ??= { units: [], lines: 0, blocks: 0 };
  shard.units.push(unit);
  shard.lines += unit.lines;
  shard.blocks += unit.blocks.length;
}
flush();
writeFileSync(
  join(work, 'shards', 'index.json'),
  JSON.stringify(index, null, 1),
);

const all: Totals = { files: 0, comments: 0, kept: 0, lines: 0 };
for (const row of Object.values(totals))
  for (const key of Object.keys(all) as (keyof Totals)[]) all[key] += row[key];
console.log(
  `${top} (tool comments judged by ${toolComment.from}, parsed with ${parser.name})`,
);
console.table({ ...totals, TOTAL: all });
console.log(
  'comments = comments to sort, kept = comments a tool reads, lines = whole lines the repo sheds when they go',
);
if (byHand)
  console.log(
    `${byHand} file(s) in a language no parser here proves (sql, css, cstyle, hash): sorted like the rest, then removed by hand; strip.ts names them`,
  );
if (unreadable.length)
  console.log(
    `not read (${unreadable.length}):\n  ${unreadable.slice(0, 20).join('\n  ')}`,
  );
console.log(
  n
    ? `${n} batch(es) written: ${join(work, 'shards', `${id(1)}.json`)}${n > 1 ? ` … ${id(n)}.json` : ''}`
    : 'nothing to sort',
);
