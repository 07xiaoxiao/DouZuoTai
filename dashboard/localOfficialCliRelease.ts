const officialVersionEndpoint = 'https://open.douyin.com/api/douyin/v1/cli/version/';
const versionPattern = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][A-Za-z0-9.-]+)?$/;

let latestVersion: string | null = null;
let refreshAfter = 0;
let pending: Promise<string | null> | undefined;

async function refresh() {
  try {
    const response = await fetch(officialVersionEndpoint, { redirect: 'error', signal: AbortSignal.timeout(4_000) });
    if (!response.ok) throw new Error('Official CLI version unavailable');
    const body = await response.json() as { data?: { latest_version?: unknown } };
    const version = body.data?.latest_version;
    if (typeof version !== 'string' || version.length > 40 || !versionPattern.test(version)) {
      throw new Error('Invalid official CLI version');
    }
    latestVersion = version;
    refreshAfter = Date.now() + 15 * 60_000;
  } catch {
    refreshAfter = Date.now() + 30_000;
  }
  return latestVersion;
}

export async function officialCliVersion() {
  if (Date.now() < refreshAfter) return latestVersion;
  pending ??= refresh().finally(() => { pending = undefined; });
  return pending;
}
