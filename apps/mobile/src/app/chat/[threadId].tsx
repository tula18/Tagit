/**
 * Minimal text-only chat (spec §10): Realtime inserts on market_messages, RLS limits it to the two
 * participants (blocked pairs can't post). No media/attachments. Live HE/EN scam chips (Bit/PayBox
 * screenshot, courier/payment links, overpayment), links from accounts < 7 days old are masked.
 */
import { findUrls, LINK_MASK_ACCOUNT_AGE_DAYS, maskUrls } from '@tagit/shared/market';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, KeyboardAvoidingView, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { withMarketGate } from '@/features/market/MarketGate';
import { AppText } from '@/components/AppText';
import { AlertIcon, BackIcon, LockIcon, SendIcon } from '@/components/icons';
import { type ChatMessage, currentUserId, fetchListing, fetchMessages, sellerCard, sendMessage, subscribeMessages, threadInfo } from '@/features/market/api';
import { Avatar, Chip, InlineStatus } from '@/features/market/components';
import { conversationScamPatterns } from '@/features/market/marketLogic';
import { useNow } from '@/features/market/useNow';
import { useLocale } from '@/lib/locale';
import { formatMoney, inputAlign, mirrorIfRTL } from '@/lib/rtl';
import { colors, layout, metrics, radii, spacing } from '@/lib/theme';

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function ChatScreen() {
  const { threadId } = useLocalSearchParams<{ threadId: string }>();
  const { t } = useTranslation();
  const { isRTL } = useLocale();
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<ChatMessage>>(null);
  const [me, setMe] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const now = useNow();

  const thread = useQuery({
    queryKey: ['thread', threadId],
    queryFn: () => threadInfo(threadId),
  });
  const other = thread.data && me ? (thread.data.buyer_id === me ? thread.data.seller_id : thread.data.buyer_id) : null;
  const card = useQuery({
    queryKey: ['seller', other],
    queryFn: () => sellerCard(other!),
    enabled: !!other,
  });
  const listing = useQuery({
    queryKey: ['listing', thread.data?.listing_id],
    queryFn: () => fetchListing(thread.data!.listing_id, null),
    enabled: !!thread.data,
  });

  useEffect(() => {
    void currentUserId().then(setMe);
    let alive = true;
    void fetchMessages(threadId).then((m) => alive && setMessages(m));
    const unsub = subscribeMessages(threadId, (m) => setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m])));
    return () => {
      alive = false;
      unsub();
    };
  }, [threadId]);

  useEffect(() => {
    if (messages.length) setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
  }, [messages.length]);

  const patterns = useMemo(() => conversationScamPatterns(messages.map((m) => m.body)), [messages]);
  // Counterpart account younger than 7 days → their links are masked (fake courier / pay links).
  const maskOther = !!card.data?.memberSince && now - Date.parse(card.data.memberSince) < LINK_MASK_ACCOUNT_AGE_DAYS * 86_400_000;

  const send = async (text: string) => {
    const body = text.trim();
    if (!body) return;
    setError(null);
    setDraft('');
    try {
      const m = await sendMessage(threadId, body.slice(0, 800));
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
    } catch (e) {
      setDraft(body);
      setError(e instanceof Error && e.message === 'blocked' ? t('chat.blocked') : t('chat.sendFailed'));
    }
  };

  const l = listing.data;
  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <View style={[styles.head, { paddingTop: insets.top + spacing[2] }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="back" style={mirrorIfRTL(isRTL)}>
          <BackIcon size={22} color={colors.text.primary} />
        </Pressable>
        <Avatar name={card.data?.displayName} size={36} />
        <View style={{ flex: 1 }}>
          <AppText variant="titleItem" numberOfLines={1}>
            {card.data?.displayName ?? '…'}
          </AppText>
          {l ? (
            <AppText variant="bodySm" numberOfLines={1} style={styles.muted}>
              {t('chat.listingLabel', {
                title: l.title,
                price: formatMoney(l.askingPrice, l.currency),
              })}
            </AppText>
          ) : null}
        </View>
        <InlineStatus label={t('chat.verified')} />
      </View>

      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => String(m.id)}
        contentContainerStyle={{
          padding: layout.screenPadding,
          gap: spacing[2],
        }}
        ListHeaderComponent={
          <View
            style={{
              alignItems: 'center',
              gap: spacing[2],
              marginBottom: spacing[2],
            }}
          >
            <View style={styles.day}>
              <AppText variant="bodySm" style={styles.muted}>
                {t('chat.today')}
              </AppText>
            </View>
            <View style={styles.inlineRow}>
              <LockIcon size={11} color={colors.text.muted} />
              <AppText variant="tagMicro" style={styles.muted}>
                {t('chat.textOnly')}
              </AppText>
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const mine = item.sender_id === me;
          const body = !mine && maskOther ? maskUrls(item.body, '[•••]') : item.body;
          return (
            <View style={[styles.bubWrap, mine ? styles.end : styles.start]}>
              <View style={[styles.bub, mine ? styles.mine : styles.theirs]}>
                <AppText variant="bodyMd">{body}</AppText>
              </View>
              <AppText variant="tagMicro" style={[styles.muted, { textTransform: 'none' }]}>
                {hhmm(item.created_at)}
              </AppText>
            </View>
          );
        }}
        ListFooterComponent={
          <View style={{ gap: spacing[2], marginTop: spacing[2] }}>
            {maskOther && messages.some((m) => m.sender_id !== me && findUrls(m.body).length > 0) ? <ScamChip text={t('chat.scam.maskedLink')} /> : null}
            {patterns.map((p) => (
              <ScamChip key={p} text={t(`chat.scam.${p}`)} />
            ))}
          </View>
        }
      />

      {error ? (
        <AppText
          variant="bodySm"
          style={{
            color: colors.semantic.coral,
            paddingHorizontal: layout.screenPadding,
          }}
        >
          {error}
        </AppText>
      ) : null}
      <View style={styles.quick}>
        <Chip label={t('chat.quickReplies.available')} onPress={() => void send(t('chat.quickReplies.available'))} />
        <Chip label={t('chat.quickReplies.sentBit')} onPress={() => void send(t('chat.quickReplies.sentBit'))} />
      </View>
      <View style={[styles.inputRow, { paddingBottom: insets.bottom + spacing[2] }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={t('chat.placeholder')}
          placeholderTextColor={colors.text.muted}
          maxLength={800}
          multiline
          style={[styles.input, inputAlign(isRTL)]}
          accessibilityLabel={t('chat.placeholder')}
        />
        <Pressable
          style={[styles.send, !draft.trim() && { opacity: 0.4 }]}
          disabled={!draft.trim()}
          onPress={() => void send(draft)}
          accessibilityRole="button"
          accessibilityLabel={t('chat.send')}
        >
          <View style={mirrorIfRTL(isRTL)}>
            <SendIcon size={20} color={colors.text.onEmerald} />
          </View>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

function ScamChip({ text }: { text: string }) {
  return (
    <View style={styles.scam} accessibilityRole="alert">
      <AlertIcon size={16} color={colors.semantic.amber} />
      <AppText variant="bodySm" style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: layout.screenPadding,
    paddingBottom: spacing[3],
    borderBottomWidth: metrics.hairline,
    borderBottomColor: colors.border.divider,
    backgroundColor: colors.bg.surface1,
  },
  muted: { color: colors.text.muted },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  day: {
    paddingHorizontal: spacing[3],
    paddingVertical: 2,
    borderRadius: radii.microTag,
    backgroundColor: colors.bg.surface1,
  },
  bubWrap: { maxWidth: '80%', gap: 2 },
  start: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  end: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  bub: {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: 14,
  },
  mine: { backgroundColor: colors.accent.chatMineBg, borderBottomEndRadius: 4 },
  theirs: {
    backgroundColor: colors.bg.surface2,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    borderBottomStartRadius: 4,
  },
  scam: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.control,
    backgroundColor: colors.semantic.amberSoft,
    borderWidth: metrics.hairline,
    borderColor: colors.semantic.amberBorder,
    borderStartWidth: 3,
    borderStartColor: colors.semantic.amber,
  },
  quick: {
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing[2],
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing[2],
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    color: colors.text.primary,
    fontSize: 15,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    borderRadius: 22,
    backgroundColor: colors.bg.surface1,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default withMarketGate(ChatScreen);
