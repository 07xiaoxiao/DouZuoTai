import { createHash, randomBytes } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { localAdminSessions } from './localAdminSessions.ts';

function main() {
  const [url, file] = process.argv.slice(2);
  if (!url || !file || !isAbsolute(file)) {
    throw new Error('Usage: node adminSetupCli.js <https-origin> <absolute-admin-sessions.sqlite>');
  }
  const origin = new URL(url);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.origin !== url || !(origin.protocol === 'https:' || (local && origin.protocol === 'http:'))) {
    throw new Error('Supply an HTTPS origin, or an HTTP loopback origin for local development.');
  }
  process.umask(0o077);
  const store = localAdminSessions(file);
  try {
    const token = randomBytes(32).toString('hex');
    const hash = createHash('sha256').update(token).digest();
    if (!store.issueSetup(hash, Date.now() + 20 * 60_000)) {
      throw new Error('An administrator mailbox is already bound.');
    }
    const link = new URL('/admin/login/', origin);
    link.hash = 'setup=' + token;
    console.log(link.href);
  } finally {
    store.close();
  }
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
