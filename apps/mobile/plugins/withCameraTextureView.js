/**
 * Android: make expo-camera's live preview a TextureView (PreviewView COMPATIBLE mode) instead of the default
 * SurfaceView, so the scan screen's blurred top/bottom panels (expo-blur BlurView + BlurTargetView) can sample it.
 * A SurfaceView draws on its own window layer that view-based blur never sees (the panels would blur black).
 *
 * Why a config plugin and not a pnpm patch: pnpm's patched-package install renames a staging dir whose
 * expo-camera iOS prebuild paths pass Windows' 260-char limit ("concurrent package import did not settle").
 * This edits expo-camera's ExpoCameraView.kt in node_modules at prebuild time instead (local and EAS builds).
 * expo-camera is also listed in package.json expo.autolinking.android.buildFromSource: Expo links a precompiled
 * AAR by default, which would ignore this source edit.
 * The file is unlinked before writing, so a hardlinked pnpm store copy is never modified in place.
 * Idempotent; throws if the anchor moved (re-check after an expo-camera upgrade).
 */
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

const ANCHOR = '  private var previewView = PreviewView(context).apply {\n    elevation = 0f\n';
const LINE = '    implementationMode = PreviewView.ImplementationMode.COMPATIBLE // Tagit: blurrable preview\n';

module.exports = function withCameraTextureView(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const pkg = require.resolve('expo-camera/package.json', { paths: [cfg.modRequest.projectRoot] });
      const file = path.join(path.dirname(pkg), 'android', 'src', 'main', 'java', 'expo', 'modules', 'camera', 'ExpoCameraView.kt');
      const src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      if (src.includes(LINE)) return cfg;
      if (!src.includes(ANCHOR)) throw new Error(`[withCameraTextureView] anchor not found in ${file}; expo-camera changed, update this plugin`);
      fs.unlinkSync(file);
      fs.writeFileSync(file, src.replace(ANCHOR, ANCHOR + LINE));
      return cfg;
    },
  ]);
};
