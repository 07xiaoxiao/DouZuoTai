import { tr } from '@/context/language/locale';
import { useState } from 'react';
import { Copy } from 'lucide-react';
import { Link } from 'react-router';
import { AdminList } from '@/components/admin/admin-list';
import { Button } from '@/components/ui/button';
import { TableCell } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { hostedFrameDock, museService } from '@/lib/muse-admin';
import './integration.css';

const baseUrl = museService + '/v1';
const localOnlyOption = hostedFrameDock ? '' : ' -NoProxy';
const verifyCommand = [
  tr("$key = Read-Host '粘贴客户端 API Key' -AsSecureString | ConvertFrom-SecureString -AsPlainText"),
  '$headers = @{ Authorization = "Bearer $key" }',
  "$base = '" + baseUrl + "'",
  '(Invoke-RestMethod "$base/models" -Headers $headers' + localOnlyOption + ').data | Select-Object id',
].join('\n');
const chatCommand = [
  '$body = @{',
  "  model = 'muse-spark'",
  tr("  messages = @(@{ role = 'user'; content = '你好，请用一句话介绍你自己。' })"),
  '  stream = $false',
  '} | ConvertTo-Json -Depth 4',
  '$options = @{ Method = "Post"; Headers = $headers; ContentType = "application/json; charset=utf-8"; Body = $body }',
  '$reply = Invoke-RestMethod "$base/chat/completions" @options' + localOnlyOption,
  '$reply.choices[0].message.content',
].join('\n');

const endpoints = [
  { name: tr("列出模型"), method: 'GET', path: '/models' },
  { name: tr("对话补全"), method: 'POST', path: '/chat/completions' },
  { name: tr("Responses 对话"), method: 'POST', path: '/responses' },
  { name: tr("生成图片"), method: 'POST', path: '/images/generations' },
  { name: tr("编辑图片"), method: 'POST', path: '/images/edits' },
  { name: tr("创建视频任务"), method: 'POST', path: '/videos' },
  { name: tr("查询视频任务"), method: 'GET', path: '/videos/{task_id}' },
];
const columns = [
  { label: tr("功能"), width: '36%', className: 'pl-4!' },
  { label: tr("方法"), width: '18%' },
  { label: tr("路径（相对 Base URL）") },
];

function CopyButton({ label, value, primary = false }: { label: string; value: string; primary?: boolean }) {
  const [message, setMessage] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(tr("已复制"));
    } catch {
      setMessage(tr("请手动复制"));
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <span role="status" className="text-xs text-muted-foreground">{message}</span>
      <Button type="button" variant={primary ? 'default' : 'outline'} size="sm"
        aria-label={tr("复制 ") + label} onClick={() => void copy()}>
        {primary ? tr("复制验证命令") : <><Copy aria-hidden="true" />{tr("复制")}</>}
      </Button>
    </span>
  );
}

function CommandBlock({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-border">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-xs text-muted-foreground">PowerShell 7</span>
        <CopyButton label={label} value={value} />
      </div>
      <pre className="overflow-x-auto bg-muted/40 p-3 text-xs leading-relaxed"><code>{value}</code></pre>
    </div>
  );
}

