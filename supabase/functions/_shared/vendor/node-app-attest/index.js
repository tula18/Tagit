// Vendored from node-app-attest@0.0.6 (MIT, (c) 2024 David Übelacker — see ./LICENSE).
// @ts-self-types="./index.d.ts"
// Changes: import specifiers pinned for Deno; node:buffer imported explicitly (see verifyAttestation.js).
// deno-lint-ignore-file
import verifyAttestation from './verifyAttestation.js';
import verifyAssertion from './verifyAssertion.js';

export {
  verifyAttestation,
  verifyAssertion,
};
