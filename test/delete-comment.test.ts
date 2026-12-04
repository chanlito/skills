import { expect, test } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const SKILL = join(import.meta.dir, '../skills/delete-comment');
const MODULES = join(import.meta.dir, '../node_modules');

const run = (cwd: string, script: string, ...args: string[]) =>
  spawnSync('bun', [join(SKILL, 'scripts', script), ...args], {
    cwd,
    encoding: 'utf8',
  });

function write(dir: string, files: Record<string, string>) {
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
}

function repo(
  files: Record<string, string>,
  parsers: 'all' | 'espree' | 'none' = 'all',
) {
  const dir = mkdtempSync(join(tmpdir(), 'skills-delete-comment-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  write(dir, {
    '.gitignore': 'node_modules\n',
    'skills.config.json': JSON.stringify({ lessons: 'off' }),
    ...files,
  });
  git('add', '-A');
  git('commit', '-qm', 'feat: start');
  if (parsers === 'all') symlinkSync(MODULES, join(dir, 'node_modules'));
  if (parsers === 'espree') {
    mkdirSync(join(dir, 'node_modules'));
    for (const name of ['espree', 'acorn', 'acorn-jsx', 'eslint-visitor-keys'])
      symlinkSync(join(MODULES, name), join(dir, 'node_modules', name));
  }
  return dir;
}

const read = (dir: string, file: string) =>
  readFileSync(join(dir, file), 'utf8');
const work = () => mkdtempSync(join(tmpdir(), 'skills-delete-comment-work-'));
const firstBatch = (folder: string) => {
  const [first] = JSON.parse(
    readFileSync(join(folder, 'shards', 'index.json'), 'utf8'),
  ) as { id: string }[];
  return first.id;
};

const SOURCE = [
  '// A header nobody needs.',
  'export function pay(amount: number) {',
  '  // eslint-disable-next-line no-console',
  '  console.log(amount); // trailing note',
  '  try {',
  '    risky();',
  '  } catch {',
  '    // the reason the error is dropped',
  '  }',
  '  /** Doc that repeats the name. */',
  '  return amount;',
  '}',
  '',
].join('\n');

test('strip removes comments, keeps what a tool reads, and the program is the same', () => {
  const dir = repo({ 'src/pay.ts': SOURCE });
  const folder = work();
  const listed = run(dir, 'list.ts', '--work', folder);
  expect(listed.status).toBe(0);
  expect(listed.stdout).toContain('1 batch(es) written');
  expect(listed.stdout).toContain("judged by the skill's rule/no-comments.cjs");
  const manifest = JSON.parse(
    readFileSync(join(folder, 'shards', `${firstBatch(folder)}.json`), 'utf8'),
  );
  expect(
    manifest.files[0].blocks.map((block: { line: number }) => block.line),
  ).toEqual([1, 4, 10]);

  const stripped = run(join(dir, 'src'), 'strip.ts');
  expect(stripped.status).toBe(0);
  const after = read(dir, 'src/pay.ts');
  expect(after).not.toContain('A header nobody needs');
  expect(after).not.toContain('trailing note');
  expect(after).not.toContain('Doc that repeats');
  expect(after).toContain('eslint-disable-next-line no-console');
  expect(after).toContain('the reason the error is dropped');
  expect(stripped.stdout).toContain('1 kept, only content of an empty block');

  const proved = run(dir, 'prove.ts');
  expect(proved.status).toBe(0);
  expect(proved.stdout).toContain(
    '1 JavaScript and TypeScript files parse to the same program',
  );
});

test('prove names a file whose code changed', () => {
  const dir = repo({ 'src/pay.ts': SOURCE });
  write(dir, {
    'src/pay.ts': SOURCE.replace('return amount;', 'return amount + 1;'),
  });
  const proved = run(dir, 'prove.ts');
  expect(proved.status).toBe(1);
  expect(proved.stdout).toMatch(
    /MORE THAN COMMENTS CHANGED \(1\):\n {2}src\/pay\.ts/,
  );
});