export default function IntegrationPage() {
  return (
    <section aria-label={tr("接入指南")} className="integration-guide">
      <Tabs defaultValue="client">
        <TabsList variant="line" aria-label={tr("接入指南分类")}>
          <TabsTrigger value="client">{tr("客户端接入")}</TabsTrigger>
          <TabsTrigger value="examples">{tr("调用示例")}</TabsTrigger>
          <TabsTrigger value="endpoints">{tr("接口索引")}</TabsTrigger>
        </TabsList>
        <TabsContent value="client">
          <div className="guide-client-grid">
            <section aria-labelledby="integration-settings" className="guide-panel">
              <h2 id="integration-settings" className="guide-panel-heading">{tr("接入参数")}</h2>
              <dl className="guide-settings">
                <div>
                  <dt>Base URL</dt>
                  <dd className="guide-copy-value">
                    <code>{baseUrl}</code>
                    <CopyButton label="Base URL" value={baseUrl} />
                  </dd>
                </div>
                <div>
                  <dt>API Key</dt>
                  <dd className="text-muted-foreground">{tr("在")} <Link to="/admin/keys" className="text-foreground underline underline-offset-2">{tr("Key 管理")}</Link> {tr("生成客户端 API Key")}</dd>
                </div>
                <div>
                  <dt>{tr("模型 ID")}</dt>
                  <dd><code>muse-spark</code> / <code>muse-image</code> / <code>muse-video</code></dd>
                </div>
              </dl>
            </section>
            <section aria-labelledby="integration-steps" className="guide-panel">
              <h2 id="integration-steps" className="guide-panel-heading">{tr("首次接入")}</h2>
              <ol className="guide-steps">
                <li>
                  <span className="guide-step-number" aria-hidden="true"><span className="guide-step-leading-zero">0</span>1</span>
                  <div><strong>{tr("导入 Muse 账号")}</strong>
                    <Link to="/admin/accounts" className="guide-step-link">{tr("在账号管理中完成登录")}</Link>
                  </div>
                </li>
                <li>
                  <span className="guide-step-number" aria-hidden="true"><span className="guide-step-leading-zero">0</span>2</span>
                  <div><strong>{tr("配置客户端")}</strong><p>{tr("选择 OpenAI 兼容接口，填入接入参数")}</p></div>
                </li>
                <li>
                  <span className="guide-step-number" aria-hidden="true"><span className="guide-step-leading-zero">0</span>3</span>
                  <div><strong>{tr("测试连接")}</strong><p>{tr("确认能获取模型列表")}</p></div>
                </li>
              </ol>
            </section>
          </div>
          <section aria-labelledby="integration-verify" className="guide-verify guide-panel">
            <div>
              <h2 id="integration-verify">{tr("验证连接")}</h2>
              <p>{tr("在 PowerShell 7 运行复制的命令，按提示粘贴客户端 Key。")}</p>
            </div>
            <div className="guide-verify-actions">
              <code>GET /models</code>
              <CopyButton label={tr("验证命令")} value={verifyCommand} primary />
            </div>
          </section>
        </TabsContent>
        <TabsContent value="examples">
          <div className="guide-detail">
            <section aria-labelledby="integration-powershell" className="grid min-w-0 gap-2">
              <h2 id="integration-powershell" className="text-sm font-semibold">{tr("验证连接")}</h2>
              <p className="text-sm text-muted-foreground">{tr("在 PowerShell 7 运行命令，输入客户端 Key 后应返回模型列表。")}</p>
              <CommandBlock label={tr("验证命令")} value={verifyCommand} />
            </section>
            <section aria-labelledby="integration-chat" className="grid min-w-0 gap-2">
              <h2 id="integration-chat" className="text-sm font-semibold">{tr("对话示例")}</h2>
              <p className="text-sm text-muted-foreground">{tr("先在")} <Link to="/admin/accounts" className="text-foreground underline underline-offset-2">{tr("账号管理")}</Link> {tr("导入可用的 Muse 账号，再在同一个 PowerShell 窗口运行。")} </p>
              <CommandBlock label={tr("对话示例")} value={chatCommand} />
            </section>
          </div>
        </TabsContent>
        <TabsContent value="endpoints">
          <div className="guide-detail">
            <p className="text-sm text-muted-foreground">{tr("请求携带")} <code>Authorization: Bearer &lt;API Key&gt;</code>{tr("。创建视频任务后，用返回的")} <code>task_id</code> {tr("查询结果。")} </p>
            <ul className="guide-endpoint-list" aria-label={tr("FrameDock 接口")}>
              {endpoints.map(({ name, method, path }) => (
                <li key={path}>
                  <strong>{name}</strong>
                  <code><span>{method}</span> {path}</code>
                </li>
              ))}
            </ul>
            <div className="guide-endpoint-table">
              <AdminList label={tr("FrameDock 接口")} columns={columns} rows={endpoints}
                className="min-w-[440px]" rowKey={(item) => item.path} emptyMessage={tr("暂无接口")}
                renderCells={(item) => (
                  <>
                    <TableCell className="pl-4! font-medium">{item.name}</TableCell>
                    <TableCell className="font-mono text-muted-foreground">{item.method}</TableCell>
                    <TableCell><code>{item.path}</code></TableCell>
                  </>
                )}
              />
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}
