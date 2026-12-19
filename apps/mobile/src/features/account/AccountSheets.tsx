/** Settings sheets: Delete Account (type DELETE), Safe Deal guide, Blocked users. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { ShieldIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { sellerCard } from '@/features/market/api';
import { callFunction } from '@/lib/api';
import { ensureSession } from '@/lib/auth';
import { useLocale } from '@/lib/locale';
import { getSupabase } from '@/lib/supabase';
import { colors, metrics, radii, spacing } from '@/lib/theme';
import { getProviders } from '@/providers';

type Props = { visible: boolean; onClose: () => void };

export function DeleteAccountSheet({ visible, onClose, onDeleted }: Props & { onDeleted: () => void }) {
  const { t } = useTranslation();
  const { isRTL } = useLocale();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const word = t('deleteAccount.confirmWord');
  const ok = text.trim().toUpperCase() === 'DELETE' || text.trim() === word;

  async function remove() {
    setBusy(true);
    try {
      const r = await callFunction<{ deleted: boolean; subscription_notice: string | null }>('account-delete', { confirm: 'DELETE' });
      getProviders().telemetry.track('account_deleted', {});
      // The auth user is gone server-side: drop the local session and start over as a fresh guest.
      await getSupabase().auth.signOut({ scope: 'local' });
      await ensureSession().catch(() => undefined);
      setText('');
      onClose();
      Alert.alert(t('deleteAccount.deleted'), r.subscription_notice ? t('deleteAccount.subscriptionNotice') : undefined);
      onDeleted();
    } catch (e) {
      getProviders().telemetry.captureException(e, { where: 'account-delete' });
      Alert.alert(t('deleteAccount.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} testID="delete-account">
      <AppText variant="titleLg">{t('deleteAccount.title')}</AppText>
      <AppText variant="bodyMd" style={styles.muted}>
        {t('deleteAccount.body')}
      </AppText>
      <AppText variant="bodySm" style={styles.muted}>
        {t('deleteAccount.subscriptionNotice')}
      </AppText>
      <AppText variant="labelCaps">{t('deleteAccount.typeToConfirm')}</AppText>
      <TextInput
        testID="delete-confirm-input"
        value={text}
        onChangeText={setText}
        autoCapitalize="characters"
        autoCorrect={false}
        placeholder="DELETE"
        placeholderTextColor={colors.text.muted}
        style={[styles.input, { textAlign: isRTL ? 'right' : 'left' }]}
      />
      <Pressable
        testID="delete-confirm"
        accessibilityRole="button"
        disabled={!ok || busy}
        onPress={() => void remove()}
        style={[styles.danger, (!ok || busy) && { opacity: 0.4 }]}
      >
        <AppText variant="titleItem" style={{ color: colors.text.primary }}>
          {busy ? '…' : t('deleteAccount.button')}
        </AppText>
      </Pressable>
    </Sheet>
  );
}

const TIPS = ['faceToFace', 'screenshot', 'links', 'overpay', 'serial', 'personalInfo'] as const;

export function SafeDealSheet({ visible, onClose }: Props) {
  const { t } = useTranslation();
  return (
    <Sheet visible={visible} onClose={onClose} testID="safe-deal">
      <View style={styles.titleRow}>
        <ShieldIcon size={22} color={colors.accent.emerald} />
        <AppText variant="titleLg">{t('safeDeal.title')}</AppText>
      </View>
      {TIPS.map((k, i) => (
        <View key={k} style={[styles.tip, i > 0 && styles.divider]}>
          <AppText variant="bodyMd">{t(`safeDeal.tips.${k}`)}</AppText>
        </View>
      ))}
      <Button variant="secondary" label={t('common.close')} onPress={onClose} />
    </Sheet>
  );
}

export function BlockedUsersSheet({ visible, onClose }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const blocked = useQuery({
    queryKey: ['blocked-users'],
    enabled: visible,
    queryFn: async () => {
      const { data, error } = await getSupabase().from('blocks').select('blocked_id, created_at').order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return Promise.all(
        (data ?? []).map(async (r: { blocked_id: string }) => ({ id: r.blocked_id, name: (await sellerCard(r.blocked_id).catch(() => null))?.displayName ?? null })),
      );
    },
  });

  async function unblock(id: string) {
    const { error } = await getSupabase().from('blocks').delete().eq('blocked_id', id);
    if (error) Alert.alert(t('errors.generic'));
    await qc.invalidateQueries({ queryKey: ['blocked-users'] });
  }

  return (
    <Sheet visible={visible} onClose={onClose} testID="blocked-users">
      <AppText variant="titleLg">{t('settings.blockedUsers')}</AppText>
      {blocked.data?.length === 0 ? (
        <AppText variant="bodyMd" style={styles.muted}>
          {t('settings.blockedEmpty')}
        </AppText>
      ) : null}
      {blocked.data?.map((u, i) => (
        <View key={u.id} style={[styles.blockRow, i > 0 && styles.divider]}>
          <AppText variant="bodyMd">{u.name ?? '—'}</AppText>
          <Pressable accessibilityRole="button" onPress={() => void unblock(u.id)} hitSlop={8}>
            <AppText variant="bodyMd" style={{ color: colors.accent.emerald }}>
              {t('settings.unblock')}
            </AppText>
          </Pressable>
        </View>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.text.secondary },
  input: {
    height: metrics.secondaryCta,
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface2,
    color: colors.text.primary,
    paddingHorizontal: spacing[4],
    fontSize: 16,
  },
  danger: { height: metrics.primaryCta, borderRadius: radii.control, backgroundColor: colors.semantic.coral, alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  tip: { paddingVertical: spacing[2] },
  divider: { borderTopWidth: metrics.hairline, borderTopColor: colors.border.divider },
  blockRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing[3] },
});