test('a script that prints its own header is left whole, for the hand', () => {
  const script = [
    '#!/usr/bin/env bash',
    '# usage: tool.sh <thing>',
    '#   does the thing',
    'set -u',
    '# a note about the next line',
    'sed -n \'2,/^set -u/{/^set -u/!p;}\' "$0"',
    '',
  ].join('\n');
  const dir = repo({ 'tool.sh': script }, 'none');
  const stripped = run(dir, 'strip.ts');
  expect(stripped.status).toBe(0);
  expect(read(dir, 'tool.sh')).toBe(script);
  expect(stripped.stdout).toContain(
    'tool.sh: the script reads its own file or saves its own path',
  );
  write(dir, {
    'tool.sh': script.replace('# a note about the next line\n', ''),
  });
  const proved = run(dir, 'prove.ts');
  expect(proved.status).toBe(0);
  expect(proved.stdout).toMatch(/no parser proves these[^\n]*\n {2}tool\.sh/);
});

test('YAML and shell comments go while comment lines inside a script string stay', () => {
  const workflow = [
    '# why this workflow exists',
    'name: ci',
    'jobs:',
    '  test:',
    '    steps:',
    '      - run: |',
    '          # printed by the shell, part of the string',
    '          npm test',
    '',
  ].join('\n');
  const dir = repo({ '.github/workflows/ci.yml': workflow }, 'none');
  const stripped = run(dir, 'strip.ts');
  expect(stripped.status).toBe(0);
  const after = read(dir, '.github/workflows/ci.yml');
  expect(after).not.toContain('why this workflow exists');
  expect(after).toContain('part of the string');
  expect(run(dir, 'prove.ts').stdout).toContain('1 other files');
});

test('check-sort refuses a batch with a comment left unsorted', () => {
  const dir = repo({ 'src/pay.ts': SOURCE });
  const folder = work();
  run(dir, 'list.ts', '--work', folder);
  const id = firstBatch(folder);
  const sorted = (T: number[]) =>
    writeFileSync(
      join(folder, 'sorted', `${id}.json`),
      JSON.stringify({
        shard: id,
        T: { 'src/pay.ts': T },
        S: [],
        E: [],
        D: [],
      }),
    );
  sorted([1, 4]);
  const partial = run(dir, 'check-sort.ts', id, '--work', folder);
  expect(partial.status).toBe(1);
  expect(partial.stdout).toContain('1 block(s) not sorted: src/pay.ts:10');
  sorted([1, 4, 10]);
  expect(run(dir, 'check-sort.ts', id, '--work', folder).stdout).toMatch(/^OK/);
  const ledger = run(dir, 'ledger.ts', '--work', folder);
  expect(ledger.status).toBe(0);
  expect(read(folder, 'result/ledger.csv')).toContain('A header nobody needs');
  expect(read(folder, 'result/excuses.json')).toBe('[]');
});

test('comments.ignore and comments.keep from skills.config are honoured', () => {
  const dir = repo({
    'skills.config.json': JSON.stringify({
      lessons: 'off',
      comments: { ignore: ['src/api/**'], keep: ['^i18n:'] },
    }),
    'src/a.ts': '// Goes.\nexport const a = 1; // i18n: label\n',
    'src/api/client.ts': '// Written by a tool.\nexport const b = 2;\n',
    'src/generated/types.ts': '// Also written by a tool.\nexport {};\n',
    'deploy.sh': '#!/bin/sh\n# i18n: keep me\n# goes\necho hi\n',
  });
  const listed = run(dir, 'list.ts', '--work', work());
  expect(listed.stdout).toMatch(/js\/ts\s+│\s+1\s+│\s+1\s+│\s+1/);
  expect(run(dir, 'strip.ts').status).toBe(0);
  expect(read(dir, 'src/a.ts')).toBe('export const a = 1; // i18n: label\n');
  expect(read(dir, 'src/api/client.ts')).toContain('Written by a tool');
  expect(read(dir, 'src/generated/types.ts')).toContain('Also written');
  expect(read(dir, 'deploy.sh')).toBe('#!/bin/sh\n# i18n: keep me\necho hi\n');
});

