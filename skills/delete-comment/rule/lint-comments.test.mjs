import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import ratchet from './lint-comments.cjs';

const baseline = (counts) =>
  Object.fromEntries(
    Object.entries(counts).map(([file, count]) => [
      file,
      { 'local/no-comments': { count } },
    ]),
  );

describe('the comment baseline only goes down', () => {
  it('accepts a baseline that shrank or stayed the same', () => {
    const before = baseline({ 'a.ts': 2, 'b.ts': 1 });
    assert.equal(ratchet.verdict(before, baseline({ 'a.ts': 2 })), null);
    assert.equal(ratchet.verdict(before, before), null);
  });

  it('accepts a comment that moved with its file', () => {
    const before = baseline({ 'a.ts': 2 });
    assert.equal(ratchet.verdict(before, baseline({ 'renamed.ts': 2 })), null);
  });

  it('refuses a baseline that grew', () => {
    const before = baseline({ 'a.ts': 2 });
    assert.match(
      ratchet.verdict(before, baseline({ 'a.ts': 2, 'b.ts': 1 })),
      /went up from 2 to 3/,
    );
    assert.match(ratchet.verdict({}, baseline({ 'a.ts': 1 })), /from 0 to 1/);
  });

  it('refuses a count that moved to a file the base already had', () => {
    const before = baseline({ 'a.ts': 2, 'b.ts': 1 });
    const moved = baseline({ 'a.ts': 3 });
    assert.match(ratchet.verdict(before, moved), /allows a\.ts 3 comments/);
    const onto = baseline({ 'a.ts': 2, 'c.ts': 1 });
    assert.match(
      ratchet.verdict(before, onto, (file) => file === 'c.ts'),
      /allows c\.ts 1 comments, up from 0/,
    );
    assert.equal(
      ratchet.verdict(before, onto, () => false),
      null,
    );
  });
});
