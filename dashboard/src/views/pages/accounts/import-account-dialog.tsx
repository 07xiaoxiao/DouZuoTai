import { tr } from '@/context/language/locale';
import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { framedockExtensionZip, requestFrameDockExtension } from '@/lib/framedock-extension';
import { hostedFrameDock } from '@/lib/muse-admin';

export const museAccountsEndpoint = '/api/local-admin/muse-accounts';
export const museLoginEndpoint = '/api/local-admin/muse-login';
export type MuseLoginStatus = {
  state: 'idle' | 'starting' | 'waiting' | 'importing' | 'canceling' | 'canceled' | 'success' | 'error';
  message: string;
};

export function museLoginActive(status?: MuseLoginStatus) {
  return status?.state === 'starting' || status?.state === 'waiting' ||
    status?.state === 'importing' || status?.state === 'canceling';
}

export async function requestMuseLogin(url: string, method = 'GET'): Promise<MuseLoginStatus> {
  if (hostedFrameDock && method === 'POST' && !await requestFrameDockExtension({ type: 'framedock:ping' })) {
    throw new Error(tr("未检测到 FrameDock 扩展。请安装后刷新此页，再打开 Muse 登录窗口。"));
  }
  const response = await fetch(url, { method });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(tr(typeof result?.error === 'string' ? result.error : '本机网页登录服务暂不可用。'));
  }
  const result: MuseLoginStatus & { ticket?: string; expiresAt?: number } = await response.json();
  if (hostedFrameDock && method === 'POST') {
    const opened = await requestFrameDockExtension({
      type: 'framedock:open-muse', ticket: result.ticket, expiresAt: result.expiresAt,
    });
    if (!opened) {
      await fetch(url, { method: 'DELETE' }).catch(() => undefined);
      throw new Error(tr("FrameDock 扩展未能打开 Muse 窗口，请重试。"));
    }
  } else if (hostedFrameDock && method === 'DELETE') {
    void requestFrameDockExtension({ type: 'framedock:cancel-muse' });
  }
  return { state: result.state, message: result.message };
}

