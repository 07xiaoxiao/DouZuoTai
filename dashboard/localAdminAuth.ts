import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { localPeople } from './localPeople';
import { localAdminSessions } from './localAdminSessions';
import { localAdminOAuth } from './localAdminOAuth';
import { createEmailAuth, normalizeEmail } from './localEmailAuth';
import { businessMenuId, editableMenus, type MenuSettings } from './src/layouts/full/vertical/sidebar/management-menu';
import { isDouyinAgentPath, localDouyin } from './localDouyin';
import { douyinAdmin } from './src/lib/douyin-admin';
import { canAccessRoleMenu, validRolePermissions } from './src/lib/role-permissions';
import { pagePermissionFor } from './localAdminPermissions';
import { readJsonBody } from './localHttp';
import { localMedia } from './localMedia';
import { officialCliVersion } from './localOfficialCliRelease';

const legacySessionName = 'framedock_local_session';
const maxAge = 7 * 24 * 60 * 60;
const digest = (value: string) => createHash('sha256').update(value).digest();
const memberAccountPattern = /^[a-z0-9][a-z0-9._-]{2,59}$/i;

function sessionToken(cookieHeader: string | undefined, name: string) {
  return cookieHeader?.match(new RegExp('(?:^|;\\s*)' + name + '=([a-f0-9]{64})(?:;|$)'))?.[1];
}

function derivePasswordVerifier(password: string, salt: Uint8Array): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, result) => error ? reject(error) : resolve(result));
  });
}

