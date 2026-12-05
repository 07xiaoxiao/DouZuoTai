export const framedockExtensionId = 'elibepagaogkkiagggdidpoidgfkgphi';
export const framedockExtensionOrigin = 'chrome-extension://' + framedockExtensionId;
export const framedockExtensionZip = '/framedock-muse-extension.zip';

type ExtensionRuntime = {
  lastError?: { message?: string };
  sendMessage: (id: string, payload: object, callback: (response?: { ready?: boolean }) => void) => void;
};

export function requestFrameDockExtension(payload: object): Promise<boolean> {
  const runtime = (globalThis as { chrome?: { runtime?: ExtensionRuntime } }).chrome?.runtime;
  if (!runtime?.sendMessage) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(false), 7000);
    try {
      runtime.sendMessage(framedockExtensionId, payload, (response) => {
        window.clearTimeout(timer);
        resolve(!runtime.lastError && response?.ready === true);
      });
    } catch {
      window.clearTimeout(timer);
      resolve(false);
    }
  });
}
