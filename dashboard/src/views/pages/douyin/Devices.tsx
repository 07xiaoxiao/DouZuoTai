import { tr } from '@/context/language/locale';
import { useState } from 'react';
import { Link, useRouteLoaderData, useSearchParams } from 'react-router';
import { ChevronRight } from 'lucide-react';
import useSWR from 'swr';
import { AdminListFilter } from '@/components/admin/admin-list-toolbar';
import { AdminActionDialog } from '@/components/admin/admin-action-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { douyinRequest, type Device } from '@/lib/douyin-admin';
import { isDesktopClient } from '@/lib/desktop-bridge';
import { AuthorizationBadge, ManagementList, Timestamp, type ListColumn } from './shared';
import { DeviceInvitations, useDeviceEnrollment } from './Install';

const filters = { online: tr('在线'), offline: tr('离线'), failed: tr('CLI 异常') };

export default function DevicesPage() {
  const { readable, deletable } = useRouteLoaderData('admin-shell') as { readable: string[]; deletable: string[] };
  const canList = readable.includes('/admin/devices');
  const canSetup = readable.includes('/admin/install');
  const desktop = isDesktopClient();
  const canUnbind = deletable.includes('/admin/devices');
  const canAuthorize = readable.includes('/admin/douyin-accounts');
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const [unbind, setUnbind] = useState<Device>();
  const { data, error, isLoading, mutate } = useSWR<{ records: Device[] }, Error>(canList ? '/devices' : null, douyinRequest, { refreshInterval: 15_000 });
  const refresh = () => { void mutate(); };
  const enrollment = useDeviceEnrollment(canSetup, refresh);
  const showSetup = canSetup && !desktop && (!canList || params.get('setup') === '1');
  function setView(key: string, value: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  }
  const devices = (data?.records ?? []).filter((entry) => status === 'online' ? entry.online : status === 'offline' ? !entry.online
    : status === 'failed' ? entry.cliStatus === 'failed' : true);
  const columns: ListColumn<Device>[] = [
    { label: tr('设备'), width: '25%', value: (entry) => <strong className="font-medium">{entry.name}</strong> },
    { label: tr('系统'), width: '13%', value: (entry) => entry.platform },
    { label: tr('在线状态'), width: '12%', value: (entry) => <Badge variant={entry.online ? 'secondary' : 'outline'}>{entry.online ? tr('在线') : tr('离线')}</Badge> },
    { label: tr('CLI 状态'), width: '15%', value: (entry) => <span className="inline-flex flex-wrap items-center gap-2">
      <Badge variant={entry.cliStatus === 'failed' ? 'destructive' : 'outline'}>{entry.cliStatus === 'ready' ? tr('正常') : entry.cliStatus === 'failed' ? tr('异常') : tr('待上报')}</Badge>
      {entry.cliVersion}</span> },
    { label: tr('抖音授权'), value: (entry) => {
      const authorization = entry.account?.authorization;
      const badge = entry.accountCount > 1
        ? <Badge variant="outline">{tr('{0} 个抖音账号', [entry.accountCount])}</Badge>
        : <AuthorizationBadge state={authorization} />;
      if (!canAuthorize || authorization === 'authorized') return badge;
      return <Link to="/admin/douyin-accounts?authorize=1" title={tr('前往抖音授权')}
        className="inline-flex items-center gap-0.5 rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        {badge}<ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>;
    } },
    { label: tr('最后上报'), width: '170px', value: (entry) => <Timestamp value={entry.lastSeen} /> },
  ];
  if (canUnbind) columns.push({ label: tr('操作'), width: '95px', actions: true,
    value: (entry) => <Button variant="ghost" size="sm" onClick={() => setUnbind(entry)}>{tr("解绑")}</Button> });

  return <>
    {canList && <ManagementList label={tr("设备管理")} columns={columns} records={devices} rowKey={(entry) => entry.id}
      searchLabel={tr("搜索设备名称、系统或版本")} searchText={(entry) => `${entry.name} ${entry.platform} ${entry.cliVersion ?? ''}`}
      empty={tr("暂无已绑定设备")} loading={isLoading} error={error} refresh={refresh} filterKey={status}
      filter={<AdminListFilter label={tr("设备筛选")} allLabel={tr("全部状态")} options={filters} value={status}
        onChange={(value) => setView('status', value)} />}
      actions={<>{enrollment.action}{canSetup && !desktop && <Button size="sm" variant="outline" aria-expanded={showSetup}
        onClick={() => setView('setup', showSetup ? '' : '1')}>{tr('安装接入')}</Button>}</>} />}
    {showSetup && <section className={canList ? 'mt-5 border-t pt-4' : undefined} aria-labelledby="device-setup-heading">
      <h2 id="device-setup-heading" className="mb-3 text-sm font-semibold">{tr('安装接入')}</h2>
      <DeviceInvitations />
    </section>}
    {!canList && desktop && enrollment.action}
    {unbind && <AdminActionDialog title={tr("解绑设备")} description={tr('「{0}」将停止上报，重新接入时需要新的绑定邀请。', [unbind.name])}
      button={tr("确认解绑")} destructive close={() => setUnbind(undefined)} action={async () => {
        await douyinRequest(`/devices/${unbind.id}`, 'DELETE');
        await mutate();
      }} />}
  </>;
}
