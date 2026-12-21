import UPNG from 'upng-js';

import { analyzePhoto, base64ToBytes, coverBox, encodeForUpload, frameCrop, pngBase64ToGray, uploadResize } from './pregate';

const mockSaveAsync = jest.fn();
const mockResize = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { PNG: 'png', WEBP: 'webp' },
  ImageManipulator: {
    manipulate: () => {
      const ctx = {
        resize: (s: unknown) => {
          mockResize(s);
          return ctx;
        },
        renderAsync: async () => ({ saveAsync: mockSaveAsync }),
      };
      return ctx;
    },
  },
}));

/** 64×64 RGBA PNG from a luminance function, base64-encoded like ImageManipulator returns it. */
function png(lum: (x: number, y: number) => number): string {
  const rgba = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const v = Math.max(0, Math.min(255, Math.round(lum(x, y))));
      rgba.set([v, v, v, 255], (y * 64 + x) * 4);
    }
  return Buffer.from(UPNG.encode([rgba.buffer], 64, 64, 0)).toString('base64');
}

const sharp = (x: number, y: number) => 128 + 90 * Math.sign(Math.sin(x * 1.3) * Math.cos(y * 0.9));

describe('pregate (native glue)', () => {
  beforeEach(() => {
    mockSaveAsync.mockReset();
    mockResize.mockReset();
  });

  it('decodes base64 PNG to grayscale', () => {
    expect(Array.from(base64ToBytes('AAEC'))).toEqual([0, 1, 2]);
    const { gray, width, height } = pngBase64ToGray(png(() => 200));
    expect([width, height, gray.length, gray[0]]).toEqual([64, 64, 4096, 200]);
  });

  it('analyzePhoto: OK for a sharp photo, TOO_DARK / BLURRY otherwise; dHash as a decimal string', async () => {
    mockSaveAsync.mockResolvedValueOnce({ base64: png(sharp) });
    const ok = await analyzePhoto('file:///a.jpg');
    expect(ok.verdict).toBe('OK');
    expect(ok.dhash).toMatch(/^-?\d+$/);
    expect(mockResize).toHaveBeenCalledWith({ width: 64, height: 64 });

    mockSaveAsync.mockResolvedValueOnce({ base64: png(() => 10) });
    expect((await analyzePhoto('file:///b.jpg')).verdict).toBe('TOO_DARK');
    mockSaveAsync.mockResolvedValueOnce({ base64: png(() => 140) });
    expect((await analyzePhoto('file:///c.jpg')).verdict).toBe('BLURRY');
  });

  it('upload resize: longest edge 1600, never upscales', () => {
    expect(uploadResize(4032, 3024)).toEqual({ width: 1600 });
    expect(uploadResize(3024, 4032)).toEqual({ height: 1600 });
    expect(uploadResize(1600, 1200)).toBeNull();
  });

  it('encodeForUpload writes WebP q=0.8 by default (resizing only when larger)', async () => {
    mockSaveAsync.mockResolvedValue({ uri: 'file:///out.webp', width: 1600, height: 1200 });
    expect(await encodeForUpload('file:///big.jpg', 4032, 3024)).toEqual({ uri: 'file:///out.webp', width: 1600, height: 1200 });
    expect(mockSaveAsync).toHaveBeenCalledWith({ format: 'webp', compress: 0.8 });
    expect(mockResize).toHaveBeenCalledWith({ width: 1600 });
    await encodeForUpload('file:///big.jpg', 4032, 3024, 0.5);
    expect(mockSaveAsync).toHaveBeenLastCalledWith({ format: 'webp', compress: 0.5 });
    mockResize.mockReset();
    await encodeForUpload('file:///small.jpg', 800, 600);
    expect(mockResize).not.toHaveBeenCalled();
  });

  it('frameCrop: maps the on-screen corner frame onto the photo', () => {
    // 390pt-wide screen, preview box 390×520 starting at y=47 (status bar); photo 3000×4000 → scale 7.692.
    const box = { x: 0, y: 47, width: 390, height: 520 };
    const frame = { x: 32, y: 180, width: 326, height: 360 };
    expect(frameCrop({ width: 3000, height: 4000 }, box, frame)).toEqual({ originX: 246, originY: 1023, width: 2508, height: 2769 });
    // Frame spilling past the preview is clamped to the photo edges.
    expect(frameCrop({ width: 3000, height: 4000 }, box, { x: -10, y: 100, width: 500, height: 700 })).toEqual({
      originX: 0,
      originY: 408,
      width: 3000,
      height: 3592,
    });
  });

  it('frameCrop: nothing to crop → null', () => {
    const box = { x: 0, y: 0, width: 390, height: 520 };
    expect(frameCrop({ width: 3000, height: 4000 }, box, box)).toBeNull();
    expect(frameCrop({ width: 0, height: 0 }, box, box)).toBeNull();
  });

  it('coverBox: a 3:4 photo filling a wider view overflows top and bottom, centred', () => {
    const view = { x: 0, y: 0, width: 400, height: 400 };
    expect(coverBox({ width: 960, height: 1280 }, view)).toEqual({ x: 0, y: -66.66666666666669, width: 400, height: 533.3333333333334 });
    // Frame = the whole visible square → the centre square of the photo.
    expect(frameCrop({ width: 960, height: 1280 }, coverBox({ width: 960, height: 1280 }, view), view)).toEqual({
      originX: 0,
      originY: 160,
      width: 960,
      height: 960,
    });
  });
});
