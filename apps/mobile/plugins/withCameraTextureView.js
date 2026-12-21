/**
 * Android expo-camera tweaks for the scan screen, applied to expo-camera's Kotlin source at prebuild:
 *  1. Live preview as a TextureView (PreviewView COMPATIBLE mode) instead of the default SurfaceView, so the blurred
 *     top/bottom panels (expo-blur BlurView + BlurTargetView) can sample it. A SurfaceView draws on its own window
 *     layer that view-based blur never sees (the panels would only darken).
 *  2. A `tagitPreviewBox` view prop ([top, height, backdrop], dp): the live preview takes the full width at that
 *     position (the camera's whole 4:3 view, ~1:1 pixels) inside a taller camera view. With backdrop = 1 the space
 *     above and below it is filled with a small mirrored copy of the live image, refreshed ~15×/s, so the blurred
 *     panels have a continuous picture to blur. The module constant of the same name tells JS the prop exists.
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

const PREVIEW_BOX_KT = `  // Tagit: preview box + mirrored live backdrop (see plugins/withCameraTextureView.js).
  private var tagitBox: List<Double>? = null
  private var tagitTicking = false
  private var tagitFrame: android.graphics.Bitmap? = null
  private val tagitPaint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
  private val tagitTick = object : Runnable {
    override fun run() {
      if (!isAttachedToWindow || (tagitBox?.getOrNull(2) ?: 0.0) <= 0.0) {
        tagitTicking = false
        return
      }
      if (isShown) tagitSampleFrame()
      postDelayed(this, 66)
    }
  }

  init {
    addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) = tagitStartTicking()
      override fun onViewDetachedFromWindow(v: View) {
        removeCallbacks(tagitTick)
        tagitTicking = false
      }
    })
  }

  fun tagitSetPreviewBox(box: List<Double>?) {
    if (box == tagitBox) return
    tagitBox = box
    if (width > 0 && height > 0) tagitLayoutPreview(width, height)
    if ((box?.getOrNull(2) ?: 0.0) <= 0.0) {
      tagitFrame = null
      invalidate()
    }
    tagitStartTicking()
  }

  private fun tagitStartTicking() {
    if (tagitTicking || !isAttachedToWindow || (tagitBox?.getOrNull(2) ?: 0.0) <= 0.0) return
    tagitTicking = true
    post(tagitTick)
  }

  private fun tagitLayoutPreview(width: Int, height: Int) {
    val box = tagitBox
    val density = resources.displayMetrics.density
    val top = if (box != null && box.size >= 2) Math.round(box[0] * density).toInt() else 0
    val boxHeight = if (box != null && box.size >= 2) Math.round(box[1] * density).toInt() else height
    previewView.measure(
      View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
      View.MeasureSpec.makeMeasureSpec(boxHeight, View.MeasureSpec.EXACTLY)
    )
    previewView.layout(0, top, width, top + boxHeight)
    invalidate()
  }

  private fun tagitSampleFrame() {
    var texture: android.view.TextureView? = null
    for (i in 0 until previewView.childCount) {
      texture = texture ?: previewView.getChildAt(i) as? android.view.TextureView
    }
    if (texture?.isAvailable != true) return
    val frame = android.graphics.Bitmap.createBitmap(48, 64, android.graphics.Bitmap.Config.ARGB_8888)
    texture.getBitmap(frame)
    tagitFrame = frame
    invalidate()
  }

  override fun dispatchDraw(canvas: android.graphics.Canvas) {
    val frame = tagitFrame
    if (frame != null && previewView.height > 0) {
      // The copy sits exactly under the preview and repeats mirrored above and below it.
      val scale = previewView.height / frame.height.toFloat()
      val shader = android.graphics.BitmapShader(frame, android.graphics.Shader.TileMode.CLAMP, android.graphics.Shader.TileMode.MIRROR)
      shader.setLocalMatrix(android.graphics.Matrix().apply {
        setScale(scale, scale)
        postTranslate((width - frame.width * scale) / 2f, previewView.top.toFloat())
      })
      tagitPaint.shader = shader
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), tagitPaint)
    }
    super.dispatchDraw(canvas)
  }

`;

// Lines older versions of this plugin added; stripped so an already-edited node_modules converges.
const OBSOLETE = [/^.*\/\/ Tagit: sharper 16:9 preview\n/m];

const EDITS = {
  'ExpoCameraView.kt': [
    {
      anchor: '  private var previewView = PreviewView(context).apply {\n    elevation = 0f\n',
      insert: '    implementationMode = PreviewView.ImplementationMode.COMPATIBLE // Tagit: blurrable preview\n',
    },
    {
      // expo-camera lays the preview out full-size again each time the camera stream attaches.
      anchor: '        parent?.layout(0, 0, parent.measuredWidth, parent.measuredHeight)\n',
      insert: '        if (width > 0 && height > 0) tagitLayoutPreview(width, height) // Tagit: keep the preview box\n',
    },
    {
      anchor: '      previewView.layout(0, 0, width, height)\n',
      insert: '      tagitLayoutPreview(width, height) // Tagit: preview box\n',
    },
    {
      anchor: '  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {\n',
      before: true,
      insert: PREVIEW_BOX_KT,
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
      anchor: '    Name("ExpoCamera")\n',
      insert: '\n    Constant("tagitPreviewBox") { true } // Tagit: tells JS the preview-box prop exists\n',
    },
    {
      anchor: '      Prop("ratio") { view, ratio: CameraRatio? ->\n',
      before: true,
      insert: [
        '      // Tagit: [top, height, backdrop 0/1], dp.',
        '      Prop("tagitPreviewBox") { view: ExpoCameraView, box: List<Double>? ->',
        '        view.tagitSetPreviewBox(box)',
        '      }',
        '',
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
        for (const old of OBSOLETE) {
          if (!old.test(src)) continue;
          src = src.replace(old, '');
          changed = true;
        }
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
