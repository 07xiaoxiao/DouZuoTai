import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { readJsonBody } from './localHttp';

const base = '/api/local-admin/media';
const types: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
};
function typeFor(name: string) {
  return name && name.length <= 255 && !/[\\/:\u0000-\u001f\u007f]/.test(name) && !name.startsWith('.')
    ? types[extname(name).toLowerCase()] : undefined;
}
function json(res: ServerResponse, status: number, value: object) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
export function localMedia(root: string) {
  const directory = resolve(root);
  return async (req: IncomingMessage, res: ServerResponse, path: string, owner: string) => {
    if (owner !== 'admin' && !/^member-[a-f0-9]{32}$/.test(owner)) return json(res, 403, { error: '当前账号没有媒体权限。' });
    const folder = owner === 'admin' ? directory : join(directory, owner);
    try {
      const actualRoot = await realpath(directory);
      const actualFolder = await realpath(folder);
      if (actualFolder !== (owner === 'admin' ? actualRoot : join(actualRoot, owner))) {
        return json(res, 403, { error: '媒体目录无效。' });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return path === base ? json(res, 200, { media: [] }) : json(res, 404, { error: '媒体文件不存在。' });
    }
    if (path === base) {
      const entries = await readdir(folder, { withFileTypes: true });
      const media = await Promise.all(entries.filter((e) => e.isFile() && typeFor(e.name)).map(async ({ name }) => {
        const info = await lstat(join(folder, name)).catch(() => null);
        return info?.isFile() ? { name, url: base + '/file/' + encodeURIComponent(name),
          kind: typeFor(name)!.startsWith('video/') ? 'video' : 'image', bytes: info.size, mtime: info.mtimeMs / 1000 } : null;
      }));
      return json(res, 200, { media: media.filter((entry) => entry !== null).sort((a, b) => b.mtime - a.mtime) });
    }
    if (path === base + '/delete') {
      let names: unknown;
      try { ({ names } = await readJsonBody(req, 32_768)); } catch { /* Invalid request. */ }
      if (!Array.isArray(names) || names.length > 100 || names.some((name) => typeof name !== 'string' || !typeFor(name))) {
        return json(res, 400, { error: '请检查选择的媒体文件。' });
      }
      let removed = 0;
      const errors: string[] = [];
      for (const name of new Set<string>(names)) {
        const file = join(folder, name);
        try {
          if (!(await lstat(file)).isFile()) throw new Error();
          await unlink(file);
          removed++;
        } catch { errors.push(name); }
      }
      return json(res, 200, { removed, errors });
    }
    let name: string;
    try { name = decodeURIComponent(path.slice((base + '/file/').length)); } catch {
      return json(res, 400, { error: '媒体文件名无效。' });
    }
    const type = typeFor(name);
    if (!type) return json(res, 404, { error: '媒体文件不存在。' });
    const file = join(folder, name);
    if (!(await lstat(file).catch(() => null))?.isFile()) return json(res, 404, { error: '媒体文件不存在。' });
    const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
    if (!fd) return json(res, 404, { error: '媒体文件不存在。' });
    const info = await fd.stat();
    if (!info.isFile()) { await fd.close(); return json(res, 404, { error: '媒体文件不存在。' }); }
    const size = info.size;
    const range = req.headers.range;
    const match = range?.match(/^bytes=(\d*)-(\d*)$/);
    const start = match?.[1] ? Number(match[1]) : match?.[2] ? Math.max(0, size - Number(match[2])) : 0;
    const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (range && (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start >= size || end < start)) {
      await fd.close();
      res.writeHead(416, { 'Content-Range': 'bytes */' + size });
      return res.end();
    }
    const download = new URLSearchParams(req.url?.split('?', 2)[1]).get('download') === 'true';
    res.writeHead(range ? 206 : 200, {
      'Content-Type': type, 'Content-Length': Math.max(0, end - start + 1), 'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff', 'Content-Disposition': (download ? 'attachment' : 'inline') +
        "; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD' || size === 0) { await fd.close(); return res.end(); }
    const stream = fd.createReadStream({ start, end });
    res.once('close', () => stream.destroy());
    stream.once('error', () => res.destroy());
    stream.pipe(res);
  };
}
