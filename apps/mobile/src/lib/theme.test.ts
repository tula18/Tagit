/**
 * Pins the LOCKED v4 tokens to spec §4.2 and reference/tagit-design-system.md so any drift fails CI.
 * Also proves the design doc's colour tables are fully represented in theme.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { colors, extraColors, extraRadii, fonts, layout, metrics, moneyTracking, radii, spacing, typography } from './theme';

const DESIGN_DOC = join(__dirname, '../../../../reference/tagit-design-system.md');

describe('theme tokens (spec §4.2, locked)', () => {
  it('matches the §4.2 colour block exactly', () => {
    expect(colors).toEqual({
      bg: {
        canvas: '#090A0C',
        surface1: '#111317',
        surface2: '#181B21',
        frame: '#14171D',
        shareCard: '#0C0E12',
        cameraScrim: 'rgba(9, 10, 12, 0.72)',
        tabBar: 'rgba(18, 20, 24, 0.92)',
      },
      border: {
        hairline: 'rgba(255, 255, 255, 0.07)',
        hairlineStrong: 'rgba(255, 255, 255, 0.11)',
        divider: 'rgba(255, 255, 255, 0.06)',
        shareCard: 'rgba(255, 255, 255, 0.12)',
        tabTop: '#1F232C',
        emeraldSelected: '#00E599',
      },
      text: { primary: '#F7F8FA', secondary: '#9AA1AC', muted: '#8B929E', onEmerald: '#07090B' },
      accent: { emerald: '#00E599', emeraldPressed: '#00C482', emeraldSoft: 'rgba(0, 229, 153, 0.08)', chatMineBg: '#0E3A2C' },
      semantic: {
        amber: '#F59E0B',
        amberSoft: 'rgba(245, 158, 11, 0.08)',
        amberBorder: 'rgba(245, 158, 11, 0.35)',
        coral: '#EF4444',
        coralSoft: 'rgba(239, 68, 68, 0.14)',
        sky: '#38BDF8',
        skySoft: 'rgba(56, 189, 248, 0.12)',
      },
    });
  });

  it('matches §4.2 fonts, radii and spacing', () => {
    expect(fonts.en).toEqual({ medium: 'PlusJakartaSans_500Medium', semiBold: 'PlusJakartaSans_600SemiBold', bold: 'PlusJakartaSans_700Bold' });
    expect(fonts.he).toEqual({ regular: 'Heebo_400Regular', medium: 'Heebo_500Medium', bold: 'Heebo_700Bold' });
    expect(radii).toEqual({ card: 14, feedCard: 12, control: 10, microTag: 5, sheetTop: 20 });
    expect(spacing).toEqual([0, 4, 8, 12, 16, 20, 24, 32, 40]);
  });

  it('matches design-doc additive tokens', () => {
    expect(extraColors.compCard).toBe('#1A1D24');
    expect(extraColors.amberTint).toBe('rgba(245, 158, 11, 0.14)');
    expect(extraRadii).toMatchObject({ filterChip: 8, stepChip: 6, frame: 10, storyCard: 18 });
    expect(layout).toMatchObject({ screenPadding: 16, sheetPadding: 20, feedGap: 10 });
    expect(metrics).toMatchObject({ primaryCta: 54, secondaryCta: 50, tabBarHeight: 64, scanFab: 56, compCardWidth: 156, compThumbHeight: 88 });
  });

  it('every hex/rgba in the design doc colour tables exists in theme.ts', () => {
    const doc = readFileSync(DESIGN_DOC, 'utf8');
    const tables = doc.slice(doc.indexOf('## 2. Color'), doc.indexOf('## 3. Typography'));
    const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
    const docValues = [...tables.matchAll(/`(#[0-9A-Fa-f]{6}|rgba\([^)]+\))`/g)].map((m) => norm(m[1]!));
    const themeValues = new Set(
      JSON.stringify({ colors, extraColors })
        .match(/#[0-9A-Fa-f]{6}|rgba\([^)]+\)/g)!
        .map(norm),
    );
    expect(docValues.length).toBeGreaterThan(15);
    expect(docValues.filter((v) => !themeValues.has(v))).toEqual([]);
  });
});

describe('typography', () => {
  it('uses spec tracking in EN and zero tracking / no uppercase in HE', () => {
    const en = typography(false);
    const he = typography(true);
    expect(en.labelCaps).toMatchObject({ fontSize: 10.5, letterSpacing: 1.0, textTransform: 'uppercase', color: colors.text.muted });
    expect(en.tagMicro).toMatchObject({ fontSize: 9.5, letterSpacing: 0.9 });
    expect(en.labelCapsShare.letterSpacing).toBe(1.4);
    for (const k of ['labelCaps', 'tagMicro', 'labelCapsShare'] as const) {
      expect(he[k]).toMatchObject({ letterSpacing: 0, textTransform: 'none' });
    }
    expect(en.displayPrice).toMatchObject({ fontSize: 46, lineHeight: 50, fontVariant: ['tabular-nums'], color: colors.text.primary });
    expect(en.displayPrice.letterSpacing).toBeCloseTo(-1.84);
    expect(en.displayVault.fontSize).toBe(44);
    expect(he.titleLg.fontFamily).toBe(fonts.he.medium);
    expect(en.titleLg.fontFamily).toBe(fonts.en.semiBold);
  });

  it('never uses weight 800 families', () => {
    const all = JSON.stringify([typography(false), typography(true)]);
    expect(all).not.toMatch(/800|ExtraBold/);
  });

  it('moneyTracking applies -0.03em / -0.04em hero', () => {
    expect(moneyTracking(20)).toBeCloseTo(-0.6);
    expect(moneyTracking(46, true)).toBeCloseTo(-1.84);
  });
});
