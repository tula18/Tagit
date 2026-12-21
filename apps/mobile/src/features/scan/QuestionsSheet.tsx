/**
 * Screen 2 — 3-tap Condition Sheet (spec §4.5 / prototype modularQuestionsSheet): identified item
 * header with "Not right?", three question rows (first one pre-selected "● FROM LABEL" when the label
 * answered it), background-pricing note, See Value. The answers never show what they do to the price: the
 * result screen does (docs/AI_QUESTIONS.md).
 */
import type { Question, QuestionSet } from '@tagit/shared/templates';
import type { ScanIdentifyResponse } from '@tagit/shared/schemas';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { BarcodeIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { useLocale } from '@/lib/locale';
import { colors, extraColors, extraRadii, fontFamily, metrics, radii, spacing } from '@/lib/theme';

import { allAnswered } from './scanLogic';

interface Props {
  visible: boolean;
  identify: ScanIdentifyResponse;
  /** Photo search changed the name while the sheet was open. */
  nameCorrected: boolean;
  thumbUri: string | null;
  answers: (string | null)[];
  onAnswer: (slot: number, id: string) => void;
  onSeeValue: (confirmLabel: string | null) => void;
  onClose: () => void;
  busy: boolean;
}

function QuestionBlock({ q, slot, selected, fromLabel, onPick }: { q: Question; slot: number; selected: string | null; fromLabel: boolean; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const { language } = useLocale();
  return (
    <View style={styles.qBlock} testID={`question-${slot}`}>
      <View style={styles.qTitleRow}>
        <AppText variant="titleItem">{q.title[language]}</AppText>
        {fromLabel ? (
          <View style={styles.autoPill} accessibilityLabel={t('questions.autoDetectedFromLabel')}>
            <View style={styles.dot} />
            <BarcodeIcon size={11} color={colors.accent.emerald} />
            <AppText variant="tagMicro" style={{ color: colors.accent.emerald }}>
              {t('questions.fromLabel')}
            </AppText>
          </View>
        ) : null}
      </View>
      <View style={[styles.qRow, q.options.length > 3 && styles.qWrap]}>
        {q.options.map((o) => {
          const on = selected === o.id;
          return (
            <Pressable
              key={o.id}
              testID={`option-${slot}-${o.id}`}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => onPick(o.id)}
              style={[styles.chip, q.options.length > 3 && styles.chipHalf, on && styles.chipOn]}
            >
              <AppText variant="bodySm" numberOfLines={2} style={[styles.chipText, on && { color: colors.text.primary }]}>
                {o.label[language]}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function QuestionsSheet({ visible, identify, nameCorrected, thumbUri, answers, onAnswer, onSeeValue, onClose, busy }: Props) {
  const { t } = useTranslation();
  const { language, isRTL } = useLocale();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const item = identify.item;
  const qs: QuestionSet = identify.questions;
  const aiSpec = qs.questions[0].source === 'ai_spec';
  const category = t(`categories.${item.category}`);
  const confirmLabel = editing && name.trim().length >= 2 ? name.trim() : null;

  return (
    <Sheet visible={visible} onClose={onClose} testID="questions-sheet">
      <View style={styles.head}>
        <View style={styles.thumb}>{thumbUri ? <Image source={{ uri: thumbUri }} style={StyleSheet.absoluteFill} /> : null}</View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.identRow}>
            <View style={styles.dot} />
            <AppText variant="labelCaps">{t('questions.identified')}</AppText>
          </View>
          <AppText variant="titleMd" numberOfLines={2} testID="identified-title">
            {item.title[language]}
          </AppText>
          {nameCorrected ? (
            <AppText variant="bodySm" style={{ color: colors.accent.emerald }} accessibilityLiveRegion="polite" testID="name-corrected">
              {t('questions.nameCorrected')}
            </AppText>
          ) : null}
          <View style={styles.tailor}>
            <AppText variant="tagMicro" style={{ color: colors.text.secondary }}>
              {aiSpec ? t('questions.tailoredForAiSpec', { category }) : t('questions.tailoredFor', { category })}
            </AppText>
          </View>
        </View>
        <Pressable accessibilityRole="button" onPress={() => setEditing((v) => !v)} style={styles.editChip} testID="not-right">
          <AppText variant="bodySm">{t('questions.notRight')}</AppText>
        </Pressable>
      </View>

      {item.needsModelConfirmation || editing ? (
        <View style={styles.confirmBox}>
          <AppText variant="bodySm" style={{ color: colors.semantic.amber }}>
            {t('questions.whichModel')}
          </AppText>
          <View style={styles.qRow}>
            {item.alternates.slice(0, 3).map((a) => (
              <Pressable
                key={a.label}
                onPress={() => {
                  setEditing(true);
                  setName(a.label);
                }}
                style={[styles.chip, name === a.label && styles.chipOn]}
              >
                <AppText variant="bodySm" numberOfLines={2}>
                  {a.label}
                </AppText>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={name}
            onChangeText={(v) => {
              setEditing(true);
              setName(v);
            }}
            placeholder={t('questions.itemNamePlaceholder')}
            placeholderTextColor={colors.text.muted}
            style={[styles.input, { textAlign: isRTL ? 'right' : 'left', fontFamily: fontFamily('medium', isRTL) }]}
            accessibilityLabel={t('questions.editItemName')}
          />
        </View>
      ) : null}

      {qs.questions.map((q, i) => (
        <QuestionBlock
          key={q.id}
          q={q}
          slot={i}
          selected={answers[i] ?? null}
          fromLabel={i === 0 && qs.fromLabel && answers[0] === qs.preselected[0]}
          onPick={(id) => {
            void Haptics.selectionAsync();
            onAnswer(i, id);
          }}
        />
      ))}

      <View style={styles.bgNote}>
        <ActivityIndicator size="small" color={colors.accent.emerald} />
        <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
          {t('questions.bgNote')}
        </AppText>
      </View>
      <Button
        testID="see-value"
        label={allAnswered(answers) ? t('questions.seeValue') : t('questions.answerAll')}
        disabled={!allAnswered(answers)}
        loading={busy}
        onPress={() => onSeeValue(confirmLabel)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', gap: spacing[3], alignItems: 'flex-start' },
  thumb: { width: 56, height: 56, borderRadius: extraRadii.frame, backgroundColor: colors.bg.frame, borderWidth: metrics.hairline, borderColor: colors.border.hairline, overflow: 'hidden' },
  identRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: metrics.signalDot, height: metrics.signalDot, borderRadius: 3, backgroundColor: colors.accent.emerald },
  tailor: { alignSelf: 'flex-start', marginTop: spacing[1], paddingHorizontal: spacing[2], paddingVertical: 3, borderRadius: extraRadii.stepChip, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong },
  editChip: { paddingHorizontal: spacing[3], height: 32, justifyContent: 'center', borderRadius: extraRadii.filterChip, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong },
  confirmBox: { gap: spacing[2], padding: spacing[3], borderRadius: radii.control, backgroundColor: colors.semantic.amberSoft, borderWidth: metrics.hairline, borderColor: colors.semantic.amberBorder },
  input: { height: 44, borderRadius: radii.control, backgroundColor: colors.bg.surface2, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, color: colors.text.primary, paddingHorizontal: spacing[3], fontSize: 15 },
  qBlock: { gap: spacing[2] },
  qTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  autoPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, height: metrics.microTagHeight, borderRadius: radii.microTag, backgroundColor: colors.accent.emeraldSoft, borderWidth: metrics.hairline, borderColor: extraColors.greatDealBorder },
  qRow: { flexDirection: 'row', gap: spacing[2] },
  chip: { flex: 1, minHeight: metrics.optionRowMin, borderRadius: radii.control, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, backgroundColor: colors.bg.surface2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[2], paddingVertical: spacing[2] },
  /** Four answers: two rows of two, so the words stay readable on a phone. */
  qWrap: { flexWrap: 'wrap' },
  chipHalf: { flexBasis: '45%' },
  chipOn: { borderColor: colors.border.emeraldSelected, backgroundColor: colors.accent.emeraldSoft },
  chipText: { textAlign: 'center', color: colors.text.secondary },
  bgNote: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], justifyContent: 'center' },
});
