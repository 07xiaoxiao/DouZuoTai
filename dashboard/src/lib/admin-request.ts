import { getUiLanguage, tr } from '../context/language/locale';
export async function adminRequest<T>(path: string, method = 'GET', body: object = {}): Promise<T> {
  const response = await fetch(path, method === 'GET' ? undefined : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const details = result?.detail;
    const message = typeof details === 'string' ? details : result?.error;
    throw new Error(typeof message === 'string' && message ? tr(message) : tr('操作失败（HTTP {0}）。', [response.status]));
  }
  return result;
}

const dateTime = new Intl.DateTimeFormat(getUiLanguage(), {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
export const formatAdminTime = (value?: number | null) => value ? dateTime.format(value * 1000) : '—';
