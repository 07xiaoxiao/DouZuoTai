import { tr } from '../context/language/locale';
export const douyinAdmin = '/api/local-admin/douyin';

export type CliStatus = 'unknown' | 'ready' | 'failed';
export type Authorization = 'unknown' | 'authorized' | 'expired';
export type DouyinAccount = { id: string; nickname: string; authorization: Authorization };
export type DouyinBinding = { deviceId: string; deviceName: string; lastSeen: number; online: boolean;
  cliStatus: CliStatus; account: DouyinAccount; worksSupported: boolean; featuresSupported: boolean };
export const bindingKey = ({ deviceId, account }: DouyinBinding) => JSON.stringify([deviceId, account.id]);
export type DouyinWork = { id: string; title: string; publishedAt: number | null; likes: number | null;
  comments: number | null; shares: number | null; url: string | null };
export type WorksQuery = { id: string; status: 'queued' | 'running' | 'done' | 'failed'; works?: DouyinWork[]; error?: string };
export type Device = {
  id: string; name: string; platform: string; online: boolean; lastSeen: number;
  cliStatus: CliStatus; cliVersion: string | null; accountCount: number; account: DouyinAccount | null;
};
export type Invitation = {
  id: string; label: string; createdAt: number; expiresAt: number;
  status: 'pending' | 'used' | 'expired' | 'revoked';
};
export type Activity = { id: number; kind: string; subject: string; detail: string; timestamp: number };
export type Overview = {
  devices: number; online: number; offline: number; authorized: number; expired: number; failed: number;
};

export async function douyinRequest<T>(path: string, method = 'GET', payload?: object): Promise<T> {
  const response = await fetch(douyinAdmin + path, {
    method, ...(payload ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(localizeDouyinError(result.error ?? '请求失败，请重试。'));
  return result as T;
}

export function localizeDouyinError(message: string) {
  const trace = message.match(/^(.+) 请求编号 ([a-zA-Z0-9_-]+)。$/);
  return trace ? tr('{0} 请求编号 {1}。', [tr(trace[1]), trace[2]]) : tr(message);
}
