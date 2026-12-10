import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  escaped,
  isFix,
  nearMisses,
  newestMerged,
  rounds,
  seenEnough,
  stats,
  tierOf,
  type Pr,
} from '../skills/pr-risks/scripts/reviews';

const STATS = join(import.meta.dir, '../skills/pr-risks/scripts/stats.ts');
const TEMPLATE = join(import.meta.dir, '../skills/pr-writing/template.md');

const body = (tier: string, review: string) =>
  `**Tier:** ${tier}\n\n## Summary\n\nWhat changed.\n\n## Review\n\n${review}\n\n## Notes\n\nRound 9 (x): 1 important. Fixed 1.\n`;

const pr = (number: number, title: string, text: string): Pr => ({
  number,
  title,
  body: text,
  merged_at: `2026-03-${String(number).padStart(2, '0')}T10:00:00Z`,
});

test('rounds: a line counts what it found and what became of it', () => {
  const text = body(
    'High',
    `- [x] Code review (Medium and High):
  - Round 1 (/code-review high): 5 important, 2 nits, 1 pre-existing. Fixed 5, wrong 1, left 2.
  - **Round 2** (/code-review high, then a person (Ann)): nothing found.
- [x] Security review (High): no findings.`,
  );
  const [one, two, ...more] = rounds(text);
  expect(one).toEqual({
    n: 1,
    by: '/code-review high',
    important: 5,
    nits: 2,
    preExisting: 1,
    fixed: 5,
    wrong: 1,
    left: 2,
  });
  expect(two).toMatchObject({
    n: 2,
    by: '/code-review high, then a person (Ann)',
    important: 0,
    fixed: 0,
    left: 0,
  });
  expect(more).toEqual([]);
  expect(nearMisses(text)).toEqual([]);
});

test('rounds: a numbered item, no brackets, and what was found is read before the outcomes', () => {
  const found = rounds(
    body(
      'Medium',
      '1. Round 1: 1 important, 1 nit. Fixed 1 important, left 1.',
    ),
  );
  expect(found).toEqual([
    {
      n: 1,
      by: '',
      important: 1,
      nits: 1,
      preExisting: 0,
      fixed: 1,
      wrong: 0,
      left: 1,
    },
  ]);
});

test('rounds: a line that starts with a round and is not in the shape is a near miss, never a guess', () => {
  const text = body(
    'Medium',
    `- [x] Code review (Medium and High): Round 1 (/code-review medium): 2 important. Fixed 2.
- Round 1 (/code-review medium) - 2 important, fixed 2
Round 2 was not needed, the fix was a comment.
Round 2: the reviewer looked at the dialog again.

The lines look like "Round 1 (x): 2 important. Fixed 2." in every PR.
The fix was small, so Round 3 was not needed.
> Round 1 (x): 2 important. Fixed 2.`,
  );
  expect(rounds(text)).toEqual([]);
  expect(nearMisses(text)).toHaveLength(4);
});

test('rounds: only "## Review" is read, up to the next heading of its level', () => {
  const text = `### Review

Round 1 (x): 1 important. Fixed 1.

## Review

Round 2 (x): 1 important. Fixed 1.

### Detail

Round 3 (x): nothing found.

## Next

Round 4 (x): nothing found.
`;
  expect(rounds(text).map((r) => r.n)).toEqual([2, 3]);
});

test('rounds: a code block neither ends the Review section nor records a round', () => {
  const text = [
    '## Review',
    '',
    '```sh',
    '# note',
    '## still code',
    'Round 7 (x): 1 important. Fixed 1.',
    '```',
    '',
    '~~~',
    '# tilde',
    '```',
    'Round 8 (x): 1 important. Fixed 1.',
    '~~~',
    '',
    '```js const a = 1```',
    'Round 1 (x): 1 important. Fixed 1.',
    '',
    '## Next',
    '',
    'Round 2 (x): nothing found.',
  ].join('\n');
  expect(rounds(text).map((r) => r.n)).toEqual([1]);
  expect(nearMisses(text)).toEqual([]);
});

test('the template has no round, near miss or escape until someone fills it in', () => {
  const template = readFileSync(TEMPLATE, 'utf8');
  expect(template).toContain('Round 1 (/code-review high)');
  expect(rounds(template)).toEqual([]);
  expect(nearMisses(template)).toEqual([]);
  expect(escaped(template)).toBeNull();
});

