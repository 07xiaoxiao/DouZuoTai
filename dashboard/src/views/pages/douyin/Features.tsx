import { tr } from '@/context/language/locale';
import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useRouteLoaderData, useSearchParams } from 'react-router';
import useSWR from 'swr';
import { ExternalLink, Search, Send } from 'lucide-react';
import { toast } from 'sonner';
import { AdminListFilter } from '@/components/admin/admin-list-toolbar';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { bindingKey, douyinRequest, localizeDouyinError, type DouyinBinding } from '@/lib/douyin-admin';
import { douyinOperations, featurePages, normalizeFeatureFields, retiredFeatureLabel, type FeatureField, type FeatureGroup, type FeatureQuery, type FeatureRow } from '@/lib/douyin-features';
import { FetchError, ManagementList, Timestamp, type ListColumn } from './shared';

type Parameters = Record<string, string>;

function availability(binding: DouyinBinding | undefined) {
  if (!binding) return tr('暂无已绑定的抖音账号');
  if (binding.account.authorization !== 'authorized') return tr('请在客户端完成抖音授权');
  if (!binding.online) return tr('绑定设备离线，请打开客户端');
  if (binding.cliStatus !== 'ready') return tr('绑定设备上的抖音 CLI 暂不可用');
  if (!binding.featuresSupported) return tr('请更新绑定设备上的 Windows 客户端');
  return '';
}

export default function FeaturesPage({ group, operationParam = 'op', fixedVideoId }: {
  group: FeatureGroup; operationParam?: string; fixedVideoId?: string;
}) {
  const { readable, modifiable } = useRouteLoaderData('admin-shell') as { readable: string[]; modifiable: string[] };
  const [params, setParams] = useSearchParams();
  const { state: locationState } = useLocation();
  const path = '/features/' + group;
  const canWrite = modifiable.includes(featurePages[group].path);
  const operations = Object.entries(douyinOperations).filter(([, operation]) =>
    operation.group === group && (operation.retired || !operation.write || canWrite));
  const selected = operations.find(([key]) => key === params.get(operationParam))
    ?? operations.find(([, operation]) => !operation.retired) ?? operations[0];
  const [operationId, operation] = selected ?? [];
  const { data, error, isLoading, mutate } = useSWR<{ records: DouyinBinding[] }, Error>(
    operation && !operation.retired ? path + '/accounts' : null, douyinRequest, { refreshInterval: 15_000 });
  const accounts = data?.records ?? [];
  const preferred = params.get('device');
  const preferredAccount = params.get('account');
  const binding = preferred
    ? accounts.find((entry) => entry.deviceId === preferred && (!preferredAccount || entry.account.id === preferredAccount))
    : accounts.find((entry) => !availability(entry)) ?? accounts[0];
  const initial = Object.fromEntries((operation?.fields ?? []).map((field) => [field.id,
    (field.id === 'videoId' ? fixedVideoId : undefined) ?? params.get(field.id)
      ?? (field.id === 'visibility' ? '1' : Object.keys(field.options ?? {})[0]) ?? '']));
  function set(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true, state: locationState });
  }
  if (!operationId || !operation) return <p className="text-sm text-muted-foreground">{tr('访问受限')}</p>;
  const operationSelector = <AdminListFilter label={tr("操作")} allLabel={tr("选择操作")} value={operationId}
    options={Object.fromEntries(operations.map(([key, entry]) => [key, entry.retired
      ? tr('{0} · 官方已下架', [tr(entry.label)]) : entry.label]))} onChange={(value) => set(operationParam, value)} />;
  if (operation.retired) return <section aria-label={tr(featurePages[group].label)} className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center gap-2">
      {operationSelector}
      <Badge variant="outline">{tr(retiredFeatureLabel)}</Badge>
    </div>
    <p className="text-sm text-muted-foreground">{tr('当前官方 CLI 不提供此操作。')}</p>
  </section>;
  if (error) return <FetchError error={error} retry={() => void mutate()} />;
  if (isLoading) return <p className="text-sm text-muted-foreground" role="status">{tr("读取抖音账号中…")}</p>;
  return <FeatureRunner key={JSON.stringify([operationId, binding?.deviceId, binding?.account.id, initial])}
    group={group} operationId={operationId} binding={binding} initial={initial} readable={readable}
    fixedVideoId={fixedVideoId} refreshAccounts={() => void mutate()}
    operationSelector={operationSelector}
    accountSelector={<AdminListFilter label={tr("抖音账号")} allLabel={tr("选择抖音账号")} className="douyin-account-select" value={binding ? bindingKey(binding) : ''}
      options={Object.fromEntries(accounts.map((entry) => [bindingKey(entry),
        accounts.length === 1 ? entry.account.nickname : `${entry.account.nickname} · ${entry.deviceName}`]))}
      onChange={(value) => {
        const entry = accounts.find((candidate) => bindingKey(candidate) === value);
        const next = new URLSearchParams(params);
        next.delete('device');
        next.delete('account');
        if (entry) { next.set('device', entry.deviceId); next.set('account', entry.account.id); }
        setParams(next, { replace: true, state: locationState });
      }} />} />;
}

