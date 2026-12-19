// Bundled in place of src/dev/** and src/providers/dev/** whenever APP_ENV !== 'dev' (see metro.config.js).
// Any attempt to touch a dev-only export throws immediately.
const message =
  'DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV: dev-only module requested in a non-dev bundle (APP_ENV must be dev to use mocks / Dev Menu)';

module.exports = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === '__esModule') return true;
      throw new Error(message);
    },
  },
);
