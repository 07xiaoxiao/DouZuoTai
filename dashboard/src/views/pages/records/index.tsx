import { tr } from '@/context/language/locale';
import { useLayoutEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { AdminList } from '@/components/admin/admin-list';
import { AdminListFilter, AdminListToolbar, AdminMobilePagination } from '@/components/admin/admin-list-toolbar';
import { TableCell } from '@/components/ui/table';
import { formatAdminTime, adminRequest } from '@/lib/admin-request';
import { productName } from '@/lib/product-brand';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatRecordCount, MobileRecordMessage, MobileRecordsToolbar, MobileRecordStatus, MobileRecordTime } from './mobile-records';
import './records.css';

type RecordKind = 'requests' | 'operations';
type RecordRow = { id: number; timestamp: number; method: string; path: string; target: string; status: number; elapsed: number };
type Result = { rows: RecordRow[]; total: number; page: number };

const layouts = {
  requests: {
    searchLabel: tr("搜索请求路径或请求方法"),
    columns: [
      { label: tr("请求时间"), width: '180px', className: 'pl-4!' },
      { label: tr("请求方法"), width: '100px' },
      { label: tr("请求路径") },
      { label: tr("状态码"), width: '100px' },
      { label: tr("耗时"), width: '100px' },
    ],
  },
  operations: {
    searchLabel: tr("搜索操作路径、对象 ID 或状态码"),
    columns: [
      { label: tr("操作时间"), width: '180px', className: 'pl-4!' },
      { label: tr("操作人"), width: '140px' },
      { label: tr("操作内容") },
      { label: tr("操作对象") },
      { label: tr("结果"), width: '100px' },
    ],
  },
};
const statusOptions = { success: tr("成功"), failure: tr("失败") };
const pageSize = 20;
const getRecords = (url: string) => adminRequest<Result>(url);
const operationNames: Record<string, string> = {
  'POST /local/login': tr('登录 {0}', [productName]), 'POST /local/logout': tr('退出 {0}', [productName]), 'POST /local/users': tr("新增用户"),
  'PATCH /local/users': tr("编辑用户"), 'DELETE /local/users': tr("删除用户"),
};

export default function RecordsPage({ kind }: { kind: RecordKind }) {
  const mobile = useIsMobile();
  const pageStart = useRef<HTMLElement>(null);
  const scrollAfterPaging = useRef(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { columns, searchLabel } = layouts[kind];
  const isRequest = kind === 'requests';
  const name = tr(isRequest ? '请求记录' : '操作记录');
  const paginationLabel = tr('{0}分页', [name]);
  const listLabel = tr('{0}列表', [name]);
  const empty = query || status ? tr("没有符合条件的记录") : tr('暂无{0}', [name]);
  const params = new URLSearchParams({ q: query.trim(), result: status, page: String(page) });
  const { data, error, isLoading, mutate } = useSWR(
    '/api/local-admin/activity/' + kind + '?' + params, getRecords, { refreshInterval: 8000, keepPreviousData: mobile },
  );
  const currentPage = !isLoading ? data?.page ?? page : page;
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));
  const offset = (currentPage - 1) * pageSize;
  const rows = data?.rows ?? [];

  useLayoutEffect(() => {
    if (isLoading || !scrollAfterPaging.current) return;
    scrollAfterPaging.current = false;
    pageStart.current?.scrollIntoView({ block: 'start' });
  }, [currentPage, isLoading]);

  function changeQuery(value: string) {
    setQuery(value);
    setPage(1);
  }

  function changePage(next: number) {
    scrollAfterPaging.current = mobile;
    setPage(next);
  }

  function operationDetails(row: RecordRow) {
    return {
      actor: row.path.startsWith('/local/') ? tr('{0} 管理员', [productName]) : tr("服务管理员"),
      action: operationNames[row.method + ' ' + row.path] ?? row.method + ' ' + row.path,
      target: row.target || row.path,
      result: (row.status < 400 ? tr("成功") : tr("失败")) + ' · ' + row.status,
    };
  }

  function cells(row: RecordRow) {
    const stamp = formatAdminTime(row.timestamp);
    if (isRequest) return [stamp, row.method, row.path, String(row.status), row.elapsed + ' ms'];
    const { actor, action, target, result } = operationDetails(row);
    return [stamp, actor, action, target, result];
  }
  const filter = <AdminListFilter label={tr("筛选结果")} allLabel={tr("全部状态")} value={status} options={statusOptions}
    size={mobile ? 'sm' : 'default'} onChange={(value) => { setStatus(value); setPage(1); }} />;

  return (
    <section aria-label={name} className="records-page mobile-record-page" ref={pageStart}
      data-mobile-paging={mobile && !error && pageCount > 1}>
      {mobile ? <>
        <MobileRecordsToolbar label={searchLabel} value={query} onChange={changeQuery} filter={filter}
          count={!isLoading && !error && data ? tr("{0} 条记录", [formatRecordCount(data.total)]) : ''} />
        {error || (isLoading && !data) || !rows.length ? <MobileRecordMessage error={error?.message}
          loading={isLoading} empty={empty} retry={() => void mutate()} />
          : <ul className="mobile-record-list" aria-label={listLabel} aria-busy={isLoading}>
            {rows.map((row) => {
              const tone = row.status < 400 ? 'success' : 'failure';
              if (isRequest) return <li key={row.id}>
                <div className="mobile-record-title">
                  <span className="mobile-record-tag font-mono">{row.method}</span>
                  <code>{row.path}</code>
                  <MobileRecordStatus tone={tone}><code>{row.status}</code></MobileRecordStatus>
                </div>
                <div className="mobile-record-meta">
                  <MobileRecordTime value={row.timestamp} />
                  <span>{tr("耗时 {0}", [formatRecordCount(row.elapsed) + ' ms'])}</span>
                </div>
              </li>;
              const { actor, action, target, result } = operationDetails(row);
              return <li key={row.id}>
                <div className="mobile-record-title">
                  <strong>{action}</strong>
                  <MobileRecordStatus tone={tone}>{result}</MobileRecordStatus>
                </div>
                <dl className="mobile-record-details">
                  <dt>{tr("操作人")}</dt><dd>{actor}</dd>
                  <dt>{tr("操作对象")}</dt><dd className="font-mono">{target}</dd>
                </dl>
                <div className="mobile-record-meta mobile-operation-time"><MobileRecordTime value={row.timestamp} /></div>
              </li>;
            })}
          </ul>}
        {!error && <AdminMobilePagination label={paginationLabel} page={Math.min(currentPage, pageCount)}
          pageCount={pageCount} onPageChange={changePage} disabled={isLoading} />}
      </> : <>
      <div className="records-toolbar">
        <AdminListToolbar searchLabel={searchLabel} query={query}
          onSearch={() => void mutate()}
          onQueryChange={changeQuery}
          paginationLabel={paginationLabel} page={currentPage} size={pageSize} total={data?.total ?? 0}
          offset={offset} visible={rows.length} onPageChange={setPage} disabled={isLoading}>
          {filter}
        </AdminListToolbar>
      </div>
      <AdminList label={listLabel} columns={columns} rows={rows} rowKey={(row) => row.id}
        className="min-w-[660px]" loading={isLoading} errorMessage={error?.message} onRetry={() => void mutate()}
        emptyMessage={empty}
        renderCells={(row) => cells(row).map((cell, index) => (
          <TableCell key={columns[index].label} className={index === 0 ? 'truncate pl-4!' : 'truncate'} title={cell}>
            {cell}
          </TableCell>
        ))}
      />
      </>}
    </section>
  );
}
