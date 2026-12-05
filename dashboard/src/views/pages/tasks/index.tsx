import { tr } from '@/context/language/locale';
import { useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { AdminList } from '@/components/admin/admin-list';
import { AdminListFilter, AdminListToolbar, AdminMobilePagination } from '@/components/admin/admin-list-toolbar';
import { MuseActionDialog } from '@/components/admin/muse-action-dialog';
import { Button } from '@/components/ui/button';
import { TableCell } from '@/components/ui/table';
import { formatAdminTime, museAdmin, museRequest, museService } from '@/lib/muse-admin';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatRecordCount, MobileRecordMessage, MobileRecordsToolbar, MobileRecordStatus, MobileRecordTime } from '../records/mobile-records';

const endpoint = museAdmin + '/tasks';
type Task = {
  id: string; kind: string; prompt: string; status: string; account?: string; attempt?: number; progress?: number;
  created_at: number; updated_at?: number; error?: string; generation_elapsed?: number; queue_elapsed?: number;
  result?: { url?: string; filename?: string } | null;
};
const states: Record<string, string> = {
  queued: tr("排队中"), processing: tr("处理中"), succeeded: tr("已完成"), completed: tr("已完成"), failed: tr("失败"),
};
const tones = { queued: 'neutral', processing: 'processing', succeeded: 'success', completed: 'success', failed: 'failure' } as const;
const columns = [
  { label: tr("任务 ID"), width: '21%' }, { label: tr("类型"), width: '7%' }, { label: tr("提示词"), width: '19%' },
  { label: tr("状态"), width: '9%' }, { label: tr("耗时"), width: '8%' }, { label: tr("创建时间"), width: '16%' },
  { label: tr("结果") }, { label: tr("操作"), width: '72px', actions: true },
];
const pageSize = 20;
const getTasks = (url: string) => museRequest<{ tasks: Task[] }>(url);

function resultLink(task: Task) {
  try {
    const url = new URL(task.result?.url ?? '', museService);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.pathname.startsWith('/v1/media/')) {
      return new URL(url.pathname + url.search, url.origin === window.location.origin ? url.origin : museService).href;
    }
  } catch { /* Old records can contain malformed result URLs. */ }
  return task.result?.filename ? museService + '/v1/media/' + encodeURIComponent(task.result.filename) : undefined;
}

function taskDuration(task: Task) {
  const elapsed = task.generation_elapsed ?? (task.updated_at != null ? Math.max(0, task.updated_at - task.created_at) : undefined);
  return elapsed == null ? '—' : Math.round(elapsed) + tr(" 秒");
}

