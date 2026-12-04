// Deletes every comment a tool doesn't read, in the repo or the paths named,
// and writes a file only when a parser proves it still means the same
// program. A language with no parser here is never written: its files are
// named for removing by hand. Run it from the repo's root, with the same
// paths as list.ts.
//
//   bun scripts/strip.ts [paths…]          strip
//   bun scripts/strip.ts [paths…] --dry    say what it would do
//   bun scripts/strip.ts --baseline        only the files the lint baseline allows comments in
//   bun scripts/strip.ts --ignore=<regex>  skip more files

import { readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { root } from './config';
import { ignored, keepPatterns, readArgs, scope, trackedFiles } from './files';
import {
  JS_EXT,
  parserFor,
  removeComments,
  sameProgram,
  sortComments,
  toolCommentTest,
} from './js';
import { stripOther } from './other';

const {
  flags,
  ignore,
  rest: paths,
} = readArgs(
  process.argv.slice(2),
  'strip.ts [paths…] [--dry] [--baseline] [--ignore=<regex>]',
  ['dry', 'baseline', 'ignore'],
);
const dry = flags.has('dry');
const top = root();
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

const done = { files: 0, comments: 0, kept: 0 };
const refused: string[] = [];
const notes: string[] = [];
const byHand: string[] = [];
for (const file of files) {
  const path = join(top, file);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    continue;
  }
  if (JS_EXT.has(extname(file))) {
    let ast;
    try {
      ast = parser.parse(text, file);
    } catch (error) {
      refused.push(
        `${file}: does not parse (${(error as Error).message.split('\n')[0]})`,
      );
      continue;
    }
    const { drop, kept } = sortComments(
      ast,
      text,
      file,
      toolComment.test,
      keep,
      toolComment.licenceLines,
    );
    done.kept += kept.length;
    const reasons = new Map<string, number>();
    for (const { why } of kept)
      if (why !== 'tool') reasons.set(why, (reasons.get(why) ?? 0) + 1);
    for (const [why, n] of reasons) notes.push(`${file}: ${n} kept, ${why}`);
    if (!drop.length) continue;
    const result = removeComments(ast, text, drop);
    let same = false;
    try {
      same = sameProgram(parser.parse, text, result, file);
    } catch (error) {
      refused.push(
        `${file}: the result does not parse (${(error as Error).message.split('\n')[0]})`,
      );
      continue;
    }
    if (!same) {
      refused.push(`${file}: removing its comments would change the program`);
      continue;
    }
    done.files++;
    done.comments += drop.length;
    if (!dry) writeFileSync(path, result);
    continue;
  }
  let stripped;
  try {
    stripped = stripOther(file, text, keep);
  } catch (error) {
    refused.push(`${file}: ${(error as Error).message.slice(0, 160)}`);
    continue;
  }
  if (!stripped) continue;
  if (stripped.byHand) {
    if (stripped.failed)
      byHand.push(
        `${file}: ${stripped.proof.replace(/^FAILED: /, '')}; find its comments by eye`,
      );
    else if (stripped.removed.length)
      byHand.push(`${file}: ${stripped.removed.length} comment(s)`);
    else if (stripped.kind === 'shell')
      byHand.push(`${file}: ${stripped.proof}`);
    continue;
  }
  if (stripped.failed) {
    refused.push(`${file}: ${stripped.proof}`);
    continue;
  }
  if (!stripped.removed.length) continue;
  if (stripped.proof.includes('left alone'))
    notes.push(`${file}: ${stripped.proof}`);
  done.files++;
  done.comments += stripped.removed.length;
  if (!dry) writeFileSync(path, stripped.text);
}
console.log(
  `${dry ? 'would remove' : 'removed'} ${done.comments} comments from ${done.files} files; ${done.kept} tool comments kept (judged by ${toolComment.from})`,
);
if (notes.length)
  console.log(`notes (${notes.length}):\n  ${notes.slice(0, 80).join('\n  ')}`);
if (byHand.length)
  console.log(
    `by hand (${byHand.length}): no parser here proves these files, so they are not written. Remove their sorted comments yourself; prove.ts then checks them with this skill's reader and lists them for a read of their diff.\n  ${byHand.join('\n  ')}`,
  );
if (refused.length)
  console.log(`left untouched (${refused.length}):\n  ${refused.join('\n  ')}`);
if (!dry)
  console.log(
    "next: run the project's formatter on the changed files, then prove.ts",
  );
process.exit(refused.length ? 1 : 0);
