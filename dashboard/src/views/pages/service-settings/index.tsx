import { tr } from '@/context/language/locale';
import { useState, type FormEvent } from 'react';
import { ChevronDown, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { MuseActionDialog } from '@/components/admin/muse-action-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useIsMobile } from '@/hooks/use-mobile';
import { museAdmin, museRequest } from '@/lib/muse-admin';
import './service-settings.css';

type Release = {
  product: string;
  local_version: string;
  released_at: string | null;
  deployment: 'systemd' | 'local';
  highlights: string[];
};
const queueUrl = museAdmin + '/generation-queue';
const keyUrl = museAdmin + '/apikey';
const releaseUrl = museAdmin + '/update/check';
type QueueSettings = { queue_timeout: number };

function readQueueSettings(payload: Partial<QueueSettings> | null): QueueSettings {
  const timeout = payload?.queue_timeout;
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 0 || timeout > 86400) {
    throw new Error(tr("无法读取排队时限。"));
  }
  return { queue_timeout: timeout };
}

const getQueue = async (url: string) => readQueueSettings(await museRequest<Partial<QueueSettings> | null>(url));
async function readMasterKey(path = keyUrl, method = 'GET') {
  const response = await museRequest<{ api_key?: string } | null>(path, method);
  if (!response?.api_key || typeof response.api_key !== 'string') {
    throw new Error(tr("无法读取主 Key。"));
  }
  return response.api_key;
}

async function getRelease(url: string): Promise<Release> {
  const release = await museRequest<Partial<Release> | null>(url);
  if (!release || typeof release.product !== 'string' || !release.product.trim() ||
      typeof release.local_version !== 'string' || !release.local_version.trim() ||
      (release.deployment !== 'systemd' && release.deployment !== 'local')) {
    throw new Error(tr("无法读取发布信息。"));
  }
  return {
    product: release.product,
    local_version: release.local_version,
    deployment: release.deployment,
    released_at: typeof release.released_at === 'string' ? release.released_at : null,
    highlights: Array.isArray(release.highlights) ? release.highlights.filter((item) => typeof item === 'string') : [],
  };
}

const sectionStyle = 'grid gap-3 border border-border bg-background p-4';

