import { tr } from '@/context/language/locale';
export type OAuthProvider = 'github' | 'google';
export type OAuthOption = { provider: OAuthProvider };
export const oauthNames: Record<OAuthProvider, string> = { github: 'GitHub', google: 'Google' };
const endpoint = '/api/local-admin/oauth';
const setupRetryKey = 'framedock-setup-retry';

export async function oauthOptions(signal: AbortSignal, setup: boolean): Promise<OAuthOption[]> {
  const response = await fetch(setup ? endpoint + '?setup=1' : endpoint, { signal });
  if (!response.ok) return [];
  const result: { providers?: unknown } | null = await response.json().catch(() => null);
  const providers: unknown[] = Array.isArray(result?.providers) ? result.providers : [];
  return providers.filter((option): option is OAuthOption => (
    typeof option === 'object' && option !== null && 'provider' in option &&
    (option.provider === 'github' || option.provider === 'google')
  ));
}

export async function oauthAction(provider: OAuthProvider, setupToken?: string) {
  const response = await fetch(`${endpoint}/${provider}/start`, {
    method: 'POST',
    ...(setupToken ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setupToken }) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.url !== 'string' || !result.url.trim()) {
    throw new Error(tr(typeof result?.error === 'string' ? result.error : "暂时无法连接登录服务，请重试。"));
  }
  if (setupToken) window.sessionStorage.setItem(setupRetryKey, setupToken);
  window.location.assign(result.url);
}

export function setupTokenForLogin() {
  const url = new URL(window.location.href);
  const fromLink = new URLSearchParams(url.hash.slice(1)).get('setup');
  const outcome = url.searchParams.get('oauth');
  const stored = window.sessionStorage.getItem(setupRetryKey);
  return fromLink ?? (outcome === 'failed' || outcome === 'setup-no-email' ? stored : null);
}

export function takeOAuthResult() {
  const url = new URL(window.location.href);
  const outcome = url.searchParams.get('oauth');
  if (outcome) {
    window.sessionStorage.removeItem(setupRetryKey);
    url.searchParams.delete('oauth');
    window.history.replaceState(window.history.state, '', url);
  }
  return outcome;
}
