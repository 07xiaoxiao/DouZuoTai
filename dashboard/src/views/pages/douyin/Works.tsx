import { tr } from '@/context/language/locale';
import { useState, type ReactNode } from 'react';
import { Link, useRouteLoaderData, useSearchParams } from 'react-router';
import useSWR from 'swr';
import { ExternalLink, Search } from 'lucide-react';
import { AdminListFilter } from '@/components/admin/admin-list-toolbar';
import { Button } from '@/components/ui/button';
import { bindingKey, douyinRequest, type DouyinBinding, type DouyinWork, type WorksQuery } from '@/lib/douyin-admin';
import { featurePages } from '@/lib/douyin-features';
import { FetchError, ManagementList, Timestamp, type ListColumn } from './shared';

const columns: ListColumn<DouyinWork>[] = [
  { label: tr('作品'), value: (work) => work.url
    ? <a href={work.url} target="_blank" rel="noreferrer" className="inline-flex items-baseline gap-1 whitespace-normal break-all hover:underline">
      <span>{work.title}</span><ExternalLink className="size-3 shrink-0" aria-hidden="true" />
    </a> : <span className="whitespace-normal break-all">{work.title}</span> },
  { label: tr('发布时间'), width: '170px', value: (work) => work.publishedAt ? <Timestamp value={work.publishedAt} /> : '—' },
  { label: tr('点赞'), width: '90px', value: (work) => <span className="tabular-nums">{work.likes ?? '—'}</span> },
  { label: tr('评论'), width: '90px', value: (work) => <span className="tabular-nums">{work.comments ?? '—'}</span> },
  { label: tr('分享'), width: '90px', value: (work) => <span className="tabular-nums">{work.shares ?? '—'}</span> },
];

function blocked(binding: DouyinBinding) {
  if (binding.account.authorization !== 'authorized') return tr('请在绑定的客户端完成抖音授权。');
  if (!binding.online) return tr('绑定设备离线，请打开客户端。');
  if (binding.cliStatus !== 'ready') return tr('绑定设备上的抖音 CLI 暂不可用。');
  if (!binding.worksSupported) return tr('请更新绑定设备上的 Windows 客户端。');
  return '';
}

function WorksList({ binding, selector, refresh }: { binding?: DouyinBinding; selector: ReactNode; refresh: () => void }) {
  const { readable } = useRouteLoaderData('admin-shell') as { readable: string[] };
  const [query, setQuery] = useState<WorksQuery>();
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const unavailable = binding ? blocked(binding) : tr('暂无已绑定的抖音账号');
  const { data: response, error: followError, mutate } = useSWR<WorksQuery, Error>(query ? `/works/${query.id}` : null, douyinRequest, {
    refreshInterval: (latest) => !latest || latest.status === 'queued' || latest.status === 'running' ? 1800 : 0,
    revalidateOnFocus: false,
  });
  const current = response ?? query;
  const loading = sending || current?.status === 'queued' || current?.status === 'running';
  const error = followError ?? (submitError || current?.error ? new Error(submitError || current?.error) : undefined);

  async function run() {
    if (!binding || unavailable || sending) return;
    setSending(true);
    setSubmitError('');
    setQuery(undefined);
    try {
      setQuery(await douyinRequest<WorksQuery>('/works', 'POST', { deviceId: binding.deviceId, accountId: binding.account.id }));
    } catch (failure) {
      setSubmitError(failure instanceof Error ? failure.message : tr('无法发起查询，请重试。'));
    } finally { setSending(false); }
  }

  const visibleColumns = [...columns];
  if (readable.some((route) => route === featurePages.detail.path || route === featurePages.comments.path)) visibleColumns.push({
    label: tr('操作'), width: '90px', actions: true, value: (work) => {
      const search = '?' + new URLSearchParams({ device: binding?.deviceId ?? '', account: binding?.account.id ?? '', videoId: work.id });
      return <Button size="sm" variant="ghost" nativeButton={false}
        render={<Link to={featurePages.detail.path + search} state={{ work }} />}>{tr("详情")}</Button>;
    },
  });
  return <ManagementList label={tr("作品列表")} columns={visibleColumns} records={current?.works ?? []} rowKey={(work) => work.id}
    searchLabel={tr("按作品标题筛选")} searchText={(work) => work.title}
    empty={current?.status === 'done' ? tr('抖音未返回已发布作品') : unavailable || tr('点击「查询作品」读取最近 20 条作品')}
    loading={Boolean(loading) && !error} error={error} refresh={() => { refresh(); if (query) void mutate(); }} filter={selector}
    actions={<Button size="sm" disabled={Boolean(unavailable) || (Boolean(loading) && !error)}
      onClick={() => void run()}><Search />{tr("查询作品")}</Button>}
    belowToolbar={loading && !error ? <p className="mb-3 text-xs text-muted-foreground" role="status">
      {current?.status === 'running' ? tr('设备正在读取作品…') : tr('等待绑定设备接收查询…')}</p> : undefined} />;
}

export default function WorksPage() {
  const [params, setParams] = useSearchParams();
  const { data, error, isLoading, mutate } = useSWR<{ records: DouyinBinding[] }, Error>('/works/accounts', douyinRequest, { refreshInterval: 15_000 });
  const records = data?.records ?? [];
  const specified = params.get('device') ?? '';
  const specifiedAccount = params.get('account');
  const active = specified
    ? records.find((entry) => entry.deviceId === specified && (!specifiedAccount || entry.account.id === specifiedAccount))
    : records.find((entry) => !blocked(entry)) ?? records[0];
  const options = Object.fromEntries(records.map((entry) => [bindingKey(entry), `${entry.account.nickname} · ${entry.deviceName}`]));
  if (error) return <FetchError error={error} retry={() => void mutate()} />;
  if (isLoading) return <p className="text-sm text-muted-foreground" role="status">{tr("正在读取抖音账号…")}</p>;
  return <WorksList key={active ? `${active.deviceId}:${active.account.id}` : 'empty'} binding={active} refresh={() => void mutate()}
    selector={<AdminListFilter label={tr("选择抖音账号")} allLabel={tr("选择抖音账号")} value={active ? bindingKey(active) : ''} options={options}
      onChange={(value) => {
        const selected = records.find((entry) => bindingKey(entry) === value);
        setParams(selected ? { device: selected.deviceId, account: selected.account.id } : {}, { replace: true });
      }} />} />;
}