export function createAdminMiddleware(environment: Record<string, string | undefined>) {
  const credentials = { ...environment };
  for (const [key, value] of Object.entries(environment)) {
    if (key.startsWith('DY_ADMIN_')) credentials['FRAMEDOCK_ADMIN_' + key.slice('DY_ADMIN_'.length)] ??= value;
  }
  // Require explicit opt-in so old password settings cannot silently enable a new login method.
  const configuredPassword = environment.FRAMEDOCK_ADMIN_PASSWORD;
  const username = credentials.FRAMEDOCK_ADMIN_USERNAME?.trim() || (configuredPassword ? 'admin' : undefined);
  const nickname = credentials.FRAMEDOCK_ADMIN_NICKNAME?.trim() || username?.trim() || '管理员';
  const password = credentials.FRAMEDOCK_ADMIN_PASSWORD;
  const sessionSecret = credentials.FRAMEDOCK_ADMIN_SESSION_SECRET;
  if (configuredPassword && (configuredPassword.length < 8 || configuredPassword.length > 256 || (username?.length ?? 0) > 128)) {
    throw new Error('FRAMEDOCK_ADMIN_PASSWORD must have 8–256 characters and FRAMEDOCK_ADMIN_USERNAME at most 128 characters.');
  }
  const passwordVerifier = configuredPassword && username ? digest(username + '\0' + configuredPassword) : undefined;
  const expected = sessionSecret && sessionSecret.length >= 32 ? digest(sessionSecret) :
    username && password && password.length >= 8 && digest(username + '\0' + password);
  const publicOrigin = credentials.FRAMEDOCK_ADMIN_PUBLIC_ORIGIN ? new URL(credentials.FRAMEDOCK_ADMIN_PUBLIC_ORIGIN) : undefined;
  if (publicOrigin && (publicOrigin.protocol !== 'https:' || publicOrigin.origin !== credentials.FRAMEDOCK_ADMIN_PUBLIC_ORIGIN)) {
    throw new Error('FRAMEDOCK_ADMIN_PUBLIC_ORIGIN must be an HTTPS origin without a path');
  }
  const secureCookie = publicOrigin ? '; Secure' : '';
  const stateDir = credentials.FRAMEDOCK_ADMIN_STATE_DIR ?? '.local-data';
  const serveMedia = localMedia(credentials.DY_MEDIA_DIR || resolve(stateDir, 'media'));
  const douyin = localDouyin(resolve(stateDir, 'douyin.sqlite'));
  const sessions = localAdminSessions(resolve(stateDir, 'admin-sessions.sqlite'));
  const oauth = localAdminOAuth(credentials, Boolean(publicOrigin));
  const oauthLinks = new Map<string, { email: string; identity: string; expires: number; kind: 'owner' | 'member' }>();
  const linkAge = 600;
  const linkCookie = (value: string, age: number) =>
    `framedock_oauth_link=${value}; Path=/api/local-admin/email; HttpOnly; SameSite=Strict; Max-Age=${age}${secureCookie}`;
  const people = localPeople(resolve(credentials.FRAMEDOCK_ADMIN_DATABASE_PATH || resolve(stateDir, 'people.sqlite')));
  const emailAuth = createEmailAuth(credentials, people, sessions.ownerEmail);
  const allowLocalOwner = Boolean(expected && !publicOrigin && !passwordVerifier && !emailAuth &&
    credentials.FRAMEDOCK_ADMIN_LOCAL_FIRST_USER === '1' && !sessions.ownerEmail());
  const ownerSetupHash = credentials.FRAMEDOCK_ADMIN_FIRST_PASSWORD_SETUP_HASH;
  const publicPasswordOwner = Boolean(publicOrigin && ownerSetupHash && /^[a-f0-9]{64}$/.test(ownerSetupHash)
    && !passwordVerifier && !emailAuth?.administratorConfigured && !sessions.ownerEmail());
  if (publicOrigin && (!expected || (!emailAuth && !passwordVerifier && !publicPasswordOwner))) {
    throw new Error('Configure FRAMEDOCK_ADMIN_PASSWORD or set up FrameDock email authentication and a session secret.');
  }
  if (expected) people.initialize();
  if (allowLocalOwner) people.claimLocalPasswordOwner();
  const emailSends = new Map<string, { failures: number; expiry: number }>();
  const emailVerifications = new Map<string, { failures: number; expiry: number }>();
  const passwordAttempts = new Map<string, { failures: number; expiry: number }>();
  const passwordRegistrations = new Map<string, { failures: number; expiry: number }>();
  let derivingPasswords = 0;

  function isLocalOwner(personId: number) {
    return (allowLocalOwner || publicPasswordOwner) && people.isLocalPasswordOwner(personId);
  }

  function roleFor(hash: Buffer) {
    if (sessions.has(hash, Date.now())) return sessions.readRole('admin');
    const member = people.memberSession(hash, Date.now());
    if (!member) return undefined;
    if (isLocalOwner(member.id)) return sessions.readRole('admin');
    const role = sessions.readRole('user');
    return role?.enabled ? role : undefined;
  }

  function takeAttempt(store: typeof emailSends, client: string, time: number, limit: number) {
    if (store.size >= 2048) {
      for (const [ip, bucket] of store) if (bucket.expiry <= time) store.delete(ip);
      if (store.size >= 2048 && !store.has(client)) return false;
    }
    const current = store.get(client);
    if (current && current.expiry > time) {
      if (current.failures >= limit) return false;
      current.failures++;
    } else store.set(client, { failures: 1, expiry: time + 60_000 });
    return true;
  }

  function respond(res: ServerResponse, status: number, message?: string) {
    res.statusCode = status;
    if (message) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(message ? JSON.stringify({ error: message }) : undefined);
  }

  function close() {
    sessions.close();
    people.close();
    douyin.close();
  }

  async function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
    const path = req.url?.split('?', 1)[0];
    if (!path?.startsWith('/api/local-admin/')) return next();
    res.setHeader('Cache-Control', 'no-store');
    const host = req.headers.host ?? '';
    const trustedHost = publicOrigin
      ? host === publicOrigin.host && req.headers['x-forwarded-proto'] === 'https'
      : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
    if (!trustedHost ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) {
      return respond(res, 403, '本地登录只允许从本机访问。');
    }
    const sameOrigin = req.headers.origin === (publicOrigin?.origin ?? 'http://' + host);
    if (!expected) return respond(res, 503, '登录服务尚未配置会话密钥。');
    const douyinPath = path.startsWith(douyinAdmin + '/') ? path.slice(douyinAdmin.length) : undefined;
    if (douyinPath && isDouyinAgentPath(douyinPath)) {
      if (req.method !== 'POST') return respond(res, 405, '仅支持 POST 请求。');
      return douyin.handle(req, res, douyinPath, '');
    }
    const now = Date.now();
    const forwarded = req.headers['x-real-ip'];
    const client = publicOrigin && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : 'local';
    // Browsers share cookies across ports on the same host. Keep loopback instances independent.
    const sessionName = publicOrigin ? legacySessionName : `${legacySessionName}_${host.match(/:(\d+)$/)?.[1] ?? '80'}`;
    const scopedToken = sessionToken(req.headers.cookie, sessionName);
    const legacyToken = publicOrigin ? undefined : sessionToken(req.headers.cookie, legacySessionName);
    const token = scopedToken ?? legacyToken;
    const sessionCookie = (value: string, age: number) => `${sessionName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secureCookie}`;
    // Bind stored tokens to the current credentials without storing a password verifier in SQLite.
    const sessionHash = (value: string) => createHash('sha256').update(value).update(expected).digest();
    const tokenHash = token ? sessionHash(token) : undefined;
    const issueSession = (additionalCookie?: string, personId?: number) => {
      const nextToken = randomBytes(32).toString('hex');
      const issuedAt = Date.now();
      const digest = sessionHash(nextToken);
      const expiresAt = issuedAt + maxAge * 1000;
      if (personId === undefined) {
        sessions.replace(tokenHash, digest, issuedAt, expiresAt);
        if (tokenHash) people.removeSession(tokenHash);
      } else {
        if (!people.startSession(personId, tokenHash, digest, issuedAt, expiresAt)) return false;
        if (tokenHash) sessions.remove(tokenHash);
      }
      if (personId === undefined || isLocalOwner(personId)) {
        res.once('finish', () => { try { sessions.audit('POST', '/local/login', '', res.statusCode); } catch {} });
      }
      const cookie = sessionCookie(nextToken, maxAge);
      res.setHeader('Set-Cookie', additionalCookie ? [additionalCookie, cookie] : cookie);
      return true;
    };
    const awaitingOwner = Boolean(publicOrigin && !publicPasswordOwner && emailAuth && !emailAuth.administratorConfigured);
    const awaitingPasswordOwner = () => publicPasswordOwner && !people.hasLocalPasswordOwner();
    const emailEnabled = () => Boolean(!awaitingOwner && !awaitingPasswordOwner() && emailAuth
      && (emailAuth.administratorConfigured || sessions.readRole('user')?.enabled));
    if (path === '/api/local-admin/password' || path === '/api/local-admin/password/register') {
      const registration = path.endsWith('/register');
      const membersEnabled = () => (!awaitingOwner || Boolean(passwordVerifier)) && sessions.readRole('user')?.enabled === true;
      if (!registration && req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        const registrationEnabled = membersEnabled() && !awaitingPasswordOwner();
        return res.end(JSON.stringify({ enabled: Boolean(passwordVerifier) || allowLocalOwner || publicPasswordOwner || registrationEnabled,
          emailEnabled: emailEnabled(), registrationEnabled, firstRegistrationRequired: awaitingPasswordOwner() }));
      }
      if (req.method !== 'POST') return respond(res, 405);
      if (!sameOrigin) return respond(res, 403, '请求来源无效。');
      if (!membersEnabled() && !publicPasswordOwner && (registration || (!passwordVerifier && !allowLocalOwner))) {
        return respond(res, 403, registration ? '账号密码注册暂不可用。' : '账号密码登录暂未开通。');
      }
      if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') return respond(res, 415, '请求格式无效。');
      let input: Record<string, unknown>;
      try { input = await readJsonBody(req, 4096); }
      catch { return respond(res, 400, '请求格式无效。'); }
      const setup = registration && input.ownerSetupToken !== undefined;
      const claimOwner = setup && awaitingPasswordOwner()
        && typeof input.ownerSetupToken === 'string' && /^[a-f0-9]{64}$/.test(input.ownerSetupToken)
        && timingSafeEqual(digest(input.ownerSetupToken), Buffer.from(ownerSetupHash!, 'hex'));
      if (registration && !claimOwner && (setup || awaitingPasswordOwner() || !membersEnabled())) {
        return respond(res, 403, '注册暂不可用，请检查注册入口。');
      }
      if (!takeAttempt(registration ? passwordRegistrations : passwordAttempts, client, now, registration ? 4 : 8)) {
        res.setHeader('Retry-After', '60');
        return respond(res, 429, registration ? '注册请求过多，请稍后再试。' : '登录尝试过多，请稍后再试。');
      }
      const name = typeof input.username === 'string' && input.username.length <= 128 ? input.username.trim() : '';
      const secret = typeof input.password === 'string' && input.password.length <= 256 ? input.password : '';
      if (registration && (!memberAccountPattern.test(name) || secret.length < 8)) {
        return respond(res, 400, '请输入有效的账号和至少 8 个字符的密码。');
      }
      if (registration && username && name.toLowerCase() === username.toLowerCase()) return respond(res, 409, '此账号已存在。');
      if (!registration && passwordVerifier && timingSafeEqual(passwordVerifier, digest(name + '\0' + secret))) {
        passwordAttempts.delete(client);
        issueSession();
        return respond(res, 204);
      }
      if (!memberAccountPattern.test(name) || secret.length < 8) {
        return respond(res, 401, '账号或密码错误。');
      }
      const credential = registration ? undefined : people.passwordCredential(name);
      if (!registration && !credential) return respond(res, 401, '账号或密码错误。');
      if (credential && !isLocalOwner(credential.id) && !membersEnabled()) return respond(res, 403, '该账号当前不可用，请联系管理员。');
      if (derivingPasswords >= 4) return respond(res, 429, '请求过多，请稍后重试。');
      derivingPasswords++;
      try {
        const salt = credential?.salt ?? randomBytes(16);
        const verifier = await derivePasswordVerifier(secret, salt);
        if (!claimOwner && (!credential || !isLocalOwner(credential.id)) && !membersEnabled()) {
          return respond(res, 403, '该账号当前不可用，请联系管理员。');
        }
        let personId: number;
        if (registration) {
          const created = people.registerWithPassword(name, Buffer.from(salt), verifier,
            claimOwner ? 'setup' : allowLocalOwner ? 'local' : undefined);
          if (created === null) return respond(res, 403, '注册暂不可用，请检查注册入口。');
          if (created === undefined) return respond(res, 409, '此账号已存在。');
          personId = created;
        } else {
          if (!credential || !timingSafeEqual(credential.verifier, verifier)) return respond(res, 401, '账号或密码错误。');
          personId = credential.id;
          passwordAttempts.delete(client);
        }
        if (!issueSession(undefined, personId)) return respond(res, 403, '该账号当前不可用，请联系管理员。');
        return respond(res, registration ? 201 : 204);
      } finally {
        derivingPasswords--;
      }
    }
    if (path === '/api/local-admin/email' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ enabled: emailEnabled(),
        ...(awaitingOwner ? { setupRequired: true } : {}) }));
    }
    const setup = path === '/api/local-admin/admin-setup';
    if (setup && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ enabled: Boolean(!publicPasswordOwner && emailAuth && !emailAuth.administratorConfigured && sessions.setupAvailable(now)) }));
    }
    const setupAction = path.match(/^\/api\/local-admin\/admin-setup\/(send|verify)$/);
    if (setupAction || path === '/api/local-admin/email/send' || path === '/api/local-admin/email/verify') {
      if (req.method !== 'POST' || !sameOrigin) return respond(res, 403, '请求来源无效。');
      if (!emailAuth) return respond(res, 503, '邮箱验证码服务暂未开通。');
      if (setupAction && publicPasswordOwner) return respond(res, 403);
      if (!setupAction && awaitingPasswordOwner()) return respond(res, 403, '注册暂不可用，请检查注册入口。');
      if (!setupAction && awaitingOwner) return respond(res, 503, '请先完成首次部署的管理员邮箱绑定。');
      if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') return respond(res, 415, '请求格式无效。');
      const sending = path.endsWith('/send');
      let input: Record<string, unknown>;
      try { input = await readJsonBody(req, 2048); }
      catch { return respond(res, 400, '请求格式无效。'); }
      const ticket = setupAction && typeof input.setupToken === 'string' && /^[a-f0-9]{64}$/.test(input.setupToken)
        ? digest(input.setupToken) : undefined;
      if (setupAction && (emailAuth.administratorConfigured || !ticket || !sessions.validSetup(ticket, now))) {
        return respond(res, 403, '专用链接已失效或管理员已绑定，请检查安装控制台。');
      }
      if (!setupAction && !emailAuth.isAdministratorLogin(input) && !sessions.readRole('user')?.enabled) {
        return respond(res, 403, '此邮箱登录或注册暂不可用。');
      }
      if (sending ? !takeAttempt(emailSends, client, now, 4) || !takeAttempt(emailSends, 'all', now, 30)
        : !takeAttempt(emailVerifications, client, now, 12)) {
        return respond(res, 429, '请求过多，请稍后重试。');
      }
      if (sending) {
        const result = await (ticket ? emailAuth.sendSetup(input, ticket.toString('hex')) : emailAuth.send(input));
        if (result.status !== 200) return respond(res, result.status, result.message);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ retryAfter: 60 }));
      }
      if (ticket) {
        const result = emailAuth.verifySetup(input, ticket.toString('hex'));
        if (result.status === 400) return respond(res, 400, '请输入有效的邮箱和 6 位验证码。');
        if (!result.email) return respond(res, 401, result.message || '验证码无效或已过期。');
        if (!sessions.finishSetup(ticket, result.email, Date.now())) {
          return respond(res, 403, '专用链接已失效或管理员已绑定。');
        }
        issueSession();
        return respond(res, 200);
      }
      const linkKey = input.linkOAuth === true ? req.headers.cookie?.match(/(?:^|;\s*)framedock_oauth_link=([a-f0-9]{64})(?:;|$)/)?.[1] : undefined;
      const link = linkKey ? oauthLinks.get(linkKey) : undefined;
      if (input.linkOAuth === true && (!link || link.expires <= Date.now() ||
          input.purpose !== 'login' || normalizeEmail(input.email) !== link.email ||
          emailAuth.isAdministratorLogin(input) !== (link.kind === 'owner'))) {
        return respond(res, 403, '请使用刚才授权的邮箱，或重新发起快捷登录绑定。');
      }
      const result = emailAuth.verify(input, link?.kind === 'member' ? link.identity : undefined);
      if (result.status === 400) return respond(res, 400, '请输入有效的邮箱和 6 位验证码。');
      if (!result.administrator && result.personId === undefined) {
        return respond(res, result.status, result.message || '该邮箱已注册，请使用邮箱登录。');
      }
      let clearLink: string | undefined;
      if (link && linkKey) {
        oauthLinks.delete(linkKey);
        if (result.administrator && link.kind === 'owner') {
          sessions.linkOwnerOAuth(link.email, link.identity);
        }
        clearLink = linkCookie('', 0);
      }
      if (!issueSession(clearLink, result.personId)) {
        return respond(res, 403, '该账号当前不可用，请联系管理员。');
      }
      return respond(res, result.status);
    }
    if (path === '/api/local-admin/oauth' || path.startsWith('/api/local-admin/oauth/')) {
      let setupTicket: Buffer | undefined;
      if (path === '/api/local-admin/oauth' && req.method === 'GET') {
        const setupOptions = new URL(req.url ?? '', publicOrigin ?? 'http://' + host).searchParams.get('setup') === '1';
        if (setupOptions ? !awaitingOwner || !sessions.setupAvailable(now) : awaitingOwner) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          return res.end(JSON.stringify({ providers: [] }));
        }
      }
      const hasSetupBody = req.headers['content-type']?.split(';', 1)[0] === 'application/json';
      if (req.method === 'POST' && path.endsWith('/start') && (awaitingOwner || hasSetupBody)) {
        if (!sameOrigin) return respond(res, 403, '请求来源无效。');
        if (!awaitingOwner || !hasSetupBody) return respond(res, 403, '请使用有效的首次绑定链接。');
        let input: Record<string, unknown>;
        try { input = await readJsonBody(req, 2048); }
        catch { return respond(res, 400, '请求格式无效。'); }
        const rawTicket = input.setupToken;
        setupTicket = typeof rawTicket === 'string' && /^[a-f0-9]{64}$/.test(rawTicket) ? digest(rawTicket) : undefined;
        if (!setupTicket || !sessions.validSetup(setupTicket, now)) {
          return respond(res, 403, '请使用有效的首次绑定链接。');
        }
      }
      return oauth(req, res, path, {
        origin: publicOrigin?.origin ?? 'http://' + host, sameOrigin,
        setupTicket,
        finish: ({ provider, identity, name, email }, clearCookie, ticket) => {
          function requestLink(kind: 'owner' | 'member', email: string) {
            const now = Date.now();
            for (const [key, entry] of oauthLinks) if (entry.expires <= now) oauthLinks.delete(key);
            if (oauthLinks.size >= 2048) throw new Error('Too many pending OAuth confirmations');
            const key = randomBytes(32).toString('hex');
            oauthLinks.set(key, { email, identity, expires: now + linkAge * 1000, kind });
            res.setHeader('Set-Cookie', [clearCookie, linkCookie(key, linkAge)]);
            return kind === 'owner' ? 'owner-link' as const : 'member-link' as const;
          }
          if (ticket) {
            if (!awaitingOwner) return 'setup-expired';
            if (!email) return 'setup-no-email';
            if (!sessions.finishSetup(ticket, email, Date.now(), identity)) return 'setup-expired';
            issueSession(clearCookie);
            return 'signed-in';
          }
          if (awaitingOwner) return 'setup-expired';
          const owner = sessions.ownerOAuth();
          const linkedOwner = owner && emailAuth?.isAdministratorLogin({ email: owner.email, purpose: 'login' }) ? owner : undefined;
          if (linkedOwner && (linkedOwner.identity === identity || sessions.ownerOAuthAlias(identity) === linkedOwner.email)) {
            issueSession(clearCookie);
            return 'signed-in';
          }
          if (email && emailAuth?.isAdministratorLogin({ email, purpose: 'login' })) {
            // Google is the mailbox provider for Gmail. Use its verified claim to restore
            // a previously initialized owner, then require the persisted subject on future logins.
            if (!linkedOwner && provider === 'google' && email.endsWith('@gmail.com') && sessions.ownerEmail() === email) {
              sessions.linkOwnerOAuth(email, identity);
              if (sessions.ownerOAuth()?.identity !== identity) return 'inactive';
              issueSession(clearCookie);
              return 'signed-in';
            }
            return requestLink('owner', email);
          }
          if (!sessions.readRole('user')?.enabled) return 'inactive';
          const personId = people.oauthMember(identity, name, email);
          if (personId === 'confirm-email' && email) return requestLink('member', email);
          return typeof personId === 'number' && issueSession(clearCookie, personId) ? 'signed-in' : 'inactive';
        },
      });
    }
    const configuredAdminSession = Boolean(tokenHash && sessions.has(tokenHash, now));
    const member = tokenHash && !configuredAdminSession ? people.memberSession(tokenHash, now) : undefined;
    const administrator = configuredAdminSession || Boolean(member && isLocalOwner(member.id));
    const memberRole = member ? sessions.readRole('user') : undefined;
    const role = administrator ? sessions.readRole('admin') : memberRole?.enabled ? memberRole : undefined;
    const signedIn = Boolean(administrator || member && role);
    if (path === '/api/local-admin/official-cli-release') {
      if (!signedIn) return respond(res, 401, '请先登录后台。');
      if (req.method !== 'GET') return respond(res, 405);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ version: await officialCliVersion() }));
    }
    const announcementRoute = path.match(/^\/api\/local-admin\/announcements(?:\/(manage)(?:\/([a-f0-9-]{36}))?|\/([a-f0-9-]{36})\/read)?$/);
    if (announcementRoute) {
      if (!signedIn) return respond(res, 401, '请先登录后台。');
      const [, manage, noticeId, readId] = announcementRoute;
      const method = req.method;
      const reader = member ? `member:${member.id}` : 'admin';
      if (manage && !canAccessRoleMenu(role, '/admin/announcements', method === 'DELETE' ? 'delete' : method === 'GET' ? 'read' : 'modify')) {
        return respond(res, 403, '当前角色没有此菜单权限。');
      }
      if (method === 'GET' && !noticeId && !readId) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ records: sessions.announcements(reader, Boolean(manage)) }));
      }
      if (!sameOrigin) return respond(res, 403, '请求来源无效。');
      if (method === 'POST' && readId) {
        sessions.readAnnouncement(readId, reader);
        return respond(res, 204);
      }
      if (!manage || (noticeId ? method !== 'PATCH' && method !== 'DELETE' : method !== 'POST')) return respond(res, 405);
      if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') return respond(res, 415, '请求格式无效。');
      let input: Record<string, unknown>;
      try { input = await readJsonBody(req, 16_384); }
      catch { return respond(res, 400, '请求格式无效。'); }
      const stale = '公告已变更，请刷新列表后重试。';
      const revision = input.revision;
      if (noticeId) {
        if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return respond(res, 400, '请求格式无效。');
        if (method === 'DELETE') {
          return sessions.deleteAnnouncement(noticeId, revision, now) ? respond(res, 204) : respond(res, 409, stale);
        }
        if (typeof input.published === 'boolean') {
          return sessions.setAnnouncementPublished(noticeId, revision, input.published) ? respond(res, 204) : respond(res, 409, stale);
        }
      }
      const title = typeof input.title === 'string' ? input.title.trim() : '';
      const body = typeof input.body === 'string' ? input.body.trim() : '';
      const { id, kind } = input;
      if (!title || title.length > 80 || !body || body.length > 2000 || (kind !== 'normal' && kind !== 'popup')) {
        return respond(res, 400, '请检查公告标题、正文和类型。');
      }
      if (noticeId && typeof revision === 'number') {
        return sessions.editAnnouncement(noticeId, revision, { title, body, kind }) ? respond(res, 204) : respond(res, 409, stale);
      }
      if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return respond(res, 400, '请求格式无效。');
      if (!sessions.publishAnnouncement(id, title, body, kind, now)) return respond(res, 409, '发布冲突，请重新打开公告表单。');
      return respond(res, 204);
    }
    if (path === '/api/local-admin/session' && req.method === 'GET') {
      if (!signedIn) return respond(res, 401);
      // Existing tokens retain their original server-side expiry and are migrated only after validation.
      if (legacyToken && !scopedToken) res.setHeader('Set-Cookie', sessionCookie(legacyToken, maxAge));
      res.setHeader('X-FrameDock-Nickname', encodeURIComponent(member?.name ?? nickname));
      res.setHeader('X-FrameDock-Role', administrator ? 'admin' : 'user');
      res.setHeader('X-DouZuoTai-Device-Profile', digest('device-profile:' + (administrator ? 'admin' : member!.owner)).toString('hex'));
      const readable = Object.keys(role?.permissions ?? {}).filter((page) =>
        (administrator || page !== '/admin/roles') && canAccessRoleMenu(role, page));
      res.setHeader('X-FrameDock-Readable-Menus', readable.join(','));
      res.setHeader('X-FrameDock-Modifiable-Menus', readable.filter((page) => canAccessRoleMenu(role, page, 'modify')).join(','));
      res.setHeader('X-FrameDock-Deletable-Menus', readable.filter((page) => canAccessRoleMenu(role, page, 'delete')).join(','));
      return respond(res, 204);
    }
    const roleRoute = path.match(/^\/api\/local-admin\/roles(?:\/(admin|user))?$/);
    if (roleRoute) {
      if (!tokenHash || !signedIn) return respond(res, 401, '请先登录后台。');
      if (!administrator) return respond(res, 403, '仅管理员可以管理角色。');
      const code = roleRoute[1] === 'admin' || roleRoute[1] === 'user' ? roleRoute[1] : undefined;
      if (!code && req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ roles: sessions.listRoles() }));
      }
      if (!code || req.method !== 'PATCH') return respond(res, 405);
      if (!sameOrigin) return respond(res, 403, '请求来源无效。');
      if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') return respond(res, 415, '请求格式无效。');
      let payload: Record<string, unknown>;
      try { payload = await readJsonBody(req, 4096); }
      catch { return respond(res, 400, '角色设置格式无效。'); }
      const { name, description, enabled, permissions } = payload;
      if ((name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 40)) ||
          (description !== undefined && (typeof description !== 'string' || description.trim().length > 200)) ||
          (enabled !== undefined && typeof enabled !== 'boolean') ||
          (permissions !== undefined && !validRolePermissions(permissions, code)) ||
          Object.keys(payload).some((field) => !['name', 'description', 'enabled', 'permissions'].includes(field)) ||
          (name === undefined && description === undefined && enabled === undefined && permissions === undefined)) {
        return respond(res, 400, '请检查角色资料或菜单权限。');
      }
      if (roleFor(tokenHash)?.code !== 'admin') return respond(res, 401, '请先登录后台。');
      const role = sessions.updateRole(code, { name: name?.trim(), description: description?.trim(), enabled, permissions });
      if (!role) return respond(res, 404, '角色不存在。');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ role }));
    }
    const permission = pagePermissionFor(path, req.method);
    if (permission) {
      if (!tokenHash || !signedIn) return respond(res, 401, '请先登录后台。');
      if (!canAccessRoleMenu(role, ...permission)) return respond(res, 403, '当前角色没有此菜单权限。');
    }
    if (permission && permission[0] === '/admin/media') {
      if (req.method === 'POST' && !sameOrigin) return respond(res, 403, '请求来源无效。');
      return serveMedia(req, res, path, member?.owner ?? 'admin');
    }
    if (path === '/api/local-admin/activity/operations' && req.method === 'GET') {
      if (!administrator) return respond(res, 403, '仅管理员可以查看后台操作记录。');
      const query = new URLSearchParams(req.url?.split('?', 2)[1]);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify(sessions.listAudit(query.get('q') ?? '', query.get('result') ?? '', Number(query.get('page')))));
    }
    if (douyinPath) {
      if (!permission) return respond(res, 404, '接口不存在。');
      if (req.method !== 'GET' && !sameOrigin) return respond(res, 403, '请求来源无效。');
      if (!administrator && !member?.owner) return respond(res, 403, '当前角色没有此菜单权限。');
      return douyin.handle(req, res, douyinPath, member?.name ?? nickname, member ? `member:${member.id}` : 'configured-admin',
        canAccessRoleMenu(role, permission[0], 'modify'), administrator ? null : member!.owner);
    }
    if (path === '/api/local-admin/menu-settings') {
      if (!tokenHash || !signedIn) return respond(res, 401, '请先登录后台。');
      if (req.method === 'PUT') {
        if (!sameOrigin) return respond(res, 403, '请求来源无效。');
        if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') return respond(res, 415, '请求格式无效。');
        let payload: Record<string, unknown>;
        try { payload = await readJsonBody(req, 16384); }
        catch { return respond(res, 400, '菜单配置格式无效。'); }
        const { version, settings } = payload;
        if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0 ||
            !settings || typeof settings !== 'object' || Array.isArray(settings)) {
          return respond(res, 400, '菜单配置格式无效。');
        }
        const normalized: MenuSettings = {};
        for (const [id, value] of Object.entries(settings as Record<string, unknown>)) {
          const item = editableMenus.find((row) => row.id === id);
          if (!item || !value || typeof value !== 'object' || Array.isArray(value)) return respond(res, 400, '有无效菜单。');
          const { name, hidden, order } = value as Record<string, unknown>;
          if ((name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 40)) ||
              (hidden !== undefined && typeof hidden !== 'boolean') ||
              (order !== undefined && (typeof order !== 'number' || !Number.isInteger(order) || order < 0 || order > 999))) {
            return respond(res, 400, '请检查菜单名称、显示状态和顺序。');
          }
          normalized[id] = {
            name: !item.locked && name !== undefined ? name.trim() : undefined,
            hidden: !item.locked && hidden === true ? true : undefined,
            order: id !== businessMenuId ? order : undefined,
          };
        }
        if (!canAccessRoleMenu(roleFor(tokenHash), '/admin/menus', 'modify')) return respond(res, 403, '当前角色没有此菜单权限。');
        if (!sessions.saveMenuSettings(version, JSON.stringify(normalized))) {
          return respond(res, 409, '菜单已在其他页面修改，请重新加载后再编辑。');
        }
      } else if (req.method !== 'GET') return respond(res, 405);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const snapshot = sessions.readMenuSettings();
      return res.end(JSON.stringify({ ...snapshot, settings: Object.fromEntries(editableMenus
        .filter(({ id }) => Object.hasOwn(snapshot.settings, id)).map(({ id }) => [id, snapshot.settings[id]])) }));
    }
    const peopleRoute = path.match(/^\/api\/local-admin\/(users|employees)(?:\/(\d+))?$/);
    if (peopleRoute) {
      if (!tokenHash || !signedIn) return respond(res, 401, '请先登录后台。');
      if (req.method !== 'GET' && !sameOrigin) {
        return respond(res, 403, '请求来源无效。');
      }
      if (administrator && peopleRoute[1] === 'users' && req.method && ['POST', 'PATCH', 'DELETE'].includes(req.method)) {
        const method = req.method;
        res.once('finish', () => { try { sessions.audit(method, '/local/users', peopleRoute[2] ?? '', res.statusCode); } catch {} });
      }
      return people.handle(req, res, peopleRoute[1], peopleRoute[2]);
    }
    if (req.method !== 'POST' || !sameOrigin) {
      return respond(res, 403, '请求来源无效。');
    }
    if (path === '/api/local-admin/logout') {
      if (administrator) res.once('finish', () => { try { sessions.audit('POST', '/local/logout', '', res.statusCode); } catch {} });
      for (const value of new Set([token, legacyToken])) {
        if (!value) continue;
        const hash = sessionHash(value);
        sessions.remove(hash);
        people.removeSession(hash);
      }
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      return respond(res, 204);
    }
    return respond(res, 404, '接口不存在。');
  }

  function middleware(req: IncomingMessage, res: ServerResponse, next: () => void) {
    void handle(req, res, next).catch(() => {
      if (!res.headersSent) respond(res, 503, '本机登录服务暂不可用，请重试。');
      else res.end();
    });
  }

  return { middleware, close, firstDesktopUse: () => !people.hasLocalPasswordOwner(), attachLocalDevice: douyin.attachLocalDevice };
}

export function localAdminAuth(credentials: Record<string, string>): Plugin {
  const { middleware, close } = createAdminMiddleware(credentials);
  return {
    name: 'local-admin-auth',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.httpServer?.once('close', close);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
      server.httpServer.once('close', close);
    },
  };
}
