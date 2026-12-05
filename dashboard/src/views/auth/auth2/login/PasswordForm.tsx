import { tr } from '@/context/language/locale';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, CircleAlert } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';

export default function PasswordForm({ endpoint, registration, onSuccess, onUseEmail, focusOnMount, ownerSetupToken }: {
  endpoint: string; registration: boolean; onSuccess: () => void; onUseEmail?: () => void; focusOnMount?: boolean; ownerSetupToken?: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const usernameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusOnMount) usernameInput.current?.focus();
  }, [focusOnMount]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const { username, password, confirmation } = Object.fromEntries(new FormData(event.currentTarget));
    if (registration && password !== confirmation) {
      setError(tr("两次输入的密码不一致。"));
      return;
    }
    setPending(true);
    setError('');
    try {
      const response = await fetch(registration ? endpoint + '/register' : endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, ownerSetupToken }),
      });
      if (response.status !== (registration ? 201 : 204)) {
        const result = await response.json().catch(() => null);
        throw new Error(tr(typeof result?.error === 'string' ? result.error : "暂时无法连接登录服务，请重试。"));
      }
      onSuccess();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr("请求失败，请重试。"));
      setPending(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={(event) => void submit(event)}>
      <div className="auth-field">
        <div className="auth-field-heading">
          <label htmlFor="login-username">{tr("账号")}</label>
          {onUseEmail && <button className="auth-method-link" type="button" disabled={pending}
            onClick={onUseEmail}>{registration ? tr("邮箱验证码注册") : tr("邮箱验证码登录")}</button>}
        </div>
        <input ref={usernameInput} id="login-username" name="username" autoComplete="username"
          pattern={registration ? '[A-Za-z0-9][A-Za-z0-9._\\-]{2,59}' : undefined}
          minLength={registration ? 3 : undefined} maxLength={registration ? 60 : 128}
          title={registration ? tr("账号使用 3–60 位英文字母、数字、下划线、连字符或点。") : undefined}
          required disabled={pending} />
      </div>
      <div className="auth-field">
        <label htmlFor="login-password">{tr("密码")}</label>
        <input id="login-password" name="password" type="password" autoComplete={registration ? 'new-password' : 'current-password'}
          minLength={registration ? 8 : undefined} placeholder={registration ? tr("至少 8 个字符") : undefined}
          maxLength={256} required disabled={pending} />
      </div>
      {registration && <div className="auth-field">
        <label htmlFor="register-confirmation">{tr("确认密码")}</label>
        <input id="register-confirmation" name="confirmation" type="password" autoComplete="new-password"
          minLength={8} maxLength={256} required disabled={pending} />
      </div>}
      {error && <Alert className="dark" variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertDescription>{error}</AlertDescription>
      </Alert>}
      <button type="submit" className="auth-submit" disabled={pending}>
        {registration ? (pending ? tr("注册中…") : tr("注册"))
          : (pending ? tr("正在登录…") : tr("登录"))}<ChevronRight size={15} aria-hidden="true" />
      </button>
    </form>
  );
}
