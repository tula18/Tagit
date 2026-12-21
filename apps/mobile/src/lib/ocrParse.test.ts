import { detectedModelId, extractModelTokens, isValidGtin, pickGtin, summarizeOcr, toGtin14 } from './ocrParse';

describe('barcodes', () => {
  it('validates GS1 check digits', () => {
    expect(isValidGtin('4006381333931')).toBe(true); // EAN-13
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('036000291452')).toBe(true); // UPC-A
    expect(isValidGtin('96385074')).toBe(true); // EAN-8
    expect(isValidGtin('12345')).toBe(false);
    expect(isValidGtin('ABCDEFGHIJKLM')).toBe(false);
  });
  it('normalises to GTIN-14', () => {
    expect(toGtin14('036000291452')).toBe('00036000291452');
    expect(toGtin14('036000291453')).toBeNull();
  });
  it('picks the first valid product barcode, ignoring QR / UPC-E / bad check digits', () => {
    expect(
      pickGtin([
        { type: 'qr', data: 'https://x' },
        { type: 'upc_e', data: '01234565' },
        { type: 'EAN13', data: '4006381333932' },
        { type: 'ean13', data: ' 4006381333931 ' },
      ]),
    ).toBe('04006381333931');
    expect(pickGtin([])).toBeNull();
  });
});

describe('label OCR', () => {
  it('extracts model-like tokens only', () => {
    expect(extractModelTokens(['Model: CFI-2016 (PlayStation 5)', 'WH-1000XM5, A2968', 'SERIAL 1234567', 'Made in China', 'cfi-2016'])).toEqual([
      'CFI-2016',
      'WH-1000XM5',
      'A2968',
    ]);
    expect(extractModelTokens(['X1', 'AB12345678901234567890Z'])).toEqual([]);
  });
  it('routes Hebrew to Stage A and keeps Latin lines for hint matching', () => {
    const s = summarizeOcr(['  דגם: מקרר ', 'Model SM-S918B', '', '256GB']);
    expect(s.hebrewDetected).toBe(true);
    expect(s.latinLines).toEqual(['Model SM-S918B', '256GB']);
    expect(s.modelTokens).toEqual(['SM-S918B', '256GB']);
    expect(s.labelText).toBe('Model SM-S918B\n256GB');
  });
  it('reports no label text when nothing Latin was read', () => {
    expect(summarizeOcr(['שלום'])).toEqual({ latinLines: [], modelTokens: [], hebrewDetected: true, labelText: null });
  });
});

describe('split model numbers', () => {
  it('joins the pieces OCR split after "Model"', () => {
    expect(detectedModelId({ ...summarizeOcr(['R', 'SJOLIDA', 'Stereo Tube Amplifier\nModel JD 1 02B']), gtin: null })).toBe('JD102B');
  });
  it('leaves whole tokens and ordinary words alone', () => {
    expect(extractModelTokens(['Model A2968 EMC 3500'])).toEqual(['A2968']);
    expect(extractModelTokens(['Model No: WH-1000XM5'])).toEqual(['WH-1000XM5']);
    expect(extractModelTokens(['New model of the year'])).toEqual([]);
  });
});

describe('detectedModelId', () => {
  it('shows a model number, skipping capacities and ratings', () => {
    expect(detectedModelId({ modelTokens: ['230V', '256GB', 'JD102B'], gtin: null })).toBe('JD102B');
  });
  it('falls back to the barcode, and shows nothing when nothing was read', () => {
    expect(detectedModelId({ modelTokens: ['50HZ'], gtin: '00711719541028' })).toBe('711719541028');
    expect(detectedModelId({ modelTokens: [], gtin: null })).toBeNull();
    expect(detectedModelId(null)).toBeNull();
  });
});
