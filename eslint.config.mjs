import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['out/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Strict tsc already checks identifier existence, so no-undef would only add
    // noise for the Node (extension host) and browser (webview) globals used here.
    files: ['**/*.ts'],
    rules: { 'no-undef': 'off' },
  },
  {
    // Control characters inside regexes are deliberate here: rejecting them is the
    // point of the validation patterns.
    rules: { 'no-control-regex': 'off' },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        require: 'readonly',
        module: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        AbortController: 'readonly',
        TextDecoder: 'readonly',
      },
    },
    rules: {
      // The node --test suite is CommonJS by design; require() is its import style.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);