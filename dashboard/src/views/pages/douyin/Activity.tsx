import { tr } from '@/context/language/locale';
import useSWR from 'swr';
import { douyinRequest, type Activity } from '@/lib/douyin-admin';
import { ManagementList, Timestamp, type ListColumn } from './shared';

const columns: ListColumn<Activity>[] = [
  { label: tr('事件'), width: '26%', value: (entry) => <strong className="font-medium">{tr(entry.kind)}</strong> },
  { label: tr('对象'), width: '27%', value: (entry) => entry.subject },
  { label: tr('详情'), value: (entry) => {
    const duration = entry.kind === '更新离线判定时间' ? entry.detail.match(/^(\d+) 秒$/) : undefined;
    return duration ? tr('{0} 秒', [duration[1]]) : entry.detail || '—';
  } },
  { label: tr('时间'), width: '170px', value: (entry) => <Timestamp value={entry.timestamp} /> },
];

export default function ActivityPage({ kind }: { kind: 'installation' | 'status' | 'operations' }) {
  const title = kind === 'installation' ? tr('安装与绑定记录') : kind === 'status' ? tr('设备与授权记录') : tr('抖音操作记录');
  const { data, error, isLoading, mutate } = useSWR<{ records: Activity[] }, Error>(`/activity/${kind}`, douyinRequest, { refreshInterval: 15_000 });
  return <ManagementList label={title} columns={columns} records={data?.records ?? []} rowKey={(entry) => entry.id}
    searchLabel={tr("搜索事件、对象或详情")} searchText={({ kind, subject, detail }) => `${kind} ${subject} ${detail}`}
    empty={tr("暂无记录")} loading={isLoading} error={error} refresh={() => void mutate()} />;
}