test("the project's own rule decides what a tool comment is", () => {
  const rule =
    'module.exports = { isToolComment: (c) => /^ keep-me/.test(c.value) };\n';
  const dir = repo({
    'tools/eslint/no-comments.cjs': rule,
    'src/a.js':
      '// keep-me\n// eslint-disable-next-line\nexport const a = 1;\n',
  });
  const stripped = run(dir, 'strip.ts', 'src');
  expect(stripped.stdout).toContain('judged by tools/eslint/no-comments.cjs');
  expect(read(dir, 'src/a.js')).toBe('// keep-me\nexport const a = 1;\n');

  const named = repo({
    'skills.config.json': JSON.stringify({
      lessons: 'off',
      comments: { rule: 'lint/rule.cjs' },
    }),
    'lint/rule.cjs': rule,
    'src/a.js': '// keep-me\n// goes\nexport const a = 1;\n',
  });
  expect(run(named, 'strip.ts', 'src').stdout).toContain(
    'judged by lint/rule.cjs',
  );
  expect(read(named, 'src/a.js')).toBe('// keep-me\nexport const a = 1;\n');

  const silent = repo({
    'tools/eslint/no-comments.cjs': 'module.exports = {};\n',
    'src/a.js': '// stays\nexport const a = 1;\n',
  });
  const refused = run(silent, 'strip.ts');
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain(
    'tools/eslint/no-comments.cjs exports no isToolComment',
  );
  expect(read(silent, 'src/a.js')).toContain('// stays');
});

test('plain JavaScript falls back to espree; TypeScript without a parser is refused', () => {
  const dir = repo(
    {
      'src/a.mjs': '#!/usr/bin/env node\n// goes\nexport const a = <b />;\n',
      'src/b.cjs': '// goes\nmodule.exports = 1;\nreturn;\n',
    },
    'espree',
  );
  const listed = run(dir, 'list.ts', '--work', work());
  expect(listed.stdout).toContain('parsed with espree');
  expect(run(dir, 'strip.ts').status).toBe(0);
  expect(read(dir, 'src/a.mjs')).toBe(
    '#!/usr/bin/env node\nexport const a = <b />;\n',
  );
  expect(run(dir, 'prove.ts').stdout).toContain('2 JavaScript');

  write(dir, { 'src/c.ts': '// goes\nexport const c: number = 1;\n' });
  execFileSync('git', ['add', 'src/c.ts'], { cwd: dir });
  const refused = run(dir, 'strip.ts');
  expect(refused.status).toBe(2);
  expect(refused.stderr.trim()).toBe(
    'This repo has TypeScript and no TypeScript parser: add @typescript-eslint/typescript-estree (and typescript) as dev dependencies.',
  );
  expect(read(dir, 'src/c.ts')).toContain('// goes');

  const bare = repo({ 'a.js': '// goes\nexport {};\n' }, 'none');
  const none = run(bare, 'list.ts', '--work', work());
  expect(none.status).toBe(2);
  expect(none.stderr).toContain('add @typescript-eslint/typescript-estree');
  expect(run(bare, 'list.ts', 'nope').stderr).toContain(
    'No files here match nope.',
  );
  expect(run(bare, 'strip.ts', '--force').status).toBe(2);
});

