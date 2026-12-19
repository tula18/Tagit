import { buildProvenance, parseExifDate } from './provenance';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const base = {
  source: 'camera' as const,
  exif: null,
  captureToken: 'cap-1',
  capturedAtMs: null,
  nowMs: NOW,
  tzOffsetMin: 0,
  image: { width: 3024, height: 4032 },
  screen: { width: 393, height: 852, scale: 3 },
};

describe('EXIF provenance sidecar', () => {
  it('parses EXIF dates (and rejects junk)', () => {
    expect(parseExifDate('2026:12:18 11:59:00')).toBe('2026-12-18T11:59:00');
    expect(parseExifDate('nope')).toBeNull();
    expect(parseExifDate(42)).toBeNull();
    expect(parseExifDate('  ')).toBeNull();
  });

  it('live camera capture: token kept, age from shutter time', () => {
    const p = buildProvenance({ ...base, capturedAtMs: NOW - 4_400, exif: { Make: 'Apple', Model: 'iPhone 16', FocalLength: 6.86 } });
    expect(p).toEqual({
      source: 'camera',
      capture_token: 'cap-1',
      date_time_original: null,
      has_make_model_focal: true,
      seconds_since_capture: 4,
      matches_screen_resolution: false,
    });
  });

  it('gallery photo: nested iOS EXIF, zone offset applied, token dropped', () => {
    const p = buildProvenance({
      ...base,
      source: 'gallery',
      tzOffsetMin: -120, // UTC+2 (Israel winter)
      exif: { '{Exif}': { DateTimeOriginal: '2026:12:18 13:50:00', FocalLength: '4.2' }, '{TIFF}': { Make: 'Samsung', Model: 'S24' } },
    });
    expect(p.capture_token).toBeNull();
    expect(p.date_time_original).toBe('2026-12-18T13:50:00');
    expect(p.seconds_since_capture).toBe(600);
    expect(p.has_make_model_focal).toBe(true);
  });

  it('flags screenshots (screen-sized, either orientation) and missing camera tags', () => {
    const portrait = buildProvenance({ ...base, source: 'gallery', image: { width: 1179, height: 2556 }, exif: { Make: 'Apple' } });
    const landscape = buildProvenance({ ...base, source: 'gallery', image: { width: 2556, height: 1179 }, exif: { DateTime: 'bad' } });
    expect(portrait.matches_screen_resolution).toBe(true);
    expect(landscape.matches_screen_resolution).toBe(true);
    expect(portrait.has_make_model_focal).toBe(false);
    expect(landscape.seconds_since_capture).toBeNull();
  });

  it('never reports negative ages (clock skew), falls back to DateTimeDigitized', () => {
    const p = buildProvenance({ ...base, source: 'gallery', exif: { DateTimeDigitized: '2026:12:18 12:05:00' } });
    expect(p.seconds_since_capture).toBe(0);
  });
});

describe('EXIF edge cases', () => {
  it('ignores non-numeric focal lengths, arrays, and duplicate nested tags (first wins, top level overrides)', () => {
    const p = buildProvenance({
      ...base,
      exif: {
        Make: 'Apple',
        '{TIFF}': { Model: 'iPhone', Make: 'Nested' },
        '{GPS}': { Model: 'ignored-dup' },
        Lens: [1, 2],
        FocalLength: 'abc',
      },
    });
    expect(p.has_make_model_focal).toBe(false);
    expect(buildProvenance({ ...base, exif: { Make: 'A', Model: 'B', FocalLength: Number.NaN } }).has_make_model_focal).toBe(false);
    expect(buildProvenance({ ...base, exif: { Make: 'A', Model: 'B', FocalLength: ' ' } }).has_make_model_focal).toBe(false);
  });
});