export function ImportAccountDialog({ trigger, close, onSaved, browserLogin, onBrowserLogin }: {
  trigger: HTMLElement;
  close: () => void;
  onSaved: () => void;
  browserLogin?: MuseLoginStatus;
  onBrowserLogin: (method: 'POST' | 'DELETE') => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [browserAction, setBrowserAction] = useState(false);
  const [browserError, setBrowserError] = useState('');
  const browserActive = museLoginActive(browserLogin);

  async function changeBrowserLogin(method: 'POST' | 'DELETE') {
    setBrowserAction(true);
    setBrowserError('');
    try {
      await onBrowserLogin(method);
    } catch (failure) {
      setBrowserError(failure instanceof Error ? failure.message : tr("本机网页登录服务暂不可用。"));
    } finally {
      setBrowserAction(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>, batch = false) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      const response = await fetch(museAccountsEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch ? { batch: fields.get('batch') } : { label: fields.get('label'), cookie_header: fields.get('cookie_header') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(tr(typeof result.error === 'string' ? result.error : '导入失败。'));
      if (result.warning) toast.warning(tr("已导入 {0} 个账号。部分会话字段可能缺失，请确认账号状态。", [result.count ?? 1]));
      else toast.success(tr("已导入 {0} 个账号", [result.count ?? 1]));
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr("导入失败。"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) close(); }}>
      <DialogContent className="account-import-dialog" overlayClassName="account-import-backdrop"
        showCloseButton={false} finalFocus={() => trigger}>
        <DialogHeader>
          <DialogTitle>{tr("新增账号")}</DialogTitle>
          <DialogDescription className="sr-only">{tr("选择 Muse 账号导入方式")}</DialogDescription>
          <DialogClose render={<Button type="button" variant="ghost" size="icon-sm" aria-label={tr("关闭弹窗")} disabled={saving} />}>
            <X aria-hidden="true" />
          </DialogClose>
        </DialogHeader>
        <Tabs defaultValue={hostedFrameDock ? 'browser' : 'manual'}>
          <TabsList variant="line" aria-label={tr("账号导入方式")}>
            <TabsTrigger value="manual">{tr("手动导入")}</TabsTrigger>
            <TabsTrigger value="batch" disabled={saving}>{tr("批量导入")}</TabsTrigger>
            <TabsTrigger value="browser" disabled={saving}>{tr("网页登录")}</TabsTrigger>
          </TabsList>
          <TabsContent value="manual" keepMounted>
            <form onSubmit={(event) => void save(event)} autoComplete="off">
              <div className="account-import-fields">
                <div className="account-import-field">
                  <Label htmlFor="muse-account-label">{tr("账号邮箱")}</Label>
                  <Input id="muse-account-label" name="label" type="email" placeholder={tr("邮箱可留空")}
                    maxLength={254} disabled={saving} />
                </div>
                <div className="account-import-field">
                  <Label htmlFor="muse-account-cookie">Muse Cookie</Label>
                  <Textarea id="muse-account-cookie" name="cookie_header" spellCheck={false} maxLength={48000}
                    rows={4} placeholder={tr("粘贴单行 Cookie")} required disabled={saving} />
                </div>
                {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              </div>
              <DialogFooter>
                <DialogClose render={<Button type="button" variant="outline" disabled={saving} />}>{tr("取消")}</DialogClose>
                <Button type="submit" disabled={saving}>{saving ? tr("导入中…") : tr("导入账号")}</Button>
              </DialogFooter>
            </form>
          </TabsContent>
          <TabsContent value="batch">
            <form onSubmit={(event) => void save(event, true)} autoComplete="off">
              <div className="account-import-fields">
                <Label htmlFor="muse-batch-cookies">{tr("每行一个账号，邮箱可省略")}</Label>
                <Textarea id="muse-batch-cookies" name="batch" spellCheck={false} rows={6} maxLength={180000}
                  placeholder={tr("邮箱 | hatch_sess=…; hatch_vml=…")} required disabled={saving} />
                {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              </div>
              <DialogFooter><Button type="submit" disabled={saving}>{saving ? tr("导入中…") : tr("导入全部账号")}</Button></DialogFooter>
            </form>
          </TabsContent>
          <TabsContent value="browser">
            <div className="account-import-fields">
              <p className="text-muted-foreground">{tr("打开独立的 Chrome 或 Edge 窗口登录 Muse 并导入账号。")}</p>
              {hostedFrameDock && <>
                <p className="text-sm text-muted-foreground">{tr("首次使用请下载并解压 FrameDock 扩展。在 Chrome 或 Edge 的扩展管理页开启开发者模式，选择「加载已解压的扩展程序」。安装后刷新本页。")}</p>
                <p className="text-sm text-muted-foreground">{tr("若当前浏览器已登录 Muse，会导入当前账号。")}</p>
                <p className="text-sm text-muted-foreground">{tr("登录后可读取 Meta 邮箱。确认邮箱后，账号列表会显示它。")}</p>
                <Button variant="outline" nativeButton={false} className="w-fit" render={<a href={framedockExtensionZip} download />}>{tr("下载 FrameDock 扩展")}</Button>
              </>}
              {browserLogin?.message && <p role="status" className={browserLogin.state === 'error' ? 'text-destructive' : 'text-foreground'}>
                {tr(browserLogin.message)}
              </p>}
              {browserError && <p role="alert" className="text-destructive">{browserError}</p>}
            </div>
            <DialogFooter>
              {browserActive ? (
                <Button type="button" variant="outline" onClick={() => void changeBrowserLogin('DELETE')}
                  disabled={browserAction || browserLogin?.state === 'importing' || browserLogin?.state === 'canceling'}>{tr("取消登录")} </Button>
              ) : <DialogClose render={<Button type="button" variant="outline" />}>{tr("关闭")}</DialogClose>}
              <Button type="button" onClick={() => void changeBrowserLogin('POST')} disabled={browserActive || browserAction}>
                {browserActive || browserAction ? tr("网页登录中…") : tr("打开 Muse 登录窗口")}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
