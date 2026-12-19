// Bundled in place of src/providers/staging/** whenever APP_ENV is beta or prod (see metro.config.js).
// Any attempt to touch a dev-only export throws immediately.
const message =
  'STAGING_FORBIDDEN_IN_STORE_BUILD: staging-only module requested in a beta/prod bundle';

module.exports = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === '__esModule') return true;
      throw new Error(message);
    },
  },
);
