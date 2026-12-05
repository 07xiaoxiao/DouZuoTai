import { tr } from '@/context/language/locale';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Download, QrCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { desktopRequest, hasMultipleDesktopAccounts, isDesktopClient } from '@/lib/desktop-bridge';

type State = { cli: 'unknown' | 'ready' | 'failed'; version: string | null; authorized: boolean; nickname: string | null; deviceId?: string };
type Scan = { status: string; retry: number; image: string; expires?: string; device: State };
const guide = 'https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html';

export type DesktopAuthorizationActions = {
  reauthorize: (deviceId: string, accountId: string) => void;
  refresh: () => Promise<void>;
};

export function DesktopCliControls({ onChange, ref }: { onChange: () => void; ref?: Ref<DesktopAuthorizationActions> }) {
  const [state, setState] = useState<State>();
  const [scan, setScan] = useState<Scan>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const scanGeneration = useRef({ value: 0 });
  const scanTarget = useRef<{ deviceId?: string; accountId?: string }>({});
  const multi = hasMultipleDesktopAccounts();

  useEffect(() => {
    if (!isDesktopClient()) return;
    const generation = scanGeneration.current;
    let cancelled = false;
    function refresh() {
      void desktopRequest<State>('status').then((value) => { if (!cancelled) setState(value); }).catch(() => undefined);
    }
    refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { cancelled = true; generation.value++; window.clearInterval(timer); };
  }, []);
  useImperativeHandle(ref, () => ({
    reauthorize: (deviceId, accountId) => { void start(deviceId, accountId); },
    refresh: async () => { setState(await desktopRequest<State>('refreshDeviceAuthorization')); },
  }));
  if (!isDesktopClient()) return null;

  async function start(deviceId?: string, accountId?: string) {
    if (!state || busy) return;
    if (deviceId && deviceId !== state.deviceId) {
      setNotice(tr('请在这条抖音账号绑定的电脑上重新扫码。'));
      return;
    }
    setBusy(true);
    setNotice('');
    scanTarget.current = { deviceId, accountId };
    try {
      if (state.cli !== 'ready') {
        setState(await desktopRequest<State>('install'));
        onChange();
        return;
      }
      const result = await desktopRequest<Scan>('scan', scanTarget.current);
      if (result.status === 'success') { setState(result.device); onChange(); return; }
      if (result.status !== 'pending' || !result.image) throw new Error(tr('当前没有可用的扫码二维码，请重试。'));
      scanGeneration.current.value++;
      setScan(result);
    } catch (error) { setNotice(error instanceof Error ? error.message : tr('抖音授权尚未完成。')); }
    finally { setBusy(false); }
  }

  function cancel() {
    scanGeneration.current.value++;
    scanTarget.current = {};
    setScan(undefined);
    setBusy(false);
    setNotice('');
    if (multi) void desktopRequest('cancelScan').catch(() => {});
  }

  async function confirm() {
    if (busy || !scan) return;
    const generation = ++scanGeneration.current.value;
    const expiry = scan.expires ? Date.parse(scan.expires) : NaN;
    setBusy(true);
    setNotice(tr('等待抖音确认…'));
    try {
      while (scanGeneration.current.value === generation) {
        if (Number.isFinite(expiry) && Date.now() >= expiry) throw new Error(tr('二维码已过期，请关闭弹窗并重新扫码。'));
        const result = await desktopRequest<Scan>('confirmScan', scanTarget.current);
        if (scanGeneration.current.value !== generation) return;
        if (result.status === 'success') { cancel(); setState(result.device); onChange(); return; }
        if (result.status !== 'pending') throw new Error(tr('二维码已失效，请关闭弹窗并重新扫码。'));
        if (!Number.isFinite(expiry)) throw new Error(tr('尚未确认，请在抖音确认后再点一次。'));
        await new Promise((resolve) => window.setTimeout(resolve, Math.min(45, Math.max(1, result.retry || 3)) * 1000));
      }
    } catch (error) {
      if (scanGeneration.current.value === generation) setNotice(error instanceof Error ? error.message : tr('无法读取抖音授权状态。'));
    } finally { if (scanGeneration.current.value === generation) setBusy(false); }
  }

  return <>
    <Button size="sm" variant={!multi && state?.authorized ? 'outline' : 'default'} className="rounded-none" disabled={!state || busy || (!multi && state.authorized)}
      onClick={() => void start()}>{state?.cli === 'ready' ? <QrCode /> : <Download />}
      {!multi && state?.authorized ? tr('本机已授权') : state?.cli === 'ready'
        ? tr(multi ? '添加抖音账号' : '本机扫码登录') : busy ? tr('正在安装…') : tr('安装抖音 CLI')}
    </Button>
    {notice && !scan && <span className="text-xs text-destructive" role="alert">{notice}</span>}
    {scan && <Dialog open onOpenChange={(open) => { if (!open) cancel(); }}>
      <DialogContent className="rounded-none sm:max-w-sm" showCloseButton={false}>
        <DialogHeader><DialogTitle>{tr("抖音扫码登录")}</DialogTitle><DialogDescription>
          {tr("使用抖音扫一扫，确认后点击「我已扫码」。")}<a href={guide} target="_blank" rel="noreferrer" className="underline">{tr("CLI 使用说明")}</a>
        </DialogDescription></DialogHeader>
        <img src={scan.image} alt={tr("抖音登录二维码")} width={210} height={210} className="mx-auto size-[210px] bg-white" />
        {notice && <Alert className="rounded-none"><AlertDescription>{notice}</AlertDescription></Alert>}
        <DialogFooter className="rounded-none"><Button variant="outline" className="rounded-none" onClick={cancel}>{tr("关闭")}</Button>
          <Button className="rounded-none" disabled={busy} onClick={() => void confirm()}>{tr("我已扫码")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}
