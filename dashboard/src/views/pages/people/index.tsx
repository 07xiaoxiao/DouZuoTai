import { getUiLanguage, tr } from '@/context/language/locale';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Search } from 'lucide-react';
import useSWR, { useSWRConfig } from 'swr';
import { Button } from '@/components/ui/button';
import { Sheet, SheetFooter } from '@/components/ui/sheet';
import { AdminEditSheet } from '@/components/admin/admin-edit-sheet';
import { AdminList, AdminListActions } from '@/components/admin/admin-list';
import { AdminListFilter, AdminListToolbar, AdminMobilePagination } from '@/components/admin/admin-list-toolbar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { TableCell } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import './people.css';

type Kind = 'users' | 'employees';
type Status = 'active' | 'inactive';
type Person = {
  id: number;
  name: string;
  account: string;
  contact: string;
  department: string;
  position: string;
  status: Status;
  created_at: string;
};
type PeopleResult = { records: Person[]; total: number };

const pageSize = 20;
const statuses = { active: tr("启用"), inactive: tr("停用") } as const;
const dates = new Intl.DateTimeFormat(getUiLanguage(), {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const mobileDates = new Intl.DateTimeFormat(getUiLanguage(), {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const integer = new Intl.NumberFormat(getUiLanguage());

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || tr("暂时无法处理，请重试。"));
  return result as T;
}

function PersonEditor({ person, kind, trigger, close, onSaved }: {
  person: Person | null; kind: Kind; trigger: HTMLElement; close: () => void; onSaved: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const employee = kind === 'employees';
  const title = employee ? tr(person ? '编辑员工' : '新增员工') : tr(person ? '编辑用户' : '新增用户');
  const fields: { key: 'name' | 'account' | 'contact' | 'department' | 'position'; label: string; limit: number; required?: boolean }[] = [
    { key: 'name', label: employee ? tr("姓名") : tr("昵称"), limit: 60, required: true },
    { key: 'account', label: tr("账号"), limit: 64, required: true },
    { key: 'contact', label: tr("联系方式"), limit: 254 },
  ];
  if (employee) fields.push({ key: 'department', label: tr("部门"), limit: 60 }, { key: 'position', label: tr("岗位"), limit: 60 });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    setError('');
    try {
      await request('/api/local-admin/' + kind + (person ? '/' + person.id : ''), {
        method: person ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr("保存失败。"));
      setPending(false);
    }
  }

  return (
    <Sheet open onOpenChange={(open) => { if (!open && !pending) close(); }}>
      <AdminEditSheet title={title} description={tr("填写账号资料和状态")} saving={pending} finalFocus={() => trigger}>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={save}>
          <div className="grid flex-1 content-start gap-4 overflow-y-auto p-5">
          {fields.map((field) => (
            <div className="grid gap-2" key={field.key}>
              <Label htmlFor={'person-' + field.key}>{field.label}</Label>
              <Input id={'person-' + field.key} name={field.key} defaultValue={person?.[field.key]}
                required={field.required} maxLength={field.limit} disabled={pending} />
            </div>
          ))}
          <div className="grid gap-2">
            <Label htmlFor="person-status">{tr("状态")}</Label>
            <NativeSelect id="person-status" name="status" defaultValue={person?.status ?? 'active'} disabled={pending}>
              <NativeSelectOption value="active">{tr("启用")}</NativeSelectOption>
              <NativeSelectOption value="inactive">{tr("停用")}</NativeSelectOption>
            </NativeSelect>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <SheetFooter className="flex flex-row justify-end gap-2 border-t px-5 py-3">
            <Button type="button" variant="outline" disabled={pending} onClick={close}>{tr("取消")}</Button>
            <Button type="submit" disabled={pending}>{pending ? tr("保存中…") : tr("保存")}</Button>
          </SheetFooter>
        </form>
      </AdminEditSheet>
    </Sheet>
  );
}

export default function PeoplePage({ kind }: { kind: Kind }) {
  const employee = kind === 'employees';
  const smallViewport = useIsMobile();
  const mobile = smallViewport && !employee;
  const label = tr(employee ? '员工列表' : '用户列表');
  const paginationLabel = tr('{0}分页', [label]);
  const searchLabel = employee ? tr("搜索姓名、账号或部门") : tr("搜索昵称、账号或联系方式");
  const emptyMessage = tr(employee ? '暂无员工' : '暂无用户');
  const pageStart = useRef<HTMLElement>(null);
  const scrollAfterPaging = useRef(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [composing, setComposing] = useState(false);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ person: Person | null; trigger: HTMLElement } | null>(null);
  const endpoint = '/api/local-admin/' + kind;
  const params = new URLSearchParams({ q: search, status, page: String(page) });
  const { data, error, isLoading, mutate } = useSWR<PeopleResult>(endpoint + '?' + params, request, { keepPreviousData: mobile });
  const { mutate: mutatePeople } = useSWRConfig();
  const rows = data?.records ?? [];
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));
  const columns = [
    { label: employee ? tr("姓名") : tr("昵称"), className: 'pl-4!' },
    { label: tr("账号") },
    { label: tr("联系方式") },
    ...(employee ? [{ label: tr("部门") }, { label: tr("岗位") }] : []),
    { label: tr("状态"), width: '100px' },
    { label: tr("创建时间"), width: '160px' },
    { label: tr("操作"), width: '84px', actions: true },
  ];

  useEffect(() => {
    if (!mobile || composing || query.trim() === search) return;
    const timeout = window.setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [mobile, composing, query, search]);

  useLayoutEffect(() => {
    if (!scrollAfterPaging.current) return;
    scrollAfterPaging.current = false;
    pageStart.current?.scrollIntoView({ block: 'start' });
  }, [page]);

  useEffect(() => {
    if (!isLoading && !error && data && page > pageCount) setPage(pageCount);
  }, [data, error, isLoading, page, pageCount]);

  function submitSearch() {
    setSearch(query.trim());
    setPage(1);
  }

  function changePage(next: number) {
    scrollAfterPaging.current = true;
    setPage(next);
  }

  function saved() {
    setPage(1);
    if (!editor?.person) {
      setQuery('');
      setSearch('');
      setStatus('');
    }
    setEditor(null);
    void mutatePeople((key) => typeof key === 'string' && key.startsWith(endpoint + '?'), undefined, { revalidate: true });
  }

  const statusFilter = <AdminListFilter label={tr("筛选状态")} allLabel={tr("全部状态")} value={status} options={statuses}
    size={mobile ? 'sm' : 'default'} onChange={(value) => { setStatus(value); setPage(1); }} />;
  const addPerson = <Button size="sm" className={mobile ? 'rounded-none' : 'rounded-[3px]'}
    onClick={(event) => setEditor({ person: null, trigger: event.currentTarget })}>
    <Plus aria-hidden="true" className="size-4" />{tr(employee ? '新增员工' : '新增用户')}
  </Button>;
  const personStatus = (person: Person) => (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={person.status === 'active' ? 'size-1.5 rounded-full bg-emerald-600' : 'size-1.5 rounded-full bg-muted-foreground'} />
      {statuses[person.status]}
    </span>
  );

  return (
    <section aria-label={tr(employee ? '员工管理' : '用户管理')} ref={pageStart}
      className={mobile ? 'people-mobile' : undefined} data-mobile-pagination={mobile && !error && pageCount > 1}>
      {mobile ? <>
        <div className="people-mobile-toolbar">
          <div className="people-mobile-search">
            <form role="search" onSubmit={(event) => { event.preventDefault(); if (!composing) submitSearch(); }}>
              <label>
                <Search aria-hidden="true" />
                <input type="search" aria-label={searchLabel} placeholder={searchLabel} value={query} maxLength={32}
                  onChange={(event) => setQuery(event.target.value)} onCompositionStart={() => setComposing(true)}
                  onCompositionEnd={() => setComposing(false)} />
              </label>
            </form>
            {addPerson}
          </div>
          <div className="people-mobile-filter">
            {statusFilter}
            <span aria-live="polite">{!isLoading && !error && data ? tr("{0} 位用户", [integer.format(data.total)]) : ''}</span>
          </div>
        </div>
        {error ? <div className="people-mobile-message" role="alert">{error.message}{' '}
            <Button size="sm" variant="outline" onClick={() => void mutate()}>{tr("重试")}</Button></div>
          : isLoading ? <p className="people-mobile-message" role="status">{tr("加载中…")}</p>
          : rows.length ? <ul className="people-mobile-list" aria-label={label}>
            {rows.map((person) => (
              <li key={person.id}>
                <div className="people-row-heading">
                  <strong>{person.name}</strong>
                  <Button size="sm" variant="outline" aria-label={tr("编辑 {0}", [person.name])}
                    onClick={(event) => setEditor({ person, trigger: event.currentTarget })}>{tr("编辑")}</Button>
                </div>
                <dl className="people-row-details">
                  <dt>{tr("账号")}</dt><dd>{person.account}</dd>
                  <dt>{tr("联系方式")}</dt><dd>{person.contact || '—'}</dd>
                </dl>
                <div className="people-row-meta">
                  {personStatus(person)}
                  <time dateTime={person.created_at} title={dates.format(new Date(person.created_at))}>
                    {tr("创建于 {0}", [mobileDates.format(new Date(person.created_at))])}
                  </time>
                </div>
              </li>
            ))}
          </ul> : <p className="people-mobile-message">{emptyMessage}</p>}
        {!error && <AdminMobilePagination label={paginationLabel} page={Math.min(page, pageCount)}
          pageCount={pageCount} onPageChange={changePage} />}
      </> : <>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <AdminListToolbar searchLabel={searchLabel} query={query} onQueryChange={setQuery} onSearch={submitSearch}
            paginationLabel={paginationLabel} page={page} size={pageSize} total={data?.total ?? 0}
            offset={(page - 1) * pageSize} visible={rows.length} disabled={isLoading} onPageChange={setPage}>
            {statusFilter}
          </AdminListToolbar>
        </div>
        {addPerson}
      </div>
      <AdminList label={label} columns={columns} rows={rows} rowKey={(person) => person.id}
        className={employee ? 'min-w-[840px]' : 'min-w-[660px]'}
        loading={isLoading} errorMessage={error?.message} onRetry={() => void mutate()} emptyMessage={emptyMessage}
        renderCells={(person) => (
          <>
            <TableCell className="truncate pl-4! font-medium" title={person.name}>{person.name}</TableCell>
            <TableCell className="truncate" title={person.account}>{person.account}</TableCell>
            <TableCell className="truncate" title={person.contact}>{person.contact || '—'}</TableCell>
            {employee && <>
              <TableCell className="truncate" title={person.department}>{person.department || '—'}</TableCell>
              <TableCell className="truncate" title={person.position}>{person.position || '—'}</TableCell>
            </>}
            <TableCell>{personStatus(person)}</TableCell>
            <TableCell className="text-muted-foreground">{dates.format(new Date(person.created_at))}</TableCell>
            <AdminListActions>
              <Button size="sm" variant="ghost" onClick={(event) => setEditor({ person, trigger: event.currentTarget })}>{tr("编辑")}</Button>
            </AdminListActions>
          </>
        )} />
      </>}
      {editor && <PersonEditor person={editor.person} kind={kind} trigger={editor.trigger} close={() => setEditor(null)} onSaved={saved} />}
    </section>
  );
}
