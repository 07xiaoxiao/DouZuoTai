import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { framedockExtensionOrigin } from './src/lib/framedock-extension';
import { museInternalOrigin } from './localMuseOrigin';
import { museHeaders, readJsonBody } from './localMuseAdmin';

type Status = { state: 'waiting' | 'importing' | 'success' | 'error' | 'canceled'; message: string };
type Job = { session: Buffer; owner?: string; expiresAt: number; ticketHash: string; status: Status };
const allowed = ['hatch_sess', 'hatch_vml', 'hatch_gw'];
const hash = (ticket: string) => createHash('sha256').update(ticket).digest('hex');

export function localExtensionImport(
  loadConfig: () => Promise<Record<string, string | undefined>>, canImport: (session: Buffer) => boolean,
) {
  const jobs = new Map<string, Job>();
  const tickets = new Map<string, string>();

  function revoke(job: Job) { tickets.delete(job.ticketHash); }
  function status(session: Buffer) {
    const job = jobs.get(session.toString('hex'));
    if (!job) return { state: 'idle', message: '' };
    if (job.status.state === 'waiting' && job.expiresAt <= Date.now()) {
      revoke(job);
      job.status = { state: 'error', message: '登录已超时，请重新打开 Muse 登录窗口。' };
    }
    return job.status;
  }

  function start(session: Buffer, owner?: string) {
    const now = Date.now();
    for (const [key, job] of jobs) {
      if (job.expiresAt + 600000 < now) { revoke(job); jobs.delete(key); }
    }
    if (jobs.size >= 128 && !jobs.has(session.toString('hex'))) {
      return Response.json({ error: '当前登录请求较多，请稍后重试。' }, { status: 429 });
    }
    const key = session.toString('hex');
    const previous = jobs.get(key);
    if (previous?.status.state === 'importing') return Response.json({ error: '账号正在导入。' }, { status: 409 });
    if (previous) revoke(previous);
    const ticket = randomBytes(32).toString('hex');
    const ticketHash = hash(ticket);
    const expiresAt = now + 600000;
    const waiting: Status = { state: 'waiting', message: '请在新窗口完成 Muse 登录并确认导入。' };
    jobs.set(key, { session, owner, ticketHash, expiresAt, status: waiting });
    tickets.set(ticketHash, key);
    return Response.json({ ...waiting, ticket, expiresAt }, { status: 201 });
  }

  function cancel(session: Buffer, forget = false) {
    const key = session.toString('hex');
    const job = jobs.get(key);
    if (job && (forget || job.status.state === 'waiting')) {
      revoke(job);
      job.status = { state: 'canceled', message: '已取消 Muse 登录。' };
      if (forget) jobs.delete(key);
    }
    return status(session);
  }

  async function redeem(req: IncomingMessage): Promise<Response> {
    const headers = {
      'Access-Control-Allow-Origin': framedockExtensionOrigin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    };
    if (req.headers.origin !== framedockExtensionOrigin) return Response.json({ error: '扩展来源无效。' }, { status: 403 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const answer = (status: number, data: object) => Response.json(data, { status, headers });
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return answer(415, { error: '请求格式无效。' });
    let input: Record<string, unknown>;
    try { input = await readJsonBody(req, 48000); }
    catch { return answer(400, { error: '请求格式无效。' }); }
    if (typeof input.ticket !== 'string' || !/^[a-f0-9]{64}$/.test(input.ticket)) return answer(401, { error: '登录凭证无效。' });
    const ticketHash = hash(input.ticket);
    const key = tickets.get(ticketHash);
    const job = key && jobs.get(key);
    if (!job || job.status.state !== 'waiting' || job.expiresAt <= Date.now() || !canImport(job.session)) {
      return answer(401, { error: '登录请求已失效，请从 FrameDock 重新发起。' });
    }
    if (input.canceled === true) {
      cancel(job.session);
      return answer(200, { ok: true });
    }
    const cookies = (input.cookies ?? {}) as Record<string, unknown>;
    const expires = (input.expires ?? {}) as Record<string, unknown>;
    const selected: Record<string, string> = {};
    const expiry: Record<string, number> = {};
    for (const name of allowed) {
      const value = cookies[name];
      const until = expires[name];
      if (typeof value === 'string' && value.length <= 8192 && value && !/[\r\n\0]/.test(value)) {
        selected[name] = value;
        if (typeof until === 'number' && Number.isSafeInteger(until) && until > 0) expiry[name] = until;
      }
    }
    if (!selected.hatch_sess) return answer(400, { error: '没有读取到 Muse 登录会话。' });
    const email = input.metaEmail;
    if (email !== undefined && (typeof email !== 'string' || email.length > 254 ||
        !/^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/u.test(email))) {
      return answer(400, { error: '邮箱格式无效。' });
    }
    revoke(job);
    job.status = { state: 'importing', message: '正在导入 Muse 账号。' };
    try {
      const config = await loadConfig();
      if (!config.FRAMEDOCK_KEY || !canImport(job.session)) throw new Error('Import unavailable');
      const result = await fetch(museInternalOrigin + '/admin/accounts', {
        method: 'POST',
        headers: { ...museHeaders(config.FRAMEDOCK_KEY, job.owner), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: 'Muse 网页登录', cookies: selected, expires: expiry, browser_import: true, probe_on_import: true,
          ...(email ? { meta_email: email } : {}),
          ...(config.HTTPS_PROXY ? { proxy: { server: config.HTTPS_PROXY } } : {}),
        }),
        redirect: 'error', signal: AbortSignal.timeout(35000),
      });
      if (!result.ok) throw new Error('Import failed');
      const imported = await result.json() as { count?: number; updated?: boolean };
      if (imported.count !== 1) throw new Error('Import failed');
      job.status = { state: 'success', message: imported.updated ? '已更新原记录的 Muse 登录会话。' : 'Muse 账号已导入。' };
      return answer(201, { ok: true });
    } catch {
      job.status = { state: 'error', message: '导入未确认，请先核对账号列表，再决定是否重试。' };
      return answer(502, { error: job.status.message });
    }
  }

  return { start, status, cancel, redeem };
}
