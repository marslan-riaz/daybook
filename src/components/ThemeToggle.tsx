import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useSettingsStore } from '@/stores/settingsStore';

const isDarkNow = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';

/** Switches between light and dark from any page. "Match system" stays available in Settings. */
export function ThemeToggle() {
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const [dark, setDark] = useState(isDarkNow);

  // Follow the applied theme, including OS changes while set to "system".
  useEffect(() => {
    setDark(isDarkNow());
    const observer = new MutationObserver(() => setDark(isDarkNow()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [theme]);

  const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <Button size="icon" variant="ghost" aria-label={label} title={label} onClick={() => void setTheme(dark ? 'light' : 'dark')}>
      {dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
    </Button>
  );
}
