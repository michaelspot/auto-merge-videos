import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { colors, radii, spacing } from '../theme';
import type { HookClassification, MediaItem } from '../types';
import { influName } from '../utils';
import { PrimaryButton } from './Button';

export type HookClassificationAction =
  | { mode: 'add' }
  | { mode: 'rename'; name: string }
  | { mode: 'classify'; hook: MediaItem };

interface HookClassificationModalProps {
  action: HookClassificationAction;
  influs: MediaItem[];
  categories: string[];
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSaveName: (name: string) => void;
  onClassify: (classification: HookClassification | null) => void;
}

export function HookClassificationModal({
  action, influs, categories, saving, error, onClose, onSaveName, onClassify,
}: HookClassificationModalProps) {
  const { mode } = action;
  const originalName = action.mode === 'rename' ? action.name : '';
  const hook = action.mode === 'classify' ? action.hook : null;
  const [name, setName] = useState(originalName);
  const title = { add: 'Ajouter une catégorie', rename: 'Renommer la catégorie', classify: 'Classer le hook' }[mode];
  const normalizedName = name.trim().normalize('NFC');
  const duplicateName = normalizedName !== originalName && categories.includes(normalizedName);
  const canSaveName = !saving && !!normalizedName && normalizedName !== originalName && !duplicateName;

  const renderChoice = (type: HookClassification['type'], value: string, label: string, subtitle?: string) => {
    const selected = hook?.hookClassification?.type === type && hook.hookClassification.value === value;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected, disabled: saving }}
        disabled={saving}
        key={value}
        onPress={() => onClassify({ type, value })}
        style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
      >
        <View style={styles.choiceCopy}>
          <Text style={styles.choiceLabel}>{label}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        {selected ? <Ionicons color={colors.accent} name="checkmark" size={20} /> : null}
      </Pressable>
    );
  };

  return (
    <Modal animationType="fade" onRequestClose={onClose} transparent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.overlay}>
        <View accessibilityViewIsModal style={styles.card}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <Pressable accessibilityLabel="Fermer" accessibilityRole="button" disabled={saving} onPress={onClose} style={styles.close}>
              <Ionicons color={colors.textMuted} name="close" size={23} />
            </Pressable>
          </View>
          {mode !== 'classify' ? (
            <>
              <TextInput
                accessibilityLabel="Nom de la catégorie"
                autoFocus
                editable={!saving}
                maxLength={64}
                onChangeText={setName}
                onSubmitEditing={() => { if (canSaveName) onSaveName(normalizedName); }}
                placeholder="Nom de la catégorie"
                placeholderTextColor={colors.textFaint}
                returnKeyType="done"
                style={styles.input}
                value={name}
              />
              {duplicateName ? <Text style={styles.subtitle}>Cette catégorie existe déjà.</Text> : null}
              <PrimaryButton
                compact
                disabled={!canSaveName}
                label={saving ? 'Enregistrement…' : mode === 'rename' ? 'Renommer' : 'Ajouter'}
                onPress={() => onSaveName(normalizedName)}
              />
            </>
          ) : (
            <>
              <Text numberOfLines={1} style={styles.subtitle}>{hook?.name}</Text>
              <ScrollView keyboardShouldPersistTaps="handled" style={styles.choices}>
                {influs.length > 0 ? <Text style={styles.groupLabel}>Influenceurs</Text> : null}
                {influs.map((item) => renderChoice('influ', item.public_id, influName(item), item.name))}
                {categories.length > 0 ? <Text style={styles.groupLabel}>Catégories</Text> : null}
                {categories.map((category) => renderChoice('category', category, category))}
                {influs.length === 0 && categories.length === 0 ? (
                  <Text style={styles.subtitle}>Importe une influ ou ajoute une catégorie depuis le bouton +.</Text>
                ) : null}
              </ScrollView>
              {hook?.hookClassification ? (
                <Pressable accessibilityRole="button" disabled={saving} onPress={() => onClassify(null)} style={styles.remove}>
                  <Text style={styles.subtitle}>Retirer le classement</Text>
                </Pressable>
              ) : null}
              {saving ? <Text accessibilityLiveRegion="polite" style={styles.subtitle}>Enregistrement…</Text> : null}
            </>
          )}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, backgroundColor: 'rgba(0,0,0,0.82)' },
  card: { width: '100%', maxWidth: 400, maxHeight: '85%', gap: spacing.sm, padding: spacing.lg, backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong, borderWidth: 1, borderRadius: radii.xl },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flex: 1, color: colors.text, fontSize: 21, fontWeight: '800' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  subtitle: { color: colors.textMuted, fontSize: 13 },
  input: { minHeight: 48, color: colors.text, fontSize: 16, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radii.md, backgroundColor: colors.background },
  choices: { flexGrow: 0, flexShrink: 1 },
  groupLabel: { color: colors.textMuted, fontSize: 13, fontWeight: '700', marginTop: spacing.md, marginBottom: spacing.xs },
  choice: { minHeight: 44, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderStrong },
  choiceCopy: { flex: 1 },
  choiceLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.7 },
  remove: { minHeight: 44, justifyContent: 'center' },
  error: { color: colors.danger, fontSize: 13 },
});
