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

function tracksTypeScript() {
  try {
    return (
      execFileSync('git', ['ls-files', '*.ts', '*.tsx', '*.mts', '*.cts'], {
        encoding: 'utf8',
      }).trim() !== ''
    );
  } catch {
    return false;
  }
}

if (!tsParser && tracksTypeScript()) {
  throw new Error(
    'This project has TypeScript files: add @typescript-eslint/parser as a dev dependency, so lint:comments can read them.',
  );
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
