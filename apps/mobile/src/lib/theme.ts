/**
 * v4 Whoop/Revolut editorial design tokens (spec §4.2) — LOCKED. Do not edit values.
 * Depth comes only from matte surface stepping + 1px hairlines. Zero glow anywhere.
 *
 * `colors`, `fonts`, `radii`, `spacing` are the spec §4.2 block verbatim (pinned by theme.test.ts).
 * Everything marked "design-system" is an ADDITIVE token taken from reference/tagit-design-system.md
 * (+ the v4 block of reference/tagit-ui-prototype.html) for values §4.2 doesn't name.
 */
import type { TextStyle } from 'react-native';

export const colors = {
  bg: {
    canvas: '#090A0C',
    surface1: '#111317',
    surface2: '#181B21',
    frame: '#14171D', // Studio thumbnail frames (10px radius, 1px hairline)
    shareCard: '#0C0E12', // 9:16 Share Story Card matte surface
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
  text: {
    primary: '#F7F8FA',
    secondary: '#9AA1AC',
    muted: '#8B929E',
    onEmerald: '#07090B',
  },
  accent: {
    emerald: '#00E599',
    emeraldPressed: '#00C482',
    emeraldSoft: 'rgba(0, 229, 153, 0.08)',
    chatMineBg: '#0E3A2C',
  },
  semantic: {
    amber: '#F59E0B',
    amberSoft: 'rgba(245, 158, 11, 0.08)',
    amberBorder: 'rgba(245, 158, 11, 0.35)',
    coral: '#EF4444',
    coralSoft: 'rgba(239, 68, 68, 0.14)',
    sky: '#38BDF8',
    skySoft: 'rgba(56, 189, 248, 0.12)',
  },
} as const;

export const fonts = {
  en: { medium: 'PlusJakartaSans_500Medium', semiBold: 'PlusJakartaSans_600SemiBold', bold: 'PlusJakartaSans_700Bold' },
  he: { regular: 'Heebo_400Regular', medium: 'Heebo_500Medium', bold: 'Heebo_700Bold' },
  // Weight 800 is retired across all UI text.
} as const;

export const radii = {
  card: 14,
  feedCard: 12,
  control: 10, // Buttons, inputs, option tiles, studio frames
  microTag: 5, // Status micro-tags (5–6px)
  sheetTop: 20,
} as const;

export const spacing = [0, 4, 8, 12, 16, 20, 24, 32, 40] as const; // Strict 8px rhythm

/** design-system: surface/tint tokens §4.2 doesn't name (design doc §2, §5; prototype v4). */
export const extraColors = {
  compCard: '#1A1D24', // Comp Proof Card surface (§4.5 Section C, design doc §5.5)
  amberTint: 'rgba(245, 158, 11, 0.14)', // Amber pill tint ("Confirm exact model", market estimate)
  toast: '#1C2027', // Toast surface (prototype v4) — black drop shadow only
  sheetGrab: 'rgba(255, 255, 255, 0.16)', // 36×4 sheet grabber
  greatDealBorder: 'rgba(0, 229, 153, 0.45)', // GREAT DEAL micro-tag hairline
  fairBorder: 'rgba(255, 255, 255, 0.16)', // FAIR PRICE micro-tag hairline
  tagFill: 'rgba(9, 10, 12, 0.78)', // Dark translucent micro-tag fill over imagery
  tierPriceIdle: '#DDE1E6', // Inactive tier column price
  dotSeparator: '#4B515C', // "·" separators in hero sub-lines
} as const;

/** design-system: radii beyond §4.2 (design doc §4). 999px pills are retired except true circles. */
export const extraRadii = {
  filterChip: 8,
  stepChip: 6, // Category/step chips, coach & accuracy pills, micro proof tags (6px)
  frame: 10, // Item studio frames
  storyCard: 18,
} as const;

/** design-system: layout constants (design doc §4). */
export const layout = {
  screenPadding: 16,
  sheetPadding: 20,
  cardPadding: 16,
  sectionGap: 16,
  feedGap: 10,
} as const;

/** Fixed component metrics from the screen blueprint (§4.4–4.5). */
export const metrics = {
  hairline: 1,
  tabBarHeight: 64,
  scanFab: 56,
  primaryCta: 54,
  secondaryCta: 50,
  optionRowMin: 48,
  signalDot: 5,
  reticleCorner: 24,
  compCardWidth: 156,
  compThumbHeight: 88,
  filterChipHeight: 32,
  microTagHeight: 20,
  tierUnderline: 2,
  grabber: { width: 36, height: 4 },
  storyCard: { width: 270, height: 480 },
} as const;

/** Tracking for prices, counts and totals (§4.2 / design doc §3): -0.03em; hero prices -0.04em. */
export const moneyTracking = (fontSize: number, hero = false): number => (hero ? -0.04 : -0.03) * fontSize;

/** Durations (ms) from the blueprint. */
export const motion = {
  captureAdvance: 380,
  priceCountUp: 320,
  shutterFlash: 80,
} as const;

type Weight = 'regular' | 'medium' | 'semiBold' | 'bold';

/** Picks the family for a weight per script. Heebo has no 600 → maps to medium for HE. */
export function fontFamily(weight: Weight, isHebrew: boolean): string {
  if (isHebrew) {
    if (weight === 'bold') return fonts.he.bold;
    if (weight === 'regular') return fonts.he.regular;
    return fonts.he.medium;
  }
  if (weight === 'bold') return fonts.en.bold;
  if (weight === 'semiBold') return fonts.en.semiBold;
  return fonts.en.medium;
}

/**
 * Typography scale (§4.2). `isRTL` controls tracked caps: letterSpacing is ALWAYS 0 in Hebrew RTL.
 * Font sizes use the upper/fixed value of each spec range.
 */
export function typography(isRTL: boolean) {
  const he = isRTL;
  const style = (s: TextStyle & { weight: Weight }): TextStyle => {
    const { weight, ...rest } = s;
    return { ...rest, fontFamily: fontFamily(weight, he), color: rest.color ?? colors.text.primary };
  };
  return {
    displayPrice: style({
      weight: 'bold',
      fontSize: 46,
      lineHeight: 50,
      letterSpacing: -0.04 * 46,
      fontVariant: ['tabular-nums'],
    }),
    /** design-system: My Stuff portfolio total (design doc Screen 5: 44px). */
    displayVault: style({
      weight: 'bold',
      fontSize: 44,
      lineHeight: 48,
      letterSpacing: -0.04 * 44,
      fontVariant: ['tabular-nums'],
    }),
    tierPrice: style({ weight: 'bold', fontSize: 16, lineHeight: 22, letterSpacing: -0.02 * 16, fontVariant: ['tabular-nums'] }),
    titleLg: style({ weight: 'semiBold', fontSize: 24, lineHeight: 30, letterSpacing: -0.6 }),
    titleItem: style({ weight: 'semiBold', fontSize: 17, lineHeight: 22, letterSpacing: -0.2 }),
    titleMd: style({ weight: 'semiBold', fontSize: 17, lineHeight: 24, letterSpacing: -0.3 }),
    bodyMd: style({ weight: 'medium', fontSize: 15, lineHeight: 22 }),
    bodySm: style({ weight: 'medium', fontSize: 13, lineHeight: 18 }),
    labelCaps: style({
      weight: 'semiBold',
      fontSize: 10.5,
      lineHeight: 14,
      color: colors.text.muted,
      letterSpacing: he ? 0 : 1.0,
      textTransform: he ? 'none' : 'uppercase',
    }),
    tagMicro: style({
      weight: 'bold',
      fontSize: 9.5,
      lineHeight: 12,
      letterSpacing: he ? 0 : 0.9,
      textTransform: he ? 'none' : 'uppercase',
    }),
    /** Share Card tracked caps: up to 1.4 in EN, always 0 in HE (§4.2). */
    labelCapsShare: style({
      weight: 'semiBold',
      fontSize: 10,
      lineHeight: 14,
      color: colors.text.muted,
      letterSpacing: he ? 0 : 1.4,
      textTransform: he ? 'none' : 'uppercase',
    }),
    /** design-system: tab labels (prototype v4: 10.5px / 600). */
    tabLabel: style({ weight: 'semiBold', fontSize: 10.5, lineHeight: 14, letterSpacing: he ? 0 : 0.2 }),
  } satisfies Record<string, TextStyle>;
}

/** Currency glyph at 65% of the price size, top-aligned (§4.2 display.price). */
export const CURRENCY_GLYPH_SCALE = 0.65;
