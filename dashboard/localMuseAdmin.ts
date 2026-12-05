import type { IncomingMessage, ServerResponse } from 'node:http';
import { museInternalOrigin as muse } from './localMuseOrigin';

const routes = [
  [/^\/accounts\/[a-f0-9]{12}$/, ['PATCH', 'DELETE'], 10_000],
  [/^\/accounts\/[a-f0-9]{12}\/(test|quota|cookies|keepalive|proxy\/test)$/, ['POST'], 180_000],
  [/^\/accounts\/keepalive$/, ['POST'], 900_000],
  [/^\/tasks$/, ['GET'], 10_000],
  [/^\/tasks\/task_[a-f0-9]{20}$/, ['DELETE'], 10_000],
  [/^\/tasks\/clear$/, ['POST'], 10_000],
  [/^\/media$/, ['GET'], 10_000],
  [/^\/media\/delete$/, ['POST'], 15_000],
  [/^\/generation-queue$/, ['GET', 'PUT'], 10_000],
  [/^\/apikey$/, ['GET'], 10_000],
  [/^\/apikey\/rotate$/, ['POST'], 10_000],
  [/^\/extension\/files$/, ['GET'], 10_000],
  [/^\/update\/check$/, ['GET'], 25_000],
  [/^\/update\/upgrade$/, ['POST'], 240_000],
  [/^\/activity\/(requests|operations)$/, ['GET'], 10_000],
] as const;

export async function readJsonBody(req: IncomingMessage, maxSize = 256_000): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxSize) throw new Error('请求内容过长。');
    chunks.push(chunk);
  }
  if (!size) return {};
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('请求格式无效。');
  return parsed as Record<string, unknown>;
}

export function museHeaders(key: string, owner?: string): Record<string, string> {
  return { Authorization: 'Bearer ' + key, ...(owner ? { 'X-FrameDock-Resource-Owner': owner } : {}) };
}

export async function forwardMuseAdmin(req: IncomingMessage, path: string, key: string, owner?: string): Promise<Response> {
  const route = routes.find(([pattern]) => pattern.test(path));
  const method = req.method ?? '';
  if (!route) return Response.json({ error: '接口不存在。' }, { status: 404 });
  if (!(route[1] as readonly string[]).includes(method)) return Response.json({ error: '请求方法无效。' }, { status: 405 });
  const headers = { ...museHeaders(key, owner), 'Content-Type': 'application/json' };
  let body: Record<string, unknown> | undefined;
  if (method !== 'GET') {
    if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
      return Response.json({ error: '请求格式无效。' }, { status: 415 });
    }
    try {
      body = await readJsonBody(req);
    } catch {
      return Response.json({ error: '请求格式无效或内容过长。' }, { status: 400 });
    }
  }
  const target = new URL(muse + '/admin' + path);
  const query = new URLSearchParams(req.url?.split('?', 2)[1]);
  for (const name of ['limit', 'force', 'q', 'result', 'page']) {
    const value = query.get(name);
    if (value) target.searchParams.set(name, value);
  }
  if (path === '/update/upgrade') body = { restart: true, local_restart: true };
  const response = await fetch(target, {
    method, headers, body: body && JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(route[2]),
  });
  if (path === '/apikey/rotate' && response.ok) {
    const { api_key, message } = await response.json();
    return Response.json({ api_key, message });
  }
  return response;
}

export function observeLocalAudit(
  res: ServerResponse, loadConfig: () => Promise<Record<string, string | undefined>>,
  method: string, action: 'login' | 'logout' | 'users', target = '',
) {
  res.once('finish', () => {
    void (async () => {
      const config = await loadConfig();
      if (!config.FRAMEDOCK_KEY) return;
      await fetch(muse + '/admin/activity/local', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.FRAMEDOCK_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, action, target, status: res.statusCode }),
        redirect: 'error', signal: AbortSignal.timeout(3500),
      });
    })().catch(() => console.warn('无法保存 FrameDock 本地操作记录'));
  });
}
