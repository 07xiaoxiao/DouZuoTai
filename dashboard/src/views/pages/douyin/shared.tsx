import { getUiLanguage, tr } from '@/context/language/locale';
import { useRef, useState, type Key, type ReactNode } from 'react';
import { CircleAlert, RefreshCw } from 'lucide-react';
import { AdminList, AdminListActions } from '@/components/admin/admin-list';
import { AdminListToolbar, AdminMobilePagination } from '@/components/admin/admin-list-toolbar';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TableCell } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import type { Authorization } from '@/lib/douyin-admin';
import './management.css';

export function FetchError({ error, retry }: { error: Error; retry: () => void }) {
  return <Alert variant="destructive"><CircleAlert /><AlertDescription className="flex flex-wrap items-center gap-2">
    {tr(error.message)}<Button variant="outline" size="sm" onClick={retry}>{tr("重试")}</Button>
  </AlertDescription></Alert>;
}

export type ListColumn<Row> = { label: string; width?: string; actions?: boolean; value: (row: Row) => ReactNode };

export function ManagementList<Row>({ label, columns, records, rowKey, searchLabel, searchText, empty, loading, error, refresh,
  filter, filterKey, actions, belowToolbar, toolbarInput, showTable = true, showRefresh = true, onToolbarSubmit }: {
  label: string; columns: ListColumn<Row>[]; records: Row[]; rowKey: (row: Row) => Key;
  searchLabel?: string; searchText: (row: Row) => string; empty: string; loading: boolean; error?: Error; refresh: () => void;
  filter?: ReactNode; filterKey?: string; actions?: ReactNode; belowToolbar?: ReactNode;
  toolbarInput?: { label: string; value: string; onChange: (value: string) => void; maxLength?: number };
  showTable?: boolean; showRefresh?: boolean; onToolbarSubmit?: () => void;
}) {
  const pageSize = 20;
  const mobile = useIsMobile();
  const listStart = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 1 });
  const needle = query.trim().toLowerCase();
  const filtered = records.filter((row) => !needle || searchText(row).toLowerCase().includes(needle));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const key = `${filterKey ?? ''}\0${query}`;
  const page = paging.key === key ? Math.min(paging.page, pageCount) : 1;
  const offset = (page - 1) * pageSize;
  const rows = filtered.slice(offset, offset + pageSize);
  const emptyMessage = needle || filterKey ? tr('没有符合条件的记录') : empty;
  const paginationLabel = tr('{0}分页', [label]);
  function changePage(next: number) {
    setPaging({ key, page: next });
    if (mobile) listStart.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  return <section ref={listStart} className="douyin-management" aria-label={label} data-mobile-pagination={mobile && pageCount > 1}>
    <div className="douyin-management-toolbar">
      <AdminListToolbar searchLabel={toolbarInput?.label ?? searchLabel} query={toolbarInput?.value ?? query}
        onQueryChange={toolbarInput?.onChange ?? ((value) => { setQuery(value); setPaging({ key: '', page: 1 }); })}
        maxQueryLength={toolbarInput?.maxLength} onSearch={onToolbarSubmit}
        paginationLabel={mobile || !showTable ? undefined : paginationLabel} page={page} size={pageSize} total={filtered.length}
        offset={offset} visible={rows.length} onPageChange={changePage} disabled={loading}
        actions={(showRefresh || actions) && <div className="flex flex-wrap gap-2">{showRefresh &&
          <Button variant="outline" size="sm" onClick={refresh} disabled={loading}><RefreshCw />{tr("刷新")}</Button>}{actions}</div>}>
        {filter}
      </AdminListToolbar>
    </div>
    {belowToolbar}
    {showTable && (mobile ? <>
      {error ? <FetchError error={error} retry={refresh} /> : rows.length ? <ul className="douyin-mobile-list" aria-label={label}>
        {rows.map((row) => <li key={rowKey(row)}>
          <div className="douyin-mobile-row-title">{columns[0].value(row)}{columns.find(({ actions }) => actions)?.value(row)}</div>
          <dl>{columns.slice(1).filter(({ actions }) => !actions).map((column) => <div key={column.label}>
            <dt>{column.label}</dt><dd>{column.value(row)}</dd>
          </div>)}</dl>
        </li>)}
      </ul> : <p role="status" className="py-5 text-center text-sm text-muted-foreground">{loading ? tr('加载中…') : emptyMessage}</p>}
      {!error && <AdminMobilePagination label={paginationLabel} page={page} pageCount={pageCount} onPageChange={changePage} disabled={loading} />}
    </> : <AdminList label={label} columns={columns} rows={rows} rowKey={rowKey} loading={loading} errorMessage={error && tr(error.message)}
      onRetry={refresh} emptyMessage={emptyMessage} renderCells={(row) => columns.map((column) => column.actions
        ? <AdminListActions key={column.label}>{column.value(row)}</AdminListActions>
        : <TableCell key={column.label}>{column.value(row)}</TableCell>)} />)}
  </section>;
}

export function AuthorizationBadge({ state }: { state?: Authorization }) {
  return <Badge variant={state === 'expired' ? 'destructive' : state === 'authorized' ? 'secondary' : 'outline'}>
    {state === 'authorized' ? tr('已授权') : state === 'expired' ? tr('授权失效') : state === 'unknown' ? tr('待确认') : tr('未绑定账号')}
  </Badge>;
}

export function Timestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()} className="whitespace-nowrap tabular-nums">
    {new Intl.DateTimeFormat(getUiLanguage(), { dateStyle: 'medium', timeStyle: 'short' }).format(value)}
  </time>;
}
