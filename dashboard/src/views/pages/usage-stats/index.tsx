import { getUiLanguage, tr } from '@/context/language/locale';
import { useState } from 'react';
import { ChartNoAxesColumnIncreasing, CircleCheck, CircleX, Layers, Users } from 'lucide-react';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import useSWR from 'swr';
import { AdminList } from '@/components/admin/admin-list';
import { AdminListFilter } from '@/components/admin/admin-list-toolbar';
import { Button } from '@/components/ui/button';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { TableCell } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import './usage-stats.css';

const models = ['muse-spark', 'muse-image', 'muse-video'] as const;
type Model = typeof models[number];
type Counts = { success: number; failure: number };
type UsageStats = {
  summary: Counts;
  trend: (Counts & { label: string })[];
  models: Record<Model, number>;
  keys: { id: string; label: string; suffix: string | null }[];
  by_key: (Counts & { id: string; models: Record<Model, number> })[];
  accounts: { total: number; available: number; unavailable: number };
};

const ranges = [{ days: 1, label: tr("今日") }, { days: 7, label: tr("近 7 天") }, { days: 30, label: tr("近 30 天") }];
const modelOptions = Object.fromEntries(models.map((name) => [name, name]));
const columns = [
  { label: tr("Key 名称"), width: '22%' }, ...models.map((label) => ({ label })),
  { label: tr("总请求") }, { label: tr("成功率") },
];
const chartConfig = {
  success: { label: tr("成功"), color: 'var(--usage-success)' },
  failure: { label: tr("失败"), color: 'var(--usage-failure)' },
};
const integer = new Intl.NumberFormat(getUiLanguage());
const percentage = new Intl.NumberFormat(getUiLanguage(), { style: 'percent', maximumFractionDigits: 1 });
const total = (counts: Counts) => counts.success + counts.failure;
const rate = (counts: Counts) => total(counts) ? percentage.format(counts.success / total(counts)) : '—';

async function fetchStats(url: string): Promise<UsageStats> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(response.status === 401 ? tr("会话已过期，请重新登录。") : tr("无法读取统计，请检查本机服务。"));
  const stats = await response.json() as Partial<UsageStats> | null;
  if (!stats?.summary || !stats.models || !Array.isArray(stats.trend) ||
      !Array.isArray(stats.keys) || !Array.isArray(stats.by_key)) {
    throw new Error(tr("无法读取统计，请检查本机服务。"));
  }
  return stats as UsageStats;
}

