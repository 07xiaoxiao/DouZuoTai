import { tr } from '@/context/language/locale';
import { Ellipsis } from 'lucide-react';
import { toast } from 'sonner';
import { MuseActionDialog, MuseActionDialogFooter } from '@/components/admin/muse-action-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatAdminTime, museAdmin, museRequest } from '@/lib/muse-admin';

export type AccountAction = 'test' | 'quota' | 'keepalive' | 'proxy' | 'remark' | 'toggle' | 'cookies' | 'delete' | 'all';
type AccountTarget = { id: string; label: string; enabled: boolean; remark?: string; proxy?: { server?: string; username?: string } | null };
const actions = {
  test: tr("检测会话"), quota: tr("查询额度"), keepalive: tr("单个保活"), proxy: tr("代理配置和测试"),
  remark: tr("编辑备注"), toggle: tr("切换启停"), cookies: tr("更新 Cookie"), delete: tr("删除账号"), all: tr("批量保活"),
};
export type AccountQuota = {
  plan?: string; weekly_reset?: string; checked_at?: number;
  weekly_used_pct?: number | null; extra_left?: string; extra_used_pct?: number; extra_expires?: string;
};
type Probe = {
  ok?: boolean; message?: string; status?: string;
  exit_ip?: string; note?: string; error?: string; refreshed?: { ok: boolean }[]; skipped_count?: number;
};

