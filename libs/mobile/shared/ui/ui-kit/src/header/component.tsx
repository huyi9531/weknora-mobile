import { ReactElement } from 'react';
import { cn } from '@open-webui-react-native/mobile/shared/ui/styles';
import { IconButton } from '../icon-button';
import { AppText } from '../text';
import { View, ViewProps } from '../view';

export interface AppHeaderProps extends ViewProps {
  title: string | ReactElement;
  accessoryRight?: ReactElement;
  accessoryLeft?: ReactElement;
  onGoBack?: () => void;
  titleClassName?: string;
  // Root tabs use the large variant: 26px title aligned left, actions on the
  // right. Pushed screens keep the default centered 15px title so the back
  // affordance stays where users expect it.
  variant?: 'default' | 'large';
}

export function AppHeader({
  title,
  accessoryLeft,
  accessoryRight,
  className,
  onGoBack,
  titleClassName,
  variant = 'default',
  ...restProps
}: AppHeaderProps): ReactElement {
  const renderDefaultBackButton = (): ReactElement =>
    onGoBack ? <IconButton
      iconName='strokeLeft'
      className='p-0'
      onPress={onGoBack} /> : <View />;

  if (variant === 'large') {
    return (
      <View
        className={cn(
          'mt-safe android:mt-safe-offset-8 min-h-[34px] bg-background-primary px-content-offset pt-14',
          className,
        )}
        {...restProps}>
        <View className='flex-row items-center gap-10'>
          {typeof title === 'string' ? (
            <AppText
              className={cn(
                'flex-1 text-[26px] font-semibold leading-[34px] tracking-[-0.3px] text-ink',
                titleClassName,
              )}
              numberOfLines={1}>
              {title}
            </AppText>
          ) : (
            title
          )}
          {accessoryRight ? <View className='flex-row items-center gap-4'>{accessoryRight}</View> : null}
        </View>
      </View>
    );
  }

  return (
    <View
      className={cn(
        'flex-row items-center justify-between mt-safe android:mt-safe-offset-8 min-h-[48px] pb-0 bg-background-primary px-content-offset border-b border-line',
        className,
      )}
      {...restProps}>
      <View className='min-w-64 items-start justify-center'>
        {accessoryLeft ? accessoryLeft : renderDefaultBackButton()}
      </View>
      <View className='flex-1 items-center'>
        {typeof title === 'string' ? (
          <AppText className={cn('text-[15px] font-medium', titleClassName)} numberOfLines={1}>
            {title}
          </AppText>
        ) : (
          title
        )}
      </View>
      <View className='min-w-64 items-end justify-center'>{accessoryRight}</View>
    </View>
  );
}
