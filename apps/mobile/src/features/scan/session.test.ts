import AsyncStorage from '@react-native-async-storage/async-storage';

import { ApiError, callFunction } from '@/lib/api';
import { preparePhoto, uploadPhoto } from '@/lib/scanUpload';

import type { Slot } from './scanLogic';
import { addPhoto, clearLastQuota, getScanSession, identifyScan, removePhoto, resetScan, restoreGuestUsed, valuateScan } from './session';

const mockStored = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (k: string) => mockStored.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => void mockStored.set(k, v)),
    removeItem: jest.fn(async (k: string) => void mockStored.delete(k)),
  },
}));

let mockIds = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `scan-${++mockIds}` }));
jest.mock('@/features/billing/api', () => ({ clientProHint: async () => false }));
jest.mock('@/lib/api', () => {
  class MockApiError extends Error {
    code: string;
    constructor(_status: number, code: string) {
      super(code);
      this.code = code;
    }
  }
  return { ApiError: MockApiError, callFunction: jest.fn() };
});
jest.mock('@/lib/auth', () => ({ ensureSession: async () => null }));
jest.mock('@/lib/integrity', () => ({ ensureDeviceRegistered: async () => undefined }));
jest.mock('@/lib/provenance', () => ({ buildProvenance: () => ({ source: 'gallery' }) }));
jest.mock('@/lib/scanUpload', () => ({ preparePhoto: jest.fn(), uploadPhoto: jest.fn() }));
const mockRow = jest.fn();
jest.mock('@/lib/supabase', () => ({ getSupabase: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockRow }) }) }) }) }));
jest.mock('@/providers', () => ({ getProviders: () => ({}) }));

const upload = jest.mocked(uploadPhoto);
const prepare = jest.mocked(preparePhoto);
const call = jest.mocked(callFunction);
const identifyCalls = () => call.mock.calls.filter(([name]) => name === 'scan-identify').map(([, body]) => (body as { scan_id: string }).scan_id);
const settle = () => new Promise((r) => setTimeout(r, 0));
const add = (slot: Slot, uri: string, onFail: (e: unknown) => void = () => undefined) =>
  addPhoto(slot, { uri, width: 10, height: 10, source: 'gallery', capturedAtMs: null }, onFail);
/** The server's rule: 3 upload URLs per scan id. */
const grants = new Map<string, number>();
const sent = (scanId: string) => upload.mock.calls.filter(([id]) => id === scanId).map(([, p]) => p.webpUri);

beforeEach(async () => {
  jest.clearAllMocks();
  grants.clear();
  prepare.mockImplementation(async (slot, uri) => ({ slot, webpUri: uri, label: null, pregate: { dhash: 0n } }) as never);
  upload.mockImplementation(async (scanId) => {
    grants.set(scanId, (grants.get(scanId) ?? 0) + 1);
    if (grants.get(scanId)! > 3) throw new ApiError(409, 'UPLOAD_LIMIT', 'limit');
    return 'key';
  });
  call.mockImplementation(async (name) => (name === 'scan-identify' ? { status: 'awaiting_answers' } : { nonce: 'n' }) as never);
  resetScan();
  await settle();
});

async function takeThree() {
  add('front', 'f1');
  add('detail', 'd1');
  add('label', 'l1');
  await settle();
}