export default function TasksPage() {
  const mobile = useIsMobile();
  const pageStart = useRef<HTMLElement>(null);
  const scrollAfterPaging = useRef(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [remove, setRemove] = useState<Task | 'all'>();
  const { data, error, isLoading, mutate } = useSWR(endpoint + '?limit=200', getTasks, { refreshInterval: 5000 });
  const filtered = (data?.tasks ?? []).filter((task) => (!status || task.status === status ||
    (status === 'succeeded' && task.status === 'completed')) &&
    [task.id, task.prompt, task.account].some((value) => value?.toLowerCase().includes(query.trim().toLowerCase())));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * pageSize;
  const rows = filtered.slice(offset, offset + pageSize);
  const statusOptions = { queued: tr("排队中"), processing: tr("处理中"), succeeded: tr("已完成"), failed: tr("失败") };
  const empty = query || status ? tr("没有符合条件的任务") : tr("暂无生成任务");
  const listLabel = tr("生成任务列表");
  const paginationLabel = tr("任务记录分页");

  useLayoutEffect(() => {
    if (!scrollAfterPaging.current) return;
    scrollAfterPaging.current = false;
    pageStart.current?.scrollIntoView({ block: 'start' });
  }, [currentPage]);

  function changeQuery(value: string) {
    setQuery(value);
    setPage(1);
  }

  const refresh = <Button variant="outline" size="sm" className="rounded-none" onClick={() => void mutate()}>
    <RefreshCw aria-hidden="true" />{tr("刷新")}
  </Button>;
  const clear = <Button variant={mobile ? 'ghost' : 'outline'} size="sm"
    className={mobile ? 'mobile-clear-tasks rounded-none' : 'rounded-none'} disabled={!data?.tasks?.length || Boolean(error)}
    onClick={() => setRemove('all')}>{tr("清空记录")}</Button>;
  const filter = <AdminListFilter label={tr("筛选任务状态")} allLabel={tr("全部状态")} value={status} options={statusOptions}
    size={mobile ? 'sm' : 'default'} onChange={(value) => { setStatus(value); setPage(1); }} />;

  return (
    <section aria-label={tr("任务记录")} className="mobile-record-page" ref={pageStart}
      data-mobile-paging={mobile && !error && pageCount > 1}>
      {mobile ? <>
        <MobileRecordsToolbar label={tr("搜索任务 ID、提示词或账号")} value={query} onChange={changeQuery} filter={filter}
          count={!isLoading && !error ? tr("{0} 条任务", [formatRecordCount(filtered.length)]) : ''} refresh={refresh} action={clear} />
        {error || isLoading || !rows.length ? <MobileRecordMessage error={error?.message} loading={isLoading}
          empty={empty} retry={() => void mutate()} />
          : <ul className="mobile-record-list" aria-label={listLabel}>
            {rows.map((task) => {
              const url = resultLink(task);
              return <li key={task.id}>
                <div className="mobile-record-title">
                  <span className="mobile-record-tag">{task.kind === 'video' ? tr("视频") : tr("图片")}</span>
                  <code>{task.id}</code>
                  <MobileRecordStatus tone={tones[task.status as keyof typeof tones] ?? 'neutral'}>
                    {states[task.status] ?? task.status}
                  </MobileRecordStatus>
                </div>
                <p className="mobile-task-prompt">{task.prompt || '—'}</p>
                <div className="mobile-record-meta">
                  <MobileRecordTime value={task.created_at} />
                  <span title={task.queue_elapsed != null ? tr("排队 ") + Math.round(task.queue_elapsed) + tr(" 秒") : undefined}>
                    {tr("耗时 {0}", [taskDuration(task)])}
                  </span>
                </div>
                <div className="mobile-task-actions">
                  {url ? <a className="underline underline-offset-2" href={url} target="_blank" rel="noreferrer">{tr("查看结果")}</a>
                    : task.error && <span className="text-destructive">{task.error}</span>}
                  <Button variant="ghost" size="sm" className="rounded-none" aria-label={tr("删除 {0}", [task.id])}
                    onClick={() => setRemove(task)}>{tr("删除")}</Button>
                </div>
              </li>;
            })}
          </ul>}
        {!error && <AdminMobilePagination label={paginationLabel} page={currentPage} pageCount={pageCount}
          onPageChange={(next) => { scrollAfterPaging.current = true; setPage(next); }} />}
      </> : <>
      <AdminListToolbar searchLabel={tr("搜索任务 ID、提示词或账号")} query={query} onQueryChange={changeQuery}
        paginationLabel={paginationLabel} size={pageSize} total={filtered.length} offset={offset} visible={rows.length}
        page={currentPage} onPageChange={setPage} actions={<div className="flex gap-2">
          {refresh}{clear}
        </div>}>
        {filter}
      </AdminListToolbar>
      <AdminList label={listLabel} columns={columns} rows={rows} rowKey={(task) => task.id}
        className="min-w-[960px]" loading={isLoading} errorMessage={error?.message} onRetry={() => void mutate()}
        emptyMessage={empty}
        renderCells={(task) => {
          const url = resultLink(task);
          return <>
            <TableCell className="truncate font-mono text-xs" title={task.id}>{task.id}
              {task.account && <small className="block text-muted-foreground">{task.account} · #{task.attempt ?? 1}</small>}
            </TableCell>
            <TableCell>{task.kind === 'video' ? tr("视频") : tr("图片")}</TableCell>
            <TableCell className="truncate" title={task.prompt}>{task.prompt}</TableCell>
            <TableCell>{states[task.status] ?? task.status}
              {task.status === 'processing' && task.progress != null && <small className="block text-muted-foreground">{task.progress}%</small>}
            </TableCell>
            <TableCell className="tabular-nums" title={task.queue_elapsed != null ? tr("排队 ") + Math.round(task.queue_elapsed) + tr(" 秒") : undefined}>
              {taskDuration(task)}
            </TableCell>
            <TableCell>{formatAdminTime(task.created_at)}</TableCell>
            <TableCell className="truncate" title={task.error}>{url ? <a className="underline underline-offset-2" href={url} target="_blank" rel="noreferrer">{tr("查看结果")}</a> : (task.error || '—')}</TableCell>
            <TableCell><Button variant="ghost" size="sm" onClick={() => setRemove(task)}>{tr("删除")}</Button></TableCell>
          </>;
        }} />
      </>}
      {remove && <MuseActionDialog title={remove === 'all' ? tr("清空任务记录") : tr("删除任务记录")}
        description={remove === 'all' ? tr("清空服务中的全部生成任务记录，此操作不可撤销。") : tr("删除任务 ") + remove.id + tr(" 的记录。")}
        close={() => setRemove(undefined)} destructive action={async () => {
          if (remove === 'all') {
            const result = await museRequest<{ removed: number }>(endpoint + '/clear', 'POST', { keep: 0 });
            toast.success(tr("已清空 {0} 条任务记录", [result.removed]));
          } else {
            await museRequest(endpoint + '/' + remove.id, 'DELETE');
            toast.success(tr("已删除任务记录"));
          }
          await mutate();
        }} />}
    </section>
  );
}
