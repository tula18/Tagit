/** Minimal stroke icons (1.75px, no fills, no glow). Directional ones are mirrored by callers via mirrorIfRTL. */
import Svg, { Circle, Path, Rect } from 'react-native-svg';

interface IconProps {
  size?: number;
  color: string;
}

export function StorefrontIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round">
      <Path d="M4 9.5 5.5 4h13L20 9.5" />
      <Path d="M4 9.5a2.67 2.67 0 0 0 5.33 0 2.67 2.67 0 0 0 5.34 0 2.67 2.67 0 0 0 5.33 0" />
      <Path d="M5 11.5V20h14v-8.5" />
      <Path d="M10 20v-5h4v5" />
    </Svg>
  );
}

export function ScanTagIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinejoin="round" strokeLinecap="round">
      <Path d="M3.5 8V5.5a2 2 0 0 1 2-2H8" />
      <Path d="M16 3.5h2.5a2 2 0 0 1 2 2V8" />
      <Path d="M20.5 16v2.5a2 2 0 0 1-2 2H16" />
      <Path d="M8 20.5H5.5a2 2 0 0 1-2-2V16" />
      <Circle cx={12} cy={12} r={3.25} />
    </Svg>
  );
}

export function LayersIcon({ size = 24, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round">
      <Path d="m12 3.5 8.5 4.25L12 12 3.5 7.75 12 3.5Z" />
      <Path d="m3.5 12 8.5 4.25L20.5 12" />
      <Path d="m3.5 16.25 8.5 4.25 8.5-4.25" />
    </Svg>
  );
}

export function GearIcon({ size = 22, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.75}>
      <Circle cx={12} cy={12} r={3} />
      <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </Svg>
  );
}

export function ChevronIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <Path d="m9 6 6 6-6 6" />
    </Svg>
  );
}

export function ShutterIcon({ size = 72, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 72 72" fill="none">
      <Circle cx={36} cy={36} r={34} stroke={color} strokeWidth={3} />
      <Rect x={9} y={9} width={54} height={54} rx={27} fill={color} />
    </Svg>
  );
}

/** Generic stroke icon from prototype path data (24×24, 1.75px stroke, no fills). */
function StrokeIcon({ size = 18, color, d }: IconProps & { d: string[] }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      {d.map((p) => (
        <Path key={p} d={p} />
      ))}
    </Svg>
  );
}

export const FlashIcon = (p: IconProps & { off?: boolean }) => <StrokeIcon {...p} d={['M13 2 3 14h9l-1 8 10-12h-9l1-8z', ...(p.off ? ['M2 2l20 20'] : [])]} />;
export const ImageIcon = (p: IconProps) => <StrokeIcon {...p} d={['M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z', 'M9 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', 'm21 15-5-5L5 21']} />;
export const RestartIcon = (p: IconProps) => <StrokeIcon {...p} d={['M3.5 12a8.5 8.5 0 1 0 2.7-6.2L3.5 8.5', 'M3.5 3.5v5h5']} />;
export const CheckIcon = (p: IconProps) => <StrokeIcon {...p} d={['M20 6 9 17l-5-5']} />;
export const CloseIcon = (p: IconProps) => <StrokeIcon {...p} d={['M18 6 6 18M6 6l12 12']} />;
export const BackIcon = (p: IconProps) => <StrokeIcon {...p} d={['m15 18-6-6 6-6']} />;
export const LockIcon = (p: IconProps) => <StrokeIcon {...p} d={['M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z', 'M8 11V7a4 4 0 0 1 8 0v4']} />;
export const TagIcon = (p: IconProps) => <StrokeIcon {...p} d={['M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z', 'M7.5 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z']} />;
export const BookmarkIcon = (p: IconProps) => <StrokeIcon {...p} d={['M6 3h12v18l-6-4-6 4z']} />;
export const CopyIcon = (p: IconProps) => <StrokeIcon {...p} d={['M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z', 'M5 15V5a2 2 0 0 1 2-2h10']} />;
export const ExternalIcon = (p: IconProps) => <StrokeIcon {...p} d={['M14 4h6v6M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5']} />;
export const BarcodeIcon = (p: IconProps) => <StrokeIcon {...p} d={['M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14']} />;
export const AlertIcon = (p: IconProps) => <StrokeIcon {...p} d={['M12 3 2 21h20L12 3z', 'M12 10v5M12 18h.01']} />;
/** Infinity (staging tester pass on the scan count): symmetric lemniscate, centred in its 24×24 box. */
export const InfinityIcon = (p: IconProps) => <StrokeIcon {...p} d={['M12 12c-1.9-2.4-3.4-3.8-5.6-3.8a3.8 3.8 0 0 0 0 7.6c2.2 0 3.7-1.4 5.6-3.8z', 'M12 12c1.9 2.4 3.4 3.8 5.6 3.8a3.8 3.8 0 0 0 0-7.6c-2.2 0-3.7 1.4-5.6 3.8z']} />;
export const SearchIcon = (p: IconProps) => <StrokeIcon {...p} d={['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'm20 20-4-4']} />;
export const PinIcon = (p: IconProps) => <StrokeIcon {...p} d={['M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z', 'M12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z']} />;
export const MoreIcon = (p: IconProps) => <StrokeIcon {...p} d={['M5 12h.01M12 12h.01M19 12h.01']} />;
export const FlagIcon = (p: IconProps) => <StrokeIcon {...p} d={['M5 21V4', 'M5 4h11l-2 4 2 4H5']} />;
export const BanIcon = (p: IconProps) => <StrokeIcon {...p} d={['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M5.6 5.6l12.8 12.8']} />;
export const ShieldIcon = (p: IconProps) => <StrokeIcon {...p} d={['M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3z']} />;
export const ChatIcon = (p: IconProps) => <StrokeIcon {...p} d={['M4 5h16v11H9l-5 4V5z']} />;
export const SendIcon = (p: IconProps) => <StrokeIcon {...p} d={['M4 12 20 4l-6 16-3-7-7-1z']} />;
export const ShareIcon = (p: IconProps) => <StrokeIcon {...p} d={['M12 3v13', 'm7 8 5-5 5 5', 'M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6']} />;
export const RefreshIcon = (p: IconProps) => <StrokeIcon {...p} d={['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7']} />;
export const ZapIcon = (p: IconProps) => <StrokeIcon {...p} d={['M13 2 3 14h9l-1 8 10-12h-9l1-8z']} />;
export const TrendIcon = (p: IconProps) => <StrokeIcon {...p} d={['m3 17 6-6 4 4 8-8', 'M15 7h6v6']} />;
export const WhatsAppIcon = (p: IconProps) => (
  <StrokeIcon {...p} d={['M4 20l1.3-4A8 8 0 1 1 8 18.7L4 20z', 'M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-2-1-1 .8a4 4 0 0 1-2.1-2.1l.8-1-1-2L9 9.5z']} />
);
