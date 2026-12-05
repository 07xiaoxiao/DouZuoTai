import { tr } from '@/context/language/locale';
import { useState, type FormEvent } from 'react';
import { useRouteLoaderData } from 'react-router';
import useSWR from 'swr';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { douyinRequest } from '@/lib/douyin-admin';
import { FetchError } from './shared';
import '../service-settings/service-settings.css';

type Settings = { offlineSeconds: number };

export default function SettingsPage() {
  const { modifiable } = useRouteLoaderData('admin-shell') as { modifiable: string[] };
  const canSave = modifiable.includes('/admin/settings');
  const { data, error, mutate } = useSWR<Settings, Error>('/settings', douyinRequest);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !canSave) return;
    const seconds = Number(new FormData(event.currentTarget).get('offlineSeconds'));
    setFailure('');
    setPending(true);
    try {
      await mutate(douyinRequest<Settings>('/settings', 'PATCH', { offlineSeconds: seconds }), { revalidate: false });
      toast.success(tr('设置已保存'));
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : tr('保存失败，请重试。'));
    } finally {
      setPending(false);
    }
  }

  return <section aria-label={tr("系统设置")} className="service-settings grid gap-3">
    {error ? <FetchError error={error} retry={() => void mutate()} /> : <section className="grid gap-3 border border-border p-4">
      <h2 className="font-semibold">{tr("设备在线判定")}</h2>
      <p className="text-sm text-muted-foreground">{tr("设备超过设定时间未上报时，后台将其标记为离线。")}</p>
      {data ? <form className="settings-queue-form max-w-md" onSubmit={(event) => void save(event)}>
        <Label htmlFor="offline-threshold">{tr("离线判定时间")}</Label>
        <div className="settings-queue-input flex items-center gap-2">
          <Input type="number" id="offline-threshold" name="offlineSeconds" className="w-36 rounded-none" required min={60} max={3600} step={1}
            key={data.offlineSeconds} defaultValue={data.offlineSeconds} disabled={!canSave || pending} /><span>{tr("秒")}</span>
        </div>
        {canSave && <Button type="submit" size="sm" className="rounded-none" disabled={pending}>{pending ? tr('保存中…') : tr('保存设置')}</Button>}
      </form> : <span className="text-muted-foreground" role="status">{tr("加载中…")}</span>}
      {failure && <Alert variant="destructive" className="rounded-none"><AlertDescription>{failure}</AlertDescription></Alert>}
    </section>}
  </section>;
}
