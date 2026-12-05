import useSWR from 'swr';

export const officialCliAnnouncement = 'https://developer.open-douyin.com/forum/synthesize/post/6b11b48ad8bbe09fad62690b';

export function useOfficialCliRelease() {
  return useSWR<{ version: string | null }>('/api/local-admin/official-cli-release', async (path: string) => {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error('Official CLI version unavailable');
    return response.json();
  }, { refreshInterval: 15 * 60_000, shouldRetryOnError: false });
}

export function useDesktopRelease() {
  return useSWR<string>('/downloads/desktop-release.json', async (path: string) => {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error('Release information unavailable');
    const data = await response.json();
    if (typeof data?.version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(data.version)) {
      throw new Error('Invalid release version');
    }
    return data.version;
  }, { refreshInterval: 5 * 60_000, shouldRetryOnError: false });
}

export const windowsDownload = (version: string) => `/downloads/DouZuoTai-Windows-x64-v${version}.zip`;

export function hasNewerDesktopRelease(current: string, latest: string) {
  const installed = current.split('.').map(Number);
  const available = latest.split('.').map(Number);
  for (let index = 0; index < available.length; index++) {
    if (available[index] !== installed[index]) return available[index] > installed[index];
  }
  return false;
}