describe('retaking photos', () => {
  it('keeps one scan id for the first three photos', async () => {
    const id = getScanSession().scanId;
    await takeThree();
    expect(getScanSession().scanId).toBe(id);
    expect(sent(id)).toEqual(['f1', 'd1', 'l1']);
  });

  it('moves the kept photos to a new scan when a retake would be a fourth upload', async () => {
    await takeThree();
    const first = getScanSession().scanId;
    const failed = jest.fn();
    add('label', 'l2', failed);
    await settle();
    const { scanId, photos } = getScanSession();
    expect(scanId).not.toBe(first);
    expect(sent(scanId).sort()).toEqual(['d1', 'f1', 'l2']);
    expect(photos.label?.uri).toBe('l2');
    expect(failed).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledTimes(4); // kept photos are not checked again
    await identifyScan('en');
    expect(identifyCalls()).toEqual([scanId]);
  });

  it('survives many retakes in a row, also after Remove', async () => {
    await takeThree();
    const failed = jest.fn();
    for (let i = 2; i < 8; i++) {
      removePhoto('detail');
      add('detail', `d${i}`, failed);
      await settle();
    }
    expect(failed).not.toHaveBeenCalled();
    expect(sent(getScanSession().scanId).sort()).toEqual(['d7', 'f1', 'l1']);
  });

  it('uses a new scan for a photo changed after the item was identified', async () => {
    add('front', 'f1');
    await identifyScan('en');
    const first = getScanSession().scanId;
    add('label', 'l1');
    await identifyScan('en');
    const { scanId } = getScanSession();
    expect(scanId).not.toBe(first);
    expect(sent(scanId).sort()).toEqual(['f1', 'l1']);
    expect(identifyCalls()).toEqual([first, scanId]);
  });

  it('retries Get Price under a new scan only when the server had taken the old one', async () => {
    add('front', 'f1');
    const first = getScanSession().scanId;
    call.mockRejectedValueOnce(new ApiError(402, 'QUOTA_EXHAUSTED', 'q'));
    await expect(identifyScan('en')).rejects.toThrow();
    call.mockRejectedValueOnce(new ApiError(400, 'PHOTO_MISSING', 'p'));
    await expect(identifyScan('en')).rejects.toThrow();
    await identifyScan('en');
    const second = getScanSession().scanId;
    expect(second).not.toBe(first);
    expect(identifyCalls()).toEqual([first, first, second]);
  });

  it('reports a failed upload of a kept photo, and ignores uploads that were replaced', async () => {
    const frontFailed = jest.fn();
    add('front', 'f1', frontFailed);
    add('detail', 'd1');
    add('label', 'l1');
    await settle();
    upload.mockRejectedValueOnce(new Error('offline')); // the front photo's second upload
    add('label', 'l2');
    await settle();
    expect(frontFailed).toHaveBeenCalledTimes(1);

    const replaced = jest.fn();
    upload.mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(new Error('late')), 5)));
    resetScan();
    add('front', 'f2', replaced);
    await settle();
    add('front', 'f3');
    await new Promise((r) => setTimeout(r, 15));
    expect(replaced).not.toHaveBeenCalled();
  });
});

describe('waiting for the identification', () => {
  let answer: (v: unknown) => void;
  let fail: (e: unknown) => void;
  const start = async () => {
    add('front', 'f1');
    call.mockImplementationOnce(() => new Promise((res, rej) => ((answer = res), (fail = rej))) as never);
    const p = identifyScan('en');
    await jest.advanceTimersByTimeAsync(0);
    return p;
  };
  const begin = () => {
    const p = start();
    p.catch(() => undefined);
    return p;
  };
  beforeEach(() => {
    jest.useFakeTimers();
    mockRow.mockReset().mockResolvedValue({ data: { model_versions: null } });
  });
  afterEach(() => jest.useRealTimers());

  it('says a closer look is being taken once the server moved to the stronger model', async () => {
    const p = begin();
    await jest.advanceTimersByTimeAsync(5000);
    expect(getScanSession().waitHint).toBeNull();
    mockRow.mockResolvedValue({ data: { model_versions: { escalated: true } } });
    await jest.advanceTimersByTimeAsync(1000);
    expect(getScanSession().waitHint).toBe('closer_look');
    const checks = mockRow.mock.calls.length;
    await jest.advanceTimersByTimeAsync(20_000);
    expect(mockRow).toHaveBeenCalledTimes(checks); // nothing left to find out
    answer({ status: 'awaiting_answers' });
    await p;
    expect(getScanSession().waitHint).toBeNull();
  });

  it('only says it is slow when nothing else is known, also when the check itself fails', async () => {
    mockRow.mockRejectedValue(new Error('offline'));
    const p = begin();
    await jest.advanceTimersByTimeAsync(11_000);
    expect(getScanSession().waitHint).toBeNull();
    await jest.advanceTimersByTimeAsync(2000);
    expect(getScanSession().waitHint).toBe('slow');
    fail(new ApiError(502, 'STAGE_A_FAILED', 'x'));
    await expect(p).rejects.toThrow();
    expect(getScanSession().waitHint).toBeNull();
    const checks = mockRow.mock.calls.length;
    await jest.advanceTimersByTimeAsync(5000);
    expect(mockRow).toHaveBeenCalledTimes(checks);
  });
});

