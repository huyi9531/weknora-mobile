import { BottomSheetTextInput as BottomSheetTextInputComponent } from '@gorhom/bottom-sheet';
import { ComponentRef, ReactElement, Ref } from 'react';
import { Platform, TextInput, TextInputProps, View } from 'react-native';
import { cn, colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';

export type AppInputProps = {
  label?: string;
  accessoryLeft?: ReactElement;
  accessoryRight?: ReactElement;
  accessoryBottom?: ReactElement;
  accessoryTop?: ReactElement;
  maxHeight?: number;
  className?: string;
  textClassName?: string;
  ref?: Ref<TextInput>;
} & TextInputProps;

const baseClasses = {
  containerClasses: 'w-full bg-wash justify-center p-12 min-h-[42px] rounded-xl',
  textClasses: 'flex-1 text-[14px] text-ink p-[0px]',
};

export const AppTextInput = ({
  onFocus,
  onBlur,
  label,
  accessoryLeft,
  accessoryRight,
  accessoryBottom,
  accessoryTop,
  maxHeight = 0,
  className,
  textClassName,
  hitSlop,
  ref,
  ...inputProps
}: AppInputProps): ReactElement => {
  const isIos = Platform.OS === 'ios';
  const { isDarkColorScheme } = useColorScheme();
  const placeholderColor = isDarkColorScheme ? colors.darkInkFaint : colors.inkFaint;

  return (
    <View className={cn(baseClasses.containerClasses, className)}>
      {accessoryTop}
      <View className={`flex-row gap-12 items-center max-h-[${maxHeight}]`}>
        {accessoryLeft}
        <TextInput
          ref={ref}
          className={cn(baseClasses.textClasses, isIos && '!leading-[0]', textClassName)}
          placeholderTextColor={placeholderColor}
          onFocus={onFocus}
          onBlur={onBlur}
          hitSlop={typeof hitSlop === 'number' ? hitSlop : { top: 12, bottom: 12, ...hitSlop }}
          {...inputProps}
        />
        {accessoryRight}
      </View>
      {accessoryBottom}
    </View>
  );
};

export type BottomSheetTextInputRef = ComponentRef<typeof BottomSheetTextInputComponent>;

export type BottomSheetTextInputProps = Omit<AppInputProps, 'ref'> & {
  ref?: Ref<BottomSheetTextInputRef>;
};

export const BottomSheetTextInput = ({
  onFocus,
  onBlur,
  label,
  accessoryLeft,
  accessoryRight,
  accessoryBottom,
  accessoryTop,
  maxHeight = 0,
  className,
  textClassName,
  hitSlop,
  ref,
  ...inputProps
}: BottomSheetTextInputProps): ReactElement => {
  const isIos = Platform.OS === 'ios';
  const { isDarkColorScheme } = useColorScheme();
  const placeholderColor = isDarkColorScheme ? colors.darkInkFaint : colors.inkFaint;

  return (
    <View className={cn(baseClasses.containerClasses, className)}>
      {accessoryTop}
      <View className={`flex-row gap-12 items-center max-h-[${maxHeight}]`}>
        {accessoryLeft}
        <BottomSheetTextInputComponent
          ref={ref}
          className={cn(baseClasses.textClasses, isIos && '!leading-[0]', textClassName)}
          placeholderTextColor={placeholderColor}
          onFocus={onFocus}
          onBlur={onBlur}
          hitSlop={typeof hitSlop === 'number' ? hitSlop : { top: 12, bottom: 12, ...hitSlop }}
          {...inputProps}
        />
        {accessoryRight}
      </View>
      {accessoryBottom}
    </View>
  );
};
