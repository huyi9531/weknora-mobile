export const colors = {
  gray75: '#F3F3F3',
  gray200: '#E3E3E3',
  gray500: '#9B9B9B',
  gray700: '#404040',

  skeletonBackground: '#E1E1E1',
  skeletonHighlight: '#F4F4F4',

  // design colors

  brandPrimary: '#167BF1',
  brandPrimaryHover: '#3391FE',
  brandPrimaryPressed: '#126EDA',
  brandPrimaryTransparent: 'rgba(22, 123, 241, 0.4)',
  brandPrimaryTransparentHover: 'rgba(51, 145, 254, 0.1)',
  brandSecondary: '#6163F8',

  textPrimary: '#181818',
  textSecondary: '#93989C',
  textSecondaryStrong: '#5F666C',
  textTertiary: '#C5CBD3',
  textForeground: '#FFFFFF',
  brandPrimaryText: '#0C64D0',

  backgroundPrimary: '#FFFFFF',
  backgroundSecondary: '#F7F8FA',
  backgroundTertiary: '#F1F2F4',
  backgroundPrimaryTransparent: 'rgba(255, 255, 255, 0.8)',
  backgroundElevatedSurface: '#FFFFFF',
  backgroundElevatedSurfaceShadow: 'rgba(26, 69, 109, 0.1)',

  statusDanger: '#E71D32',
  statusSuccess: '#3DC55B',
  statusSuccessText: '#167F3C',
  statusWarning: '#FEB62B',
  statusWarningText: '#8C5300',

  ink: '#16181B',
  inkBody: '#3D4146',
  inkMuted: '#6B6F76',
  inkFaint: '#8A867E',
  inkFaint2: '#B4B0A8',
  line: '#EDEBE6',
  wash: '#F6F4F0',
  paper: '#FFFFFF',
  recRed: '#FF5A46',
  kbCanvas: '#F7F8FA',

  codeInline: '#eb5757',

  //Dark mode colors
  // 与 apps/mobile/global.css 的 .dark 块逐字一致：JS 侧拿不到 CSS 变量，
  // 需要直接上屏的样式（Tab 栏、输入框 placeholder、原生控件）只能从这里取。
  darkTextPrimary: '#FFFFFF',
  darkTextSecondary: '#A1A9B4',

  darkInk: '#F5F6F7',
  darkInkBody: '#D6D9DE',
  darkInkMuted: '#A1A9B4',
  darkInkFaint: '#7D848B',
  darkInkFaint2: '#5E6469',
  darkLine: '#34383B',
  darkWash: '#2C3033',
  darkPaper: '#222526',
  darkKbCanvas: '#1B1E20',
  darkStatusWarningOrange: '#FFB066',
  darkStatusWarningOrangeLight: '#3A2D1F',

  darkBackgroundPrimary: '#222526',
};

export const spacings = {
  contentOffset: 20,
  screenHorizontalOffset: 40,
};

export const fontFamily = {
  regular: 'System',
  bold: 'System',
  semiBold: 'System',
};