describe('a name corrected by photo search', () => {
  const item = { brand: 'Xiaolida', model: 'Tube Amplifier', variant: null, title: { en: 'Xiaolida Tube Amplifier', he: 'Xiaolida Tube Amplifier' }, idConfidence: 0.45, alternates: [], needsModelConfirmation: true };
  const row = (brand: string, model: string, comps_key: string | null) => ({ data: { stage_a_json: { brand, model, variant: null }, comps_key } });
  const identified = async (status = 'awaiting_answers') => {
    call.mockImplementation(async (name) => (name === 'scan-identify' ? { status, scanId: 'server-scan', item } : { nonce: 'n' }) as never);
    add('front', 'f1');
    await identifyScan('en');
    mockRow.mockClear();
  };
  const shown = () => [getScanSession().identify?.item.title.en, getScanSession().nameCorrected];
  beforeEach(() => {
    jest.useFakeTimers();
    mockRow.mockReset().mockResolvedValue(row('Xiaolida', 'Tube Amplifier', null));
  });
  afterEach(() => {
    resetScan();
    jest.useRealTimers();
  });

  it('replaces the name once the prices are in, and keeps the old one as a choice', async () => {
    await identified();
    await jest.advanceTimersByTimeAsync(3000);
    expect(shown()).toEqual(['Xiaolida Tube Amplifier', false]);
    mockRow.mockResolvedValue(row('Jolida', 'JD102B', 'audio|jolida|jd102b|'));
    await jest.advanceTimersByTimeAsync(1000);
    expect(shown()).toEqual(['Jolida JD102B', true]);
    expect(getScanSession().identify?.item).toMatchObject({ needsModelConfirmation: false, alternates: [{ label: 'Xiaolida Tube Amplifier' }] });
    const checks = mockRow.mock.calls.length;
    await jest.advanceTimersByTimeAsync(10_000);
    expect(mockRow).toHaveBeenCalledTimes(checks);
  });

  it('changes nothing when the name was right, and gives up after a while without prices', async () => {
    await identified();
    mockRow.mockResolvedValue(row('Xiaolida', 'Tube Amplifier', 'key'));
    await jest.advanceTimersByTimeAsync(5000);
    expect(mockRow).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual(['Xiaolida Tube Amplifier', false]);

    mockRow.mockRejectedValue(new Error('offline'));
    await identified();
    await jest.advanceTimersByTimeAsync(60_000);
    const checks = mockRow.mock.calls.length;
    expect(checks).toBeLessThanOrEqual(30);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(mockRow).toHaveBeenCalledTimes(checks);
  });

  it('stops for a new scan, for See Value and for a rejected item', async () => {
    const late = row('Jolida', 'JD102B', 'key');
    await identified();
    resetScan();
    mockRow.mockResolvedValue(late);
    await jest.advanceTimersByTimeAsync(5000);
    expect(shown()).toEqual([undefined, false]);

    mockRow.mockResolvedValue(row('Xiaolida', 'Tube Amplifier', null));
    await identified();
    await valuateScan(['a', 'b', 'c']);
    mockRow.mockResolvedValue(late);
    await jest.advanceTimersByTimeAsync(5000);
    expect(shown()).toEqual(['Xiaolida Tube Amplifier', false]);

    resetScan();
    await identified('rejected');
    await jest.advanceTimersByTimeAsync(5000);
    expect(mockRow).not.toHaveBeenCalled();
  });
});

describe('the used guest scan survives a restart', () => {
  const guest = { source: 'guest', tier: 'lite', charged: true };

  it('is remembered on the device, and forgotten when the account changes', async () => {
    call.mockImplementation(async (name) => (name === 'scan-valuate' ? { scanId: 's', quota: guest } : { nonce: 'n' }) as never);
    await valuateScan(['a', 'b', 'c']);
    expect(await AsyncStorage.getItem('tagit.guestScanUsed')).toBe('1');

    clearLastQuota();
    await restoreGuestUsed();
    expect(getScanSession().lastQuota).toBeNull();

    await AsyncStorage.setItem('tagit.guestScanUsed', '1'); // a fresh start of the app: nothing in memory, the mark on the device
    await restoreGuestUsed();
    expect(getScanSession().lastQuota).toEqual(guest);
    clearLastQuota();
  });

  it('a paid or monthly scan does not mark it', async () => {
    call.mockImplementation(async (name) => (name === 'scan-valuate' ? { scanId: 's', quota: { source: 'monthly_free', tier: 'lite', charged: true } } : { nonce: 'n' }) as never);
    await valuateScan(['a', 'b', 'c']);
    expect(await AsyncStorage.getItem('tagit.guestScanUsed')).toBeNull();
    clearLastQuota();
  });
});
