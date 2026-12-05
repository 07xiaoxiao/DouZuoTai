import { tr } from '@/context/language/locale';
import { Minus, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isDesktopClient, windowAction } from '@/lib/desktop-bridge';
import './desktop-window.css';

export function DesktopWindowControls({ floating = false }: { floating?: boolean }) {
  if (!isDesktopClient()) return null;
  const controls = <div data-desktop-no-drag className={floating ? 'flex shrink-0 pr-2 text-muted-foreground' : 'ml-1 flex shrink-0 border-l pl-1'} aria-label={tr("窗口控制")}>
    <Button type="button" variant="ghost" size="icon-sm" className="rounded-none" aria-label={tr("最小化")} onClick={() => windowAction('minimize')}><Minus /></Button>
    <Button type="button" variant="ghost" size="icon-sm" className="rounded-none" aria-label={tr("最大化或还原")} onClick={() => windowAction('maximize')}><Square className="size-3!" /></Button>
    <Button type="button" variant="ghost" size="icon-sm" className="rounded-none hover:bg-destructive hover:text-destructive-foreground" aria-label={tr("关闭窗口")} onClick={() => windowAction('close')}><X /></Button>
  </div>;
  return floating ? <div data-desktop-drag className="fixed inset-x-0 top-0 z-40 flex h-10 items-center justify-end">{controls}</div> : controls;
}
