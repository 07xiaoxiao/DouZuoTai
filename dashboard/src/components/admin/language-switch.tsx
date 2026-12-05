import { Languages } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/context/language/LanguageContext';

export function LanguageSwitch({ reload = true }: { reload?: boolean }) {
  const { language, setLanguage } = useLanguage();
  const english = language === 'en-US';
  const next = english ? 'zh-CN' : 'en-US';
  return (
    <Button type="button" variant="ghost" size="sm" className="gap-1.5 px-2"
      aria-label={english ? 'Switch to Simplified Chinese' : '切换到 English'}
      onClick={() => {
        setLanguage(next);
        if (reload) window.location.reload();
      }}>
      <Languages size={16} aria-hidden="true" />
      <span lang={next}>{english ? '简体中文' : 'English'}</span>
    </Button>
  );
}
