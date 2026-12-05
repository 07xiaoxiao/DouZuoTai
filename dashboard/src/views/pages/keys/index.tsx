import { getUiLanguage, tr } from '@/context/language/locale';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import useSWR from 'swr';
import { AdminList, AdminListActions } from '@/components/admin/admin-list';
import { AdminListFilter, AdminListToolbar, AdminMobilePagination } from '@/components/admin/admin-list-toolbar';
import { MuseActionDialogFooter } from '@/components/admin/muse-action-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useIsMobile } from '@/hooks/use-mobile';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TableCell } from '@/components/ui/table';

import './keys.css';

const endpoint = '/api/local-admin/client-keys';
const models = ['muse-spark', 'muse-image', 'muse-video'] as const;
type ClientKey = {
  id: string;
  label: string;
  suffix: string;
  enabled: boolean;
  last_used: number | null;
  usage: Record<(typeof models)[number], number>;
};

const columns = [
  { label: tr("名称"), width: '16%', className: 'pl-4!' },
  { label: 'API Key', width: '16%' },
  { label: tr("状态"), width: '10%' },
  ...models.map((model) => ({ label: model, width: '10%', className: 'key-model-cell' })),
  { label: tr("最近调用"), width: '15%' },
  { label: tr("操作"), actions: true },
];
const statusOptions = { enabled: tr("启用"), disabled: tr("停用") };
const pageSize = 20;
const dates = new Intl.DateTimeFormat(getUiLanguage(), {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const numbers = new Intl.NumberFormat(getUiLanguage());

function KeyStatus({ enabled }: { enabled: boolean }) {
  return <span className="inline-flex items-center gap-2">
    <span className="key-status-dot" data-enabled={enabled} aria-hidden="true" />
    {enabled ? tr("启用") : tr("停用")}
  </span>;
}

const lastUsed = (key: ClientKey) => key.last_used ? dates.format(key.last_used * 1000) : '—';

async function keyRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const reason: unknown = data?.error ?? data?.detail;
    throw new Error(typeof reason === 'string' ? reason : tr("暂时无法处理 Key，请重试。"));
  }
  return data as T;
}

