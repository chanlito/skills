import { describe, it } from 'node:test';

import { RuleTester } from 'eslint';

import rule from './no-comments.cjs';

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

ruleTester.run('no-comments', rule, {
  valid: [
    'const total = 1;',
    '// eslint-disable-next-line no-console -- the CLI prints its result\nconsole.log(1);',
    '/* eslint-disable no-console */\nconsole.log(1);',
    '// prettier-ignore\nconst matrix = [1,0, 0,1];',
    'const pure = /* @__PURE__ */ make();',
    {
      filename: 'scripts/run.mjs',
      code: '/** @param {string} name */\nexport function greet(name) { return name; }',
    },
    { filename: 'scripts/run.mjs', code: '#!/usr/bin/env node\nexport {};' },
    '/* global fetch */\nfetch();',
    '/*! A library banner */\nexport {};',
    'export {};\n//# sourceMappingURL=index.js.map',
    '// biome-ignore lint/style: generated\nexport {};',
    'const a = 1; // NOSONAR',
    '// nosemgrep: rule-id\nexport {};',
    '// @flow\nexport {};',
    '/**\n * @jest-environment jsdom\n */\nexport {};',
    '/** @deprecated use next() */\nexport const old = 1;',
    '/* eslint no-console: off */\nexport {};',
    '/*\n * Copyright 2024 Example Org\n * Licensed under the Apache License\n */\nexport {};',
    '// Copyright 2024 Example Org\n//\n// Licensed under the Apache License\nexport {};',
    '// #region helpers\nexport {};\n// #endregion',
  ],
  invalid: [
    {
      code: '// adds one\nconst next = 1 + 1;',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: 'const next = 1 + 1; // adds one',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: '/** The total, in cents. */\nexport const total = 1;',
      errors: [{ messageId: 'banned' }],
    },
    {
      filename: 'src/greet.ts',
      code: '/** @param name who to greet */\nexport function greet(name) { return name; }',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: '// TODO: handle the empty list\n// later\nexport {};',
      errors: [{ messageId: 'banned' }, { messageId: 'banned' }],
    },
    {
      code: '// global state is shared here\nexport {};',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: '//! not a banner in a line comment\nexport {};',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: '// eslint-disable because it is noisy\nexport {};',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: '/* globals note, this slips through */\nexport {};',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: '// @flow of data through the form\nexport {};',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: '// region-specific rates\nexport {};',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: 'export {};\n// the old value, NOSONAR was here',
      errors: [{ messageId: 'banned' }],
    },
    {
      code: 'try { run(); } catch { /* ignore */ }',
      errors: [{ messageId: 'banned' }],
    },
  ],
});
