import { execFileSync } from 'node:child_process';

import noComments from './tools/eslint/no-comments.cjs';

const tsParser = await import('@typescript-eslint/parser').then(
  (parser) => parser.default ?? parser,
  () => null,
);

function gitIgnored() {
  try {
    return execFileSync(
      'git',
      [
        'ls-files',
        '--others',
        '--ignored',
        '--exclude-standard',
        '--directory',
      ],
      { encoding: 'utf8' },
    )
      .split('\n')
      .filter(Boolean)
      .map((path) => (path.endsWith('/') ? `${path}**` : path));
  } catch {
    return [];
  }
}

const GENERATED = [
  '**/generated/**',
  '**/*.gen.*',
  '**/*.generated.*',
  '**/*.min.*',
];
const VENDORED = ['**/vendor/**'];

export default [
  { ignores: [...gitIgnored(), ...GENERATED, ...VENDORED] },
  {
    files: tsParser
      ? ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}']
      : ['**/*.{js,jsx,mjs,cjs}'],
    languageOptions: {
      ...(tsParser ? { parser: tsParser } : {}),
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    linterOptions: { noInlineConfig: true },
    plugins: { local: { rules: { 'no-comments': noComments } } },
    rules: { 'local/no-comments': 'error' },
  },
];
