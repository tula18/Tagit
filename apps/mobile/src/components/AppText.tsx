import { Text, type TextProps } from 'react-native';

import { useLocale } from '@/lib/locale';

type Variant = keyof ReturnType<typeof import('@/lib/theme').typography>;

export function AppText({ variant = 'bodyMd', style, ...rest }: TextProps & { variant?: Variant }) {
  const { type, isRTL } = useLocale();
  return <Text {...rest} style={[type[variant], { writingDirection: isRTL ? 'rtl' : 'ltr' }, style]} />;
}