test('the shipped rule and config lint a project, with a baseline that only goes down', () => {
  const dir = repo(
    {
      'eslint.comments.config.mjs': read(
        SKILL,
        'rule/eslint.comments.config.mjs',
      ),
      'src/a.js': '// one\n// two\nexport const a = 1;\n',
      'src/vendor/lib.js': '// not ours\nexport {};\n',
    },
    'none',
  );
  mkdirSync(join(dir, 'tools/eslint'), { recursive: true });
  for (const file of ['no-comments.cjs', 'lint-comments.cjs'])
    cpSync(join(SKILL, 'rule', file), join(dir, 'tools/eslint', file));
  const lint = (...args: string[]) =>
    spawnSync(
      'node',
      [
        join(MODULES, 'eslint/bin/eslint.js'),
        '--quiet',
        '--config',
        'eslint.comments.config.mjs',
        '--suppressions-location',
        'eslint-comments-baseline.json',
        '.',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
  expect(lint('--suppress-rule', 'local/no-comments').status).toBe(0);
  expect(JSON.parse(read(dir, 'eslint-comments-baseline.json'))).toEqual({
    'src/a.js': { 'local/no-comments': { count: 2 } },
  });
  write(dir, { 'src/a.js': '// one\n// two\n// three\nexport const a = 1;\n' });
  expect(lint().status).toBe(1);
  write(dir, { 'src/a.js': 'export const a = 1;\n' });
  expect(lint('--prune-suppressions').status).toBe(0);
  expect(JSON.parse(read(dir, 'eslint-comments-baseline.json'))).toEqual({});

  const ratchet = () =>
    spawnSync('node', ['tools/eslint/lint-comments.cjs', '--base=HEAD'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NODE_PATH: MODULES },
    });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'chore: an empty baseline'], {
    cwd: dir,
  });
  expect(ratchet().status).toBe(0);
  write(dir, {
    'src/a.js': '// back again\nexport const a = 1;\n',
    'eslint-comments-baseline.json': JSON.stringify({
      'src/a.js': { 'local/no-comments': { count: 1 } },
    }),
  });
  const raised = ratchet();
  expect(raised.status).toBe(1);
  expect(raised.stderr).toContain('went up from 0 to 1 comments');
});

test('SQL, Dockerfile and Kotlin are listed and checked, and never written', () => {
  const sql = [
    '-- goes',
    "SELECT 'a",
    '-- inside the string',
    "b' AS x;",
    'CREATE FUNCTION f() RETURNS int AS $$',
    '-- inside the body',
    'SELECT 1; $$ LANGUAGE sql;',
    '',
  ].join('\n');
  const docker = [
    '# syntax=docker/dockerfile:1',
    'FROM alpine',
    '# goes',
    'RUN <<EOF',
    '# part of the script',
    'echo hi',
    'EOF',
    '',
  ].join('\n');
  const kotlin = '/* outer /* inner */ still a comment */\nval a = 1\n';
  const dir = repo(
    { 'db/a.sql': sql, Dockerfile: docker, 'src/a.kt': kotlin },
    'none',
  );
  const folder = work();
  const listed = run(dir, 'list.ts', '--work', folder);
  expect(listed.stdout).toContain(
    '2 file(s) in a language no parser here proves',
  );
  const manifest = JSON.parse(
    readFileSync(join(folder, 'shards', `${firstBatch(folder)}.json`), 'utf8'),
  ) as { files: { file: string; blocks: { line: number }[] }[] };
  expect(
    manifest.files.map(({ file, blocks }) => [file, blocks.map((b) => b.line)]),
  ).toEqual([
    ['Dockerfile', [3]],
    ['db/a.sql', [1]],
  ]);

  const stripped = run(dir, 'strip.ts');
  expect(stripped.status).toBe(0);
  expect(stripped.stdout).toContain('by hand (3)');
  expect(stripped.stdout).toContain('db/a.sql: 1 comment(s)');
  expect(stripped.stdout).toContain('Dockerfile: 1 comment(s)');
  expect(stripped.stdout).toContain(
    'src/a.kt: removing its comments would change what it reads as; find its comments by eye',
  );
  expect(read(dir, 'src/a.kt')).toBe(kotlin);
  expect(read(dir, 'db/a.sql')).toBe(sql);
  expect(read(dir, 'Dockerfile')).toBe(docker);

  write(dir, {
    'db/a.sql': sql.replace('-- goes\n', ''),
    Dockerfile: docker.replace('# goes\n', ''),
  });
  const byHand = run(dir, 'prove.ts');
  expect(byHand.status).toBe(0);
  expect(byHand.stdout).toContain('2 other files');
  expect(byHand.stdout).toContain('no parser proves these');

  write(dir, { 'db/a.sql': sql.replace("b' AS x", "c' AS x") });
  const proved = run(dir, 'prove.ts');
  expect(proved.status).toBe(1);
  expect(proved.stdout).toContain(
    'MORE THAN COMMENTS CHANGED (1):\n  db/a.sql',
  );
});

