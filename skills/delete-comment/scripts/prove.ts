// Proves that only comments changed since a commit: every changed file is
// parsed again and compared with its version there. Run it after strip.ts
// and the project's formatter, from the repo's root.
//
//   bun scripts/prove.ts [base]   compare with base (default: HEAD)

import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { root } from './config';
import { git, readArgs } from './files';
import { JS_EXT, parserFor, sameProgram } from './js';
import { noParserProves, sameMeaning } from './other';

const { rest } = readArgs(process.argv.slice(2), 'prove.ts [base]');
const [base = 'HEAD'] = rest;
const top = root();
let commit: string;
let changed: string[];
try {
  commit = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${base}^{commit}`,
  ).trim();
  changed = git('diff', '--name-only', '-z', commit, '--')
    .split('\0')
    .filter(Boolean);
} catch (error) {
  console.error(`Can't compare with ${base}: ${(error as Error).message}`);
  process.exit(2);
}
const parser = parserFor();
const missing = parser.missing(changed);
if (missing) {
  console.error(missing);
  process.exit(2);
}

const proven = { code: 0, other: 0 };
const changedCode: string[] = [];
const unchecked: string[] = [];
const readHere: string[] = [];
for (const file of changed) {
  if (!existsSync(join(top, file))) {
    changedCode.push(`${file}: deleted`);
    continue;
  }
  let before: string;
  try {
    before = git('show', `${commit}:${file}`);
  } catch {
    unchecked.push(`${file} (new)`);
    continue;
  }
  const after = readFileSync(join(top, file), 'utf8');
  try {
    if (JS_EXT.has(extname(file))) {
      if (sameProgram(parser.parse, before, after, file)) proven.code++;
      else changedCode.push(file);
      continue;
    }
    const same = sameMeaning(file, before, after);
    if (same === null) unchecked.push(file);
    else if (same) {
      proven.other++;
      if (noParserProves(file, before)) readHere.push(file);
    } else changedCode.push(file);
  } catch (error) {
    changedCode.push(`${file}: ${(error as Error).message.slice(0, 160)}`);
  }
}
console.log(
  `${proven.code} JavaScript and TypeScript files parse to the same program as ${base}; ${proven.other} other files (shell, YAML, Python, SQL, CSS, Kotlin, config) mean the same`,
);
if (changedCode.length)
  console.log(
    `MORE THAN COMMENTS CHANGED (${changedCode.length}):\n  ${changedCode.join('\n  ')}`,
  );
if (readHere.length)
  console.log(
    `no parser proves these (this skill's own reader checked them, or the script reads its own file), so read their diff too (${readHere.length}):\n  ${readHere.join('\n  ')}`,
  );
if (unchecked.length)
  console.log(
    `not checked here, read their diff (${unchecked.length}):\n  ${unchecked.join('\n  ')}`,
  );
process.exit(changedCode.length ? 1 : 0);
