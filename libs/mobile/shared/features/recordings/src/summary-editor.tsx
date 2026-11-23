import { ReactElement } from 'react';
import {
  AppPressable,
  AppText,
  BottomSheetTextInput,
  AppScrollView,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import type { WkRecordingSummary } from '@open-webui-react-native/shared/data-access/weknora';

const Field = ({
  label,
  value,
  onChange,
  multiline,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
}): ReactElement => (
  <View className='gap-4'>
    <AppText className='text-[11px] text-ink-faint' style={{ letterSpacing: 0.3 }}>
      {label}
    </AppText>
    <BottomSheetTextInput
      value={value}
      onChangeText={onChange}
      multiline={multiline}
      textClassName={multiline ? 'leading-[22px]' : undefined}
    />
  </View>
);

export interface SummaryEditorProps {
  summary: WkRecordingSummary;
  onChange: (summary: WkRecordingSummary) => void;
  onDone: () => void;
  bottomInset: number;
}

export function SummaryEditor({ summary, onChange, onDone, bottomInset }: SummaryEditorProps): ReactElement {
  const updatePoint = (field: 'key_points' | 'decisions' | 'risks', index: number, text: string): void => {
    const list = summary[field] ?? [];
    const next = list.map((item, itemIndex) => (itemIndex === index ? { ...item, text } : item));

    onChange({ ...summary, [field]: next });
  };

  const updateTodo = (index: number, task: string): void => {
    const next = (summary.todos ?? []).map((todo, itemIndex) => (itemIndex === index ? { ...todo, task } : todo));

    onChange({ ...summary, todos: next });
  };

  return (
    <AppScrollView
      className='flex-1'
      contentContainerStyle={{ paddingBottom: bottomInset + 24 }}
      keyboardShouldPersistTaps='handled'>
      <View className='mb-12 flex-row items-center'>
        <AppText className='text-[15px] font-semibold text-ink'>编辑纪要</AppText>
        <AppPressable className='ml-auto px-8 py-4 active:opacity-60' onPress={onDone}>
          <AppText className='text-[13px] text-brand-primary-text'>完成</AppText>
        </AppPressable>
      </View>

      <View className='gap-14'>
        <Field
          label='标题'
          value={summary.title}
          onChange={(value) => onChange({ ...summary, title: value })} />
        <Field
          label='一句话总结'
          value={summary.tldr}
          multiline
          onChange={(value) => onChange({ ...summary, tldr: value })}
        />

        {(summary.key_points ?? []).length > 0 ? (
          <View className='gap-8'>
            <AppText className='text-[11px] text-ink-faint' style={{ letterSpacing: 0.3 }}>
              要点
            </AppText>
            {(summary.key_points ?? []).map((point, index) => (
              <BottomSheetTextInput
                key={`edit-point-${index}`}
                value={point.text}
                multiline
                onChangeText={(value) => updatePoint('key_points', index, value)}
                textClassName='leading-[22px]'
              />
            ))}
          </View>
        ) : null}

        {(summary.todos ?? []).length > 0 ? (
          <View className='gap-8'>
            <AppText className='text-[11px] text-ink-faint' style={{ letterSpacing: 0.3 }}>
              待办
            </AppText>
            {(summary.todos ?? []).map((todo, index) => (
              <BottomSheetTextInput
                key={`edit-todo-${index}`}
                value={todo.task}
                multiline
                onChangeText={(value) => updateTodo(index, value)}
                textClassName='leading-[22px]'
              />
            ))}
          </View>
        ) : null}

        {(summary.decisions ?? []).length > 0 ? (
          <View className='gap-8'>
            <AppText className='text-[11px] text-ink-faint' style={{ letterSpacing: 0.3 }}>
              决定
            </AppText>
            {(summary.decisions ?? []).map((point, index) => (
              <BottomSheetTextInput
                key={`edit-decision-${index}`}
                value={point.text}
                multiline
                onChangeText={(value) => updatePoint('decisions', index, value)}
                textClassName='leading-[22px]'
              />
            ))}
          </View>
        ) : null}

        {(summary.risks ?? []).length > 0 ? (
          <View className='gap-8'>
            <AppText className='text-[11px] text-ink-faint' style={{ letterSpacing: 0.3 }}>
              风险
            </AppText>
            {(summary.risks ?? []).map((point, index) => (
              <BottomSheetTextInput
                key={`edit-risk-${index}`}
                value={point.text}
                multiline
                onChangeText={(value) => updatePoint('risks', index, value)}
                textClassName='leading-[22px]'
              />
            ))}
          </View>
        ) : null}

        <AppPressable className='items-center rounded-full bg-ink py-14 active:opacity-80' onPress={onDone}>
          <AppText className='text-[14px] font-medium text-white'>保存</AppText>
        </AppPressable>
      </View>
    </AppScrollView>
  );
}