function FeatureRunner({ group, operationId, binding, initial, readable, fixedVideoId, refreshAccounts, operationSelector, accountSelector }: {
  group: FeatureGroup; operationId: string; binding?: DouyinBinding; initial: Parameters; readable: string[];
  fixedVideoId?: string;
  refreshAccounts: () => void; operationSelector: ReactNode; accountSelector: ReactNode;
}) {
  const operation = douyinOperations[operationId];
  const endpoint = '/features/' + group;
  const [fields, setFields] = useState(initial);
  const [confirmed, setConfirmed] = useState<Parameters>();
  const [active, setActive] = useState<FeatureQuery>();
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState('');
  const { data, error: pollError, mutate } = useSWR<FeatureQuery, Error>(active ? `${endpoint}/${active.id}` : null, douyinRequest, {
    refreshInterval: (last) => !last || last.status === 'queued' || last.status === 'running' ? 1500 : 0,
    revalidateOnFocus: false,
  });
  const query = data ?? active;
  const loading = sending || query?.status === 'queued' || query?.status === 'running';
  const unavailable = availability(binding);
  const issue = pollError ?? (formError || query?.error ? new Error(localizeDouyinError(formError || query?.error || '')) : undefined);
  function change(name: string, value: string) { setFields((state) => ({ ...state, [name]: value })); }

  async function run(values: Parameters) {
    if (!binding || unavailable || loading) return;
    setConfirmed(undefined);
    setFormError('');
    setSending(true);
    setActive(undefined);
    try {
      setActive(await douyinRequest<FeatureQuery>(endpoint, 'POST', {
        deviceId: binding.deviceId, accountId: binding.account.id, operation: operationId, fields: values, confirmed: Boolean(operation.write),
      }));
    } catch (failure) { setFormError(failure instanceof Error ? failure.message : tr('操作未完成，请重试。')); }
    finally { setSending(false); }
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!binding || unavailable || loading) return;
    const values = normalizeFeatureFields(operation, fields);
    if (!values) { setFormError(tr('请填写有效的查询参数。作品链接需要包含数字作品 ID。')); return; }
    setFormError('');
    if (operation.write) setConfirmed(values);
    else void run(values);
  }

  const title = tr(featurePages[group].label);
  const localizedRowTitle = (row: FeatureRow) => operation.write || group === 'avatar' ? tr(row.title) : row.title;
  const columns: ListColumn<FeatureRow>[] = [
    { label: tr('内容'), value: (row) => <div className="grid min-w-0 gap-1">
      {row.url ? <a href={row.url} target="_blank" rel="noreferrer" className="inline-flex items-baseline gap-1 whitespace-normal hover:underline">
        <span>{localizedRowTitle(row)}</span><ExternalLink className="size-3 shrink-0" aria-hidden="true" />
      </a> : <strong className="whitespace-normal font-medium">{localizedRowTitle(row)}</strong>}
      {row.subtitle && row.subtitle !== row.title && <span className="whitespace-normal text-xs text-muted-foreground">
        {operation.write ? tr(row.subtitle) : row.subtitle}</span>}
      {group === 'comments' && row.id && <span className="select-all text-xs text-muted-foreground">{row.id}</span>}
      {row.text && row.text !== row.title && <details className="whitespace-normal text-xs"><summary className="cursor-pointer text-muted-foreground">{tr("查看正文")}</summary>
        <p className="mt-1 max-h-68 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed">{row.text}</p></details>}
    </div> },
    { label: tr('时间'), width: '166px', value: (row) => row.time ? <Timestamp value={row.time} /> : '—' },
    { label: tr('指标与状态'), width: '30%', value: (row) => row.facts.length ? <dl className="flex flex-wrap gap-x-3 gap-y-1 whitespace-normal">
      {row.facts.map(({ label, value }) => <div key={label} className="inline-flex items-baseline gap-1"><dt className="text-xs text-muted-foreground">{tr(label)}</dt><dd>{value}</dd></div>)}
    </dl> : '—' },
  ];
  const canOpenDetails = readable.includes(featurePages.detail.path) && group === 'history' && ['historyVideo', 'likes', 'favorites'].includes(operationId);
  const canOpenReplies = group === 'comments' && operationId === 'comments' && Boolean(fields.videoId.trim());
  if (operation.localMedia) columns.push({ label: tr('操作'), width: '128px', actions: true, value: (row) => row.text &&
    <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(row.text)
      .then(() => toast.success(tr('已复制媒体 ID'))).catch(() => toast.error(tr('无法访问剪贴板，请打开正文复制。')))}>{tr("复制媒体 ID")}</Button> });
  if (canOpenDetails || canOpenReplies) columns.push({ label: tr('操作'), width: '115px', actions: true, value: (row) => {
    if (!/^\d{8,24}$/.test(row.id)) return null;
    const params = new URLSearchParams({ device: binding?.deviceId ?? '', account: binding?.account.id ?? '',
      [canOpenReplies ? 'commentOp' : 'op']: canOpenReplies ? 'replies' : 'workDetail',
      videoId: canOpenReplies ? fields.videoId : row.id, ...(canOpenReplies ? { commentId: row.id } : {}) });
    return <Button variant="ghost" size="sm" nativeButton={false} render={<Link to={`${featurePages.detail.path}?${params}`} />}>{canOpenReplies ? tr('查看回复') : tr('作品详情')}</Button>;
  } });

  const editableFields = fixedVideoId ? operation.fields.filter(({ id }) => id !== 'videoId') : operation.fields;
  const primaryField = !operation.write ? editableFields.find((field) => field.kind !== 'choice') : undefined;
  const enabled = !unavailable && !loading;
  const status = loading && !issue ? query?.status === 'running' ? tr('设备正在执行…') : tr('等待绑定设备…') : '';
  function fieldControl(field: FeatureField, inline: boolean) {
    const id = 'douyin-' + group + '-' + field.id;
    const update = (value: string) => change(field.id, value);
    const inputProps = { id, value: fields[field.id] ?? '', required: !field.optional,
      maxLength: field.max ?? 400, onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(event.target.value) };
    const control = field.kind === 'choice' ? <AdminListFilter label={field.label} allLabel={field.label} value={fields[field.id] ?? ''}
      options={field.options ?? {}} onChange={(value) => update(value || Object.keys(field.options ?? {})[0])} />
      : field.kind === 'textarea' ? <Textarea {...inputProps} className="douyin-feature-textarea" />
      : <Input {...inputProps} aria-label={tr(field.label)} placeholder={inline ? tr(field.label) : undefined} className={inline ? 'douyin-feature-inline-input' : 'rounded-none'} />;
    return inline ? <div key={id} className="douyin-feature-filter">{control}</div>
      : <div key={id} className="douyin-feature-field">
        {field.kind === 'choice' ? <span className="text-sm font-medium">{tr(field.label)}</span> : <Label htmlFor={id}>{tr(field.label)}</Label>}
        {control}
      </div>;
  }

  return <section className="douyin-feature-page" aria-label={title}>
    <ManagementList label={tr('{0}结果', [title])} columns={columns} records={query?.rows ?? []} rowKey={(row) => `${row.id}:${row.title}:${row.time}`}
      searchText={(row) => [row.title, row.subtitle, row.text].join(' ')}
      toolbarInput={primaryField ? { label: tr(primaryField.label), value: fields[primaryField.id] ?? '', maxLength: primaryField.max ?? 400,
        onChange: (value) => change(primaryField.id, value) } : undefined}
      empty={query?.status === 'done' ? tr('抖音没有返回可显示的记录') : unavailable || tr('暂无查询结果')} loading={Boolean(loading) && !issue}
      error={issue} refresh={() => { refreshAccounts(); if (active) void mutate(); }}
      filter={<>{operationSelector}{!operation.write && editableFields.filter((field) => field !== primaryField).map((field) => fieldControl(field, true))}{accountSelector}</>}
      onToolbarSubmit={operation.write ? undefined : () => submit()}
      showTable={!operation.write || Boolean(active || issue)} showRefresh={Boolean(operation.write && active)}
      actions={!operation.write && <Button type="button" size="sm" disabled={!enabled} onClick={() => submit()}><Search />{tr("查询")}</Button>}
      belowToolbar={<>
        {operation.write && <form className="douyin-feature-form" onSubmit={submit}>
          <h2>{tr(operation.label)}</h2>
          {editableFields.map((field) => fieldControl(field, false))}
          {operation.localMedia && <p>{tr('确认后，在绑定的 Windows 客户端选择{0}。上传成功后会显示媒体 ID。',
            [operation.localMedia === 'video' ? tr('视频文件') : tr('封面图片')])}</p>}
          {unavailable && <p>{unavailable}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="sm" className="rounded-none" disabled={!enabled}><Send />{tr("预览并确认")}</Button>
            {status && <span role="status" className="text-xs text-muted-foreground">{status}</span>}
          </div>
        </form>}
        {!operation.write && status && <p role="status" className="douyin-feature-status">{status}</p>}
      </>} />
    {confirmed && <Dialog open onOpenChange={(open) => { if (!open) setConfirmed(undefined); }}>
      <DialogContent className="rounded-none sm:max-w-lg" showCloseButton={false}>
        <DialogHeader><DialogTitle>{tr('确认操作：{0}', [tr(operation.label)])}</DialogTitle><DialogDescription>
          {tr('将以 {0} 的身份在抖音执行此操作。', [binding?.account.nickname ?? ''])}
        </DialogDescription></DialogHeader>
        <dl className="grid gap-2">{operation.fields.map(({ id, label }) => <div className="grid gap-1" key={id}>
          <dt className="text-xs text-muted-foreground">{tr(label)}</dt><dd className="whitespace-pre-wrap break-all">{operation.fields.find((field) => field.id === id)?.options
            ? tr(operation.fields.find((field) => field.id === id)?.options?.[confirmed[id]] ?? confirmed[id]) : confirmed[id] || tr('未填写')}</dd>
        </div>)}</dl>
        <Alert className="rounded-none"><AlertDescription>{tr("如果没有收到结果，先在抖音核对，再决定是否重新发送。")}</AlertDescription></Alert>
        <DialogFooter className="rounded-none"><Button variant="outline" className="rounded-none" onClick={() => setConfirmed(undefined)}>{tr("取消")}</Button>
          <Button className="rounded-none" onClick={() => void run(confirmed)}>{tr("确认执行")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </section>;
}
