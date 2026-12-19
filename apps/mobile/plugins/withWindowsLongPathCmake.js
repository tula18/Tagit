/**
 * Local Windows builds only: point Gradle at a CMake whose bundled ninja supports long paths.
 *
 * Why: pnpm's nested node_modules make native build dirs ~350 chars long (expo-updates,
 * react-native-screens). The Android SDK default CMake 3.22.1 ships ninja 1.10.2, which fails past
 * 260 chars ("mkdir … No such file or directory" / "build.ninja still dirty after 100 tries"), even
 * with Windows LongPathsEnabled=1. CMake ≥ 3.31 ships ninja 1.12 (long-path aware).
 *
 * Writes `cmake.dir` into the generated android/local.properties (per-machine, git-ignored) on every
 * prebuild. No-op on macOS/Linux and in EAS cloud builds, or when no suitable CMake is installed.
 * Override the path with ANDROID_CMAKE_DIR. Install: Android Studio SDK Manager → SDK Tools → CMake 3.31.6.
 */
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

const PREFERRED = ['3.31.6', '3.31.5', '3.31.4'];

function findCmakeDir() {
  if (process.env.ANDROID_CMAKE_DIR) return process.env.ANDROID_CMAKE_DIR;
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
  for (const v of PREFERRED) {
    const dir = path.join(sdk, 'cmake', v);
    if (fs.existsSync(path.join(dir, 'bin', 'ninja.exe'))) return dir;
  }
  return null;
}

/** local.properties escapes ':' and uses forward slashes. */
const toProp = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:');

module.exports = function withWindowsLongPathCmake(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      if (process.platform !== 'win32' || process.env.EAS_BUILD) return cfg;
      const cmakeDir = findCmakeDir();
      if (!cmakeDir) {
        console.warn('[withWindowsLongPathCmake] CMake 3.31.x not found — native builds may fail on long paths. See plugins/withWindowsLongPathCmake.js');
        return cfg;
      }
      const file = path.join(cfg.modRequest.platformProjectRoot, 'local.properties');
      const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('cmake.dir=')) : [];
      lines.push(`cmake.dir=${toProp(cmakeDir)}`);
      fs.writeFileSync(file, `${lines.join('\n')}\n`);
      return cfg;
    },
  ]);
};
