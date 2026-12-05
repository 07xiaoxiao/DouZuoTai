import { useState } from 'react';
import { ArrowDownToLine, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { tr } from '@/context/language/locale';
import { desktopRequest, desktopVersion, isCloudDesktop } from '@/lib/desktop-bridge';
import { hasNewerDesktopRelease, officialCliAnnouncement, useDesktopRelease, useOfficialCliRelease, windowsDownload } from '@/lib/desktop-release';

export function DesktopReleaseFooter() {
  const { data: latest } = useDesktopRelease();
  const { data: official } = useOfficialCliRelease();
  const current = desktopVersion();
  const [installing, setInstalling] = useState(false);
  const version = current ?? latest;

  async function installUpdate() {
    if (installing) return;
    setInstalling(true);
    try { await desktopRequest('installDesktopUpdate'); }
    catch (error) {
      toast.error(error instanceof Error ? error.message : tr('更新未完成，请稍后重试。'));
      setInstalling(false);
    }
  }

  const updateLabel = tr('更新至 v{0}', [latest ?? '']);
  return <div className="grid gap-2 border-t border-border px-4 pb-3 pt-2.5 text-xs text-muted-foreground group-data-[state=collapsed]:px-1">
    {version && <span className="select-none tabular-nums group-data-[state=collapsed]:text-center group-data-[state=collapsed]:text-[10px]">v{version}</span>}
    <a href={officialCliAnnouncement} target="_blank" rel="noreferrer"
      title={tr('查看抖音官方 CLI 发布帖')} aria-label={tr('查看抖音官方 CLI 发布帖') + (official?.version ? ' · v' + official.version : '')}
      className="flex min-w-0 items-center gap-1.5 hover:text-foreground focus-visible:underline group-data-[state=collapsed]:justify-center">
      <span className="shrink-0 group-data-[state=collapsed]:hidden">{tr('官方 CLI')}</span>
      {official?.version && <span className="truncate tabular-nums group-data-[state=collapsed]:text-[10px]">v{official.version}</span>}
      <ExternalLink aria-hidden="true" className={official?.version ? 'size-3 shrink-0 group-data-[state=collapsed]:hidden' : 'size-3 shrink-0'} />
    </a>
    {isCloudDesktop() && latest && (current
      ? hasNewerDesktopRelease(current, latest) && <Button size="sm" variant="outline" disabled={installing}
          onClick={() => void installUpdate()} aria-label={updateLabel} title={updateLabel}>
          <ArrowDownToLine /><span className="group-data-[state=collapsed]:hidden">{installing ? tr('正在更新…') : updateLabel}</span>
        </Button>
      : <Button size="sm" variant="outline" nativeButton={false} aria-label={tr('下载新版客户端')} title={tr('下载新版客户端')}
          render={<a href={windowsDownload(latest)} download />}>
          <ArrowDownToLine /><span className="group-data-[state=collapsed]:hidden">{tr('下载新版客户端')}</span>
        </Button>)}
  </div>;
}
