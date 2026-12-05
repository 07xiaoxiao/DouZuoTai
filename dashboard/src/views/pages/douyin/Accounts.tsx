import { tr } from '@/context/language/locale';
import { Link, useRouteLoaderData, useSearchParams } from 'react-router';
import { useRef, useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { AdminListFilter } from '@/components/admin/admin-list-toolbar';
import { DesktopCliControls, type DesktopAuthorizationActions } from '@/components/admin/desktop-cli-controls';
import { AdminActionDialog } from '@/components/admin/admin-action-dialog';
import { Button } from '@/components/ui/button';
import { bindingKey, douyinRequest, type DouyinBinding } from '@/lib/douyin-admin';
import { hasMultipleDesktopAccounts, isDesktopClient } from '@/lib/desktop-bridge';
import { AuthorizationBadge, ManagementList, Timestamp, type ListColumn } from './shared';

const filters = { authorized: tr('已授权'), expired: tr('授权失效'), unknown: tr('待确认') };
const columns: ListColumn<DouyinBinding>[] = [
  { label: tr('抖音账号'), width: '30%', value: ({ account }) => <strong className="font-medium">{account.nickname}</strong> },
  { label: tr('绑定设备'), width: '25%', value: ({ deviceName }) => deviceName },
  { label: tr('授权状态'), value: ({ account }) => <span className="inline-flex flex-wrap items-center gap-2">
    <AuthorizationBadge state={account.authorization} />{account.authorization === 'expired' &&
      <span className="text-xs text-muted-foreground">{tr("请在绑定设备上重新扫码")}</span>}</span> },
  { label: tr('最后上报'), width: '170px', value: ({ lastSeen }) => <Timestamp value={lastSeen} /> },
];

export default function AccountsPage() {
  const [params, setParams] = useSearchParams();
  const { readable, modifiable, deletable } = useRouteLoaderData('admin-shell') as { readable: string[]; modifiable: string[]; deletable: string[] };
  const canAuthorize = modifiable.includes('/admin/douyin-accounts');
  const canRemove = deletable.includes('/admin/douyin-accounts');
  const canReadWorks = readable.includes('/admin/works');
  const authorization = useRef<DesktopAuthorizationActions>(null);
  const [removing, setRemoving] = useState<DouyinBinding>();
  const status = params.get('status') ?? '';
  const showAuthorization = params.get('authorize') === '1';
  const { data, error, isLoading, mutate } = useSWR<{ records: DouyinBinding[] }, Error>('/accounts', douyinRequest, { refreshInterval: 15_000 });
  const accounts = (data?.records ?? []).filter((entry) => !status || entry.account.authorization === status);
  const visibleColumns = [...columns];
  if (canReadWorks || canAuthorize || canRemove) visibleColumns.push({
    label: tr('操作'), width: canAuthorize || canRemove ? '232px' : '108px', actions: true,
    value: (entry) => <>
      {canReadWorks && <Button size="sm" variant="ghost" nativeButton={false}
        render={<Link to={'/admin/works?' + new URLSearchParams({ device: entry.deviceId, account: entry.account.id })} />}>{tr("查看作品")}</Button>}
      {canAuthorize && <Button size="sm" variant="ghost" onClick={() => {
        if (isDesktopClient()) authorization.current?.reauthorize(entry.deviceId, entry.account.id);
        else toast.info(tr('请在这条抖音账号绑定的电脑上重新扫码。'));
      }}>{tr('重新授权')}</Button>}
      {canRemove && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRemoving(entry)}>
        {tr('移除授权')}
      </Button>}
    </>,
  });

  return <><ManagementList label={tr("抖音账号")} columns={visibleColumns} records={accounts} rowKey={bindingKey}
    searchLabel={tr("搜索抖音账号或绑定设备")} searchText={(entry) => entry.account.nickname + ' ' + entry.account.id + ' ' + entry.deviceName}
    empty={tr("暂无设备上报抖音账号")} loading={isLoading} error={error} refresh={() => void mutate()} filterKey={status}
    actions={canAuthorize && <DesktopCliControls ref={authorization} onChange={() => void mutate()} />}
    belowToolbar={showAuthorization && <p className="mb-3 text-xs text-muted-foreground">
      {tr(isDesktopClient()
        ? hasMultipleDesktopAccounts() ? '给本机授权时，点击上方「添加抖音账号」。' : '给本机授权时，点击上方「本机扫码登录」。'
        : '请在对应设备上打开抖作台，从「抖音账号」扫码授权。')}
    </p>}
    filter={<AdminListFilter label={tr("授权筛选")} allLabel={tr("全部授权状态")} value={status} options={filters}
      onChange={(value) => setParams((previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set('status', value);
        else next.delete('status');
        return next;
      }, { replace: true })} />} />
    {canRemove && removing && <AdminActionDialog title={tr('移除授权')}
      description={tr('移除「{0}」在这台设备上的抖音授权，设备仍保持绑定。', [removing.account.nickname])}
      button={tr('移除授权')} destructive close={() => setRemoving(undefined)} action={async () => {
        await douyinRequest(`/devices/${removing.deviceId}/remove-authorization`, 'POST', { accountId: removing.account.id });
        await mutate();
        void authorization.current?.refresh().catch(() => {});
        toast.success(tr('抖音账号授权已移除。'));
      }} />}
  </>;
}