export default function ServiceSettingsPage() {
  const mobile = useIsMobile();
  const { data: queue, error: queueError, mutate: updateQueue } = useSWR(queueUrl, getQueue);
  const { data: release, error: releaseError, isLoading: loadingRelease, mutate: reloadRelease } = useSWR(releaseUrl, getRelease);
  const [savingQueue, setSavingQueue] = useState(false);
  const [key, setKey] = useState('');
  const [loadingKey, setLoadingKey] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [rotateDialogOpen, setRotateDialogOpen] = useState(false);

  async function saveQueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingQueue) return;
    const queue_timeout = Number(new FormData(event.currentTarget).get('queue_timeout'));
    setSavingQueue(true);
    try {
      const result = readQueueSettings(await museRequest<Partial<QueueSettings> | null>(queueUrl, 'PUT', { queue_timeout }));
      await updateQueue(result, { revalidate: false });
      toast.success(tr("排队时限已保存"));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSavingQueue(false);
    }
  }

  async function revealKey() {
    setKeyError('');
    if (key) { setKey(''); return; }
    setLoadingKey(true);
    try { setKey(await readMasterKey()); }
    catch (error) { setKeyError((error as Error).message); }
    finally { setLoadingKey(false); }
  }

  const keyValue = key && <code className="select-all break-all text-sm" aria-label={tr("主 Key")}>{key}</code>;
  const revealButton = <Button variant="outline" size={mobile ? 'sm' : 'default'} className="rounded-none"
    aria-pressed={Boolean(key)} disabled={loadingKey} onClick={() => void revealKey()}>
    {mobile && (key ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />)}
    {key ? tr("隐藏主 Key") : tr("显示主 Key")}
  </Button>;
  const copyButton = key && <Button variant="outline" size={mobile ? 'sm' : 'default'} className="rounded-none" onClick={() => {
    void navigator.clipboard.writeText(key).then(() => toast.success(tr("已复制主 Key")), () => toast.error(tr("复制失败，请手动复制")));
  }}>{tr("复制")}</Button>;
  const rotateButton = <Button variant="outline" size={mobile ? 'sm' : 'default'} className="settings-key-rotate rounded-none"
    onClick={() => setRotateDialogOpen(true)}>{tr("轮换主 Key")}</Button>;
  const deployment = release?.deployment === 'systemd' ? tr("systemd 部署") : tr("本地部署");
  const highlights = release && release.highlights.length > 0 && <ul className="list-disc space-y-1 pl-5">
    {release.highlights.map((item) => <li key={item}>{tr(item)}</li>)}
  </ul>;
  const releasedAt = release?.released_at && <time dateTime={release.released_at}>{release.released_at}</time>;

  return (
    <section aria-label={tr("服务设置")} className="service-settings grid gap-4">
      <section className={sectionStyle} aria-labelledby="queue-setting">
        <h2 className="font-semibold" id="queue-setting">{tr("排队时限")}</h2>
        <p className="text-sm text-muted-foreground">{mobile
          ? tr("任务拿到账号和并发槽位后，才开始计算生成时间。")
          : tr("排队时间独立计算。任务拿到账号和并发槽位后才开始计算生成时间。")}</p>
        {queueError && <p role="alert" className="text-sm">{queueError.message} <Button variant="outline" size="sm" onClick={() => void updateQueue()}>{tr("重试")}</Button></p>}
        {queue && !queueError && <form onSubmit={(event) => void saveQueue(event)} className="settings-queue-form">
          <Label htmlFor="queue-timeout">{mobile ? tr("排队时限") : tr("排队时限（秒，0 为不限）")}</Label>
          <div className="settings-queue-input">
            <Input id="queue-timeout" name="queue_timeout" className="w-48 rounded-none" type="number" min={0} max={86400} step={1}
              aria-describedby={mobile ? 'queue-timeout-help' : undefined}
              key={queue.queue_timeout} defaultValue={queue.queue_timeout} required disabled={savingQueue} />
            {mobile && <span>{tr("秒")}</span>}
          </div>
          <Button type="submit" size={mobile ? 'sm' : 'default'} className="rounded-none"
            disabled={savingQueue}>{savingQueue ? tr("保存中…") : tr("保存设置")}</Button>
          {mobile && <p id="queue-timeout-help" className="text-xs text-muted-foreground">{tr("0 表示不限时。")}</p>}
        </form>}
        {!queue && !queueError && <p role="status" className="text-sm text-muted-foreground">{tr("加载中…")}</p>}
      </section>
      <section className={sectionStyle} aria-labelledby="master-key-setting">
        <h2 className="font-semibold" id="master-key-setting">{tr("服务主 Key")}</h2>
        <p className="text-sm text-muted-foreground">{mobile ? tr("主 Key 可访问服务管理接口。")
          : tr("主 Key 可访问服务管理接口。轮换后，使用旧主 Key 的程序需要更新配置。")}</p>
        {mobile ? <>
          <div className="settings-key-preview">
            <div>{keyValue || <span aria-hidden="true">••••••••••••</span>}</div>
            {revealButton}
          </div>
          <div className="flex flex-wrap gap-2">{rotateButton}{copyButton}</div>
          <p className="text-xs text-muted-foreground">{tr("轮换后，使用旧主 Key 的应用需要更新配置。")}</p>
        </> : <>
          {keyValue && <div className="border border-border bg-muted p-2">{keyValue}</div>}
          <div className="flex flex-wrap gap-2">{revealButton}{copyButton}{rotateButton}</div>
        </>}
        {keyError && <p role="alert" className="text-sm text-destructive">{keyError}</p>}
      </section>
      <section className={sectionStyle} aria-labelledby="update-setting">
        <h2 className="font-semibold" id="update-setting">{tr("FrameDock 版本")}</h2>
        {loadingRelease && <p role="status" className="text-sm text-muted-foreground">{tr("正在读取发布信息…")}</p>}
        {releaseError && <p role="alert" className="text-sm">{tr("无法读取发布信息。")} <Button variant="outline" size="sm" onClick={() => void reloadRelease()}>{tr("重试")}</Button></p>}
        {release && !releaseError && <div className="grid gap-2 text-sm">
          {mobile ? <dl className="settings-version-meta">
            <div><dt>{tr("当前版本")}</dt><dd>{release.local_version}</dd></div>
            <div><dt>{tr("发布日期")}</dt><dd>{releasedAt || '—'}</dd></div>
            <div><dt>{tr("部署方式")}</dt><dd>{deployment}</dd></div>
          </dl> : <>
            <p className="font-medium">{release.product} {release.local_version}</p>
            <p className="text-muted-foreground">{releasedAt && <>{releasedAt} · </>}{deployment}</p>
          </>}
          <p className="text-muted-foreground">{tr("更新通过 FrameDock 发布流程部署。")}</p>
          {highlights && (mobile ? <details className="settings-release-highlights">
            <summary>{tr("版本亮点")}<ChevronDown aria-hidden="true" size={16} /></summary>
            {highlights}
          </details> : highlights)}
        </div>}
      </section>
      {rotateDialogOpen && <MuseActionDialog title={tr("轮换主 Key")}
        description={tr("新主 Key 将立即生效。使用旧主 Key 的应用和扩展需要更新配置，已生成的客户端 Key 仍可使用。")}
        destructive button={tr("确认轮换")} close={() => setRotateDialogOpen(false)} action={async () => {
          setKey(await readMasterKey(keyUrl + '/rotate', 'POST'));
          setKeyError('');
          toast.success(tr("已轮换主 Key"));
        }} />}
    </section>
  );
}
