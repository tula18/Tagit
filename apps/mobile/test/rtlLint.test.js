/** The RTL physical-style ban (§4.3 rule 2) is part of `pnpm lint`; this pins its behaviour. */
const { RuleTester } = require('eslint');

const rule = require('../eslint/rtl-logical-styles');

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run('rtl-logical-styles', rule, {
  valid: [
    'StyleSheet.create({ a: { marginStart: 4, paddingEnd: 8, start: 0, end: 0 } })',
    '<View style={{ marginStart: 4 }} />',
    '<Pressable hitSlop={{ left: 8, right: 8 }} />',
    'const insets = { left: 1, right: 2 };',
    'const align = { textAlign: "left" };',
  ],
  invalid: [
    { code: 'StyleSheet.create({ a: { marginLeft: 4 } })', errors: [{ messageId: 'physical' }] },
    { code: 'StyleSheet.create({ a: { paddingRight: 4, left: 0 } })', errors: [{ messageId: 'physical' }, { messageId: 'physical' }] },
    { code: '<View style={{ right: 0 }} />', errors: [{ messageId: 'physical' }] },
    { code: '<View contentContainerStyle={[{ left: 2 }]} />', errors: [{ messageId: 'physical' }] },
    { code: 'const styles = { box: { right: 3 } };', errors: [{ messageId: 'physical' }] },
    { code: 'const x = { borderTopLeftRadius: 3 };', errors: [{ messageId: 'physical' }] },
  ],
});
