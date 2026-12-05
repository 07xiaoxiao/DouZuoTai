import { tr } from '@/context/language/locale';
import { useState, type FormEvent } from 'react';
import { Light as SyntaxHighlighter } from 'react-syntax-highlighter';
import json from 'react-syntax-highlighter/dist/esm/languages/hljs/json';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { museApiBaseUrl, museApiTestEndpoint, museApiTestRoutes, type MuseApiTestKind, type MuseApiTestResult } from '@/lib/muse-api-test';
import './api-test.css';

SyntaxHighlighter.registerLanguage('json', json);

const kinds = ['models', 'chat', 'image', 'video'] as const;
const modelExample = { status: 200, statusText: 'OK' };
const modelExampleJson = [
  '{',
  '  "object": "list",',
  '  "data": [',
  ...kinds.slice(1).map((kind, index, items) => (
    '    { "id": ' + JSON.stringify(museApiTestRoutes[kind].model) + ', "object": "model" }'
    + (index < items.length - 1 ? ',' : '')
  )),
  '  ]',
  '}',
].join('\n');

function taskIdFrom(data: unknown) {
  if (!data || typeof data !== 'object' || !('task_id' in data)) return '';
  return typeof data.task_id === 'string' ? data.task_id : '';
}

function TestPane({ kind }: { kind: MuseApiTestKind }) {
  const endpoint = museApiTestRoutes[kind];
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<MuseApiTestResult>();
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [taskId, setTaskId] = useState('');
  const example = !result && kind === 'models' && !pending && !error;
  const shown = result ?? (example ? modelExample : undefined);
  const output = result ? JSON.stringify(result.data, null, 2) : example ? modelExampleJson : '';

  async function run(input: { prompt?: string; taskId?: string }) {
    if (pending) return;
    setPending(true);
    setError('');
    setCopyStatus('');
    try {
      const response = await fetch(museApiTestEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, ...input }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || tr("接口测试失败，请重试。"));
      setResult(payload);
      if (endpoint.taskPath && !input.taskId && payload.status < 400) setTaskId(taskIdFrom(payload.data));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr("接口测试失败，请重试。"));
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = new FormData(event.currentTarget).get('prompt');
    void run(typeof prompt === 'string' ? { prompt } : {});
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(output);
      setCopyStatus(tr("已复制"));
    } catch {
      setCopyStatus(tr("请手动复制"));
    }
  }

  return (
    <div className="api-test-grid">
      <form className="api-test-panel" aria-label={tr("请求")} onSubmit={submit}>
        <header className="api-test-panel-header"><h2>{tr("请求")}</h2></header>
        <div className="api-test-request-body">
          <dl className="api-test-properties">
            <div>
              <dt>{tr("方法")}</dt>
              <dd className="api-test-method"><code>{endpoint.method}</code><code>{endpoint.path}</code></dd>
            </div>
            <div><dt>Base URL</dt><dd><code>{museApiBaseUrl}</code></dd></div>
            <div><dt>{tr("鉴权")}</dt><dd>{tr("使用本机 API Key")}</dd></div>
            {endpoint.model && <div><dt>{tr("模型 ID")}</dt><dd><code>{endpoint.model}</code></dd></div>}
          </dl>
          {endpoint.method === 'POST' && (
            <div className="api-test-input">
              <Label htmlFor={'api-test-prompt-' + kind}>{kind === 'chat' ? tr("消息") : tr("提示词")}</Label>
              <Textarea id={'api-test-prompt-' + kind} name="prompt" required maxLength={8000} disabled={pending}
                placeholder={kind === 'chat' ? tr("输入要发送的消息") : tr("描述你要生成的内容")} />
            </div>
          )}
          {taskId && <p className="api-test-task"><span>{tr("任务 ID")}</span><code>{taskId}</code></p>}
          <footer className="api-test-footer">
            {taskId && <Button type="button" variant="outline" size="sm" disabled={pending}
              onClick={() => void run({ taskId })}>{tr("查询结果")}</Button>}
            <Button type="submit" size="sm" disabled={pending}>{pending ? tr("请求中…") : tr("发送请求")}</Button>
          </footer>
        </div>
      </form>
      <section className="api-test-panel" aria-label={tr("响应")} aria-busy={pending}>
        <header className="api-test-panel-header">
          <h2>{example ? tr("示例响应") : tr("响应")}</h2>
          <div className="api-test-response-actions">
            <span role="status" className="text-xs text-muted-foreground">{copyStatus}</span>
            {shown && <span className="api-test-status" data-tone={shown.status < 400 ? 'success' : 'error'}>
              {shown.status} {shown.statusText}
            </span>}
            <Button type="button" variant="outline" size="sm" disabled={!output} onClick={() => void copy()}>{tr("复制响应")} </Button>
          </div>
        </header>
        <div className="api-test-response">
          {error && <p role="alert" className="mb-2 text-destructive">{error}</p>}
          {pending && <p role="status" className="mb-2 text-muted-foreground">{tr("等待 FrameDock 响应…")}</p>}
          {output ? (
            <SyntaxHighlighter language="json" useInlineStyles={false} className="api-test-json">{output}</SyntaxHighlighter>
          ) : !pending && !error ? <p className="api-test-empty">{tr("发送请求后显示响应。")}</p> : null}
        </div>
      </section>
    </div>
  );
}

export default function ApiTestPage() {
  return (
    <section className="api-test-page" aria-label={tr("接口测试")}>
      <Tabs defaultValue="models">
        <TabsList variant="line" aria-label={tr("测试接口")}>
          {kinds.map((kind) => <TabsTrigger key={kind} value={kind}>{museApiTestRoutes[kind].label}</TabsTrigger>)}
        </TabsList>
        {kinds.map((kind) => (
          <TabsContent key={kind} value={kind} keepMounted>
            <TestPane kind={kind} />
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
