import { useEffect, useState } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system' | 'sun';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_OPTIONS: { key: ThemePreference; label: string; desc: string }[] = [
  { key: 'light', label: '浅色', desc: '纯净画廊白' },
  { key: 'dark', label: '深色', desc: '沉浸暗夜灰' },
  { key: 'system', label: '跟随系统', desc: '同步 macOS 外观' },
  { key: 'sun', label: '日出日落', desc: '06:30–18:30 浅色，夜间深色' },
];

const STORAGE_KEY = 'adc_theme_pref';

function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') return pref;
  if (pref === 'sun') {
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    // 06:30 (390) to 18:30 (1110) => light, otherwise dark
    return minutes >= 390 && minutes < 1110 ? 'light' : 'dark';
  }
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as ThemePreference | null;
      if (saved && ['light', 'dark', 'system', 'sun'].includes(saved)) return saved;
    } catch {
      // ignore
    }
    return 'light';
  });

  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(preference));

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // ignore
    }

    const apply = () => {
      const next = resolveTheme(preference);
      setResolved(next);
      document.documentElement.classList.toggle('dark', next === 'dark');
      document.documentElement.dataset.theme = next;
    };

    apply();

    if (preference === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => apply();
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }

    if (preference === 'sun') {
      const id = window.setInterval(apply, 60_000);
      return () => window.clearInterval(id);
    }
  }, [preference]);

  return { preference, setPreference, resolved };
}
