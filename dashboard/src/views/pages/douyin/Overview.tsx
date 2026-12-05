import { tr } from '@/context/language/locale';
import { isDesktopClient } from '@/lib/desktop-bridge';
import useSWR from 'swr';
import { Link, useRouteLoaderData } from 'react-router';
import { AlertTriangle, ArrowUpRight, CircleAlert, CircleOff, Monitor, Radio, RefreshCw, UserRoundCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { douyinRequest, type Overview } from '@/lib/douyin-admin';
import { FetchError } from './shared';
import '../usage-stats/usage-stats.css';

const metrics = [
  { key: 'devices', title: tr('设备总数'), path: '/admin/devices', icon: Monitor },
  { key: 'online', title: tr('在线设备'), path: '/admin/devices', filter: 'online', icon: Radio },
  { key: 'offline', title: tr('离线设备'), path: '/admin/devices', filter: 'offline', icon: CircleOff },
  { key: 'authorized', title: tr('已授权账号'), path: '/admin/douyin-accounts', filter: 'authorized', icon: UserRoundCheck },
  { key: 'expired', title: tr('授权异常'), path: '/admin/douyin-accounts', filter: 'expired', icon: AlertTriangle },
  { key: 'failed', title: tr('CLI 安装或检查失败'), path: '/admin/devices', filter: 'failed', icon: CircleAlert },
] as const;

export default function OverviewPage() {
  const { readable } = useRouteLoaderData('admin-shell') as { readable: string[] };
  const { data, error, isLoading, mutate } = useSWR<Overview, Error>('/overview', douyinRequest, { refreshInterval: 15_000 });
  return <section className="usage-stats" aria-label={tr("统计概览")} aria-busy={isLoading}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-base font-semibold">{tr("统计概览")}</h1>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" className="rounded-none" disabled={isLoading} onClick={() => void mutate()}><RefreshCw />{tr("刷新")}</Button>
        {readable.includes('/admin/install') && <Button size="sm" className="rounded-none"
          render={<Link to={isDesktopClient() ? "/admin/devices" : "/admin/devices?setup=1"} />} nativeButton={false}>
          {tr(isDesktopClient() ? "设备管理" : "安装接入")}
        </Button>}
      </div>
    </div>
    {error && <FetchError error={error} retry={() => void mutate()} />}
    <dl className="usage-metrics min-[80rem]:grid-cols-6!">
      {metrics.map(({ key, title, path, icon: Icon, ...metric }) => {
        const href = path + ('filter' in metric ? `?status=${metric.filter}` : '');
        return <div className="usage-card" key={key}>
          <dt>{title}<Icon size={16} aria-hidden="true" /></dt>
          <dd>{readable.includes(path) ? <Link to={href} className="inline-flex items-center gap-1 hover:underline" aria-label={tr('查看{0}', [title])}>
            {data?.[key] ?? '—'}<ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          </Link> : data?.[key] ?? '—'}</dd>
        </div>;
      })}
    </dl>
    {data?.devices === 0 && <p className="border border-border px-3 py-2.5 text-center text-sm text-muted-foreground">{tr("暂无已接入的设备")}</p>}
  </section>;
}
