import UPNG from 'upng-js';

import { analyzePhoto, base64ToBytes, encodeForUpload, pngBase64ToGray, uploadResize } from './pregate';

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

  it('upload resize: longest edge 1024, never upscales', () => {
    expect(uploadResize(4032, 3024)).toEqual({ width: 1024 });
    expect(uploadResize(3024, 4032)).toEqual({ height: 1024 });
    expect(uploadResize(1024, 800)).toBeNull();
  });

  it('encodeForUpload writes WebP q=0.7 (resizing only when larger)', async () => {
    mockSaveAsync.mockResolvedValue({ uri: 'file:///out.webp', width: 1024, height: 768 });
    expect(await encodeForUpload('file:///big.jpg', 4032, 3024)).toEqual({ uri: 'file:///out.webp', width: 1024, height: 768 });
    expect(mockSaveAsync).toHaveBeenCalledWith({ format: 'webp', compress: 0.7 });
    expect(mockResize).toHaveBeenCalledWith({ width: 1024 });
    mockResize.mockReset();
    await encodeForUpload('file:///small.jpg', 800, 600);
    expect(mockResize).not.toHaveBeenCalled();
  });
});
