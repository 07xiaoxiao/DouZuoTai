import { getUiLanguage, tr } from '@/context/language/locale';
import { useLayoutEffect, useRef, useState } from 'react';
import { useRouteLoaderData } from 'react-router';
import { Download, Eye, ImageIcon, Play, RefreshCw, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { AdminList } from '@/components/admin/admin-list';
import { AdminListFilter, AdminListToolbar, AdminMobilePagination } from '@/components/admin/admin-list-toolbar';
import { MuseActionDialog } from '@/components/admin/muse-action-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TableCell } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatAdminTime, museAdmin, museRequest, museService } from '@/lib/muse-admin';
import './media.css';

type Media = { name: string; url?: string; thumbnail_url?: string; kind: 'image' | 'video'; bytes: number; mtime: number };
const endpoint = museAdmin + '/media';
const getMedia = (url: string) => museRequest<{ media: Media[] }>(url);
const mediaUrl = (item: Media) => item.url || museService + '/v1/media/' + encodeURIComponent(item.name);
const previewUrl = (item: Media) => item.thumbnail_url || mediaUrl(item);
const downloadUrl = (item: Media) => {
  const url = new URL(mediaUrl(item), window.location.origin);
  url.searchParams.set('download', 'true');
  return url.href;
};
const columns = [
  { label: tr("选择"), width: '56px' }, { label: tr("文件"), width: '45%' }, { label: tr("类型"), width: '11%' },
  { label: tr("大小"), width: '12%' }, { label: tr("生成时间") }, { label: tr("操作"), width: '178px', actions: true },
];
const pageSize = 20;
const integer = new Intl.NumberFormat(getUiLanguage());
const compactTime = new Intl.DateTimeFormat(getUiLanguage(), {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const mediaKind = (item: Media) => item.kind === 'video' ? tr("视频") : tr("图片");
function formatBytes(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  return bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export default function MediaPage() {
  const { deletable } = useRouteLoaderData('admin-shell') as { deletable: string[] };
  const canDelete = deletable.includes('/admin/media');
  const mobile = useIsMobile();
  const pageStart = useRef<HTMLElement>(null);
  const scrollAfterPaging = useRef(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<string[]>([]);
  const [preview, setPreview] = useState<Media>();
  const [remove, setRemove] = useState<string[]>();
  const { data, error, isLoading, mutate } = useSWR(endpoint, getMedia, { refreshInterval: 600_000 });
  const files = data?.media ?? [];
  const names = new Set(files.map((item) => item.name));
  const selected = selection.filter((name) => names.has(name));
  const filtered = files.filter((item) => (!type || item.kind === type) && item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * pageSize;
  const rows = filtered.slice(offset, offset + pageSize);
  const allSelected = rows.length > 0 && rows.every((item) => selected.includes(item.name));
  const someSelected = rows.some((item) => selected.includes(item.name));
  const emptyMessage = query || type ? tr("没有符合条件的文件") : tr("暂无媒体文件");

  useLayoutEffect(() => {
    if (!scrollAfterPaging.current) return;
    scrollAfterPaging.current = false;
    pageStart.current?.scrollIntoView({ block: 'start' });
  }, [currentPage]);

  function changePage(next: number) {
    scrollAfterPaging.current = mobile;
    setPage(next);
  }

  function changeQuery(value: string) {
    setQuery(value);
    setPage(1);
  }

  function togglePage() {
    const visible = new Set(rows.map((item) => item.name));
    setSelection(allSelected ? selected.filter((name) => !visible.has(name)) : [...new Set([...selected, ...visible])]);
  }

  function toggleFile(name: string, checked: boolean) {
    setSelection((items) => checked ? [...new Set([...items, name])] : items.filter((item) => item !== name));
  }

  const refresh = <Button variant="outline" className="rounded-none" size="sm" onClick={() => void mutate()}>
    <RefreshCw aria-hidden="true" />{tr("刷新")}
  </Button>;
  const deleteSelected = <Button variant={mobile ? 'ghost' : 'outline'} className="rounded-none" size="sm"
    disabled={!selected.length || Boolean(error)} onClick={() => setRemove(selected)}>
    {tr("删除选中")}{selected.length ? '（' + selected.length + '）' : ''}
  </Button>;
  const filter = <AdminListFilter label={tr("筛选媒体类型")} value={type} allLabel={tr("全部类型")}
    size={mobile ? 'sm' : 'default'} options={{ image: tr("图片"), video: tr("视频") }}
    onChange={(value) => { setType(value); setPage(1); }} />;

  const download = (item: Media) => (
    <Button variant="ghost" size="icon-sm" nativeButton={false}
      render={<a href={downloadUrl(item)} aria-label={tr("下载 ") + item.name} />}><Download aria-hidden="true" /></Button>
  );

  return (
    <section aria-label={tr("媒体库")} className="media-page" data-mobile-pagination={mobile && pageCount > 1} ref={pageStart}>
      {mobile ? <>
        <div className="media-mobile-toolbar">
          <div className="media-mobile-search">
            <label>
              <Search aria-hidden="true" />
              <input type="search" aria-label={tr("搜索文件名称")} placeholder={tr("搜索文件名称")}
                value={query} maxLength={32} onChange={(event) => changeQuery(event.target.value)} />
            </label>
            {refresh}
          </div>
          <div className="media-mobile-filter">
            {filter}
            <span aria-live="polite">{tr("{0} 个文件", [integer.format(filtered.length)])}</span>
          </div>
          {canDelete && <div className="media-mobile-bulk">
            <div className="media-bulk-label">
              <Checkbox id="media-select-page" checked={allSelected} indeterminate={someSelected && !allSelected}
                className="rounded-none" disabled={!rows.length || Boolean(error)} onCheckedChange={togglePage} />
              <label htmlFor="media-select-page">{tr("全选本页")}</label>
            </div>
            {deleteSelected}
          </div>}
        </div>
        {error ? <div className="media-mobile-message" role="alert">{error.message} {refresh}</div>
          : isLoading ? <p className="media-mobile-message" role="status">{tr("加载中…")}</p>
          : rows.length ? <ul className="media-gallery" aria-label={tr("媒体文件列表")}>
            {rows.map((item) => {
              const thumbnail = item.kind === 'video' ? item.thumbnail_url : previewUrl(item);
              return <li className="media-tile" key={item.name}>
                <div className="media-tile-cover">
                  <button type="button" className="media-tile-preview" aria-label={tr("预览 ") + item.name}
                    onClick={() => setPreview(item)}>
                    <ImageIcon className="media-tile-placeholder" aria-hidden="true" />
                    {thumbnail && <img key={thumbnail} src={thumbnail} alt="" loading="lazy"
                      onError={(event) => { event.currentTarget.hidden = true; }} />}
                    {item.kind === 'video' && <span className="media-tile-play"><Play aria-hidden="true" /></span>}
                  </button>
                  {canDelete && <Checkbox className="media-tile-select rounded-none" aria-label={tr("选择 ") + item.name}
                    checked={selected.includes(item.name)} onCheckedChange={(checked) => toggleFile(item.name, checked)} />}
                </div>
                <div className="media-tile-info">
                  <p className="media-tile-name" title={item.name}>{item.name}</p>
                  <div className="media-tile-details">
                    <span>{mediaKind(item)} · {formatBytes(item.bytes)}</span>
                    <div className="media-tile-actions">
                      {download(item)}
                      {canDelete && <Button variant="ghost" size="icon-sm" aria-label={tr("删除 {0}", [item.name])}
                        onClick={() => setRemove([item.name])}><Trash2 aria-hidden="true" /></Button>}
                    </div>
                  </div>
                  <p className="media-tile-time" title={formatAdminTime(item.mtime)}>
                    {item.mtime ? compactTime.format(item.mtime * 1000) : '—'}
                  </p>
                </div>
              </li>;
            })}
          </ul> : <p className="media-mobile-message">{emptyMessage}</p>}
        <AdminMobilePagination label={tr("媒体库分页")} page={currentPage} pageCount={pageCount} onPageChange={changePage} />
      </> : <>
      <AdminListToolbar searchLabel={tr("搜索文件名称")} query={query} onQueryChange={changeQuery}
        paginationLabel={tr("媒体库分页")} size={pageSize} total={filtered.length} offset={offset} visible={rows.length}
        page={currentPage} onPageChange={setPage} actions={<div className="flex flex-wrap gap-2">
          {refresh}
          {canDelete && <><Button variant="outline" className="rounded-none" size="sm" disabled={!rows.length || Boolean(error)}
            onClick={togglePage}>{allSelected ? tr("取消本页全选") : tr("全选本页")}</Button>
            {deleteSelected}</>}
        </div>}>
        {filter}
      </AdminListToolbar>
      <AdminList label={tr("媒体文件列表")} columns={canDelete ? columns : columns.slice(1)} rows={rows} rowKey={(item) => item.name}
        className="min-w-[760px]" loading={isLoading} errorMessage={error?.message} onRetry={() => void mutate()}
        emptyMessage={emptyMessage}
        renderCells={(item) => <>
          {canDelete && <TableCell><input type="checkbox" aria-label={tr("选择 ") + item.name} checked={selected.includes(item.name)}
            onChange={(event) => toggleFile(item.name, event.target.checked)} /></TableCell>}
          <TableCell><div className="flex min-w-0 items-center gap-2">
            <img src={previewUrl(item)} alt="" loading="lazy" className="h-8 w-12 shrink-0 border bg-muted object-contain" />
            <span title={item.name} className="truncate">{item.name}</span>
          </div></TableCell>
          <TableCell>{mediaKind(item)}</TableCell>
          <TableCell>{formatBytes(item.bytes)}</TableCell>
          <TableCell>{formatAdminTime(item.mtime)}</TableCell>
          <TableCell><div className="flex items-center">
            <Button variant="ghost" size="icon-sm" aria-label={tr("预览 ") + item.name} onClick={() => setPreview(item)}><Eye /></Button>
            {download(item)}
            {canDelete && <Button variant="ghost" size="sm" onClick={() => setRemove([item.name])}>{tr("删除")}</Button>}
          </div></TableCell>
        </>} />
      </>}
      {preview && <Dialog open onOpenChange={(open) => { if (!open) setPreview(undefined); }}>
        <DialogContent className="rounded-none sm:max-w-4xl">
          <DialogHeader><DialogTitle className="break-all pr-8">{preview.name}</DialogTitle>
            <DialogDescription>{tr("媒体预览")}</DialogDescription></DialogHeader>
          {preview.kind === 'video'
            ? <video controls playsInline poster={preview.thumbnail_url} src={mediaUrl(preview)} className="max-h-[70vh] w-full" preload="metadata" />
            : <img src={mediaUrl(preview)} alt={preview.name} className="mx-auto max-h-[70vh] max-w-full object-contain" />}
        </DialogContent>
      </Dialog>}
      {canDelete && remove && <MuseActionDialog title={tr("删除媒体文件")} description={remove.length === 1
        ? tr("将删除文件 ") + remove[0] + tr("，此操作不可撤销。") : tr("将删除所选 ") + remove.length + tr(" 个文件，此操作不可撤销。")}
        close={() => setRemove(undefined)} destructive action={async () => {
          const result = await museRequest<{ removed: number; errors: string[] }>(endpoint + '/delete', 'POST', { names: remove });
          await mutate();
          if (result.errors.length) throw new Error(tr("已删除 ") + result.removed + tr(" 个文件。\n") + result.errors.join('\n'));
          setSelection((items) => items.filter((name) => !remove.includes(name)));
          toast.success(tr("已删除 {0} 个文件", [result.removed]));
        }} />}
    </section>
  );
}
