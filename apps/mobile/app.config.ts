import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Tagit app config. Everything environment-specific comes from env vars
 * (EAS profile env or the repo-root .env loaded by Expo CLI) — no secrets here.
 *
 * APP_ENV mapping (§3.4.2): development → dev (or staging), preview → beta, production → prod.
 * staging (zero-card cloud staging) runs only in a dev client and can never be a store build.
 */
type AppEnv = 'dev' | 'staging' | 'beta' | 'prod';

const env = process.env;
const rawEnv = (env.EXPO_PUBLIC_APP_ENV ?? '').trim().toLowerCase();
// Missing env in a config evaluation = prod-safe (no dev-only plugins/permissions).
const APP_ENV: AppEnv = rawEnv === 'dev' || rawEnv === 'staging' || rawEnv === 'beta' ? rawEnv : 'prod';
if (rawEnv && !['dev', 'staging', 'beta', 'prod'].includes(rawEnv)) {
  throw new Error(`INVALID_APP_ENV: EXPO_PUBLIC_APP_ENV="${rawEnv}" is not dev | staging | beta | prod`);
}
// Store build guard (mirrors assertBuildProfileEnv in @tagit/shared/env): the preview / production EAS
// profiles only ever build beta / prod, so dev and staging can never reach TestFlight, Play or the App Store.
const STORE_PROFILES: Record<string, AppEnv> = { preview: 'beta', production: 'prod' };
const easProfile = (env.EAS_BUILD_PROFILE ?? '').trim();
if (STORE_PROFILES[easProfile] && STORE_PROFILES[easProfile] !== APP_ENV) {
  throw new Error(`STAGING_FORBIDDEN_IN_STORE_BUILD: EAS profile "${easProfile}" must build APP_ENV=${STORE_PROFILES[easProfile]}, got ${APP_ENV}`);
}
const isDev = APP_ENV === 'dev';

const BUNDLE_ID = env.APPLE_BUNDLE_ID || 'app.tagit.mobile';
const ANDROID_PACKAGE = env.ANDROID_PACKAGE_NAME || 'app.tagit.mobile';

const admobIos = env.EXPO_PUBLIC_ADMOB_IOS_APP_ID;
const admobAndroid = env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID;
// AdMob app IDs are read from env and the plugin is omitted entirely in dev (MockAdAdapter).
const admobPlugin: [string, Record<string, string>][] =
  !isDev && admobIos && admobAndroid
    ? [['react-native-google-mobile-ads', { iosAppId: admobIos, androidAppId: admobAndroid }]]
    : [];

// Google Sign-In on iOS needs the reversed iOS client ID registered as a URL scheme.
const googleIosClient = env.GOOGLE_OAUTH_IOS_CLIENT_ID;
const googleUrlSchemes = googleIosClient
  ? [`com.googleusercontent.apps.${googleIosClient.replace(/\.apps\.googleusercontent\.com$/, '')}`]
  : [];

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: isDev ? 'Tagit (Dev)' : APP_ENV === 'staging' ? 'Tagit (Staging)' : 'Tagit',
  slug: 'tagit',
  scheme: 'tagit',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  backgroundColor: '#090A0C',
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    usesAppleSignIn: true,
    associatedDomains: ['applinks:tagit.app'],
    entitlements: {
      // App Attest production environment (iOS App Attest via @expo/app-integrity).
      'com.apple.developer.devicecheck.appattest-environment': 'production',
    },
    infoPlist: {
      CFBundleAllowMixedLocalizations: true,
      CFBundleLocalizations: ['en', 'he'],
      ITSAppUsesNonExemptEncryption: false,
      NSCameraUsageDescription: 'Tagit uses the camera to photograph items you want to price or sell.',
      NSPhotoLibraryUsageDescription: 'Tagit lets you pick item photos from your library to price them.',
      NSPhotoLibraryAddUsageDescription: 'Tagit saves listing photos to a "Tagit" album so you can post them on other marketplaces.',
      NSLocationWhenInUseUsageDescription: 'Tagit uses your approximate location to show nearby Market listings.',
      ...(googleUrlSchemes.length ? { CFBundleURLTypes: [{ CFBundleURLSchemes: googleUrlSchemes }] } : {}),
    },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1'] },
      ],
    },
  },
  android: {
    package: ANDROID_PACKAGE,
    adaptiveIcon: {
      backgroundColor: '#090A0C',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    permissions: ['android.permission.CAMERA', 'android.permission.ACCESS_COARSE_LOCATION'],
    // Approximate location is enough for a 5–25 km radius (expo-location adds FINE by default).
    blockedPermissions: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_BACKGROUND_LOCATION'],
    predictiveBackGestureEnabled: false,
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        // Only referral invites open the app; privacy/support/terms stay in the browser.
        data: [{ scheme: 'https', host: 'tagit.app', pathPrefix: '/r/' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    ['expo-localization', { supportsRTL: true, supportedLocales: ['en', 'he'] }],
    'expo-font',
    [
      'expo-splash-screen',
      { backgroundColor: '#090A0C', image: './assets/splash-icon.png', imageWidth: 120 },
    ],
    [
      'expo-camera',
      {
        cameraPermission: 'Tagit uses the camera to photograph items you want to price or sell.',
        microphonePermission: false,
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    'expo-sqlite',
    ['expo-secure-store', { faceIDPermission: false }],
    // cameraPermission must not be false: on Android that strips CAMERA from the manifest (expo-camera needs it).
    ['expo-image-picker', { photosPermission: 'Tagit lets you price an item from a photo in your gallery.', cameraPermission: 'Tagit uses the camera to photograph items you want to price or sell.', microphonePermission: false }],
    ['expo-media-library', { photosPermission: 'Tagit saves listing photos you choose to share.', savePhotosPermission: 'Tagit saves listing photos to your gallery so you can post them.', isAccessMediaLocationEnabled: false }],
    // Foreground, approximate location only (Market radius). No background location.
    ['expo-location', { locationWhenInUsePermission: 'Tagit uses your approximate location to show nearby Market listings.', isAndroidBackgroundLocationEnabled: false, isIosBackgroundLocationEnabled: false }],
    // Sign in with Apple entitlement only where the real AuthAdapter is used (dev uses mock linking).
    ...(isDev ? [] : ['expo-apple-authentication']),
    // Local Windows builds: long-path-safe CMake (no-op on macOS/Linux/EAS).
    './plugins/withWindowsLongPathCmake',
    // Android camera preview as a TextureView so the scan screen's blurred panels can sample it.
    './plugins/withCameraTextureView',
    ...admobPlugin,
  ],
  experiments: { typedRoutes: true },
  extra: {
    appEnv: APP_ENV,
    // Public OAuth client IDs (not secrets) for the real Google Sign-In adapter.
    googleOAuth: { webClientId: env.GOOGLE_OAUTH_WEB_CLIENT_ID ?? '', iosClientId: googleIosClient ?? '' },
    // Always present so `eas init` can read it (it cannot write a dynamic config; the ID comes from EAS_PROJECT_ID).
    eas: env.EAS_PROJECT_ID ? { projectId: env.EAS_PROJECT_ID } : {},
  },
});