test('shell files need bash 5.2, and a quoted heredoc keeps its lines', () => {
  const script = '#!/bin/sh\ncat <<\\EOF\n# printed\nEOF\n# goes\necho done\n';
  const dir = repo({ 'run.sh': script }, 'none');
  const fake = mkdtempSync(join(tmpdir(), 'skills-delete-comment-bin-'));
  write(fake, {
    bash: '#!/bin/sh\n[ "$1" = --pretty-print ] && exit 2\nexec /bin/bash "$@"\n',
  });
  execFileSync('chmod', ['+x', join(fake, 'bash')]);
  const old = spawnSync('bun', [join(SKILL, 'scripts/strip.ts')], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${fake}:${process.env.PATH}` },
  });
  expect(old.status).toBe(1);
  expect(old.stdout).toContain('needs bash 5.2 or later');
  expect(read(dir, 'run.sh')).toBe(script);

  expect(run(dir, 'strip.ts').status).toBe(0);
  expect(read(dir, 'run.sh')).toBe(
    '#!/bin/sh\ncat <<\\EOF\n# printed\nEOF\necho done\n',
  );
});

test('files with non-ASCII names are read, and tracked symlinks are never written through', () => {
  const outside = mkdtempSync(join(tmpdir(), 'skills-delete-comment-out-'));
  write(outside, { 'secret.ts': '// not this repo\nexport const s = 1;\n' });
  const dir = repo({ 'src/café.ts': '// goes\nexport const c = 1;\n' });
  symlinkSync(join(outside, 'secret.ts'), join(dir, 'src/link.ts'));
  execFileSync('git', ['add', 'src/link.ts'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'feat: link'], { cwd: dir });
  expect(run(dir, 'strip.ts').status).toBe(0);
  expect(read(dir, 'src/café.ts')).toBe('export const c = 1;\n');
  expect(read(outside, 'secret.ts')).toContain('// not this repo');
});

test('ledger fails on an unsorted block, a bad site is named, and a re-list clears old sorting', () => {
  const dir = repo({ 'src/pay.ts': SOURCE });
  const folder = work();
  run(dir, 'list.ts', '--work', folder);
  const id = firstBatch(folder);
  const sorted = join(folder, 'sorted', `${id}.json`);
  const record = {
    title: 'Name the retry limit',
    hack: 'A bare 3.',
    fix: 'A named constant.',
    area: 'pay/retry',
  };
  writeFileSync(
    sorted,
    JSON.stringify({
      shard: id,
      T: { 'src/pay.ts': [1] },
      S: [],
      E: [{ ...record, sites: [{ file: 'src/pay.ts', line: 4 }] }],
      D: [],
    }),
  );
  expect(run(dir, 'check-sort.ts', id, '--work', folder).stdout).toContain(
    'E[0] site src/pay.ts needs "lines"',
  );
  const ledger = run(dir, 'ledger.ts', '--work', folder);
  expect(ledger.status).toBe(1);
  expect(ledger.stdout).toContain('BATCHES check-sort.ts REFUSES');
  expect(ledger.stdout).toContain(`${id}: E[0] site src/pay.ts needs "lines"`);
  expect(ledger.stdout).not.toContain('every batch is sorted');

  writeFileSync(
    sorted,
    JSON.stringify({ shard: id, T: { 'src/pay.ts': '14' }, S: {}, E: [{}] }),
  );
  const loose = run(dir, 'check-sort.ts', id, '--work', folder);
  expect(loose.status).toBe(1);
  expect(loose.stdout).toContain('"S" must be an array');
  expect(run(dir, 'ledger.ts', '--work', folder).status).toBe(1);
  writeFileSync(join(folder, 'result', 'ledger.csv'), 'kept\n');

  run(dir, 'list.ts', '--work', folder);
  expect(readdirSync(join(folder, 'sorted'))).toEqual([]);
  expect(read(folder, 'result/ledger.csv')).toBe('kept\n');
});

test('the reader checks a hand edit, and says so when it cannot read a file', () => {
  const java = [
    'class A {',
    '  String s = """',
    '    a \\""" b // not a comment',
    '    """;',
    '  String t = """',
    '    y \\""" z',
    '    """; // goes',
    '}',
    '',
  ].join('\n');
  const gradle = 'def u = $/http://example.com/$ // goes\n';
  const slashy = 'def glob = /*.txt/ // goes\ndef n = 1 /* goes */\n';
  const escaped = "def p = name.replaceAll(/\\//, '.') // goes\n";
  const named = [
    'class T {',
    "  fun `reads a // b and it's fine`() {}",
    '  // goes',
    '}',
    '',
  ].join('\n');
  const oracle = [
    "SELECT q'[don't",
    '-- keep me',
    "won't]' FROM dual;",
    '',
  ].join('\n');
  const mysql = ["SELECT 'it\\'s", '-- gone?', "it\\'s', 1;", ''].join('\n');
  const minus = ['-- goes', 'SELECT 5', '--1;', ''].join('\n');
  const css =
    'a { background: url( /*x*/ ); }\n/* goes */\nb { color: red; }\n';
  const conf = '# goes\npassword = abc #def\n';
  const files = {
    'A.java': java,
    'build.gradle': gradle,
    'glob.gradle': slashy,
    'esc.gradle': escaped,
    'T.kt': named,
    'q.sql': oracle,
    'm.sql': mysql,
    'n.sql': minus,
    'a.css': css,
    'app.conf': conf,
  };
  const dir = repo(files, 'none');
  const stripped = run(dir, 'strip.ts');
  expect(stripped.status).toBe(0);
  for (const [file, text] of Object.entries(files))
    expect(read(dir, file)).toBe(text);
  for (const file of [
    'A.java',
    'build.gradle',
    'glob.gradle',
    'esc.gradle',
    'T.kt',
    'm.sql',
    'a.css',
  ])
    expect(stripped.stdout).toMatch(
      new RegExp(`${file}: [^\\n]*; find its comments by eye`),
    );
  expect(stripped.stdout).toContain(
    "esc.gradle: can't read it (An escaped slash",
  );
  expect(stripped.stdout).toContain('n.sql: 1 comment(s)');
  expect(stripped.stdout).toContain('app.conf: 1 comment(s)');
  expect(stripped.stdout).not.toContain('q.sql');

  write(dir, {
    'n.sql': minus.replace('-- goes\n', ''),
    'app.conf': conf.replace('# goes\n', ''),
    'T.kt': named.replace('  // goes\n', ''),
  });
  const proved = run(dir, 'prove.ts');
  expect(proved.status).toBe(0);
  expect(proved.stdout).toContain('3 other files');
  expect(proved.stdout).toContain('no parser proves these');
  write(dir, {
    'n.sql': read(dir, 'n.sql').replace('--1;', '--2;'),
    'app.conf': read(dir, 'app.conf').replace('#def', '#xyz'),
    'A.java': read(dir, 'A.java').replace('// not a comment', '// changed'),
    'T.kt': read(dir, 'T.kt').replace('a // b', 'a // c'),
  });
  const changed = run(dir, 'prove.ts');
  expect(changed.status).toBe(1);
  expect(changed.stdout).toContain('MORE THAN COMMENTS CHANGED (4)');
});

