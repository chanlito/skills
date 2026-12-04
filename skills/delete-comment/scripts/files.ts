// What every delete-comment script shares: its arguments, the files a sweep
// reads, the comments the project keeps, and the sweep's scratch folder.

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, glob, root } from './config';

export type Args = {
  flags: Set<string>;
  ignore: RegExp[];
  rest: string[];
  work: string;
};

export function readArgs(argv: string[], usage: string, known: string[] = []) {
  const flags = new Set<string>();
  const ignore: RegExp[] = [];
  const rest: string[] = [];
  let work = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--work') work = argv[++i] ?? '';
    else if (arg.startsWith('--work=')) work = arg.slice(7);
    else if (arg.startsWith('--ignore=') && known.includes('ignore'))
      ignore.push(new RegExp(arg.slice(9)));
    else if (arg.startsWith('-')) {
      if (!known.includes(arg.slice(2))) {
        console.error(`Unknown option ${arg}. Usage: ${usage}`);
        process.exit(2);
      }
      flags.add(arg.slice(2));
    } else rest.push(arg);
  }
  const folder = work
    ? resolve(work)
    : join(privateFolder(), `${repoName()}-${pathKey(root())}`);
  for (const dir of ['shards', 'sorted', 'result'])
    mkdirSync(join(folder, dir), { recursive: true, mode: 0o700 });
  return { flags, ignore, rest, work: folder } satisfies Args;
}

function privateFolder() {
  const uid = process.getuid?.();
  const folder = join(tmpdir(), `delete-comment-${uid ?? 'user'}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stat = lstatSync(folder);
  if (
    !stat.isDirectory() ||
    (uid !== undefined && (stat.uid !== uid || (stat.mode & 0o077) !== 0))
  ) {
    console.error(
      `${folder} is not a private folder of yours: pass --work <dir> to use another.`,
    );
    process.exit(2);
  }
  return folder;
}

function pathKey(path: string) {
  let hash = 5381;
  for (const char of path) hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0;
  return hash.toString(36);
}

export function scope(paths: string[], baseline: boolean) {
  if (!baseline) return paths;
  if (paths.length) {
    console.error('Pass paths or --baseline, not both.');
    process.exit(2);
  }
  const path = join(root(), 'eslint-comments-baseline.json');
  const files = (existsSync(path) ? Object.keys(readJson<object>(path)) : [])
    .map((file) => join(root(), file))
    .filter((file) => existsSync(file));
  if (!files.length) {
    console.log(
      'The baseline is empty: no JavaScript or TypeScript comment is left to sort.',
    );
    process.exit(0);
  }
  return files;
}

export const repoName = () =>
  basename(root()).replace(/[^A-Za-z0-9_-]/g, '-') || 'repo';

export const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(path, 'utf8')) as T;

export function git(...args: string[]) {
  const run = spawnSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: root(),
    encoding: 'utf8',
    maxBuffer: 1024 ** 3,
  });
  if (run.status !== 0)
    throw new Error(run.stderr.trim() || `git ${args[0]} failed`);
  return run.stdout;
}

export function trackedFiles(paths: string[], ignore: RegExp[] = []) {
  const missing = paths.filter((p) => !existsSync(resolve(p)));
  if (missing.length) {
    console.error(`No files here match ${missing.join(', ')}.`);
    process.exit(2);
  }
  const top = root();
  const real = realpathSync(top);
  const self = realpathSync(dirname(dirname(fileURLToPath(import.meta.url))));
  const within = (path: string, folder: string) =>
    path === folder || path.startsWith(folder + sep);
  const named = paths.map((p) => relative(top, resolve(p)) || '.');
  return git(
    '--literal-pathspecs',
    'ls-files',
    '-z',
    '--',
    ...(named.length ? named : ['.']),
  )
    .split('\0')
    .filter(Boolean)
    .filter((file) => {
      if (ignore.some((pattern) => pattern.test(file))) return false;
      const path = join(top, file);
      if (!existsSync(path) || !lstatSync(path).isFile()) return false;
      const actual = realpathSync(path);
      return within(actual, real) && !within(actual, self);
    });
}

function lintIgnores() {
  const path = join(root(), 'eslint.comments.config.mjs');
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  const patterns: RegExp[] = [];
  for (const name of ['VENDORED', 'GENERATED']) {
    const list = text.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`));
    if (!list) continue;
    for (const entry of list[1].matchAll(/'([^']+)'/g))
      patterns.push(glob(entry[1]));
  }
  return patterns;
}

export function ignored(extra: RegExp[] = []) {
  return [...config().comments.ignore.map(glob), ...lintIgnores(), ...extra];
}

export function keepPatterns() {
  return config().comments.keep.map((re) => new RegExp(re));
}

export const kept = (text: string, keep: RegExp[]) =>
  keep.length > 0 &&
  text
    .split('\n')
    .some((line) =>
      keep.some((re) => re.test(line.replace(/^[\s*]+/, '').trim())),
    );
