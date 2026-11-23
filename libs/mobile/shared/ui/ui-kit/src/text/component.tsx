import { ReactElement } from 'react';
import { Text, TextProps } from 'react-native';
import { cn } from '@open-webui-react-native/mobile/shared/ui/styles';

export interface AppTextProps extends Omit<TextProps, 'className'> {
  className?: string;
}

export const AppText = ({ children, className, ...restProps }: AppTextProps): ReactElement => {
  // AppText ships a default size, but an explicit text size on the caller must
  // win. Keeping `sm:text-md` next to `text-[26px]` lets the media query
  // override the arbitrary size and shrinks every custom heading.
  const hasExplicitSize = /(?:^|\s)(?:(?:sm|md|xs):)?text-(?:xs|sm|md|lg|h[1-5]|\[[0-9][^\]]*\])(?=\s|$)/u.test(
    className ?? '',
  );
  const baseTextClasses = ['font-inter', ...(hasExplicitSize ? [] : ['text-md-sm', 'sm:text-md']), 'text-text-primary'];

  return (
    <Text className={cn(baseTextClasses, className)} {...restProps}>
      {children}
    </Text>
  );
};
