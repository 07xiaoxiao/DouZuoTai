import { createHmac, randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';
import type { localPeople } from './localPeople';
import { verificationEmail } from './localVerificationEmail';
import { productName } from './src/lib/product-brand';

type Purpose = 'register' | 'login' | 'setup';
const cooldown = 60_000;
const lifetime = 10 * 60_000;
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

export function normalizeEmail(input: unknown) {
  if (typeof input !== 'string') return undefined;
  const email = input.trim().toLowerCase();
  const local = email.split('@', 1)[0];
  return email.length <= 254 && local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') &&
    !local.includes('..') && emailPattern.test(email) ? email : undefined;
}

export function createEmailAuth(
  env: Record<string, string | undefined>, people: ReturnType<typeof localPeople>, storedAdmin: () => string | null,
) {
  const from = normalizeEmail(env.FRAMEDOCK_ADMIN_SMTP_FROM);
  const secret = env.FRAMEDOCK_ADMIN_EMAIL_CODE_SECRET;
  const password = env.FRAMEDOCK_ADMIN_SMTP_PASSWORD;
  const host = env.FRAMEDOCK_ADMIN_SMTP_HOST?.trim();
  const port = Number(env.FRAMEDOCK_ADMIN_SMTP_PORT ?? '465');
  if (!from || !secret || secret.length < 32 || !password || !host || ![465, 587].includes(port)) return undefined;
  const configuredAdmin = normalizeEmail(env.FRAMEDOCK_ADMIN_LOGIN_EMAIL);
  const adminEmail = () => configuredAdmin ?? storedAdmin();
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port === 587,
    auth: { user: env.FRAMEDOCK_ADMIN_SMTP_USER?.trim() || from, pass: password },
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  const hmac = (email: string, purpose: Purpose, code: string, scope?: string) =>
    createHmac('sha256', secret)
      .update(JSON.stringify(scope ? ['framedock-setup', email, scope, code] :
        [email === adminEmail() ? 'framedock-admin' : 'framedock-member', email, purpose, code])).digest();

  async function sendCode(email: string, purpose: Purpose, scope?: string) {
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      const mac = hmac(email, purpose, code, scope);
      const key = scope ? 'setup:' + email : email;
      if (!people.reserveEmailCode(key, mac, Date.now(), cooldown, lifetime)) {
        return { status: 429, message: '请等待 60 秒后重新发送。' };
      }
      const action = purpose === 'setup' ? '绑定管理员邮箱' : purpose === 'register' ? '注册' : '登录';
      try {
        const delivery = await transport.sendMail({
          from: { name: productName, address: from },
          to: { name: '', address: email },
          ...verificationEmail(code, action, email, lifetime / 60_000),
        });
        if (delivery.accepted.length !== 1) throw new Error('SMTP recipient not accepted');
        return { status: 200 };
      } catch {
        people.cancelEmailCode(key, mac);
        return { status: 503, message: '验证码暂时无法发送，请稍后重试。' };
      }
  }
  return {
    get administratorConfigured() { return Boolean(adminEmail()); },
    isAdministratorLogin(input: Record<string, unknown>) {
      const admin = adminEmail();
      return Boolean(admin && input.purpose === 'login' && normalizeEmail(input.email) === admin);
    },
    send(input: Record<string, unknown>) {
      const email = normalizeEmail(input.email);
      const purpose = input.purpose;
      if (!email || (purpose !== 'register' && purpose !== 'login')) return { status: 400, message: '请输入有效的邮箱地址。' };
      return sendCode(email, purpose);
    },
    sendSetup(input: Record<string, unknown>, scope: string) {
      const email = normalizeEmail(input.email);
      return email ? sendCode(email, 'setup', scope) : { status: 400, message: '请输入有效的邮箱地址。' };
    },
    verifySetup(input: Record<string, unknown>, scope: string) {
      const email = normalizeEmail(input.email);
      const code = input.code;
      if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code)) return { status: 400 };
      const result = people.redeemEmailCode('setup:' + email, 'setup', hmac(email, 'setup', code, scope), Date.now(), lifetime, false);
      return result.status === 200 ? { status: 200, email } : { status: result.status, message: result.message };
    },
    verify(input: Record<string, unknown>, linkIdentity?: string): ReturnType<typeof people.redeemEmailCode> {
      const email = normalizeEmail(input.email);
      const { purpose, code } = input;
      if (!email || (purpose !== 'register' && purpose !== 'login') || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        return { status: 400 };
      }
      return people.redeemEmailCode(email, purpose, hmac(email, purpose, code), Date.now(), lifetime, email === adminEmail(), linkIdentity);
    },
  };
}
