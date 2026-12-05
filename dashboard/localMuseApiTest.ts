import { STATUS_CODES, type IncomingMessage } from 'node:http';
import { museApiTestRoutes, type MuseApiTestKind } from './src/lib/muse-api-test';
import { museInternalOrigin } from './localMuseOrigin';
import { museHeaders } from './localMuseAdmin';

const maxBodyBytes = 32768;
const maxPromptLength = 8000;

export async function localMuseApiTest(req: IncomingMessage, loadConfig: () => Promise<Record<string, string | undefined>>,
  canGenerate: () => boolean, owner?: string) {
  if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
    return Response.json({ error: '请求格式无效。' }, { status: 415 });
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBodyBytes) return Response.json({ error: '请求内容过长。' }, { status: 413 });
    chunks.push(chunk);
  }
  let input: { kind?: unknown; prompt?: unknown; taskId?: unknown } | null;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return Response.json({ error: '请求格式无效。' }, { status: 400 });
  }

  if (typeof input?.kind !== 'string' || !Object.hasOwn(museApiTestRoutes, input.kind)) {
    return Response.json({ error: '请选择要测试的 Muse 接口。' }, { status: 400 });
  }
  const kind = input.kind as MuseApiTestKind;
  const endpoint = museApiTestRoutes[kind];
  let method: string = endpoint.method;
  let path: string = endpoint.path;
  let payload: object | undefined;

  if (input.taskId !== undefined) {
    if (!endpoint.taskPath || typeof input.taskId !== 'string' || !/^task_[a-f0-9]{12,32}$/.test(input.taskId)) {
      return Response.json({ error: '任务 ID 格式无效。' }, { status: 400 });
    }
    method = 'GET';
    path = endpoint.taskPath + input.taskId;
  } else if (method === 'POST') {
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt || prompt.length > maxPromptLength) {
      return Response.json({ error: '请输入 1 到 8000 个字符。' }, { status: 400 });
    }
    payload = kind === 'chat'
      ? { model: endpoint.model, stream: false, messages: [{ role: 'user', content: prompt }] }
      : { model: endpoint.model, prompt };
  }

  if (method === 'POST' && !canGenerate()) return Response.json({ error: '当前角色没有发起测试的权限。' }, { status: 403 });

  try {
    const config = await loadConfig();
    if (!config.FRAMEDOCK_KEY) return Response.json({ error: '本机 Muse2API Key 尚未配置。' }, { status: 503 });
    const headers = museHeaders(config.FRAMEDOCK_KEY, owner);
    if (payload) headers['Content-Type'] = 'application/json';
    const response = await fetch(museInternalOrigin + '/v1' + path, {
      method,
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(kind === 'chat' ? 360000 : 15000),
    });
    const data: unknown = await response.json().catch(() => ({ message: 'Muse2API 返回了非 JSON 响应。' }));
    return Response.json({ status: response.status, statusText: STATUS_CODES[response.status] ?? '', data });
  } catch (failure) {
    return failure instanceof Error && failure.name === 'TimeoutError'
      ? Response.json({ error: '请求超时。如果已提交生成任务，请先确认任务状态再重试。' }, { status: 504 })
      : Response.json({ error: '无法连接本机 Muse2API，请检查服务是否已启动。' }, { status: 502 });
  }
}
