// Expo's flat config + Tagit rules. Run with `pnpm lint` (root) or `pnpm --filter @tagit/mobile lint`.
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const rtlLogicalStyles = require('./eslint/rtl-logical-styles');

module.exports = defineConfig([
  globalIgnores(['dist/*', '.expo/*', 'android/*', 'ios/*', 'coverage/*', 'expo-env.d.ts']),
  expoConfig,
  {
    plugins: { tagit: { rules: { 'rtl-logical-styles': rtlLogicalStyles } } },
    rules: {
      'tagit/rtl-logical-styles': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Console adapters log by design.
    files: ['src/providers/dev/**'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/*.test.js', 'jest.setup.js', 'test/**'],
    languageOptions: {
      globals: {
        jest: 'readonly',
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        __dirname: 'readonly',
        require: 'readonly',
        module: 'writable',
        process: 'readonly',
      },
    },
  },
]);
