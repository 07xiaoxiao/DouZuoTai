import { useState } from 'react';
import useSWR from 'swr';
import { Bell } from 'lucide-react';
import { toast } from 'sonner';
import { tr } from '@/context/language/locale';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { announcementsPath, fetchAnnouncements, type Announcement } from '@/lib/announcements';
import { formatAdminTime, adminRequest } from '@/lib/admin-request';

export function AnnouncementBell() {
  const { data, error, mutate } = useSWR(announcementsPath, fetchAnnouncements, { refreshInterval: 30_000 });
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const records = data?.records ?? [];
  const unread = records.filter((notice) => !notice.read && !dismissed.has(notice.id));
  const active = (selected ? records.find(({ id }) => id === selected) : undefined)
    ?? (open ? undefined : unread.find(({ kind }) => kind === 'popup'));

  function closeNotice(notice: Announcement) {
    setSelected(undefined);
    if (notice.read || dismissed.has(notice.id)) return;
    setDismissed((ids) => new Set(ids).add(notice.id));
    void adminRequest(`${announcementsPath}/${notice.id}/read`, 'POST').then(() => void mutate())
      .catch((failure) => toast.error(failure.message));
  }

  return <>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="icon" className="relative rounded-full max-xl:rounded-none"
        aria-label={unread.length ? tr('公告，{0} 条未读', [unread.length]) : tr('公告')} title={tr('公告')} />}>
        <Bell className="size-4!" />
        {unread.length > 0 && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary" />}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-1rem))] gap-0 overflow-hidden rounded-md p-0">
        <PopoverTitle className="border-b px-3 py-2.5">{tr('公告')}</PopoverTitle>
        <div className="max-h-80 overflow-auto">
          {error || records.length === 0 ? <p className="px-3 py-4 text-sm text-muted-foreground">
            {tr(error ? '公告暂时无法加载。' : data ? '暂无公告' : '加载中…')}
          </p> : records.map((notice) => <button key={notice.id} type="button"
            className="flex w-full items-start gap-2 border-b px-3 py-2.5 text-start last:border-b-0 hover:bg-muted focus-visible:bg-muted"
            onClick={() => { setSelected(notice.id); setOpen(false); }}>
            <span aria-hidden="true" className={`mt-1.5 size-1.5 shrink-0 rounded-full ${notice.read || dismissed.has(notice.id) ? 'bg-transparent' : 'bg-primary'}`} />
            <span className="min-w-0">
              <span className="block break-words font-medium">{notice.title}</span>
              <span className="block text-xs text-muted-foreground">{formatAdminTime(notice.publishedAt / 1000)}</span>
            </span>
          </button>)}
        </div>
      </PopoverContent>
    </Popover>
    {active && <Dialog open onOpenChange={(next) => { if (!next) closeNotice(active); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="break-words">{active.title}</DialogTitle>
          <DialogDescription>{formatAdminTime(active.publishedAt / 1000)}</DialogDescription>
        </DialogHeader>
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{active.body}</p>
        <DialogFooter><Button size="sm" onClick={() => closeNotice(active)}>{tr('知道了')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}