test('licence headers stay, in every language', () => {
  const block =
    '/*\n * Copyright 2024 Example Org\n * Licensed under the Apache License\n */\n// goes\nexport const a = 1;\n';
  const lines =
    '// Copyright (c) Example Org\n//\n// Licensed under the MIT License\n\n// goes\nexport const b = 1;\n';
  const shell =
    '#!/bin/sh\n# Copyright 2024 Example Org\n# SPDX-License-Identifier: MIT\n\n# goes\necho hi\n';
  const dir = repo({ 'src/a.js': block, 'src/b.js': lines, 'run.sh': shell });
  expect(run(dir, 'strip.ts').status).toBe(0);
  expect(read(dir, 'src/a.js')).toBe(block.replace('// goes\n', ''));
  expect(read(dir, 'src/b.js')).toBe(lines.replace('// goes\n', ''));
  expect(read(dir, 'run.sh')).toBe(shell.replace('# goes\n', ''));
});

test('a script that reads its own file is left whole, and one that only finds its folder is stripped', () => {
  const reads = {
    'grep.sh':
      '#!/bin/sh\n## usage: run.sh\necho hi\n## more help\ngrep \'^##\' "${0}"\n',
    'sed.sh': '#!/bin/sh\n## usage\nsed -n \'s/^## //p\' "$0"\n# a note\n',
    'awk.sh': "#!/bin/sh\n#: usage\nawk '/^#:/' $0\n# a note\n",
    'loop.sh':
      '#!/bin/bash\n# help\nwhile read -r line; do echo "$line"; done < "$0"\n',
    'named.sh': '#!/bin/bash\n# help\nself="$0"\ngrep \'^#\' "$self"\n',
    'split.sh': '#!/bin/bash\n# help\nsed -n 2p \\\n  "${BASH_SOURCE[0]}"\n',
    'apostrophe.sh':
      '#!/bin/sh\n# help\necho "don\'t"; cat "$0" | grep -v \'^#\'\n',
  };
  const folder =
    '#!/bin/bash\n# goes\ncd "$(dirname "${BASH_SOURCE[0]}")"\necho "usage: $0 <file>"\nawk \'{ print $0 }\' list.txt\n';
  const kotlin = '// goes\nval s = "unterminated\n';
  const dir = repo(
    { ...reads, 'folder.sh': folder, 'src/a.kt': kotlin },
    'none',
  );
  const stripped = run(dir, 'strip.ts');
  expect(stripped.status).toBe(0);
  for (const [file, text] of Object.entries(reads)) {
    expect(read(dir, file)).toBe(text);
    expect(stripped.stdout).toContain(
      `${file}: the script reads its own file or saves its own path`,
    );
  }
  expect(stripped.stdout).toMatch(
    /src\/a\.kt: [^\n]*; find its comments by eye/,
  );
  expect(read(dir, 'src/a.kt')).toBe(kotlin);
  expect(read(dir, 'folder.sh')).toBe(folder.replace('# goes\n', ''));
});