test('tierOf and isFix read the tier line and the title', () => {
  expect(tierOf(body('High', ''))).toBe('High');
  expect(tierOf('no tier here')).toBeNull();
  expect(tierOf('**Tier:** \n\nHigh-contrast mode is added.')).toBeNull();
  expect(isFix('🐛 fix(export): keep the header row')).toBe(true);
  expect(isFix('fix: keep the header row')).toBe(true);
  expect(isFix('✨ feat(prefix): add a fix: button')).toBe(false);
  expect(isFix('✨ feat(export): add CSV')).toBe(false);
  expect(isFix('📝 docs: fixes and fixtures')).toBe(false);
});

test('escaped: the PR named, not ours, always there, and whether a review could have caught it', () => {
  const line = (said: string) =>
    body('Medium', `- [x] Escaped from (fix PRs only): ${said}`);
  expect(escaped(line('PR#12. A review could have caught it: yes.'))).toEqual({
    kind: 'pr',
    from: ['#12'],
    catchable: true,
  });
  expect(
    escaped(
      line(
        'acme/api#7 and [#31](https://github.com/acme/app/pull/31). Could a review have caught it? No.',
      ),
    ),
  ).toEqual({
    kind: 'pr',
    from: ['acme/api#7', 'acme/app#31'],
    catchable: false,
  });
  expect(escaped(line('not ours, the bank changed its answer'))).toEqual({
    kind: 'not ours',
    from: [],
    catchable: null,
  });
  expect(escaped(line('always there'))?.kind).toBe('always there');
  expect(
    escaped(
      line(
        'not ours, the bank changed its answer (see issue #45). A review could have caught it: no',
      ),
    ),
  ).toEqual({ kind: 'not ours', from: [], catchable: false });
  expect(
    escaped(line('#45, where the check that was always there got removed')),
  ).toEqual({ kind: 'pr', from: ['#45'], catchable: null });
  expect(escaped(line('#12 here and acme/api#12 there'))?.from).toEqual([
    '#12',
    'acme/api#12',
  ]);
  expect(
    escaped(line('[the export PR](https://github.com/acme/app/pull/31)'))?.from,
  ).toEqual(['acme/app#31']);
  expect(
    escaped(body('Medium', '2. Escaped from (fix PRs only): #3'))?.from,
  ).toEqual(['#3']);
  expect(escaped(line('unknown'))).toBeNull();
  expect(escaped(line(''))).toBeNull();
  expect(escaped(body('Medium', 'No such line.'))).toBeNull();
});

const PRS: Pr[] = [
  pr(
    1,
    '✨ feat(export): add CSV',
    body(
      'Medium',
      '- Round 1 (/code-review medium): 2 important, 1 nit. Fixed 2, left 1.',
    ),
  ),
  pr(
    2,
    '✨ feat(auth): add sign-in',
    body(
      'High',
      `- Round 1 (/code-review high): 3 important. Fixed 3.
- Round 2 (/code-review high): 2 important, 1 pre-existing. Fixed 1, wrong 1, left 1.
- Round 3 (/code-review high): nothing found.`,
    ),
  ),
  pr(
    3,
    '🐛 fix(export): keep the header row',
    body(
      'Medium',
      `- Round 1 (/code-review medium): 1 important. Fixed 2.
- [x] Escaped from (fix PRs only): #1. A review could have caught it: yes.`,
    ),
  ),
  pr(
    4,
    '🐛 fix(auth): refresh the token',
    body('High', 'Round 1, read by hand: two problems, both fixed.'),
  ),
  pr(5, '📝 docs: explain the export', body('Low', 'No review.')),
  {
    ...pr(6, '✨ feat: closed, never merged', body('High', '')),
    merged_at: null,
  },
];

