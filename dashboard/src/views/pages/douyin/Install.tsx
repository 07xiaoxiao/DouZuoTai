import { tr } from '@/context/language/locale';
import { useState, type FormEvent } from 'react';
import { useRouteLoaderData } from 'react-router';
import useSWR from 'swr';
import { ArrowUpRight, Copy, Download, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { AdminActionDialog, AdminActionDialogFooter } from '@/components/admin/admin-action-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { desktopRequest, hasScopedDesktopDevices, isCloudDesktop } from '@/lib/desktop-bridge';
import { useDesktopRelease, windowsDownload } from '@/lib/desktop-release';
import { douyinRequest, type Invitation } from '@/lib/douyin-admin';
import { ManagementList, Timestamp, type ListColumn } from './shared';

const guide = 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md';
const states = { pending: tr('待使用'), used: tr('已使用'), expired: tr('已过期'), revoked: tr('已撤销') };
type CreatedInvitation = { code: string; expiresAt: number };

async function bindDesktop(code: string) {
  await desktopRequest('bind', { code });
  toast.success(tr('此电脑绑定成功。'));
}

function CreateInvitationDialog({ close, created }: { close: () => void; created: () => void }) {
  const [result, setResult] = useState<CreatedInvitation>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const origin = window.location.origin;

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || result) return;
    const label = new FormData(event.currentTarget).get('label');
    setPending(true);
    setError('');
    try {
      setResult(await douyinRequest<CreatedInvitation>('/invitations', 'POST', { label }));
      created();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr('生成失败，请重试。'));
    } finally {
      setPending(false);
    }
  }

  async function copy(code: string) {
    setError('');
    try {
      await navigator.clipboard.writeText(`${origin} ${code}`);
      setCopied(true);
      toast.success(tr('已复制完整的绑定信息'));
    } catch {
      setError(tr('无法访问剪贴板，请手动复制后台地址和绑定码。'));
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !pending) close(); }}>
    <DialogContent className="rounded-none sm:max-w-xl" showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{result ? tr('绑定邀请已生成') : tr('生成绑定邀请')}</DialogTitle>
        <DialogDescription>{result ? tr('复制绑定信息，粘贴到客户端的「绑定码」。关闭弹窗后无法再次查看绑定码。')
          : tr('邀请有效期为 24 小时，只能绑定一台设备。')}</DialogDescription>
      </DialogHeader>
      {result ? <div>
        <dl className="grid gap-3">
          <div className="grid gap-1.5"><dt>{tr("后台地址")}</dt><dd><code className="block break-all border bg-muted/40 px-3 py-2">{origin}</code></dd></div>
          <div className="grid gap-1.5"><dt>{tr("绑定码")}</dt><dd><code className="block break-all border bg-muted/40 px-3 py-2">{result.code}</code></dd></div>
          <div className="flex flex-wrap gap-2 text-muted-foreground"><dt>{tr("有效期至")}</dt><dd><Timestamp value={result.expiresAt} /></dd></div>
        </dl>
        {error && <Alert variant="destructive" className="mt-3 rounded-none"><AlertDescription>{error}</AlertDescription></Alert>}
        <AdminActionDialogFooter className="mt-4">
          <Button variant="outline" className="rounded-none" disabled={pending} onClick={close}>{tr("关闭")}</Button>
          <Button className="rounded-none" disabled={pending} onClick={() => void copy(result.code)}><Copy />{copied ? tr('已复制') : tr('复制绑定信息')}</Button>
        </AdminActionDialogFooter>
      </div> : <form onSubmit={(event) => void generate(event)} autoComplete="off">
        <fieldset disabled={pending} className="grid gap-2">
          <Label htmlFor="invite-label">{tr("邀请名称")}</Label><Input autoFocus required maxLength={80} id="invite-label" name="label" className="rounded-none" />
        </fieldset>
        {error && <Alert variant="destructive" className="mt-3 rounded-none"><AlertDescription>{error}</AlertDescription></Alert>}
        <AdminActionDialogFooter className="mt-4">
          <Button type="button" variant="outline" className="rounded-none" disabled={pending} onClick={close}>{tr("取消")}</Button>
          <Button type="submit" className="rounded-none" disabled={pending}>{pending ? tr('正在生成…') : tr('生成')}</Button>
        </AdminActionDialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}

