'use strict';

const { execFileSync, spawnSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

const BASELINE = 'eslint-comments-baseline.json';

function total(baseline) {
  let count = 0;
  for (const rules of Object.values(baseline ?? {})) {
    for (const rule of Object.values(rules)) count += rule.count;
  }
  return count;
}

function verdict(before, after, existed) {
  const was = total(before);
  const now = total(after);
  if (now > was) {
    return `${BASELINE} went up from ${was} to ${now} comments. It only goes down: take the new comment out, and record its reason in docs/adr/ or in an issue.`;
  }
  for (const [file, rules] of Object.entries(after ?? {})) {
    const allowed = total({ [file]: before?.[file] ?? {} });
    const count = total({ [file]: rules });
    if (count > allowed && (allowed > 0 || existed?.(file))) {
      return `${BASELINE} allows ${file} ${count} comments, up from ${allowed}. A file's count only goes down: take the new comment out, and record its reason in docs/adr/ or in an issue.`;
    }
  }
  return null;
}

function git(args) {
  return spawnSync('git', args, { encoding: 'utf8' });
}

function known(ref) {
  return (
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status === 0
  );
}

function forkOf(ref) {
  if (!known(ref) && ref.startsWith('origin/')) {
    const branch = ref.slice('origin/'.length);
    const shallow =
      git(['rev-parse', '--is-shallow-repository']).stdout.trim() === 'true';
    git([
      'fetch',
      '--quiet',
      ...(shallow ? ['--depth=1'] : []),
      'origin',
      `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
    ]);
  }
  if (!known(ref)) {
    throw new Error(
      `Cannot find ${ref} to compare ${BASELINE} with. Fetch it, or pass --base=<ref>.`,
    );
  }
  const fork = git(['merge-base', ref, 'HEAD']);
  const from = fork.status === 0 ? fork.stdout.trim() : ref;
  return from;
}

function baselineAt(commit) {
  const shown = git(['show', `${commit}:./${BASELINE}`]);
  return shown.status === 0 ? JSON.parse(shown.stdout) : null;
}

function existedAt(commit) {
  return (file) => git(['cat-file', '-e', `${commit}:./${file}`]).status === 0;
}

function main(argv) {
  const baseArg = argv.find((arg) => arg.startsWith('--base='));
  const base = baseArg ? baseArg.slice('--base='.length) : 'origin/main';
  const passed = argv.filter((arg) => arg !== baseArg);
  const eslint = join(
    dirname(require.resolve('eslint/package.json')),
    'bin',
    'eslint.js',
  );
  try {
    execFileSync(
      process.execPath,
      [
        eslint,
        '--quiet',
        '--config',
        'eslint.comments.config.mjs',
        '--suppressions-location',
        BASELINE,
        '.',
        ...passed,
      ],
      { stdio: 'inherit' },
    );
  } catch (error) {
    return error.status ?? 1;
  }
  let fork;
  try {
    fork = forkOf(base);
  } catch (error) {
    console.error(error.message);
    return 1;
  }
  const before = baselineAt(fork);
  if (before === null) return 0;
  const after = existsSync(BASELINE)
    ? JSON.parse(readFileSync(BASELINE, 'utf8'))
    : {};
  const problem = verdict(before, after, existedAt(fork));
  if (problem) console.error(problem);
  return problem ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { total, verdict };