test('stats: rounds, the cap, findings, missing lines, near misses and escapes add up', () => {
  const s = stats(PRS);
  expect(s.prs).toBe(5);
  expect(s.first).toBe('2026-03-01');
  expect(s.last).toBe('2026-03-05');
  expect(s.counted).toBe(3);
  expect(s.passes).toEqual({ one: 2, two: 0, more: 1 });
  expect(s.atCap).toEqual([2]);
  expect(s.noLine).toEqual([4]);
  expect(s.nearMiss).toEqual([4]);
  expect(s.findings).toEqual({
    important: 8,
    nits: 1,
    preExisting: 1,
    fixed: 8,
    wrong: 1,
    left: 2,
  });
  expect(s.unbalanced).toEqual([3]);
  expect(s.by).toEqual({ '/code-review medium': 2, '/code-review high': 3 });
  expect(s.escapes).toEqual({
    fixes: 2,
    named: 1,
    from: { '#1': 1 },
    notOurs: 0,
    alwaysThere: 0,
    catchable: 1,
    notCatchable: 0,
  });
});

test('stats: each round has to add up, and an odd reviewer name is only a name', () => {
  const s = stats([
    pr(
      1,
      'feat: a',
      body(
        'High',
        `Round 1 (constructor): 2 important. Fixed 1.
Round 2 (constructor): 1 important. Fixed 2.`,
      ),
    ),
  ]);
  expect(s.unbalanced).toEqual([1]);
  expect(s.by).toEqual({ constructor: 2 });
});

test('newestMerged and seenEnough: by merge day, not by last update', () => {
  const day = (d: number) => `2026-03-${String(d).padStart(2, '0')}T10:00:00Z`;
  const list = [
    { ...pr(1, 'feat: old, commented on yesterday', ''), merged_at: day(1) },
    { ...pr(3, 'feat: middle', ''), merged_at: day(5) },
    { ...pr(2, 'feat: newest', ''), merged_at: day(9) },
    { ...pr(4, 'feat: never merged', ''), merged_at: null },
    { ...pr(5, 'feat: merged with #3', ''), merged_at: day(5) },
  ];
  expect(newestMerged(list, 2, '').map((p) => p.number)).toEqual([2, 5]);
  expect(newestMerged(list, 9, '2026-03-05').map((p) => p.number)).toEqual([
    2, 5, 3,
  ]);
  expect(seenEnough(list, 2, '', day(5))).toBe(false);
  expect(seenEnough(list, 2, '', day(4))).toBe(true);
  expect(seenEnough(list, 9, '2026-03-05', day(5))).toBe(false);
  expect(seenEnough(list, 9, '2026-03-05', day(4))).toBe(true);
});

test('stats.ts: a bad flag or a bad file is one plain line, not a count', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-stats-'));
  const notPrs = join(dir, 'not-prs.json');
  writeFileSync(notPrs, '[null]');
  const run = (...args: string[]) =>
    spawnSync('bun', [STATS, ...args], { encoding: 'utf8' });
  for (const args of [
    ['--from', '/nowhere/prs.json'],
    ['--from', TEMPLATE],
    ['--from', notPrs],
    ['--from', TEMPLATE, '--limit', '-1'],
    ['--from', TEMPLATE, '--since', '--json'],
    ['--from', TEMPLATE, '--since', 'yesterday'],
  ]) {
    const out = run(...args);
    expect(out.status).toBe(1);
    expect(out.stderr.trim().split('\n')).toHaveLength(1);
    expect(out.stdout).toBe('');
  }
});

test('stats.ts --from: prints the numbers, and --since leaves out older PRs', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'skills-stats-')), 'prs.json');
  writeFileSync(file, JSON.stringify(PRS));
  const run = (...args: string[]) =>
    spawnSync('bun', [STATS, '--from', file, ...args], { encoding: 'utf8' });

  const out = run().stdout;
  expect(out).toContain('5 merged PRs, 2026-03-01 to 2026-03-05');
  expect(out).toContain('Passed in one round: 2 of 3 (67%)');
  expect(out).toContain('Used every round their tier allows: 1: #2');
  expect(out).toContain('Medium or High with no round line: 1: #4');
  expect(out).toContain('not in the shape, so not counted: 1: #4');
  expect(out).toContain('Fixed 8 (80%), wrong 1 (10%), left 2 (20%)');
  expect(out).toContain('Found and fixed + wrong + left differ on 1: #3');
  expect(out).toContain('Fix PRs: 2. Saying where the bug escaped from: 1');
  expect(out).toContain('A review could have caught 1 of 1.');

  const later = JSON.parse(run('--since', '2026-03-04', '--json').stdout);
  expect(later.prs).toBe(2);
  expect(later.counted).toBe(0);
  expect(later.noLine).toEqual([4]);
  expect(later.nearMiss).toEqual([4]);
});
