import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

type State = 'starting' | 'waiting' | 'importing' | 'canceling' | 'canceled' | 'success' | 'error';
const workerStates: readonly State[] = ['waiting', 'importing', 'canceled', 'success', 'error'];
type Job = { owner: string; state: State; message: string; running: boolean; child?: ChildProcess };

export function localMuseLogin(loadConfig: () => Promise<Record<string, string | undefined>>) {
  let job: Job | undefined;

  function status(current?: Job, code = 200) {
    const payload = current ? { state: current.state, message: current.message } : { state: 'idle', message: '' };
    return Response.json(payload, { status: code });
  }

  function stop(current?: Job) {
    if (!current?.running || current.state === 'importing') return;
    current.state = 'canceling';
    current.message = '正在关闭独立登录窗口。';
    current.child?.stdin?.end();
  }

  async function handle(method: string, owner: string, resourceOwner?: string) {
    const ownJob = job?.owner === owner ? job : undefined;
    if (method === 'GET') return status(ownJob);
    if (method === 'DELETE') {
      stop(ownJob);
      return status(ownJob);
    }
    if (method !== 'POST') return Response.json({ error: '请求方法无效。' }, { status: 405 });
    if (job?.running) {
      return ownJob ? status(ownJob, 202) : Response.json({ error: '已有网页登录任务，请稍后重试。' }, { status: 409 });
    }
    const current: Job = { owner, state: 'starting', message: '正在检查代理并打开浏览器。', running: true };
    job = current;

    function finish() {
      current.running = false;
      if (current.state === 'canceling') {
        current.state = 'canceled';
        current.message = '已取消网页登录。';
      } else if (current.state !== 'success' && current.state !== 'canceled' && current.state !== 'error') {
        current.state = 'error';
        current.message = '网页登录助手已结束，请重试。';
      }
    }

    try {
      const config = await loadConfig();
      if (current.state === 'canceling') {
        finish();
        return status(current);
      }
      if (!config.FRAMEDOCK_KEY || !config.HTTPS_PROXY) throw new Error('Missing Muse configuration');
      const executable = process.platform === 'win32' ? '../.venv/Scripts/python.exe' : '../.venv/bin/python';
      const label = 'Muse-' + new Date().toISOString().slice(0, 10) + '-' + randomBytes(2).toString('hex');
      const child = spawn(resolve(executable), ['-B', resolve('localMuseLogin.py')], {
        env: { ...process.env, FRAMEDOCK_KEY: config.FRAMEDOCK_KEY, FRAMEDOCK_MUSE_PROXY: config.HTTPS_PROXY,
          FRAMEDOCK_MUSE_LABEL: label, FRAMEDOCK_MUSE_RESOURCE_OWNER: resourceOwner ?? '' },
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      current.child = child;
      child.stdin.on('error', () => {});
      const lines = createInterface({ input: child.stdout });
      lines.on('line', (line) => {
        try {
          const update = JSON.parse(line) as { state: State; message: string };
          if (workerStates.includes(update.state) && typeof update.message === 'string') {
            if (current.state === 'canceling' && update.state === 'waiting') return;
            current.state = update.state;
            current.message = update.message;
          }
        } catch {
          // Only structured status messages are used.
        }
      });
      child.once('error', () => {
        current.state = 'error';
        current.message = '无法启动本机网页登录助手。';
      });
      child.once('close', finish);
    } catch {
      current.running = false;
      current.state = 'error';
      current.message = '请检查本机 Muse2API 服务和代理配置。';
    }
    return status(current, current.running ? 202 : 200);
  }

  return {
    handle,
    cancelFor(owner: string) { if (job?.owner === owner) stop(job); },
    close() { stop(job); },
  };
}
