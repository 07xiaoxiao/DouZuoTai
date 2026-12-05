import { tr } from '../context/language/locale';
type NativeBridge = {
  postMessage: (message: string) => void;
  addEventListener: (event: 'message', listener: (event: MessageEvent) => void) => void;
  removeEventListener: (event: 'message', listener: (event: MessageEvent) => void) => void;
};

function nativeBridge() {
  if (typeof window === 'undefined') return undefined;
  const host = window as Window & { __DOUYIN_DESKTOP__?: boolean; chrome?: { webview?: NativeBridge } };
  return host.__DOUYIN_DESKTOP__ ? host.chrome?.webview : undefined;
}

export const isDesktopClient = () => Boolean(nativeBridge());
export const isCloudDesktop = () => isDesktopClient()
  && (window as Window & { __DOUYIN_DESKTOP_CLOUD__?: boolean }).__DOUYIN_DESKTOP_CLOUD__ === true;
export const hasScopedDesktopDevices = () => isCloudDesktop()
  && (window as Window & { __DOUYIN_DEVICE_SCOPE__?: boolean }).__DOUYIN_DEVICE_SCOPE__ === true;
export const hasMultipleDesktopAccounts = () => isCloudDesktop()
  && (window as Window & { __DOUYIN_MULTI_ACCOUNT__?: boolean }).__DOUYIN_MULTI_ACCOUNT__ === true;
type WindowAction = 'minimize' | 'maximize' | 'close';
type DesktopAction = 'status' | 'install' | 'scan' | 'confirmScan' | 'cancelScan' | 'bind' | 'ownerSetup' | 'clearOwnerSetup' | 'installDesktopUpdate' | 'syncDeviceAccount' | 'suspendDevice' | 'refreshDeviceAuthorization';
export const desktopVersion = () => isDesktopClient()
  ? (window as Window & { __DOUYIN_DESKTOP_VERSION__?: string }).__DOUYIN_DESKTOP_VERSION__
  : undefined;
let nextRequest = 0;

export function windowAction(action: WindowAction) {
  nativeBridge()?.postMessage(JSON.stringify({ action }));
}

export function setDesktopFrame(left: string, right: string, split: number) {
  nativeBridge()?.postMessage(JSON.stringify({ action: 'frame', left, right, split }));
}

export function desktopRequest<T>(action: DesktopAction, payload?: { code?: string; deviceId?: string; accountId?: string }): Promise<T> {
  const bridge = nativeBridge();
  if (!bridge) return Promise.reject(new Error(tr('请在 Windows 客户端操作。')));
  const id = ++nextRequest;
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(undefined, new Error(tr('客户端响应超时，请重试。'))),
      action === 'install' || action === 'installDesktopUpdate' ? 165_000 : 45_000);
    function finish(value?: T, error?: Error) {
      window.clearTimeout(timeout);
      bridge!.removeEventListener('message', receive);
      if (error) reject(error);
      else resolve(value as T);
    }
    function receive({ data }: MessageEvent) {
      if (!data || data.id !== id) return;
      finish(data.result, data.error ? new Error(tr(data.error)) : undefined);
    }
    bridge.addEventListener('message', receive);
    try { bridge.postMessage(JSON.stringify({ ...payload, id, action })); }
    catch { finish(undefined, new Error(tr('无法连接本机客户端。'))); }
  });
}
