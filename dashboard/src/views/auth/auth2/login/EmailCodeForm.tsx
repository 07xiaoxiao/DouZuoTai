import { tr } from '@/context/language/locale';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';

export default function EmailCodeForm({ registration, setupToken, linkOAuth, onSuccess, onUsePassword, focusOnMount }: {
  registration: boolean; setupToken?: string; linkOAuth: boolean; onSuccess: () => void;
  onUsePassword?: () => void; focusOnMount?: boolean;
}) {
  const [availability, setAvailability] = useState<'loading' | 'ready' | 'setup' | 'unavailable' | 'error'>('loading');
  const [statusRetry, setStatusRetry] = useState(0);
  const [address, setAddress] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<'send' | 'verify'>();
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const emailInput = useRef<HTMLInputElement>(null);
  const email = address.trim().toLowerCase();
  const purpose = registration ? 'register' : 'login';
  const endpoint = setupToken ? '/api/local-admin/admin-setup' : '/api/local-admin/email';
  const ready = Boolean(sentTo) && email === sentTo;
  const configured = availability === 'ready';
  const notice = availability === 'setup' ? { title: tr("请先绑定管理员邮箱"), description: tr("首次部署请从安装时生成的设置入口打开登录页。") }
    : availability === 'unavailable' ? setupToken
      ? { title: tr("首次设置入口不可用"), description: tr("管理员邮箱已绑定，或首次设置链接已失效。") }
      : { title: tr("邮箱验证码暂不可用"), description: tr("当前环境无法发送邮箱验证码。") }
    : availability === 'error' ? { title: tr("无法读取邮箱服务状态"), description: tr("请重试。") } : undefined;

  useEffect(() => {
    if (focusOnMount) emailInput.current?.focus();
  }, [focusOnMount]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Email status request failed');
        const status = await response.json();
        if (typeof status?.enabled !== 'boolean') throw new Error('Invalid email status');
        setAvailability(status.enabled === true ? 'ready' : status.setupRequired === true ? 'setup' : 'unavailable');
      })
      .catch(() => { if (!controller.signal.aborted) setAvailability('error'); });
    return () => controller.abort();
  }, [endpoint, statusRetry]);

  useEffect(() => {
    if (!retryAt) return;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) setRetryAt(0);
    };
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  async function request(action: 'send' | 'verify') {
    if (configured !== true || pending) return;
    setPending(action);
    try {
      const response = await fetch(endpoint + '/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, purpose, ...(setupToken ? { setupToken } : {}),
          ...(action === 'verify' ? { code, ...(linkOAuth ? { linkOAuth: true } : {}) } : {}) }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(tr(typeof result?.error === 'string' ? result.error : '邮箱验证码服务暂不可用。'));
      }
      if (action === 'verify') {
        onSuccess();
        return;
      }
      const { retryAfter } = await response.json();
      setSeconds(retryAfter);
      setRetryAt(Date.now() + retryAfter * 1000);
      setSentTo(email);
      setCode('');
      toast.success(tr("验证码已发送，请查看收件箱。"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tr("请求失败，请重试。"));
    } finally {
      setPending(undefined);
    }
  }

  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ready && code.length === 6) void request('verify');
  }

  return (
    <form className="auth-form" onSubmit={verify}>
      <div className="auth-field">
        <div className="auth-field-heading">
          <label htmlFor="auth-email">{tr("邮箱")}</label>
          {onUsePassword && <button className="auth-method-link" type="button" disabled={Boolean(pending)}
            onClick={onUsePassword}>{registration ? tr("账号密码注册") : tr("账号密码登录")}</button>}
        </div>
        <input id="auth-email" ref={emailInput} name="email" type="email" autoComplete="email"
          placeholder={tr("请输入邮箱地址")} maxLength={254} required disabled={Boolean(pending)}
          value={address} onChange={(event) => { setAddress(event.target.value); setCode(''); }} />
      </div>
      <div className="auth-field">
        <label htmlFor="auth-email-code">{tr("验证码")}</label>
        <div className="auth-code">
          <input id="auth-email-code" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
            autoComplete="one-time-code" placeholder={tr("6 位验证码")} required disabled={Boolean(pending) || !ready}
            value={code} onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, ''))} />
          <button className="auth-code__send" type="button" disabled={!configured || Boolean(pending) || (ready && seconds > 0)}
            onClick={() => {
              if (emailInput.current?.reportValidity()) void request('send');
            }}>
            {pending === 'send' ? tr("发送中…") : ready && seconds > 0 ? tr("{0} 秒后重发", [seconds]) : tr("发送验证码")}
          </button>
        </div>
      </div>
      <button className="auth-submit" type="submit" disabled={configured !== true || !ready || code.length !== 6 || Boolean(pending)}>
        {pending === 'verify' ? tr("验证中…") : setupToken || linkOAuth ? tr("绑定并登录") : registration ? tr("注册") : tr("登录")}<ChevronRight size={15} aria-hidden="true" />
      </button>
      {notice && <Alert className="dark" variant={availability === 'error' ? 'destructive' : 'default'}>
        <AlertTitle>{notice.title}</AlertTitle>
        <AlertDescription>{notice.description}</AlertDescription>
        {availability === 'error' && <AlertAction>
          <button type="button" className="auth-method-link" onClick={() => {
            setAvailability('loading');
            setStatusRetry((count) => count + 1);
          }}>{tr("重试")}</button>
        </AlertAction>}
      </Alert>}
    </form>
  );

}