export default function UsageStatsPage() {
  const mobile = useIsMobile();
  const [days, setDays] = useState(7);
  const [model, setModel] = useState('');
  const [keyId, setKeyId] = useState('');
  const params = new URLSearchParams({ days: String(days) });
  if (model) params.set('model', model);
  if (keyId) params.set('key_id', keyId);
  const { data, error, isLoading, mutate } = useSWR('/api/local-admin/usage-stats?' + params, fetchStats, {
    keepPreviousData: true, refreshInterval: 30000,
  });
  const stats = isLoading || error ? undefined : data;
  const summary = stats?.summary;
  const accounts = data?.accounts;
  const keys = Object.fromEntries(data?.keys.map(({ id, label, suffix }) => [id, suffix ? label + ' · ' + suffix : label]) ?? []);
  if (keyId && !keys[keyId]) keys[keyId] = keyId === 'legacy' ? tr("服务默认 Key") : tr("已选 Key");
  const rows = [...(stats?.by_key ?? [])].sort((a, b) => total(b) - total(a));
  const maxModel = Math.max(1, ...Object.values(stats?.models ?? {}));
  const metrics = [
    { label: tr("总请求数"), value: summary ? integer.format(total(summary)) : '—', icon: Layers },
    { label: tr("成功请求"), value: summary ? integer.format(summary.success) : '—', icon: CircleCheck },
    { label: tr("失败请求"), value: summary ? integer.format(summary.failure) : '—', icon: CircleX },
    { label: tr("成功率"), value: summary ? rate(summary) : '—', icon: ChartNoAxesColumnIncreasing },
    { label: tr("Muse 账号"), value: accounts ? integer.format(accounts.total) : '—', icon: Users,
      detail: accounts && tr("可用 {0} · 不可用 {1}", [integer.format(accounts.available), integer.format(accounts.unavailable)]) },
  ];
  const dateRange = (
    <div className="usage-ranges" role="group" aria-label={tr("统计日期（北京时间）")} title={tr("北京时间")}>
      {ranges.map((range) => (
        <Button key={range.days} variant="outline" size="sm" aria-pressed={range.days === days}
          onClick={() => setDays(range.days)}>{range.label}</Button>
      ))}
      <span className="usage-timezone">{tr("北京时间")}</span>
    </div>
  );

  return (
    <section className="usage-stats" aria-label={tr("使用统计")} aria-busy={isLoading}>
      <div className="usage-toolbar">
        {mobile && dateRange}
        <div className="usage-filters">
          <AdminListFilter label={tr("筛选模型")} allLabel={tr("全部模型")} value={model} options={modelOptions}
            onChange={setModel} size={mobile ? 'sm' : 'default'} />
          <AdminListFilter label={tr("筛选 Key")} allLabel={tr("全部 Key")} value={keyId} options={keys}
            onChange={setKeyId} size={mobile ? 'sm' : 'default'} />
        </div>
        {!mobile && dateRange}
      </div>
      {error && <div className="usage-error" role="alert">{error.message}
        <Button variant="outline" size="sm" onClick={() => void mutate()}>{tr("重试")}</Button>
      </div>}
      {isLoading && <span className="sr-only" role="status">{tr("正在加载使用统计…")}</span>}
      <dl className="usage-metrics">
        {metrics.map(({ label, value, icon: Icon, detail }) => (
          <div className={Icon === Users ? 'usage-card usage-account-card' : 'usage-card'} key={label}>
            <dt>{label}<Icon size={18} aria-hidden="true" /></dt>
            <dd>{value}</dd>
            {detail && <dd className="usage-account-detail" title={tr("账号池当前状态，不受统计筛选影响")}>{detail}</dd>}
          </div>
        ))}
      </dl>
      <div className="usage-charts">
        <section className="usage-panel" aria-labelledby="usage-trend-heading">
          <div className="usage-panel-header">
            <h2 id="usage-trend-heading">{tr("请求趋势")}</h2>
            <div className="usage-legend">
              <span><i aria-hidden="true" />{tr("成功")}</span><span><i aria-hidden="true" />{tr("失败")}</span>
            </div>
          </div>
          {stats ? (
            <ChartContainer config={chartConfig} className="usage-trend">
              <LineChart data={stats.trend} margin={{ top: 8, right: 14, bottom: 0, left: mobile ? 0 : 2 }} accessibilityLayer>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="label" axisLine={false} tickLine={false} minTickGap={mobile && days === 7 ? 8 : days === 30 ? 34 : 20} />
                <YAxis width={mobile ? 32 : 44} axisLine={false} tickLine={false} allowDecimals={false}
                  domain={[0, (max: number) => Math.max(1, max)]} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Line type="linear" dataKey="success" stroke="var(--color-success)" strokeWidth={2}
                  dot={days === 7 ? { r: 3, fill: 'var(--background)' } : false} isAnimationActive={false} />
                <Line type="linear" dataKey="failure" stroke="var(--color-failure)" strokeWidth={2}
                  strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              </LineChart>
            </ChartContainer>
          ) : <p className="usage-chart-placeholder">{isLoading ? tr("加载中…") : tr("暂无趋势数据")}</p>}
        </section>
        <section className="usage-panel usage-models" aria-labelledby="usage-model-heading">
          <div className="usage-panel-header"><h2 id="usage-model-heading">{tr("模型调用量")}</h2></div>
          <ul className="usage-bars">
            {models.map((name) => {
              const value = stats?.models[name];
              return <li key={name}>
                <span>{name}</span>
                <span className="usage-bar-track" aria-hidden="true">
                  <span style={{ width: ((value ?? 0) / maxModel * 100) + '%' }} />
                </span>
                <span className="tabular-nums">{value === undefined ? '—' : integer.format(value)}</span>
              </li>;
            })}
          </ul>
        </section>
      </div>
      <section className="usage-key-table" aria-labelledby="usage-key-heading">
        <div className="usage-panel-header"><h2 id="usage-key-heading">{tr("按 Key 统计")}</h2></div>
        {mobile ? (
          rows.length ? <ul className="usage-key-list">
            {rows.map((row) => (
              <li key={row.id}>
                <div className="usage-key-heading">
                  <strong>{keys[row.id] ?? tr("未知 Key")}</strong>
                  <span className="tabular-nums">{tr("{0} 次", [integer.format(total(row))])} · {rate(row)}</span>
                </div>
                <dl className="usage-key-models">
                  {models.map((name) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd className="tabular-nums">{integer.format(row.models[name])}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul> : <p className="usage-key-empty">{isLoading ? tr("加载中…") : error ? tr("统计暂不可用") : tr("此范围内暂无调用记录")}</p>
        ) : <AdminList label={tr("按 Key 统计")} columns={columns} rows={rows} rowKey={(row) => row.id}
          loading={isLoading} emptyMessage={error ? tr("统计暂不可用") : tr("此范围内暂无调用记录")}
          renderCells={(row) => <>
            <TableCell className="truncate font-medium" title={keys[row.id]}>{keys[row.id] ?? tr("未知 Key")}</TableCell>
            {models.map((name) => <TableCell key={name} className="tabular-nums">{integer.format(row.models[name])}</TableCell>)}
            <TableCell className="tabular-nums">{integer.format(total(row))}</TableCell>
            <TableCell className="tabular-nums">{rate(row)}</TableCell>
          </>} />}
      </section>
    </section>
  );
}
