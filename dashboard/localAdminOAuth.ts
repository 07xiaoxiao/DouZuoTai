import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { normalizeEmail } from './localEmailAuth';

const providers = {
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
  },
};
type Provider = keyof typeof providers;
type Client = { id: string; secret: string };
type Pending = {
  provider: Provider;
  browser: string;
  verifier: string;
  nonce: string;
  redirectUri: string;
  expiresAt: number;
  setupTicket?: Buffer;
};
type Context = {
  origin: string;
  sameOrigin: boolean;
  setupTicket?: Buffer;
  finish: (account: { provider: Provider; identity: string; name: string; email?: string }, clearCookie: string, setupTicket?: Buffer) =>
    'signed-in' | 'inactive' | 'setup-expired' | 'setup-no-email' | 'owner-link' | 'member-link';
  recordLogin: () => void;
};

const prefix = '/api/local-admin/oauth';
const cookieName = 'framedock_oauth';
const lifetime = 600;
const tokenPattern = /^[a-f0-9]{64}$/;
const generate = () => randomBytes(32).toString('hex');
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 8000 });

async function githubVerifiedEmail(headers: Record<string, string>) {
  try {
    const response = await fetch('https://api.github.com/user/emails', {
      headers, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return undefined;
    const result: unknown = await response.json();
    if (!Array.isArray(result)) return undefined;
    const verified = result.flatMap((item: { email?: unknown; verified?: unknown; primary?: unknown } | null) => {
      const email = item?.verified === true ? normalizeEmail(item.email) : undefined;
      return email ? [{ email, primary: item?.primary === true }] : [];
    });
    return (verified.find((item) => item.primary) ?? verified[0])?.email;
  } catch {
    return undefined;
  }
}

async function identityFor(client: Client, flow: Pending, code: string) {
  const { provider } = flow;
  const authorization = await fetch(providers[provider].token, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.id, client_secret: client.secret, code, code_verifier: flow.verifier,
      redirect_uri: flow.redirectUri, grant_type: 'authorization_code',
    }),
  });
  if (!authorization.ok) throw new Error('OAuth token request failed');
  const tokens = await authorization.json();
  if (provider === 'google') {
    if (typeof tokens.id_token !== 'string') throw new Error('Missing Google ID token');
    const { payload } = await jwtVerify(tokens.id_token, googleKeys, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: client.id,
      algorithms: ['RS256'], maxTokenAge: '10 minutes', requiredClaims: ['sub', 'exp', 'nonce'],
    });
    if (payload.nonce !== flow.nonce || (payload.azp !== undefined && payload.azp !== client.id) ||
        (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== client.id) ||
        typeof payload.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(payload.sub)) {
      throw new Error('Invalid Google identity');
    }
    const email = payload.email_verified === true || payload.email_verified === 'true' ? normalizeEmail(payload.email) : undefined;
    return { subject: payload.sub, email };
  }
  if (typeof tokens.access_token !== 'string' || !tokens.access_token) throw new Error('Missing GitHub token');
  const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + tokens.access_token, 'User-Agent': 'FrameDock' };
  const [profile, email] = await Promise.all([
    fetch('https://api.github.com/user', { headers, redirect: 'error', signal: AbortSignal.timeout(8000) }),
    githubVerifiedEmail(headers),
  ]);
  if (!profile.ok) throw new Error('GitHub profile request failed');
  const user = await profile.json();
  if (!Number.isSafeInteger(user.id) || user.id < 1) throw new Error('Invalid GitHub identity');
  return { subject: String(user.id), email };
}

