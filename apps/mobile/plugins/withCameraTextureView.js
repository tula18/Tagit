/**
 * Android expo-camera tweaks for the scan screen, applied to expo-camera's Kotlin source at prebuild:
 *  1. Live preview as a TextureView (PreviewView COMPATIBLE mode) instead of the default SurfaceView, so the blurred
 *     top/bottom panels (expo-blur BlurView + BlurTargetView) can sample it. A SurfaceView draws on its own window
 *     layer that view-based blur never sees (the panels would only darken).
 *  2. A 16:9 live preview stream (sharper full-screen; photos stay full-sensor 4:3).
 *  3. Photos in CameraX's MAXIMIZE_QUALITY capture mode (sharper; runs the focus/exposure pre-capture sequence)
 *     instead of the default MINIMIZE_LATENCY.
 *  4. Tap-to-focus: a `tagitFocusPoint` view prop ([x, y, nonce], x/y as 0..1 of the preview) runs a focus +
 *     exposure metering action at that point (auto-cancels back to continuous focus after 4 s). expo-camera's own
 *     `autofocus="on"` is not used: on Android it meters at pixel (1, 1), the top-left corner.
 *
 * Why a config plugin and not a pnpm patch: pnpm's patched-package install renames a staging dir whose
 * expo-camera iOS prebuild paths pass Windows' 260-char limit ("concurrent package import did not settle").
 * expo-camera is also listed in package.json expo.autolinking.android.buildFromSource: Expo links a precompiled
 * AAR by default, which would ignore these source edits.
 * Files are unlinked before writing, so a hardlinked pnpm store copy is never modified in place.
 * Idempotent; throws if an anchor moved (re-check after an expo-camera upgrade).
 */
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

const MARK = '// Tagit:';

const EDITS = {
  'ExpoCameraView.kt': [
    {
      anchor: '  private var previewView = PreviewView(context).apply {\n    elevation = 0f\n',
      insert: '    implementationMode = PreviewView.ImplementationMode.COMPATIBLE // Tagit: blurrable preview\n',
    },
    {
      // Preview only: 16:9 stream (1920x1080 instead of 1440x1080). Full-screen on a tall phone it is upscaled ~1.2x
      // instead of ~1.6x; the visible area is the same (the preview keeps the sensor's long side either way).
      anchor: '    val preview = Preview.Builder()\n      .setResolutionSelector(resolutionSelector)\n',
      insert:
        '      .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(androidx.camera.core.resolutionselector.AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY).setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY).build()) // Tagit: sharper 16:9 preview\n',
    },
    {
      anchor: '    val imageCaptureBuilder = ImageCapture.Builder()\n',
      insert: '      .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY) // Tagit: sharpest photos\n',
    },
    {
      anchor: '  private fun startFocusMetering() {\n',
      before: true,
      insert: [
        '  // Tagit: tap-to-focus at (x, y) as fractions of the preview.',
        '  fun tagitFocusAt(x: Float, y: Float) {',
        '    val cam = camera ?: return',
        '    val point = previewView.meteringPointFactory.createPoint(x * previewView.width, y * previewView.height)',
        '    val action = FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE)',
        '      .setAutoCancelDuration(4, java.util.concurrent.TimeUnit.SECONDS)',
        '      .build()',
        '    cam.cameraControl.startFocusAndMetering(action)',
        '  }',
        '',
        '',
      ].join('\n'),
    },
  ],
  'CameraViewModule.kt': [
    {
      anchor: '      Prop("ratio") { view, ratio: CameraRatio? ->\n',
      before: true,
      insert: [
        '      // Tagit: tap-to-focus, [x, y, nonce] with x/y as 0..1 of the preview.',
        '      Prop("tagitFocusPoint") { view: ExpoCameraView, point: List<Double>? ->',
        '        if (point != null && point.size >= 2) view.tagitFocusAt(point[0].toFloat(), point[1].toFloat())',
        '      }',
        '',
        '',
      ].join('\n'),
    },
  ],
};

module.exports = function withCameraTextureView(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const pkg = require.resolve('expo-camera/package.json', { paths: [cfg.modRequest.projectRoot] });
      const dir = path.join(path.dirname(pkg), 'android', 'src', 'main', 'java', 'expo', 'modules', 'camera');
      for (const [name, edits] of Object.entries(EDITS)) {
        const file = path.join(dir, name);
        let src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
        let changed = false;
        for (const { anchor, insert, before } of edits) {
          if (src.includes(insert)) continue;
          if (!src.includes(anchor)) throw new Error(`[withCameraTextureView] anchor not found in ${file}; expo-camera changed, update this plugin`);
          src = src.replace(anchor, before ? insert + anchor : anchor + insert);
          changed = true;
        }
        if (!changed) continue;
        if (!src.includes(MARK)) throw new Error('[withCameraTextureView] edit marker missing');
        fs.unlinkSync(file);
        fs.writeFileSync(file, src);
      }
      return cfg;
    },
  ]);
};
