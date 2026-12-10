// What the reviews did across this repo's merged PRs, read from the Review
// section each PR was written with: how many passed in one round, which
// used every round their tier allows, what became of the findings, and
// where the bugs behind fix PRs escaped from.
//
//   bun scripts/stats.ts                      the last 100 merged PRs
//   bun scripts/stats.ts --since 2026-01-31   every PR merged from that day on
//   bun scripts/stats.ts --limit 300          the last 300, or the cap with --since
//   bun scripts/stats.ts --base dev           PRs into another branch
//   bun scripts/stats.ts --repo owner/name    another repo than origin
//   bun scripts/stats.ts --from prs.json      a saved list instead of GitHub
//   bun scripts/stats.ts --json               the same numbers, for scripts
//
// It reads GitHub with `gh api`, so the gh CLI has to be signed in. Run it
// before and after a change to how reviews are done, and keep the change
// only if the numbers got better.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { config } from './config';
import { repo } from './git';
import {
  newestMerged,
  seenEnough,
  stats,
  type Pr,
  type Stats,
} from './reviews';

function fail(why: string): never {
  console.error(why.replace(/\s*\n\s*/g, ' ').trim());
  process.exit(1);
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(`--${name}`);
  if (at < 0) return '';
  const value = args[at + 1] ?? '';
  if (!value || value.startsWith('--')) fail(`--${name} needs a value.`);
  return value;
};

const since = flag('since');
if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since))
  fail(`--since takes a day like 2026-01-31, not "${since}".`);
const asked = flag('limit');
const limit = asked ? Number(asked) : since ? Infinity : 100;
if (!(limit > 0) || (asked && !Number.isInteger(limit)))
  fail(`--limit takes a whole number above 0, not "${asked}".`);
const from = flag('from');
const name = flag('repo') || repo();
const base = flag('base') || config().base.replace(/^origin\//, '');

const textOrNone = (value: unknown) =>
  value === null || typeof value === 'string';
const isPr = (entry: unknown): entry is Pr => {
  const pr = entry as Pr | null;
  return (
    typeof pr === 'object' &&
    pr !== null &&
    typeof pr.number === 'number' &&
    typeof pr.title === 'string' &&
    textOrNone(pr.body) &&
    textOrNone(pr.merged_at)
  );
};

function savedPrs(): Pr[] {
  try {
    const list = JSON.parse(readFileSync(from, 'utf8'));
    if (Array.isArray(list) && list.every(isPr)) return list;
  } catch {}
  return fail(
    `Couldn't read a list of PRs from ${from}: it has to be what gh api gives for a repo's pulls.`,
  );
}

function fetchPrs(): Pr[] {
  const found: (Pr & { updated_at: string })[] = [];
  for (let page = 1; ; page++) {
    const got = spawnSync(
      'gh',
      [
        'api',
        `repos/${name}/pulls?state=closed&base=${encodeURIComponent(base)}&sort=updated&direction=desc&per_page=100&page=${page}`,
      ],
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
    );
    let list: typeof found;
    try {
      list = JSON.parse(got.stdout);
      if (!Array.isArray(list) || !list.every(isPr))
        throw new Error('not a list of PRs');
    } catch {
      return fail(
        `Couldn't read the PRs of ${name || 'this repo'} with gh api: is gh installed and signed in? ${got.stderr ?? ''}`,
      );
    }
    found.push(...list);
    const oldestUpdate = list.at(-1)?.updated_at ?? '';
    if (list.length < 100 || seenEnough(found, limit, since, oldestUpdate))
      return found;
  }
}

const s = stats(newestMerged(from ? savedPrs() : fetchPrs(), limit, since));

if (args.includes('--json')) console.log(JSON.stringify(s));
else print(s);

function print(s: Stats) {
  const share = (n: number, of: number) =>
    of ? ` (${Math.round((n / of) * 100)}%)` : '';
  const list = (numbers: number[]) =>
    numbers
      .slice(0, 12)
      .map((n) => `#${n}`)
      .join(' ') +
    (numbers.length > 12 ? ` …and ${numbers.length - 12} more` : '');

  console.log(
    `Reviews in ${from || name}: ${s.prs} merged PRs${s.prs ? `, ${s.first} to ${s.last}` : ''}`,
  );
  console.log(`  With round lines: ${s.counted}`);
  if (s.noLine.length)
    console.log(
      `  Medium or High with no round line: ${s.noLine.length}: ${list(s.noLine)}`,
    );
  if (s.nearMiss.length)
    console.log(
      `  ! With a line that starts with a round but is not in the shape, so not counted: ${s.nearMiss.length}: ${list(s.nearMiss)}`,
    );
  if (!s.counted) {
    console.log(
      '  Nothing to count yet: a round line looks like\n    Round 1 (/code-review high): 5 important, 2 nits, 1 pre-existing. Fixed 5, wrong 1, left 2.',
    );
  } else {
    console.log(
      `  Passed in one round: ${s.passes.one} of ${s.counted}${share(s.passes.one, s.counted)}`,
    );
    console.log(
      `  Two rounds: ${s.passes.two}. Three or more: ${s.passes.more}.`,
    );
    if (s.atCap.length)
      console.log(
        `  Used every round their tier allows: ${s.atCap.length}: ${list(s.atCap)}`,
      );
    const f = s.findings;
    const found = f.important + f.nits + f.preExisting;
    console.log(
      `  Findings: ${found} (${f.important} important, ${f.nits} nits, ${f.preExisting} pre-existing)`,
    );
    console.log(
      `  Fixed ${f.fixed}${share(f.fixed, found)}, wrong ${f.wrong}${share(f.wrong, found)}, left ${f.left}${share(f.left, found)}`,
    );
    if (s.unbalanced.length)
      console.log(
        `  ! Found and fixed + wrong + left differ on ${s.unbalanced.length}: ${list(s.unbalanced)}`,
      );
    const ran = Object.entries(s.by).sort((a, b) => b[1] - a[1]);
    console.log(
      `  Rounds run by: ${ran
        .slice(0, 6)
        .map(([who, n]) => `${who} ${n}`)
        .join(
          ', ',
        )}${ran.length > 6 ? `, and ${ran.length - 6} more ways` : ''}`,
    );
  }
  const e = s.escapes;
  const named = Object.entries(e.from).sort((a, b) => b[1] - a[1]);
  console.log(
    `  Fix PRs: ${e.fixes}. Saying where the bug escaped from: ${e.named}${
      e.named
        ? ` (${named.length ? `from ${named.map(([ref, n]) => (n > 1 ? `${ref} ×${n}` : ref)).join(', ')}; ` : ''}${e.notOurs} not ours, ${e.alwaysThere} always there)`
        : ''
    }`,
  );
  if (e.catchable + e.notCatchable)
    console.log(
      `  A review could have caught ${e.catchable} of ${e.catchable + e.notCatchable}.`,
    );
}
