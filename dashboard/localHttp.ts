import type { IncomingMessage } from 'node:http';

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