function GenerateKeyDialog({ trigger, close, created }: { trigger: HTMLElement; close: () => void; created: () => void }) {
  const [pending, setPending] = useState(false);
  const [plainKey, setPlainKey] = useState('');
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const label = String(new FormData(event.currentTarget).get('label') ?? '').trim();
    if (!label) {
      setError(tr("请输入 Key 名称。"));
      return;
    }
    setPending(true);
    setError('');
    try {
      const result = await keyRequest<{ key: string }>(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }),
      });
      setPlainKey(result.key);
      created();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr("生成 Key 失败。"));
    } finally {
      setPending(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(plainKey);
      setCopyMessage(tr("已复制"));
    } catch {
      setCopyMessage(tr("请手动复制"));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) close(); }}>
      <DialogContent className="generate-key-dialog" overlayClassName="generate-key-backdrop"
        showCloseButton={false} finalFocus={() => trigger}>
        <DialogHeader>
          <DialogTitle>{plainKey ? tr("Key 已生成") : tr("生成 Key")}</DialogTitle>
          <DialogDescription className={plainKey ? undefined : 'sr-only'}>
            {plainKey ? tr("完整 Key 只在这里显示一次，请复制保存。") : tr("为客户端生成独立的 API Key")}
          </DialogDescription>
        </DialogHeader>
        {plainKey ? (
          <>
            <div className="generate-key-fields">
              <code className="generated-key-value">{plainKey}</code>
              <span className="text-xs text-muted-foreground" role="status">{copyMessage}</span>
            </div>
            <MuseActionDialogFooter>
              <DialogClose render={<Button variant="outline" />}>{tr("完成")}</DialogClose>
              <Button type="button" onClick={() => void copy()}>{tr("复制 Key")}</Button>
            </MuseActionDialogFooter>
          </>
        ) : (
          <form onSubmit={generate} autoComplete="off">
            <div className="generate-key-fields">
              <Label htmlFor="client-key-name">{tr("Key 名称")}</Label>
              <Input id="client-key-name" name="label" maxLength={64} placeholder={tr("输入客户端或用途名称")} required disabled={pending} />
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            </div>
            <MuseActionDialogFooter>
              <DialogClose render={<Button type="button" variant="outline" disabled={pending} />}>{tr("取消")}</DialogClose>
              <Button type="submit" disabled={pending}>{pending ? tr("生成中…") : tr("生成 Key")}</Button>
            </MuseActionDialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function KeysPage() {
  const mobile = useIsMobile();
  const listStart = useRef<HTMLDivElement>(null);
  const scrollAfterPaging = useRef(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const [pendingKey, setPendingKey] = useState('');
  const [actionError, setActionError] = useState('');
  const { data, error, isLoading, mutate } = useSWR<{ keys: ClientKey[] }>(endpoint, keyRequest, { refreshInterval: 5000 });
  const keys = data?.keys ?? [];
  const needle = query.trim().toLowerCase();
  const filtered = keys.filter((key) => key.label.toLowerCase().includes(needle)
    && (!status || key.enabled === (status === 'enabled')));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * pageSize;
  const rows = filtered.slice(offset, offset + pageSize);
  const emptyMessage = keys.length ? tr("没有符合条件的 Key") : tr("暂无客户端 Key");

  useLayoutEffect(() => {
    if (!scrollAfterPaging.current) return;
    scrollAfterPaging.current = false;
    listStart.current?.scrollIntoView({ block: 'start' });
  }, [currentPage]);

  function changePage(next: number) {
    scrollAfterPaging.current = mobile;
    setPage(next);
  }

  async function setEnabled(key: ClientKey) {
    if (pendingKey) return;
    setPendingKey(key.id);
    setActionError('');
    try {
      await keyRequest<ClientKey>(endpoint + '/' + key.id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: !key.enabled }),
      });
      await mutate();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : tr("更新 Key 状态失败。"));
    } finally {
      setPendingKey('');
    }
  }

  const statusFilter = <AdminListFilter label={tr("筛选 Key 状态")} allLabel={tr("全部状态")} value={status} options={statusOptions}
    onChange={(value) => { setStatus(value); setPage(1); }} />;
  const generateKey = <Button size="sm" onClick={(event) => setTrigger(event.currentTarget)}>
    <Plus className="size-4" />{tr("生成 Key")}
  </Button>;
  const changeQuery = (value: string) => { setQuery(value); setPage(1); };
  const keyAction = (key: ClientKey) => (
    <Button type="button" variant="ghost" size="sm" disabled={Boolean(pendingKey)}
      aria-label={(key.enabled ? tr("停用 ") : tr("启用 ")) + key.label} onClick={() => void setEnabled(key)}>
      {pendingKey === key.id ? tr("处理中…") : key.enabled ? tr("停用") : tr("启用")}
    </Button>
  );

  return (
    <section aria-label={tr("Key 管理")} className="client-keys-page" data-mobile-pagination={mobile && pageCount > 1}>
      {mobile ? <div className="client-keys-toolbar key-mobile-toolbar">
        <div className="key-mobile-search">
          <AdminListToolbar searchLabel={tr("搜索 Key 名称")} query={query} onQueryChange={changeQuery} />
          {generateKey}
        </div>
        <div className="key-mobile-filter" ref={listStart}>
          {statusFilter}
          <span className="text-xs text-muted-foreground">{tr("{0} 个 Key", [numbers.format(filtered.length)])}</span>
        </div>
      </div> :
      <div className="client-keys-toolbar flex flex-wrap justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <AdminListToolbar searchLabel={tr("搜索 Key 名称")} query={query}
            onQueryChange={changeQuery}
            paginationLabel={tr("Key 列表分页")} page={currentPage} size={pageSize} total={filtered.length}
            offset={offset} visible={rows.length} onPageChange={setPage}>
            {statusFilter}
          </AdminListToolbar>
        </div>
        {generateKey}
      </div>}
      {actionError && <p className="mb-3 text-sm text-destructive" role="alert">{actionError}</p>}
      {mobile ? <>
        {error ? <div className="key-mobile-message" role="alert">
          <p>{error.message}</p><Button variant="outline" size="sm" onClick={() => void mutate()}>{tr("重试")}</Button>
        </div> : isLoading ? <p className="key-mobile-message" role="status">{tr("正在加载")}{tr("客户端 API Key 列表")}…</p>
          : !rows.length ? <p className="key-mobile-message">{emptyMessage}</p>
          : <ul className="key-mobile-list" aria-label={tr("客户端 API Key 列表")}>
            {rows.map((key) => <li key={key.id} className="key-mobile-row">
              <div className="key-mobile-identity">
                <div className="min-w-0">
                  <p className="truncate font-semibold" title={key.label}>{key.label}</p>
                  <div className="key-mobile-meta">
                    <KeyStatus enabled={key.enabled} />
                    <code aria-label={tr("Key 尾号 ") + key.suffix}>•••• {key.suffix}</code>
                  </div>
                </div>
                {keyAction(key)}
              </div>
              <dl className="key-mobile-usage" aria-label={tr("按模型调用次数")}>
                {models.map((model) => <div key={model}>
                  <dt>{model}</dt><dd>{numbers.format(key.usage[model])}</dd>
                </div>)}
              </dl>
              <p className="key-mobile-last-used">{tr("最近调用")} <span>{lastUsed(key)}</span></p>
            </li>)}
          </ul>}
        {!error && !isLoading && <AdminMobilePagination label={tr("Key 列表分页")} page={currentPage}
          pageCount={pageCount} onPageChange={changePage} />}
      </> : <AdminList label={tr("客户端 API Key 列表")} columns={columns}
        columnGroup={{ label: tr("按模型调用次数"), start: 3, count: models.length, title: tr("成功响应和已受理的生成请求计数，任务查询不计。") }}
        className="min-w-[820px]" rows={rows} rowKey={(key) => key.id} loading={isLoading}
        errorMessage={error?.message} onRetry={() => void mutate()}
        emptyMessage={emptyMessage}
        renderCells={(key) => (
          <>
            <TableCell className="truncate pl-4! font-medium" title={key.label}>{key.label}</TableCell>
            <TableCell className="font-mono" aria-label={tr("Key 尾号 ") + key.suffix}>•••• {key.suffix}</TableCell>
            <TableCell><KeyStatus enabled={key.enabled} /></TableCell>
            {models.map((model) => <TableCell key={model} className="key-model-cell tabular-nums">{numbers.format(key.usage[model])}</TableCell>)}
            <TableCell className="text-muted-foreground">{lastUsed(key)}</TableCell>
            <AdminListActions>{keyAction(key)}</AdminListActions>
          </>
        )} />}
      {trigger && <GenerateKeyDialog trigger={trigger} close={() => setTrigger(null)} created={() => {
        setQuery('');
        setStatus('');
        setPage(1);
        void mutate();
      }} />}
    </section>
  );
}
