import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  AccountDeleteRequestSchema,
  adProgress,
  adViewsPerScan,
  parseReferralCode,
  priceRegion,
  PRICES,
  ProDeviceReplaceRequestSchema,
  ReferralClaimRequestSchema,
  referralLink,
} from './index.ts';

test('locked prices', () => {
  assert.deepEqual(PRICES.IL, { pro_monthly: '₪34.90', pro_annual: '₪179.90', pro_annual_per_month: '₪14.99', scan_pack_5: '₪9.90' });
  assert.deepEqual(PRICES.US, { pro_monthly: '$9.99', pro_annual: '$59.99', pro_annual_per_month: '$5.00', scan_pack_5: '$2.99' });
  assert.equal(priceRegion('OTHER'), 'US');
  assert.equal(priceRegion('IL'), 'IL');
});

test('ad rules: IL 2 views per scan, US/OTHER 1, capped at 2 scans', () => {
  assert.equal(adViewsPerScan('IL'), 2);
  assert.equal(adViewsPerScan('US'), 1);
  assert.equal(adViewsPerScan('OTHER'), 1);
  assert.deepEqual(adProgress('IL', 0, 0), { views: 0, per: 2, capped: false });
  assert.deepEqual(adProgress('IL', 1, 0), { views: 1, per: 2, capped: false });
  assert.deepEqual(adProgress('IL', 3, 1), { views: 1, per: 2, capped: false });
  assert.deepEqual(adProgress('IL', 4, 2), { views: 2, per: 2, capped: true });
  assert.deepEqual(adProgress('US', 1, 1), { views: 0, per: 1, capped: false });
  assert.deepEqual(adProgress('US', 9, 0), { views: 1, per: 1, capped: false });
});

test('referral codes and links', () => {
  assert.equal(referralLink('ABCDEFGH'), 'https://tagit.app/r/ABCDEFGH');
  assert.equal(parseReferralCode('https://tagit.app/r/abcdefgh'), 'ABCDEFGH');
  assert.equal(parseReferralCode('tagit.app/r/ABCDEFGH?utm=wa'), 'ABCDEFGH');
  assert.equal(parseReferralCode(' ABCDEFGH '), 'ABCDEFGH');
  assert.equal(parseReferralCode('ABCDEFG0'), null, '0 is not in the alphabet');
  assert.equal(parseReferralCode('https://evil.example/r/ABCDEFGH'), null);
  assert.equal(parseReferralCode(''), null);
  assert.equal(parseReferralCode(null), null);
  assert.equal(ReferralClaimRequestSchema.parse({ code: ' abcdefgh ' }).code, 'ABCDEFGH');
  assert.equal(ReferralClaimRequestSchema.safeParse({ code: 'short' }).success, false);
});

test('request schemas', () => {
  assert.equal(AccountDeleteRequestSchema.safeParse({ confirm: 'DELETE' }).success, true);
  assert.equal(AccountDeleteRequestSchema.safeParse({ confirm: 'delete' }).success, false);
  assert.equal(ProDeviceReplaceRequestSchema.safeParse({ old_device_id: 'a1b2c3d4e5f6' }).success, true);
  assert.equal(ProDeviceReplaceRequestSchema.safeParse({ old_device_id: 'x' }).success, false);
});
