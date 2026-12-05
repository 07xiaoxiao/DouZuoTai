import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { hostname } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createAdminMiddleware } from './localAdminAuth';
import { museInternalOrigin } from './localMuseOrigin';

const port = Number(process.env.FRAMEDOCK_ADMIN_PORT ?? 5187);
const host = `127.0.0.1:${port}`;
const root = resolve(process.env.DOUYIN_DESKTOP_WEB ?? 'web');
const privateKey = process.env.DOUYIN_DESKTOP_TOKEN ?? '';
if (!/^[a-f0-9]{64}$/.test(privateKey)) throw new Error('Missing desktop startup key');
const gate = 'douyin_desktop_window';
const agent = new Set(['/api/local-admin/douyin/heartbeat', '/api/local-admin/douyin/work-jobs/claim',
  '/api/local-admin/douyin/work-jobs/ready', '/api/local-admin/douyin/work-jobs/complete']);
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.exe': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8' };
const admin = createAdminMiddleware(process.env);

function matches(value = '') {
  return /^[a-f0-9]{64}$/.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(privateKey));
}

function stop(res: ServerResponse, status: number) { res.writeHead(status).end(); }

function filePath(path: string) {
  const file = resolve(root, '.' + path);
  const inside = relative(root, file);
  return inside && inside !== '..' && !inside.startsWith('..' + sep) && resolve(root, inside) === file ? file : null;
}

async function staticFile(req: IncomingMessage, res: ServerResponse, raw: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return stop(res, 405);
  let path: string;
  try { path = decodeURIComponent(raw); }
  catch { return stop(res, 400); }
  if (path.includes('\\') || path.includes('\0') || path.split('/').some((part) => part.startsWith('.'))) return stop(res, 404);
  const page = path === '/' || path.startsWith('/admin/') || path.startsWith('/auth/');
  const file = filePath(page ? '/index.html' : path);
  if (!file) return stop(res, 404);
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) return stop(res, 404);
  res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size,
    'Cache-Control': path.startsWith('/assets/') ? 'private,max-age=31536000,immutable' : 'no-store',
    'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') return res.end();
  await pipeline(createReadStream(file), res);
}

async function media(req: IncomingMessage, res: ServerResponse, path: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return stop(res, 405);
  const headers = req.headers.range ? { Range: req.headers.range } : undefined;
  const response = await fetch(museInternalOrigin + path, { method: req.method, headers, redirect: 'error', signal: AbortSignal.timeout(120_000) });
  res.statusCode = response.status;
  for (const name of ['content-type', 'content-length', 'content-range', 'content-disposition', 'accept-ranges', 'cache-control']) {
    const value = response.headers.get(name);
    if (value) res.setHeader(name, value);
  }
  if (!response.body) return res.end();
  await pipeline(Readable.from(response.body), res);
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  if (req.headers.host !== host || !['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) {
    return stop(res, 403);
  }
  const raw = req.url ?? '/';
  const path = raw.split('?', 1)[0];
  if (!path.startsWith('/') || path.startsWith('//')) return stop(res, 400);
  if (path === '/desktop/launch' || path === '/desktop/attach') {
    if (!matches(req.headers.authorization?.slice(7)) || !req.headers.authorization?.startsWith('Bearer ')) return stop(res, 403);
    if (path === '/desktop/attach' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(admin.attachLocalDevice(hostname())));
    }
    if (path === '/desktop/launch' && req.method === 'GET') {
      res.writeHead(303, { Location: admin.firstDesktopUse() ? '/admin/register/' : '/', 'Cache-Control': 'no-store',
        'Set-Cookie': `${gate}=${privateKey}; Path=/; HttpOnly; SameSite=Strict` });
      return res.end();
    }
    return stop(res, 405);
  }
  const key = req.headers.cookie?.match(/(?:^|;\s*)douyin_desktop_window=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!matches(key) && !agent.has(path)) return stop(res, 403);
  if (path.startsWith('/v1/media/')) return media(req, res, raw);
  if (path.startsWith('/api/')) return admin.middleware(req, res, () => stop(res, 404));
  return staticFile(req, res, path);
}

const server = createServer({ headersTimeout: 20_000 }, (req, res) => {
  void handle(req, res).catch(() => { if (!res.headersSent) stop(res, 503); else res.destroy(); });
});
server.once('close', admin.close);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { server.close(); server.closeIdleConnections(); });
server.listen(port, '127.0.0.1');