export function useDeviceEnrollment(enabled: boolean, onBound: () => void) {
  const { modifiable } = useRouteLoaderData('admin-shell') as { modifiable: string[] };
  const canCreate = modifiable.includes('/admin/install');
  const [linking, setLinking] = useState(false);
  const cloudDesktop = enabled && isCloudDesktop();
  const { data: desktop, mutate: refreshDesktop } = useSWR(
    cloudDesktop ? 'desktop-link-status' : null,
    () => desktopRequest<{ linked: boolean }>('status'),
    { refreshInterval: 15_000 },
  );
  async function linkThisComputer() {
    if (linking) return;
    setLinking(true);
    try {
      const status = await desktopRequest<{ linked: boolean }>('syncDeviceAccount');
      if (!status.linked) {
        const { code } = await douyinRequest<{ code: string }>('/link-this-device', 'POST', {});
        await bindDesktop(code);
        onBound();
      }
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : tr('暂时无法绑定此电脑，请稍后重试。'));
    } finally {
      void refreshDesktop();
      setLinking(false);
    }
  }
  const supported = hasScopedDesktopDevices();
  const action = cloudDesktop && canCreate && (!supported || !desktop?.linked)
    && <Button size="sm" disabled={linking || !supported}
      title={!supported ? tr('请先使用侧栏底部的客户端更新。') : undefined}
      onClick={() => void linkThisComputer()}>{linking ? tr("处理中…") : tr("绑定此电脑")}</Button>;
  return { action };
}

export function DeviceInvitations() {
  const { modifiable, deletable } = useRouteLoaderData('admin-shell') as { modifiable: string[]; deletable: string[] };
  const canCreate = modifiable.includes('/admin/install');
  const canRevoke = deletable.includes('/admin/install');
  const [creating, setCreating] = useState(false);
  const [revoke, setRevoke] = useState<Invitation>();
  const { data: latestDesktop } = useDesktopRelease();
  const download = latestDesktop ? windowsDownload(latestDesktop) : undefined;
  const { data, error, isLoading, mutate } = useSWR<{ records: Invitation[] }, Error>('/invitations', douyinRequest, { refreshInterval: 15_000 });
  const list = data?.records ?? [];
  const columns: ListColumn<Invitation>[] = [
    { label: tr('邀请名称'), width: '36%', value: (entry) => <strong className="font-medium">{entry.label}</strong> },
    { label: tr('状态'), value: (entry) => <Badge variant={entry.status === 'pending' ? 'secondary' : 'outline'}>{states[entry.status]}</Badge> },
    { label: tr('创建时间'), width: '170px', value: (entry) => <Timestamp value={entry.createdAt} /> },
    { label: tr('过期时间'), width: '170px', value: (entry) => <Timestamp value={entry.expiresAt} /> },
  ];
  if (canRevoke) columns.push({ label: tr('操作'), width: '95px', actions: true, value: (entry) => entry.status === 'pending'
    ? <Button variant="ghost" size="sm" onClick={() => setRevoke(entry)}>{tr("撤销")}</Button> : '—' });
  return <>
    <ManagementList label={tr("安装接入")} columns={columns} records={list} rowKey={(entry) => entry.id}
      searchLabel={tr("搜索邀请名称")} searchText={(entry) => `${entry.label} ${states[entry.status]}`}
      empty={tr("暂无绑定邀请")} loading={isLoading} error={error} refresh={() => void mutate()}
      actions={<>
        <Button variant="outline" size="sm" render={<a href={guide} target="_blank" rel="noreferrer" />} nativeButton={false}>{tr("官方安装指南")}<ArrowUpRight /></Button>
        {download && <Button variant="outline" size="sm" render={<a href={download} download />} nativeButton={false}><Download />{tr("下载 Windows 客户端")}</Button>}
        {canCreate && <Button size="sm" onClick={() => setCreating(true)}><Plus />{tr("生成绑定邀请")}</Button>}
      </>}
      belowToolbar={<p className="mb-3 text-xs text-muted-foreground">{tr("适用于需要绑定码的旧版设备客户端。")}</p>} />
    {creating && <CreateInvitationDialog close={() => setCreating(false)} created={() => void mutate()} />}
    {revoke && <AdminActionDialog title={tr("撤销绑定邀请")} description={tr('「{0}」的绑定码将立即失效。', [revoke.label])}
      button={tr("确认撤销")} destructive close={() => setRevoke(undefined)} action={async () => {
        await douyinRequest(`/invitations/${revoke.id}`, 'DELETE');
        await mutate();
      }} />}
  </>;
}
