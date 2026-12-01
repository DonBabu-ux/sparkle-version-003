import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'dist',
      'dev-dist',
      // Android / Capacitor build artifacts — generated, minified, not source
      'android/app/build/**',
      'android/.gradle/**',
      '.gradle/**',
      // capacitor-bundled web runtime copied into android assets
      'android/app/src/main/assets/public/**',
      'android/app/src/main/assets/native-bridge.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // M12 baseline: legacy-code style/strictness rules run as warnings so
    // `eslint .` gates on real errors only. Tighten to 'error' incrementally.
    rules: {
      'no-empty': 'warn',
      'prefer-const': 'warn',
      'no-constant-binary-expression': 'warn',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-require-imports': 'warn',
      '@typescript-eslint/ban-ts-comment': 'warn',
    },
  },
  {
    // Node globals for tooling/config scripts (vite.config, verifyRelease.cjs)
    files: ['**/*.{js,cjs,mjs}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // Browser-context .js files. tools/css-cascade.js is a snippet pasted into
    // DevTools (see its header), so window/document/CSSRule are real globals
    // there; the Node override above would otherwise make no-undef fail on it.
    files: ['tools/**/*.js'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // public/boot.js runs in the page (document/window/MutationObserver) and
    // public/sw.js is a service worker (self, caches, clients). Neither is a
    // Node script, so the Node-only override above fails no-undef on their
    // real browser/service-worker globals.
    files: ['public/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.serviceworker, ...globals.worker },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
)
