import { ReactNode } from 'react';
import { SvgProps } from 'react-native-svg';
import { withClassNameInterop, cn } from '@open-webui-react-native/mobile/shared/ui/styles';
import { Icons } from '../assets';
import { IconName } from './types';

export interface IconProps extends SvgProps {
  name: IconName;
  className?: string;
}

function IconComponent({ name, className, ...props }: IconProps): ReactNode {
  const Component = name in Icons && Icons[name];

  return Component ? <Component {...props} /> : null;
}

withClassNameInterop(IconComponent, ['color', 'opacity']);

function Icon({ className, color, ...props }: IconProps): ReactNode {
  // An explicit color must win over the default class color: the class is
  // compiled to a `color` style and would otherwise paint every tab icon and
  // white-on-ink icon with text-primary.
  return <IconComponent
    className={cn(color ? undefined : 'color-text-primary', className)}
    color={color}
    {...props} />;
}

export { Icon };