test('a file reached through a symlinked folder is never written, and paths with --baseline are refused', () => {
  const outside = mkdtempSync(join(tmpdir(), 'skills-delete-comment-out-'));
  const dir = repo({ 'd/x.sh': '#!/bin/sh\n# goes\necho hi\n' }, 'none');
  renameSync(join(dir, 'd'), join(outside, 'd'));
  symlinkSync(join(outside, 'd'), join(dir, 'd'));
  run(dir, 'strip.ts');
  expect(read(outside, 'd/x.sh')).toContain('# goes');
  expect(run(dir, 'strip.ts', 'd', '--baseline').status).toBe(2);
});

test('strip --baseline strips only the files the baseline names', () => {
  const dir = repo({
    'eslint-comments-baseline.json': JSON.stringify({
      'src/a.ts': { 'local/no-comments': { count: 1 } },
    }),
    'src/a.ts': '// goes\nexport const a = 1;\n',
    'src/b.ts': '// stays\nexport const b = 1;\n',
  });
  expect(run(dir, 'strip.ts', '--baseline').status).toBe(0);
  expect(read(dir, 'src/a.ts')).toBe('export const a = 1;\n');
  expect(read(dir, 'src/b.ts')).toContain('// stays');
});

test('blank lines in a YAML block scalar survive, and Python keeps the lines its tools read', () => {
  const yaml = [
    '# goes',
    'key: |',
    '  line one',
    '',
    '',
    '  line two',
    '',
    '# goes too',
    'other: 1',
    '',
  ].join('\n');
  const python = [
    '# -*- coding: utf-8 -*-',
    'import os  # noqa: F401',
    '# goes',
    'x = 1  # nosec',
    'y = 2  # goes',
    '',
  ].join('\n');
  const dir = repo({ 'a.yml': yaml, 'a.py': python }, 'none');
  const stripped = run(dir, 'strip.ts');
  expect(stripped.status).toBe(0);
  expect(read(dir, 'a.yml')).toBe(
    'key: |\n  line one\n\n\n  line two\n\nother: 1\n',
  );
  expect(read(dir, 'a.py')).toBe(
    '# -*- coding: utf-8 -*-\nimport os  # noqa: F401\nx = 1  # nosec\ny = 2\n',
  );
});
