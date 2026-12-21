/**
 * Screen 1 — Scan (launch home, spec §4.5 / prototype scanScreen): live CameraView, guided 3-angle
 * capture (Front → Detail → Extra/Label, steps 2–3 skippable), accuracy meter, photo tray with
 * retake/remove, flash, gallery, Get Price. Each photo is pre-gated + uploaded the moment it is taken;
 * Get Price → /scan-identify → Condition Sheet → /scan-valuate → Result.
 */
import { BlurTargetView, BlurView } from 'expo-blur';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect } from 'expo-router';
import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Image, Linking, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { useCameraBlur } from '@/lib/cameraPrefs';
import { cropToFrame, type Rect } from '@/lib/pregate';
import { BarcodeIcon, CheckIcon, ChevronIcon, FlashIcon, GearIcon, ImageIcon, InfinityIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { replaceProDevice, useBilling, useRefreshBilling } from '@/features/billing/api';
import { openPaywall } from '@/features/billing/paywallStore';
import { PriceCheckScreen } from '@/features/priceCheck/PriceCheckScreen';
import { ScanModeToggle, type ScanView } from '@/features/priceCheck/ScanModeToggle';
import { QuestionsSheet } from '@/features/scan/QuestionsSheet';
import {
  afterShot,
  allAnswered,
  canGetPrice,
  type CaptureState,
  errorKey,
  initialAnswers,
  initialCapture,
  remove,
  retake,
  SLOTS,
  shotCount,
  skip,
  type Slot,
} from '@/features/scan/scanLogic';
import {
  addPhoto,
  getScanSession,
  identifyScan,
  markQuotaExhausted,
  prepareScanning,
  removePhoto,
  resetScan,
  useScanSession,
  valuateScan,
} from '@/features/scan/session';
import { ApiError } from '@/lib/api';
import { priceCheckInScan, useMarketMode } from '@/lib/flags';
import { PregateRejectedError } from '@/lib/scanUpload';
import { useLocale } from '@/lib/locale';
import { getClientEnv } from '@/providers/config';
import { colors, extraRadii, metrics, radii, spacing } from '@/lib/theme';

const PREGATE_COPY = {
  BLURRY: 'scan.tooBlurry',
  TOO_DARK: 'scan.tooDark',
  TOO_BRIGHT: 'scan.tooBright',
} as const;

/** Photo box: full sheet width at the photo's aspect, shrunk to fit `maxH` (keeps the shape, so no bars). */
function previewSize(width: number, aspect: number, maxH: number): { width: number; height: number } {
  if (!(width > 0) || !(aspect > 0)) return { width: 0, height: 0 };
  const h = Math.min(width / aspect, maxH);
  return { width: h * aspect, height: h };
}

function Corner({ style, on }: { style: object; on: boolean }) {
  return <View style={[styles.corner, style, on && { borderColor: colors.accent.emerald }]} />;
}

// Staging only: tester pass → ∞ on the scan count. src/staging/** is stripped from beta/prod bundles,
// so it is only required when APP_ENV=staging (constant per build, so the hook order never changes).
const useTesterPass: () => boolean =
  getClientEnv().appEnv === 'staging'
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports -- staging-only module, never bundled for the stores
      (require('@/staging/useTesterPass') as typeof import('@/staging/useTesterPass')).useTesterPass
    : () => false;

export default function ScanScreen() {
  const { t } = useTranslation();
  const { language, isRTL } = useLocale();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const frameRect = useRef<Rect | null>(null); // corner-mark frame, stage coordinates
  const stageRect = useRef<Rect | null>(null); // clear area between the panels, root coordinates
  const rootRect = useRef<Rect | null>(null); // camera preview = the whole screen
  const blurTarget = useRef<ComponentRef<typeof View>>(null);
  const blurOn = useCameraBlur(); // Settings → Camera blur (and only on builds that include expo-blur)
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const session = useScanSession();
  const [capture, setCapture] = useState<CaptureState>(initialCapture);
  const [flash, setFlash] = useState(false);
  const [focusPoint, setFocusPoint] = useState<[number, number, number] | null>(null);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number; id: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState<'capture' | 'identifying' | 'questions' | 'valuating'>('capture');
  const [answers, setAnswers] = useState<(string | null)[]>([null, null, null]);
  const [preview, setPreview] = useState<Slot | null>(null);
  const [pvWidth, setPvWidth] = useState(0);
  const [pvAspect, setPvAspect] = useState(3 / 4);
  const [busyShot, setBusyShot] = useState(false);
  // Market States B/C: Price Check lives here as [Camera | Price Check] (State A has its own tab).
  const marketMode = useMarketMode();
  const [scanView, setScanView] = useState<ScanView>('camera');
  const showModeToggle = priceCheckInScan(marketMode);

  useEffect(() => {
    void prepareScanning().catch(() => undefined);
  }, []);

  // The camera is mounted only while this tab is focused: a CameraView left mounted behind another tab
  // loses its Android camera session and comes back with a black preview and a dead shutter.
  const [focused, setFocused] = useState(true);

  // Back from Result → a finished scan is done: start a new one.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      if (getScanSession().valuate) {
        resetScan();
        setCapture(initialCapture());
        setAnswers([null, null, null]);
      }
      return () => {
        setFocused(false);
        setBusyShot(false);
      };
    }, []),
  );

  const quota = session.identify?.quota ?? session.lastQuota;
  const guestUsed = session.lastQuota?.source === 'guest' && session.lastQuota.charged;
  const billing = useBilling();
  const refreshBilling = useRefreshBilling();
  const b = billing.data;
  const paidLeft = b ? b.packBalance + b.referralLiteBalance + b.adLiteBalance : 0;
  const testerPass = useTesterPass();
  const unlimited = testerPass || quota?.source === 'tester';
  const quotaLabel =
    testerPass || quota?.source === 'tester'
      ? t('scan.quota.tester')
      : b?.isPro || quota?.source === 'pro' || quota?.source === 'trial'
        ? t('scan.quota.pro')
        : paidLeft > 0
          ? t('scan.quota.left', { count: paidLeft })
          : guestUsed
            ? t('scan.quota.left', { count: 0 })
            : t('scan.quota.guest');

  function accept(slot: Slot, p: Parameters<typeof addPhoto>[1]) {
    addPhoto(slot, p);
    setCapture((c) => afterShot(c));
    setNotice(null);
    getScanSession().photos[slot]?.upload.catch((e: unknown) => {
      if (getScanSession().photos[slot]?.uri !== p.uri) return;
      removePhoto(slot);
      setCapture((c) => remove(c, slot));
      setNotice(e instanceof PregateRejectedError && e.verdict !== 'OK' ? t(PREGATE_COPY[e.verdict]) : t(errorKey(e)));
    });
  }

  async function shoot() {
    if (!capture.current || !camera.current || busyShot) return;
    const slot = capture.current;
    setBusyShot(true);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const capturedAtMs = Date.now();
      const pic = await camera.current.takePictureAsync({
        quality: 0.9,
        exif: true,
        skipProcessing: false,
      });
      // Keep only what is inside the four corner marks (the preview box shows the whole sensor frame).
      const root = rootRect.current;
      const st = stageRect.current;
      const f = frameRect.current;
      const view = root && { x: 0, y: 0, width: root.width, height: root.height };
      const frame = st && f && { x: st.x + f.x, y: st.y + f.y, width: f.width, height: f.height };
      const framed = pic && view && frame ? await cropToFrame(pic.uri, view, frame).catch(() => null) : null;
      if (pic)
        accept(slot, {
          uri: framed?.uri ?? pic.uri,
          width: framed?.width ?? pic.width,
          height: framed?.height ?? pic.height,
          exif: pic.exif ?? null, // EXIF of the original capture (provenance)
          source: 'camera',
          capturedAtMs,
        });
    } catch {
      setNotice(t('errors.generic'));
    } finally {
      setBusyShot(false);
    }
  }

  async function pickFromGallery() {
    if (!capture.current) return;
    const slot = capture.current;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      exif: true,
      quality: 1,
    });
    const a = res.canceled ? null : res.assets[0];
    if (a)
      accept(slot, {
        uri: a.uri,
        width: a.width,
        height: a.height,
        exif: (a.exif as Record<string, unknown> | null) ?? null,
        source: 'gallery',
        capturedAtMs: null,
      });
  }

  async function getPrice() {
    setPhase('identifying');
    try {
      const res = await identifyScan(language);
      if (res.status === 'rejected') {
        setPhase('capture');
        Alert.alert(res.rejectReason === 'unsafe' ? t('errors.prohibited') : t('errors.notSellable'));
        startOver();
        return;
      }
      setAnswers(initialAnswers(res.questions));
      setPhase('questions');
      void refreshBilling();
    } catch (e) {
      setPhase('capture');
      if (e instanceof ApiError && e.code === 'PRO_DEVICE_LIMIT') {
        offerDeviceSwap(e);
        return;
      }
      const key = errorKey(e);
      if (key === 'errors.quotaExhausted') {
        markQuotaExhausted();
        openPaywall('quota_exhausted');
        return;
      }
      Alert.alert(t(key));
      if ((e as { code?: string }).code === 'STAGE_A_FAILED') startOver();
    }
  }

  /** Pro is capped at 2 active devices: offer to replace the least recently used one (1 swap / 30 days). */
  function offerDeviceSwap(e: ApiError) {
    const devices = ((e.details.devices as { device_id: string; platform: string; last_seen: string }[] | undefined) ?? []).slice();
    const oldest = devices.sort((a, b) => a.last_seen.localeCompare(b.last_seen))[0];
    if (!oldest) return Alert.alert(t('errors.generic'));
    const date = new Date(oldest.last_seen).toLocaleDateString(language === 'he' ? 'he-IL' : 'en-US');
    Alert.alert(
      t('settings.deviceLimitTitle'),
      t('settings.deviceLimitBody', {
        device: `${oldest.platform} · ${oldest.device_id}`,
        date,
      }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.deviceReplace'),
          onPress: () =>
            void replaceProDevice(oldest.device_id)
              .then(() => getPrice())
              .catch((err: unknown) =>
                Alert.alert(err instanceof ApiError && err.code === 'PRO_DEVICE_SWAP_LIMIT' ? t('settings.deviceSwapLimit') : t('errors.generic')),
              ),
        },
      ],
    );
  }

  async function seeValue(confirmLabel: string | null) {
    if (!allAnswered(answers)) return;
    setPhase('valuating');
    try {
      await valuateScan(answers as [string, string, string], confirmLabel);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setPhase('capture');
      router.push('/scan/result');
    } catch (e) {
      setPhase('questions');
      Alert.alert(t(errorKey(e)));
    }
  }

  function startOver() {
    resetScan();
    setCapture(initialCapture());
    setAnswers([null, null, null]);
  }

  if (showModeToggle && scanView === 'price') {
    return (
      <PriceCheckScreen
        top={
          <View style={{ gap: spacing[3] }}>
            <ScanModeToggle value="price" onChange={setScanView} />
            <AppText variant="bodySm" style={{ color: colors.text.secondary, textAlign: 'center' }}>
              {t('priceCheck.subtitle')}
            </AppText>
          </View>
        }
      />
    );
  }
  if (!permission) return <View style={styles.root} />;
  if (!permission.granted) {
    return (
      <View style={[styles.root, styles.center, { padding: spacing[6] }]}>
        {showModeToggle ? (
          <View style={{ marginBottom: spacing[6] }}>
            <ScanModeToggle value="camera" onChange={setScanView} />
          </View>
        ) : null}
        <AppText variant="titleLg" style={{ textAlign: 'center' }}>
          {t('scan.cameraPermissionTitle')}
        </AppText>
        <AppText
          variant="bodyMd"
          style={{
            textAlign: 'center',
            color: colors.text.secondary,
            marginVertical: spacing[4],
          }}
        >
          {t('scan.cameraPermissionBody')}
        </AppText>
        <Button
          label={permission.canAskAgain ? t('scan.cameraPermissionButton') : t('scan.openSettings')}
          onPress={() => (permission.canAskAgain ? void requestPermission() : void Linking.openSettings())}
        />
      </View>
    );
  }

  const count = shotCount(capture);
  const finished = capture.current === null;
  const coach = finished ? t('scan.coach.allSet') : t(`scan.coach.${capture.current}`);
  const accuracy = [t('scan.accuracy.none'), t('scan.accuracy.one'), t('scan.accuracy.two'), t('scan.accuracy.three')][count];
  const thumb = session.photos.front?.uri ?? null;

  // Camera fills the whole screen; the top and bottom panels blur it (one continuous image), the middle stays clear.
  // Blur off (Settings) → solid dark panels.
  // Tap-to-focus (Android: focus + exposure at the tap, back to continuous focus after 4 s; iOS focuses continuously).
  const onStageTap = (pageX: number, pageY: number) => {
    const x = pageX / window.width;
    const y = pageY / window.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    const id = Date.now();
    setFocusPoint([x, y, id]);
    setFocusRing({ x: pageX, y: pageY, id });
    setTimeout(() => setFocusRing((c) => (c?.id === id ? null : c)), 900);
  };
  const panelBlur = blurOn ? (
    <BlurView
      blurTarget={blurTarget}
      blurMethod="dimezisBlurViewSdk31Plus"
      intensity={100}
      blurReductionFactor={0.8}
      tint="dark"
      style={StyleSheet.absoluteFill}
    />
  ) : (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg.canvas }]} />
  );
  return (
    <View style={styles.root} onLayout={(e) => (rootRect.current = e.nativeEvent.layout)}>
      <BlurTargetView ref={blurTarget} style={StyleSheet.absoluteFill}>
        {focused ? (
          <CameraView
            ref={camera}
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={flash}
            animateShutter={false}
            {...({ tagitFocusPoint: focusPoint ?? undefined } as object)}
          />
        ) : null}
      </BlurTargetView>
      {focusRing ? (
        <View pointerEvents="none" style={[styles.focusRing, { start: (isRTL ? window.width - focusRing.x : focusRing.x) - 32, top: focusRing.y - 32 }]} />
      ) : null}
      <View style={[styles.hud, { paddingTop: insets.top + spacing[2] }]}>
        {panelBlur}
        <View style={styles.hudL}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('settings.title')}
            onPress={() => router.push('/me/settings')}
            hitSlop={12}
            style={styles.hbtn}
          >
            <GearIcon size={18} color={colors.text.primary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={flash ? t('scan.flashOn') : t('scan.flashOff')}
            onPress={() => setFlash((f) => !f)}
            style={[styles.hbtn, flash && styles.hbtnOn]}
          >
            <FlashIcon size={18} off={!flash} color={flash ? colors.accent.emerald : colors.text.primary} />
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={() => openPaywall()} hitSlop={8} style={styles.quotaPill} testID="quota-pill">
          {unlimited ? (
            <View accessible accessibilityLabel={t('scan.quota.unlimitedA11y')} style={styles.quotaInfinity}>
              <InfinityIcon size={26} color={colors.accent.emerald} />
            </View>
          ) : (
            <AppText variant="tagMicro">{quotaLabel}</AppText>
          )}
        </Pressable>
      </View>

      <View
        style={styles.stage}
        onLayout={(e) => {
          stageRect.current = e.nativeEvent.layout;
        }}
        onTouchEnd={(e) => onStageTap(e.nativeEvent.pageX, e.nativeEvent.pageY)}
      >
        <View style={styles.coachWrap}>
          {showModeToggle ? <ScanModeToggle value="camera" onChange={setScanView} /> : null}
          <View style={[styles.coachPill, finished && { borderColor: colors.border.emeraldSelected }]}>
            <AppText variant="bodySm">{notice ?? coach}</AppText>
          </View>
          <View style={styles.accPill}>
            <View style={styles.bars}>
              {[6, 9, 12].map((h, i) => (
                <View key={h} style={[styles.bar, { height: h }, i < count && { backgroundColor: colors.accent.emerald }]} />
              ))}
            </View>
            <AppText variant="bodySm" style={{ color: colors.text.secondary, fontSize: 12 }}>
              {accuracy}
            </AppText>
          </View>
        </View>

        <View style={styles.reticle} pointerEvents="none" onLayout={(e) => (frameRect.current = e.nativeEvent.layout)}>
          <Corner on={count > 0} style={styles.cornerTopStart} />
          <Corner on={count > 0} style={styles.cornerTopEnd} />
          <Corner on={count > 0} style={styles.cornerBottomStart} />
          <Corner on={count > 0} style={styles.cornerBottomEnd} />
          {capture.current === 'label' ? (
            <View style={styles.ocrBadge}>
              <BarcodeIcon size={14} color={colors.text.onEmerald} />
              <AppText variant="tagMicro" style={{ color: colors.text.onEmerald }}>
                {t('scan.modelIdDetected')}
              </AppText>
            </View>
          ) : null}
        </View>
      </View>
      <View
        style={[
          styles.bottom,
          {
            paddingBottom: metrics.tabBarHeight + metrics.scanFab / 2 + insets.bottom + spacing[3],
          },
        ]}
      >
        {panelBlur}
        <View style={styles.chips}>
          {SLOTS.map((s, i) => {
            const st = capture.slots[s];
            const cur = capture.current === s;
            return (
              <View key={s} style={[styles.gchip, st === 'shot' && styles.gchipDone, cur && styles.gchipCur]}>
                {st === 'shot' ? <CheckIcon size={12} color={colors.accent.emerald} /> : null}
                <AppText
                  variant="bodySm"
                  style={{
                    fontSize: 12,
                    color: cur || st === 'shot' ? colors.text.primary : colors.text.secondary,
                  }}
                >
                  {`${i + 1}. ${t(`scan.angles.${s}`)}${st === 'skipped' ? ` · ${t('scan.skipped')}` : ''}`}
                </AppText>
              </View>
            );
          })}
          {capture.current && capture.current !== 'front' && capture.slots[capture.current] === 'empty' ? (
            <Pressable accessibilityRole="button" onPress={() => setCapture((c) => skip(c))} style={styles.skipBtn} testID="skip-step">
              <AppText variant="bodySm" style={{ fontSize: 12 }}>
                {t('scan.skip')}
              </AppText>
              <View style={isRTL ? { transform: [{ scaleX: -1 }] } : undefined}>
                <ChevronIcon size={13} color={colors.text.primary} />
              </View>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.tray}>
          {SLOTS.map((s) => {
            const photo = session.photos[s];
            return (
              <Pressable
                key={s}
                accessibilityRole="button"
                accessibilityLabel={t('scan.photoPreview', {
                  n: SLOTS.indexOf(s) + 1,
                  angle: t(`scan.angles.${s}`),
                })}
                onPress={() => (photo ? setPreview(s) : capture.slots[s] === 'skipped' ? setCapture((c) => retake(c, s)) : undefined)}
                style={[styles.th, capture.current === s && styles.thCur]}
              >
                {photo ? (
                  <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} />
                ) : capture.slots[s] === 'skipped' ? (
                  <ImageIcon size={16} color={colors.text.muted} />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <View style={styles.shutRow}>
          <View style={styles.shutSide}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('scan.gallery')}
              onPress={() => void pickFromGallery()}
              style={styles.gal}
              disabled={finished}
            >
              <ImageIcon size={22} color={colors.text.primary} />
            </Pressable>
          </View>
          <Pressable
            testID="shutter"
            accessibilityRole="button"
            accessibilityLabel={t('scan.shutter')}
            disabled={finished || busyShot}
            onPress={() => void shoot()}
            style={[styles.shutter, (finished || busyShot) && { opacity: 0.4 }]}
          >
            <View style={styles.shutterInner} />
          </Pressable>
          <View style={[styles.shutSide, { alignItems: 'flex-end' }]}>
            {canGetPrice(capture) ? (
              <Pressable testID="get-price" accessibilityRole="button" onPress={() => void getPrice()} style={styles.getPrice}>
                <AppText variant="bodySm" style={{ color: colors.text.onEmerald, fontWeight: '700' }}>
                  {t('scan.getPrice')}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>

      {phase === 'identifying' ? (
        <View style={styles.overlay} testID="identifying">
          {thumb ? <Image source={{ uri: thumb }} style={styles.overlayPhoto} /> : null}
          <View style={styles.row}>
            <ActivityIndicator color={colors.accent.emerald} />
            <AppText variant="titleItem">{t('scan.identifying')}</AppText>
          </View>
          <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
            {t('scan.checking')}
          </AppText>
        </View>
      ) : null}

      {session.identify && (phase === 'questions' || phase === 'valuating') ? (
        <QuestionsSheet
          visible
          identify={session.identify}
          thumbUri={thumb}
          answers={answers}
          onAnswer={(i, id) => setAnswers((a) => a.map((x, j) => (j === i ? id : x)))}
          onSeeValue={(c) => void seeValue(c)}
          onClose={() => setPhase('capture')}
          busy={phase === 'valuating'}
        />
      ) : null}

      <Sheet visible={preview !== null} onClose={() => setPreview(null)}>
        {preview ? (
          <>
            <AppText variant="titleMd">
              {t('scan.photoPreview', {
                n: SLOTS.indexOf(preview) + 1,
                angle: t(`scan.angles.${preview}`),
              })}
            </AppText>
            {session.photos[preview] ? (
              // Box takes the photo's own shape (measured on load), capped at ~half the screen height: no bars.
              <View onLayout={(e) => setPvWidth(e.nativeEvent.layout.width)} style={styles.previewWrap}>
                <Image
                  source={{ uri: session.photos[preview]!.uri }}
                  onLoad={(e) => setPvAspect(e.nativeEvent.source.width / e.nativeEvent.source.height)}
                  style={[styles.previewImg, previewSize(pvWidth, pvAspect, window.height * 0.5)]}
                  resizeMode="cover"
                />
              </View>
            ) : null}
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Button
                  variant="secondary"
                  label={t('scan.remove')}
                  onPress={() => {
                    removePhoto(preview);
                    setCapture((c) => remove(c, preview));
                    setPreview(null);
                  }}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  label={t('scan.retake')}
                  onPress={() => {
                    setCapture((c) => retake(c, preview));
                    setPreview(null);
                  }}
                />
              </View>
            </View>
          </>
        ) : null}
      </Sheet>
    </View>
  );
}

const CORNER = metrics.reticleCorner;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  hud: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[3],
    overflow: 'hidden',
  },
  hudL: { flexDirection: 'row', gap: spacing[2] },
  hbtn: {
    width: 36,
    height: 36,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.cameraScrim,
  },
  hbtnOn: { borderColor: colors.border.emeraldSelected },
  // Tester pass: drawn ∞ icon, exactly centred; negative margin keeps the pill the same height as the text count.
  quotaInfinity: { alignItems: 'center', justifyContent: 'center', marginVertical: -6 },
  quotaPill: {
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    borderRadius: radii.microTag,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
    backgroundColor: colors.bg.cameraScrim,
  },
  coachWrap: { alignItems: 'center', gap: spacing[2], marginTop: spacing[3] },
  coachPill: {
    backgroundColor: colors.bg.cameraScrim,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    borderRadius: extraRadii.stepChip,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    maxWidth: '90%',
  },
  accPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    backgroundColor: colors.bg.cameraScrim,
    borderRadius: extraRadii.stepChip,
    paddingHorizontal: spacing[2],
    paddingVertical: 4,
  },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  bar: { width: 3, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.25)' },
  stage: { flex: 1, overflow: 'hidden' },
  focusRing: { position: 'absolute', width: 64, height: 64, borderRadius: 12, borderWidth: 2, borderColor: colors.accent.emerald, zIndex: 5 },
  reticle: {
    flex: 1,
    marginHorizontal: spacing[7],
    marginVertical: spacing[5],
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  corner: {
    position: 'absolute',
    width: CORNER,
    height: CORNER,
    borderColor: 'rgba(255, 255, 255, 0.4)',
  },
  cornerTopStart: { top: 0, start: 0, borderTopWidth: 2, borderStartWidth: 2 },
  cornerTopEnd: { top: 0, end: 0, borderTopWidth: 2, borderEndWidth: 2 },
  cornerBottomStart: {
    bottom: 0,
    start: 0,
    borderBottomWidth: 2,
    borderStartWidth: 2,
  },
  cornerBottomEnd: {
    bottom: 0,
    end: 0,
    borderBottomWidth: 2,
    borderEndWidth: 2,
  },
  ocrBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: spacing[3],
    backgroundColor: colors.accent.emerald,
    borderRadius: radii.microTag,
    paddingHorizontal: spacing[2],
    height: 22,
  },
  bottom: {
    overflow: 'hidden',
    paddingTop: spacing[3],
    paddingHorizontal: spacing[4],
    gap: spacing[3],
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1] + 2,
    justifyContent: 'center',
  },
  gchip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: spacing[2],
    borderRadius: extraRadii.stepChip,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
  },
  gchipDone: { borderColor: colors.border.hairlineStrong },
  gchipCur: {
    borderColor: colors.border.emeraldSelected,
    backgroundColor: colors.accent.emeraldSoft,
  },
  skipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 28,
    paddingHorizontal: spacing[2],
  },
  tray: { flexDirection: 'row', justifyContent: 'center', gap: spacing[2] },
  th: {
    width: 52,
    height: 52,
    borderRadius: extraRadii.frame,
    backgroundColor: colors.bg.frame,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thCur: { borderColor: colors.border.emeraldSelected },
  shutRow: { flexDirection: 'row', alignItems: 'center' },
  shutSide: { flex: 1 },
  gal: {
    width: 44,
    height: 44,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
  shutter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 3,
    borderColor: colors.text.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.text.primary,
  },
  getPrice: {
    height: 44,
    paddingHorizontal: spacing[4],
    borderRadius: radii.control,
    backgroundColor: colors.accent.emerald,
    justifyContent: 'center',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(9,10,12,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[3],
  },
  overlayPhoto: {
    width: 180,
    height: 180,
    borderRadius: extraRadii.frame,
    marginBottom: spacing[4],
  },
  previewWrap: { alignItems: 'center' },
  previewImg: {
    borderRadius: extraRadii.frame,
    backgroundColor: colors.bg.frame,
  },
});
