import { tr } from '@/context/language/locale';
import { LockKeyhole } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router';
import { Toaster, toast } from 'sonner';
import { oauthAction, oauthNames, oauthOptions, setupTokenForLogin, takeOAuthResult, type OAuthOption, type OAuthProvider } from '@/lib/admin-oauth';
import githubIcon from './github.svg';
import googleIcon from './google.svg';
import EmailCodeForm from './EmailCodeForm';
import PasswordForm from './PasswordForm';
import { LanguageSwitch } from '@/components/admin/language-switch';
import { DesktopWindowControls } from '@/components/admin/desktop-window';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { desktopRequest, isCloudDesktop } from '@/lib/desktop-bridge';
import { productDescription, productLogo, productName } from '@/lib/product-brand';
import { useLanguage } from '@/context/language/LanguageContext';
import { useDesktopFrame } from '@/hooks/use-desktop-frame';
import './auth.css';

const passwordEndpoint = '/api/local-admin/password';
const providerButtons = [{ provider: 'github', icon: githubIcon }, { provider: 'google', icon: googleIcon }] as const;
const gridCells = Array.from({ length: 24 * 24 }, (_, index) => ({
  x: (index % 24) * 40,
  y: Math.floor(index / 24) * 40,
}));
export default function AdminLogin({ registration = false }: { registration?: boolean }) {
  useDesktopFrame('auth');
  const navigate = useNavigate();
  const { language } = useLanguage();
  const [providers, setProviders] = useState<OAuthOption[]>([]);
  const [passwordStatus, setPasswordStatus] = useState<{
    enabled: boolean; emailEnabled: boolean; registrationEnabled: boolean; firstRegistrationRequired: boolean;
  }>();
  const [loginMethod, setLoginMethod] = useState<'email' | 'password'>();
  const [starting, setStarting] = useState<OAuthProvider>();
  const [linkAccount, setLinkAccount] = useState<'owner' | 'member'>();
  const [setupToken] = useState(() => {
    const value = registration ? null : setupTokenForLogin();
    return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
  });
  const [linkOwnerSetup] = useState(() => {
    const match = registration && window.location.hash.match(/^#setup-owner=([a-f0-9]{64})$/);
    return match ? match[1] : undefined;
  });
  const [desktopOwnerSetup, setDesktopOwnerSetup] = useState<string | null>();
  const useDesktopSetup = registration && !linkOwnerSetup && passwordStatus?.firstRegistrationRequired === true && isCloudDesktop();
  const ownerSetupToken = linkOwnerSetup ?? desktopOwnerSetup ?? undefined;
  const heading = setupToken ? tr("绑定管理员邮箱") : registration ? tr("注册账号") : tr('登录 {0}', [productName]);
  const canUsePassword = !setupToken && !linkAccount;
  const passwordEnabled = canUsePassword && (registration
    ? Boolean(ownerSetupToken) || passwordStatus?.registrationEnabled === true
    : passwordStatus?.enabled === true);
  const canSwitchMethod = passwordEnabled && passwordStatus?.emailEnabled === true;
  const showPassword = passwordEnabled && (!canSwitchMethod || (loginMethod ?? (registration ? 'password' : 'email')) === 'password');
  const needsFirstRegistration = registration && !ownerSetupToken && passwordStatus?.firstRegistrationRequired;
  const finish = () => {
    if (registration && desktopOwnerSetup) void desktopRequest('clearOwnerSetup').catch(() => {});
    void navigate('/', { replace: true });
  };
  useEffect(() => {
    if (!useDesktopSetup) return;
    let active = true;
    void desktopRequest<string | null>('ownerSetup')
      .then((token) => { if (active) setDesktopOwnerSetup(token); })
      .catch(() => { if (active) setDesktopOwnerSetup(null); });
    return () => { active = false; };
  }, [useDesktopSetup]);
  useEffect(() => {
    if ((setupToken || linkOwnerSetup) && window.location.hash) {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
    }
    const controller = new AbortController();
    if (!setupToken) {
      void fetch(passwordEndpoint, { signal: controller.signal })
        .then(async (response) => response.ok ? await response.json().catch(() => null) : null)
        .then((status) => {
          if (!controller.signal.aborted) setPasswordStatus({ enabled: status?.enabled === true, emailEnabled: status?.emailEnabled === true,
            registrationEnabled: status?.registrationEnabled === true, firstRegistrationRequired: status?.firstRegistrationRequired === true });
        })
        .catch(() => { if (!controller.signal.aborted) setPasswordStatus({
          enabled: false, emailEnabled: false, registrationEnabled: false, firstRegistrationRequired: false,
        }); });
    }
    if (registration) return () => controller.abort();
    void oauthOptions(controller.signal, Boolean(setupToken)).then(setProviders).catch(() => {});
    const outcome = takeOAuthResult();
    if (outcome === 'signed-in') {
      void fetch('/api/local-admin/session').then((response) => {
        if (response.status !== 204) throw new Error('Session unavailable');
        return navigate('/', { replace: true });
      }).catch(() => toast.error(tr("无法恢复登录会话，请重试。")));
    }
    if (outcome === 'failed') toast.error(tr("授权未完成，请重试。"));
    if (outcome === 'inactive') toast.error(tr("此账号暂不可用，请联系管理员。"));
    if (outcome === 'owner-link' || outcome === 'member-link') {
      setLinkAccount(outcome === 'owner-link' ? 'owner' : 'member');
    }
    if (outcome === 'setup-no-email') toast.error(tr("该账号没有返回已验证邮箱。请换一个账号授权，或使用邮箱验证码。"));
    if (outcome === 'setup-expired') toast.error(tr("首次绑定链接已失效，或管理员已绑定。"));
    return () => controller.abort();
  }, [navigate, registration, setupToken, linkOwnerSetup]);
  useLayoutEffect(() => {
    const previousTitle = document.title;
    document.title = `${heading} · ${productName}`;
    return () => {
      document.title = previousTitle;
    };
  }, [heading]);

  async function signInWith(provider: OAuthProvider) {
    if (starting) return;
    setStarting(provider);
    try { await oauthAction(provider, setupToken); }
    catch (error) { toast.error((error as Error).message); setStarting(undefined); }
  }

  return (
    <main className="auth-page notranslate" lang={language} translate="no">
      <DesktopWindowControls floating />
      {createPortal(
        <Toaster theme="dark" position="top-right" closeButton toastOptions={{ closeButtonAriaLabel: tr("关闭提示") }} />,
        document.body,
      )}
      <aside className="auth-brand">
        <svg className="auth-brand__grid" aria-hidden="true">
          {gridCells.map(({ x, y }) => <rect key={`${x}:${y}`} x={x} y={y} width="40" height="40" />)}
        </svg>
        <a className="auth-brand__name" href="/" aria-label={tr("{0}首页", [productName])}>
          <img className="site-brand-mark" src={productLogo} alt="" width={36} height={36} />
          <span className="site-brand-text">{productName}</span>
        </a>
        <blockquote><p>{tr(productDescription)}</p><footer>{tr('独立开发的第三方桌面工具')}</footer></blockquote>
      </aside>
      <div className="auth-content">
        <div className="auth-stack">
          <div className="flex justify-end pb-3">
            <LanguageSwitch reload={false} />
          </div>
          <section className="auth-card" aria-labelledby="auth-title">
            <div className="auth-card__body">
              <header className="auth-card__heading">
                <h1 id="auth-title">{heading}</h1>
                {!registration && !setupToken && <p>{linkAccount === 'owner'
                  ? tr("验证管理员邮箱一次，即可绑定刚授权的账号")
                  : linkAccount === 'member' ? tr("验证刚授权的邮箱，绑定登录方式并保留两边的数据") : tr("选择登录方式")}</p>}
              </header>
              {!registration && <><div className="auth-providers" role="group" aria-label={setupToken ? tr("快捷绑定") : tr("第三方登录")}>
                {providerButtons.map(({ provider, icon }) => {
                  const available = providers.some((option) => option.provider === provider);
                  return <button key={provider} type="button" disabled={!available || Boolean(starting)}
                    title={available ? undefined : tr("暂未开通")}
                    onClick={() => void signInWith(provider)}>
                    <img className={provider === 'github' ? 'auth-provider-github' : undefined} src={icon} alt="" />
                    {starting === provider ? tr("正在跳转…") : tr(setupToken ? '{0} 绑定' : '{0} 登录', [oauthNames[provider]])}
                  </button>;
                })}
              </div>
              <div className="auth-divider"><span>{tr("或")}</span></div></>}
              {canUsePassword && (!passwordStatus || (useDesktopSetup && desktopOwnerSetup === undefined))
                ? <p role="status" className="auth-method-status">{tr("加载中…")}</p>
                : needsFirstRegistration ? <Alert className="dark"><AlertDescription>
                    {tr("请从一次性注册入口使用账号密码完成首次注册。")}
                  </AlertDescription></Alert>
                : showPassword ? <PasswordForm endpoint={passwordEndpoint} registration={registration} onSuccess={finish} ownerSetupToken={ownerSetupToken}
                    onUseEmail={canSwitchMethod ? () => setLoginMethod('email') : undefined} focusOnMount={loginMethod === 'password'} />
                : <EmailCodeForm registration={registration} setupToken={setupToken} linkOAuth={Boolean(linkAccount)} onSuccess={finish}
                    onUsePassword={canSwitchMethod ? () => setLoginMethod('password') : undefined} focusOnMount={loginMethod === 'email'} />}
              {!setupToken && <p className="auth-switch">{registration ? tr("已有账号？") : tr("还没有账号？")}
                <Link to={registration ? '/admin/login/' : '/admin/register/'}>{registration ? tr("返回登录") : tr("注册账号")}</Link>
              </p>}
            </div>
            <div className="auth-card__security">{tr("安全认证")} <LockKeyhole size={13} aria-hidden="true" /> {productName}
            </div>
          </section>
          <p className="auth-caption">{tr('{0} 账号服务', [productName])}<br /><a href="/">{tr('返回{0}首页', [productName])}</a></p>
        </div>
      </div>
    </main>
  );
}
