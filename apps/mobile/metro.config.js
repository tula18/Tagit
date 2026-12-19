// Metro config — Expo defaults (monorepo watchFolders are auto-configured since SDK 52)
// plus the compile-time safety guard from spec §3.4.2 rule 3:
// when APP_ENV !== 'dev', every module under src/dev/** or src/providers/dev/** is swapped for
// a stub that throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV, so no mock/Dev Menu code ships in beta/prod bundles.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const DEV_ONLY_DIRS = [
  path.join(__dirname, 'src', 'dev') + path.sep,
  path.join(__dirname, 'src', 'providers', 'dev') + path.sep,
];
const STUB = path.join(__dirname, 'src', 'providers', 'devStub.js');
// Staging-only adapters (zero-card cloud staging) never ship in a store bundle: swapped for a throwing stub in beta/prod.
const STAGING_ONLY_DIRS = [
  path.join(__dirname, 'src', 'providers', 'staging') + path.sep,
  path.join(__dirname, 'src', 'staging') + path.sep,
];
const STAGING_STUB = path.join(__dirname, 'src', 'providers', 'stagingStub.js');

/**
 * Missing env = prod-safe. Expo CLI loads apps/mobile/.env (written by `pnpm env:bootstrap`)
 * or the EAS profile env before evaluating this file. Changing APP_ENV requires `expo start --clear`.
 */
function bundleAppEnv() {
  const raw = (process.env.EXPO_PUBLIC_APP_ENV || process.env.APP_ENV || '').trim().toLowerCase();
  return raw || 'prod';
}

function isStagingOnlyPath(filePath) {
  const normalized = path.normalize(filePath);
  return STAGING_ONLY_DIRS.some((dir) => normalized.startsWith(dir));
}

function isDevOnlyPath(filePath) {
  const normalized = path.normalize(filePath);
  return DEV_ONLY_DIRS.some((dir) => normalized.startsWith(dir));
}

function withDevExclusion(baseConfig, appEnv = bundleAppEnv()) {
  const upstream = baseConfig.resolver.resolveRequest;
  return {
    ...baseConfig,
    resolver: {
      ...baseConfig.resolver,
      resolveRequest(context, moduleName, platform) {
        const resolved = upstream
          ? upstream(context, moduleName, platform)
          : context.resolveRequest(context, moduleName, platform);
        if (appEnv !== 'dev' && resolved && resolved.type === 'sourceFile' && isDevOnlyPath(resolved.filePath)) {
          return { type: 'sourceFile', filePath: STUB };
        }
        if ((appEnv === 'beta' || appEnv === 'prod') && resolved && resolved.type === 'sourceFile' && isStagingOnlyPath(resolved.filePath)) {
          return { type: 'sourceFile', filePath: STAGING_STUB };
        }
        return resolved;
      },
    },
  };
}

module.exports = withDevExclusion(config);
module.exports.withDevExclusion = withDevExclusion;
module.exports.isDevOnlyPath = isDevOnlyPath;
module.exports.isStagingOnlyPath = isStagingOnlyPath;