export function localAdminOAuth(
  credentials: Record<string, string | undefined>,
  secure: boolean,
) {
  const clients = new Map<Provider, Client>();
  for (const provider of ['github', 'google'] as const) {
    const key = 'FRAMEDOCK_ADMIN_' + provider.toUpperCase();
    const id = credentials[key + '_CLIENT_ID']?.trim();
    const secret = credentials[key + '_CLIENT_SECRET']?.trim();
    if (id && secret) clients.set(provider, { id, secret });
  }
  const pending = new Map<string, Pending>();
  function cookie(value: string, age: number) {
    return `${cookieName}=${value}; Path=${prefix}; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  }
  function json(res: ServerResponse, status: number, data: object) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(data));
  }
  function redirect(res: ServerResponse, location: string) {
    res.writeHead(303, { Location: location, 'Referrer-Policy': 'no-referrer' });
    res.end();
  }
  return async function handleOAuth(req: IncomingMessage, res: ServerResponse, path: string, context: Context) {
    const { sameOrigin, origin } = context;
    if (path === prefix && req.method === 'GET') {
      return json(res, 200, { providers: [...clients.keys()].map((provider) => ({ provider })) });
    }
    const route = path.match(/^\/api\/local-admin\/oauth\/(github|google)\/(start|callback)$/);
    if (!route) return json(res, 404, { error: '登录方式不存在。' });
    const provider = route[1] as Provider;
    const client = clients.get(provider);
    if (!client) return json(res, 404, { error: '此登录方式尚未配置。' });
    const action = route[2];
    if (action === 'callback') {
      if (req.method !== 'GET') return json(res, 405, { error: '请求方法无效。' });
      const query = new URL(req.url ?? '', origin).searchParams;
      const state = query.get('state') ?? '';
      const browser = req.headers.cookie?.match(/(?:^|;\s*)framedock_oauth=([a-f0-9]{64})(?:;|$)/)?.[1];
      const flow = tokenPattern.test(state) ? pending.get(state) : undefined;
      const errorPage = '/admin/login/?oauth=failed';
      if (!flow || flow.browser !== browser || flow.provider !== provider || flow.expiresAt <= Date.now()) {
        return redirect(res, errorPage);
      }
      pending.delete(state);
      const clearCookie = cookie('', 0);
      res.setHeader('Set-Cookie', clearCookie);
      const code = query.get('code');
      if (!code || code.length > 4096 || query.has('error')) return redirect(res, errorPage);
      try {
        const { subject, email } = await identityFor(client, flow, code);
        const identity = createHash('sha256').update(JSON.stringify([provider, client.id, subject])).digest('hex');
        const name = provider === 'github' ? 'GitHub 用户' : 'Google 用户';
        const result = context.finish({ provider, identity, name, email }, clearCookie, flow.setupTicket);
        if (result === 'signed-in') context.recordLogin();
        return redirect(res, '/admin/login/?oauth=' + result);
      } catch {
        return redirect(res, errorPage);
      }
    }
    if (req.method !== 'POST' || !sameOrigin) return json(res, 403, { error: '请求来源无效。' });
    const now = Date.now();
    for (const [state, entry] of pending) if (entry.expiresAt <= now) pending.delete(state);
    if (pending.size >= 2048) return json(res, 429, { error: '当前登录请求过多，请稍后重试。' });
    const state = generate();
    const flow: Pending = {
      provider, browser: generate(), verifier: generate(), nonce: generate(), expiresAt: now + lifetime * 1000,
      redirectUri: origin + prefix + '/' + provider + '/callback',
      setupTicket: context.setupTicket,
    };
    const url = new URL(providers[provider].authorize);
    url.search = new URLSearchParams({
      client_id: client.id, redirect_uri: flow.redirectUri, response_type: 'code', state,
      code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'), code_challenge_method: 'S256',
      ...(provider === 'google' ? { scope: 'openid email', nonce: flow.nonce, prompt: 'select_account' }
        : { scope: 'user:email', allow_signup: 'false' }),
    }).toString();
    pending.set(state, flow);
    res.setHeader('Set-Cookie', cookie(flow.browser, lifetime));
    return json(res, 200, { url: url.toString() });
  };
}