export function AccountActionMenu({ account, select, toggleDetails, detailsExpanded }: {
  account: AccountTarget; select: (action: AccountAction) => void; toggleDetails?: () => void; detailsExpanded?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={account.label + tr("的操作")}
        className={toggleDetails ? 'justify-self-end rounded-none' : undefined} />}><Ellipsis /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="rounded-none">
        {toggleDetails && <DropdownMenuItem onClick={toggleDetails}>
          {detailsExpanded ? tr("收起详情") : tr("查看详情")}
        </DropdownMenuItem>}
        {(['test', 'quota', 'keepalive', 'proxy', 'remark', 'toggle', 'cookies', 'delete'] as const).map((action) => (
          <DropdownMenuItem key={action} variant={action === 'delete' ? 'destructive' : 'default'} onClick={() => select(action)}>
            {action === 'toggle' ? (account.enabled ? tr("停用") : tr("启用")) : actions[action]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AccountQuotaDialog({ name, quota, pending, error, refresh, close }: {
  name: string; quota?: AccountQuota | null; pending: boolean; error?: string; refresh: () => void; close: () => void;
}) {
  const details = quota && [
    quota.plan && tr("套餐 · ") + quota.plan,
    quota.weekly_used_pct != null && tr("本周已用 · ") + quota.weekly_used_pct + '%',
    quota.weekly_reset && tr("每周重置 · ") + quota.weekly_reset,
    quota.extra_left && tr("额外额度 · ") + quota.extra_left,
    quota.extra_used_pct != null && tr("额外额度已用 · ") + quota.extra_used_pct + '%',
    quota.extra_expires && tr("额外额度到期 · ") + quota.extra_expires,
  ].filter(Boolean).join('\n');
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-h-[90vh] overflow-auto rounded-none max-sm:rounded-none! sm:max-w-xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{tr("查询额度")}</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <p className="whitespace-pre-wrap text-sm">{details || tr("未查询")}</p>
        {quota?.checked_at && <p className="text-sm text-muted-foreground">
          {tr("上次查询 {0}", [formatAdminTime(quota.checked_at)])}
        </p>}
        {pending && <p role="status" className="text-sm text-muted-foreground">{tr("正在后台刷新额度…")}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <MuseActionDialogFooter>
          <Button type="button" variant="outline" className="rounded-none" onClick={close}>{tr("关闭")}</Button>
          <Button type="button" className="rounded-none" disabled={pending} onClick={refresh}>{tr("查询额度")}</Button>
        </MuseActionDialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AccountActionDialog({ action, account, close, refresh }: {
  action: Exclude<AccountAction, 'quota'>; account?: AccountTarget; close: () => void; refresh: () => void;
}) {
  const title = action === 'toggle' ? (account?.enabled ? tr("停用账号") : tr("启用账号")) : actions[action];
  const base = museAdmin + '/accounts' + (account ? '/' + account.id : '');
  async function operate(fields: FormData, submitter: string) {
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    if (action === 'remark') {
      await museRequest(base, 'PATCH', { remark: value('remark') });
    } else if (action === 'toggle') {
      await museRequest(base, 'PATCH', { enabled: !account?.enabled });
    } else if (action === 'delete') {
      await museRequest(base, 'DELETE');
    } else if (action === 'cookies') {
      const cookie_header = value('cookies');
      if (!cookie_header) throw new Error(tr("请输入 Cookie。"));
      const result = await museRequest<Probe>(base + '/cookies', 'POST', { cookie_header });
      if (result.ok === false) throw new Error(result.message || tr("更新 Cookie 失败。"));
    } else if (action === 'proxy') {
      const server = value('server');
      const username = value('username');
      const password = String(fields.get('password') ?? '');
      const proxy = server ? { server, username, ...(password ? { password } : {}) } : null;
      if (submitter === 'test') {
        if (!proxy) throw new Error(tr("请先填写代理地址。"));
        const result = await museRequest<Probe>(base + '/proxy/test', 'POST', { proxy });
        refresh();
        if (result.ok === false) throw new Error(result.message || tr("代理测试失败。"));
        return [result.message ?? tr("代理测试完成。"), result.exit_ip && tr("出口 IP · ") + result.exit_ip].filter(Boolean).join('\n');
      }
      await museRequest(base, 'PATCH', { proxy });
    } else {
      const result = await museRequest<Probe>(base + '/' + (action === 'all' ? 'keepalive?force=true' : action), 'POST');
      refresh();
      if (result.ok === false) throw new Error(result.message || result.error || result.note || tr("操作未成功。"));
      if (result.refreshed) {
        const success = result.refreshed.filter((item) => item.ok).length;
        return tr("成功 {0} · 失败 {1} · 跳过 {2}", [success, result.refreshed.length - success, result.skipped_count ?? 0]);
      }
      return result.message ?? result.note ?? (result.ok ? tr("操作成功。") : tr("操作完成。"));
    }
    refresh();
    toast.success(title + tr("成功"));
  }
  return (
    <MuseActionDialog title={title} description={action === 'all' ? tr("为账号池中的全部启用账号执行一次保活。") :
      (account?.label || tr("Muse 账号")) + (action === 'delete' ? tr("。删除后需重新导入才能恢复。") : '')}
      destructive={action === 'delete'} button={action === 'proxy' ? tr("保存代理") : title} close={close} action={operate}>
      {action === 'remark' && <><Label htmlFor="account-action-remark">{tr("备注")}</Label><Textarea id="account-action-remark" name="remark" defaultValue={account?.remark} rows={4} maxLength={300} /></>}
      {action === 'cookies' && <><Label htmlFor="account-action-cookie">Muse Cookie</Label><Textarea id="account-action-cookie" name="cookies" rows={4} spellCheck={false} maxLength={48000} required /></>}
      {action === 'proxy' && <>
        <Label htmlFor="account-proxy-server">{tr("代理地址")}</Label>
        <Input id="account-proxy-server" name="server" defaultValue={account?.proxy?.server} placeholder="http://127.0.0.1:7897" />
        <Label htmlFor="account-proxy-username">{tr("用户名")}</Label>
        <Input id="account-proxy-username" name="username" defaultValue={account?.proxy?.username} />
        <Label htmlFor="account-proxy-password">{tr("密码")}</Label>
        <Input id="account-proxy-password" name="password" type="password" autoComplete="new-password" placeholder={tr("地址和用户名未修改时可保留原密码")} />
        <p className="text-muted-foreground">{tr("清空代理地址并保存会移除该账号的独立代理设置。")}</p>
        <Button className="w-fit rounded-none" type="submit" value="test" variant="outline">{tr("测试代理")}</Button>
      </>}
    </MuseActionDialog>
  );
}
