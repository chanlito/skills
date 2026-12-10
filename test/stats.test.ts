import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  escaped,
  isFix,
  rounds,
  stats,
  tierOf,
  type Pr,
} from '../skills/pr-risks/scripts/reviews';

const STATS = join(import.meta.dir, '../skills/pr-risks/scripts/stats.ts');
const TEMPLATE = join(import.meta.dir, '../skills/pr-writing/template.md');

const body = (tier: string, review: string) =>
  `**Tier:** ${tier}\n\n## Summary\n\nWhat changed.\n\n## Review\n\n${review}\n\n## Notes\n\nRound 9: not a round, it's outside the Review section.\n`;

const pr = (number: number, title: string, text: string): Pr => ({
  number,
  title,
  body: text,
  merged_at: `2026-03-${String(number).padStart(2, '0')}T10:00:00Z`,
});

test('rounds: a line counts what it found and what became of it', () => {
  const [one, two] = rounds(
    body(
      'High',
      `- [x] Code review (Medium and High):
  - Round 1 (/code-review high): 5 important, 2 nits, 1 pre-existing. Fixed 5, wrong 1, left 2.
  - **Round 2** (/code-review high): nothing found.
- [x] Security review (High): no findings.`,
    ),
  );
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
  expect(two).toMatchObject({ n: 2, important: 0, fixed: 0, left: 0 });
});

test('rounds: one nit, no brackets, and prose that only mentions a round', () => {
  const found = rounds(
    body(
      'Medium',
      `Round 1: 1 important, 1 nit. Fixed 1, left 1.\n\nThe fix was small, so Round 2 was not needed.`,
    ),
  );
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ n: 1, by: '', important: 1, nits: 1 });
});

test('the template has no round and no escape until someone fills it in', () => {
  const template = readFileSync(TEMPLATE, 'utf8');
  expect(template).toContain('Round 1 (/code-review high)');
  expect(rounds(template)).toEqual([]);
  expect(escaped(template)).toBeNull();
});

test('tierOf and isFix read the tier line and the title', () => {
  expect(tierOf(body('High', ''))).toBe('High');
  expect(tierOf('no tier here')).toBeNull();
  expect(isFix('🐛 fix(export): keep the header row')).toBe(true);
  expect(isFix('fix: keep the header row')).toBe(true);
  expect(isFix('✨ feat(prefix): add a fix: button')).toBe(false);
  expect(isFix('✨ feat(export): add CSV')).toBe(false);
  expect(isFix('📝 docs: fixes and fixtures')).toBe(false);
});

test('escaped: the PR named, not ours, always there, and whether a review could have caught it', () => {
  const line = (said: string) =>
    body('Medium', `- [x] Escaped from (fix PRs only): ${said}`);
  expect(escaped(line('#12. A review could have caught it: yes.'))).toEqual({
    kind: 'pr',
    from: ['#12'],
    catchable: true,
  });
  expect(
    escaped(
      line(
        'acme/api#7 and https://github.com/acme/app/pull/31. Could a review have caught it? No.',
      ),
    ),
  ).toEqual({
    kind: 'pr',
    from: ['acme/api#7', 'https://github.com/acme/app/pull/31'],
    catchable: false,
  });
  expect(escaped(line('not ours, the bank changed its answer'))).toEqual({
    kind: 'not ours',
    from: [],
    catchable: null,
  });
  expect(escaped(line('always there'))?.kind).toBe('always there');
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
  pr(4, '🐛 fix(auth): refresh the token', body('High', 'Read by hand.')),
  pr(5, '📝 docs: explain the export', body('Low', 'No review.')),
  {
    ...pr(6, '✨ feat: closed, never merged', body('High', '')),
    merged_at: null,
  },
];

test('stats: rounds, the cap, findings, missing lines and escapes add up', () => {
  const s = stats(PRS);
  expect(s.prs).toBe(5);
  expect(s.first).toBe('2026-03-01');
  expect(s.last).toBe('2026-03-05');
  expect(s.counted).toBe(3);
  expect(s.passes).toEqual({ one: 2, two: 0, more: 1 });
  expect(s.atCap).toEqual([2]);
  expect(s.noLine).toEqual([4]);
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
  expect(out).toContain('Fixed 8 (80%), wrong 1 (10%), left 2 (20%)');
  expect(out).toContain('Found and fixed + wrong + left differ on 1: #3');
  expect(out).toContain('Fix PRs: 2. Saying where the bug escaped from: 1');
  expect(out).toContain('A review could have caught 1 of 1.');

  const later = JSON.parse(run('--since', '2026-03-04', '--json').stdout);
  expect(later.prs).toBe(2);
  expect(later.counted).toBe(0);
  expect(later.noLine).toEqual([4]);
});
