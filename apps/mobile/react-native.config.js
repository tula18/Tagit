// Native autolinking per environment. The Google Mobile Ads SDK aborts app start when no AdMob app ID
// is in the manifest, and dev builds use MockAdAdapter (no AdMob account, spec §3.4.1) — so its native
// code is linked ONLY into beta/prod builds (EAS profiles always set EXPO_PUBLIC_APP_ENV). The JS side
// is required lazily by AdMobAdAdapter, which is never constructed in dev.
const appEnv = (process.env.EXPO_PUBLIC_APP_ENV || process.env.APP_ENV || '').trim().toLowerCase();
const linkAds = appEnv === 'beta' || appEnv === 'prod';

module.exports = {
  dependencies: linkAds ? {} : { 'react-native-google-mobile-ads': { platforms: { android: null, ios: null } } },
};
