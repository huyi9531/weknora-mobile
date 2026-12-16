import { useColorScheme as useNativewindColorScheme } from 'nativewind';

interface UseColorSchemeResult {
  colorScheme: 'dark' | 'light';
  isDarkColorScheme: boolean;
  setColorScheme: (colorScheme: 'dark' | 'light') => void;
  toggleColorScheme: () => void;
}

export function useColorScheme(): UseColorSchemeResult {
  const { colorScheme, setColorScheme, toggleColorScheme } = useNativewindColorScheme();
  const resolved: 'dark' | 'light' = colorScheme === 'dark' ? 'dark' : 'light';

  return {
    colorScheme: resolved,
    isDarkColorScheme: resolved === 'dark',
    setColorScheme,
    toggleColorScheme,
  };
}
