import { mkdirSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function send(res: ServerResponse, status: number, body: object) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function readRecord(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/json') throw new RequestError(415, '请求格式无效。');
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) throw new RequestError(413, '请求太长。');
    chunks.push(chunk);
  }
  let data: unknown;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, '请求格式无效。');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new RequestError(400, '请求格式无效。');
  return data as Record<string, unknown>;
}

function field(data: Record<string, unknown>, key: string, label: string, limit: number, required = false) {
  const value = data[key] ?? '';
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) {
    throw new RequestError(400, `${label}格式或长度不正确。`);
  }
  return value.trim();
}

const listFilter = 'kind = ? AND (? = \'\' OR status = ?) AND instr(lower(name || \' \' || account || \' \' || contact || \' \' || department || \' \' || position), lower(?)) > 0';
const columns = 'id, name, account, contact, department, position, status, created_at';

export function localPeople(databasePath: string) {
  let db: DatabaseSync | undefined;
  function database() {
    if (db) return db;
    mkdirSync(dirname(databasePath), { recursive: true });
    const opened = new DatabaseSync(databasePath);
    try {
      opened.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS people (
          id INTEGER PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('users', 'employees')),
          name TEXT NOT NULL,
          account TEXT COLLATE NOCASE NOT NULL,
          contact TEXT NOT NULL,
          department TEXT NOT NULL,
          position TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          UNIQUE (kind, account)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS people_sessions (
          token_hash BLOB PRIMARY KEY,
          person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS people_passwords (
          person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
          salt BLOB NOT NULL CHECK (length(salt) = 16),
          verifier BLOB NOT NULL CHECK (length(verifier) = 32)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS local_password_owner (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          person_id INTEGER NOT NULL UNIQUE REFERENCES people(id) ON DELETE RESTRICT
        ) STRICT;
        CREATE TABLE IF NOT EXISTS people_resource_owners (
          person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
          owner TEXT NOT NULL UNIQUE DEFAULT ('member-' || lower(hex(randomblob(16))))
        ) STRICT;
        CREATE TRIGGER IF NOT EXISTS create_person_resource_owner
        AFTER INSERT ON people
        BEGIN
          INSERT INTO people_resource_owners (person_id) VALUES (NEW.id);
        END;
        INSERT OR IGNORE INTO people_resource_owners (person_id) SELECT id FROM people;
        CREATE TABLE IF NOT EXISTS people_resource_aliases (
          owner TEXT PRIMARY KEY,
          person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
          key_epoch INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS resource_aliases_by_person ON people_resource_aliases(person_id);
        CREATE TABLE IF NOT EXISTS people_emails (
          email TEXT PRIMARY KEY COLLATE NOCASE,
          person_id INTEGER NOT NULL UNIQUE REFERENCES people(id) ON DELETE CASCADE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS people_oauth_identities (
          identity_hash TEXT PRIMARY KEY,
          person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS people_oauth_emails (
          identity_hash TEXT PRIMARY KEY REFERENCES people_oauth_identities(identity_hash) ON DELETE CASCADE,
          email TEXT NOT NULL COLLATE NOCASE
        ) STRICT;
        CREATE INDEX IF NOT EXISTS people_oauth_emails_by_email ON people_oauth_emails(email);
        CREATE TABLE IF NOT EXISTS people_email_codes (
          email TEXT PRIMARY KEY COLLATE NOCASE,
          code_mac BLOB NOT NULL,
          sent_at INTEGER NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        CREATE INDEX IF NOT EXISTS people_email_codes_expiry ON people_email_codes(sent_at);
        CREATE TRIGGER IF NOT EXISTS revoke_inactive_people_sessions
        AFTER UPDATE OF status ON people WHEN NEW.status = 'inactive'
        BEGIN
          DELETE FROM people_sessions WHERE person_id = NEW.id;
        END;
      `);
      if (!opened.prepare('PRAGMA table_info(people_resource_owners)').all().some((column) => column.name === 'key_epoch')) {
        opened.exec(`
          BEGIN IMMEDIATE;
          ALTER TABLE people_resource_owners ADD COLUMN key_epoch INTEGER NOT NULL DEFAULT 0;
          UPDATE people_resource_owners SET key_epoch=1
            WHERE person_id IN (SELECT id FROM people WHERE status='inactive');
          COMMIT;
        `);
      }
      opened.exec(`
        CREATE TRIGGER IF NOT EXISTS revoke_inactive_person_keys
        AFTER UPDATE OF status ON people WHEN NEW.status = 'inactive' AND OLD.status <> 'inactive'
        BEGIN
          UPDATE people_resource_owners SET key_epoch=key_epoch+1 WHERE person_id=NEW.id;
        END;
        CREATE TRIGGER IF NOT EXISTS revoke_inactive_person_alias_keys
        AFTER UPDATE OF status ON people WHEN NEW.status = 'inactive' AND OLD.status <> 'inactive'
        BEGIN
          UPDATE people_resource_aliases SET key_epoch=key_epoch+1 WHERE person_id=NEW.id;
        END;
      `);
      db = opened;
      return db;
    } catch (error) {
      opened.close();
      throw error;
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse, kind: string, rawId?: string) {
    try {
      const id = rawId === undefined ? undefined : Number(rawId);
      if (id !== undefined && (!Number.isSafeInteger(id) || id < 1)) throw new RequestError(404, '记录不存在。');
      if (req.method === 'GET' && id === undefined) {
        const search = new URL(req.url ?? '/', 'http://localhost').searchParams;
        const status = search.get('status') ?? '';
        const keyword = (search.get('q') ?? '').trim().slice(0, 100);
        const page = Number(search.get('page') ?? 1);
        if (!['', 'active', 'inactive'].includes(status) || !Number.isSafeInteger(page) || page < 1 || page > 100_000) {
          throw new RequestError(400, '筛选条件无效。');
        }
        const query = [kind, status, status, keyword] as const;
        const connection = database();
        const total = connection.prepare(`SELECT count(*) AS total FROM people WHERE ${listFilter}`).get(...query)?.total;
        const records = connection.prepare(`SELECT ${columns} FROM people WHERE ${listFilter} ORDER BY id DESC LIMIT 20 OFFSET ?`).all(...query, (page - 1) * 20);
        return send(res, 200, { records, total });
      }
      const editing = req.method === 'PATCH' && id !== undefined;
      if (!editing && !(req.method === 'POST' && id === undefined)) throw new RequestError(405, '请求方法无效。');
      const data = await readRecord(req);
      const status = data.status ?? 'active';
      if (status !== 'active' && status !== 'inactive') throw new RequestError(400, '请选择启用或停用。');
      const employee = kind === 'employees';
      const values = [
        field(data, 'name', employee ? '姓名' : '昵称', 60, true),
        field(data, 'account', '账号', 64, true),
        field(data, 'contact', '联系方式', 254),
        employee ? field(data, 'department', '部门', 60) : '',
        employee ? field(data, 'position', '岗位', 60) : '',
        status,
      ] as const;
      const connection = database();
      if (editing && kind === 'users' && status === 'inactive' && isLocalPasswordOwner(id)) {
        throw new RequestError(409, '不能停用首次设置的管理员。');
      }
      const row = editing
        ? connection.prepare(`UPDATE people SET name=?, account=?, contact=?, department=?, position=?, status=? WHERE kind=? AND id=? RETURNING ${columns}`).get(...values, kind, id)
        : connection.prepare(`INSERT INTO people (name, account, contact, department, position, status, kind) VALUES (?,?,?,?,?,?,?) RETURNING ${columns}`).get(...values, kind);
      if (!row) throw new RequestError(404, '记录不存在。');
      send(res, editing ? 200 : 201, { record: row });
    } catch (error) {
      if (error instanceof RequestError) return send(res, error.status, { error: error.message });
      if (error instanceof Error && 'errcode' in error && error.errcode === 2067) {
        return send(res, 409, { error: '此账号已存在。' });
      }
      console.error('People request failed:', error instanceof Error ? error.message : error);
      send(res, 500, { error: '暂时无法读取或保存记录。' });
    }
  }

  function passwordCredential(account: string) {
    return database().prepare(`
      SELECT people.id, people_passwords.salt, people_passwords.verifier
      FROM people JOIN people_passwords ON people_passwords.person_id=people.id
      WHERE people.kind='users' AND people.account=?
    `).get(account) as { id: number; salt: Uint8Array; verifier: Uint8Array } | undefined;
  }

  function claimLocalPasswordOwner() {
    database().prepare(`
      INSERT OR IGNORE INTO local_password_owner (id, person_id)
      SELECT 1, people.id FROM people JOIN people_passwords ON people.id = people_passwords.person_id
      WHERE people.kind = 'users' AND people.status = 'active'
        AND (SELECT count(*) FROM people WHERE kind = 'users') = 1
    `).run();
  }

  function isLocalPasswordOwner(personId: number) {
    return Boolean(database().prepare('SELECT 1 FROM local_password_owner WHERE person_id = ?').get(personId));
  }

  function registerWithPassword(account: string, salt: Buffer, verifier: Buffer, ownerMode?: 'setup' | 'local') {
    const connection = database();
    connection.exec('BEGIN IMMEDIATE');
    try {
      if (ownerMode === 'setup' && hasLocalPasswordOwner()) {
        connection.exec('COMMIT');
        return null;
      }
      const person = connection.prepare(`
        INSERT INTO people (kind,name,account,contact,department,position,status)
        VALUES ('users',?,?,'','','','active')
        ON CONFLICT(kind, account) DO NOTHING RETURNING id
      `).get(account, account) as { id: number } | undefined;
      if (person) {
        connection.prepare('INSERT INTO people_passwords VALUES (?,?,?)').run(person.id, salt, verifier);
        if (ownerMode === 'local') claimLocalPasswordOwner();
        if (ownerMode === 'setup') {
          connection.prepare('INSERT INTO local_password_owner (id, person_id) VALUES (1, ?)').run(person.id);
        }
      }
      connection.exec('COMMIT');
      return person?.id;
    } catch (error) {
      connection.exec('ROLLBACK');
      throw error;
    }
  }

  function memberSession(tokenHash: Buffer, now: number) {
    return database().prepare(`
      SELECT people.id, people.name, people_resource_owners.owner FROM people_sessions
      JOIN people ON people.id = people_sessions.person_id
      JOIN people_resource_owners ON people_resource_owners.person_id = people.id
      WHERE token_hash = ? AND expires_at > ? AND people.status = 'active'
    `).get(tokenHash, now) as { id: number; name: string; owner: string } | undefined;
  }

  function removeSession(tokenHash: Buffer) {
    database().prepare('DELETE FROM people_sessions WHERE token_hash = ?').run(tokenHash);
  }

  function startSession(personId: number, previousHash: Buffer | undefined, nextHash: Buffer, now: number, expiresAt: number) {
    const db = database();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM people_sessions WHERE expires_at <= ?').run(now);
      if (previousHash) removeSession(previousHash);
      const result = db.prepare(`
        INSERT INTO people_sessions (token_hash, person_id, expires_at)
        SELECT ?, id, ? FROM people WHERE id = ? AND status = 'active'
      `).run(nextHash, expiresAt, personId);
      db.exec('COMMIT');
      return result.changes === 1;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function reserveEmailCode(email: string, mac: Buffer, now: number, cooldown: number, lifetime: number) {
    const db = database();
    db.prepare('DELETE FROM people_email_codes WHERE sent_at <= ?').run(now - lifetime);
    return db.prepare(`
      INSERT INTO people_email_codes (email, code_mac, sent_at) VALUES (?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET code_mac=excluded.code_mac, sent_at=excluded.sent_at, attempts=0
      WHERE people_email_codes.sent_at <= ?
    `).run(email, mac, now, now - cooldown).changes === 1;
  }

  function cancelEmailCode(email: string, mac: Buffer) {
    database().prepare('DELETE FROM people_email_codes WHERE email = ? AND code_mac = ?').run(email, mac);
  }

  type EmailPerson = { id: number; status: string; linked_email: string | null };

  function emailCandidates(db: DatabaseSync, email: string): EmailPerson[] {
    const primary = db.prepare(`
      SELECT p.id,p.status,e.email AS linked_email
      FROM people_emails e JOIN people p ON p.id=e.person_id WHERE e.email=?
    `).get(email) as EmailPerson | undefined;
    if (primary) return [primary];
    return db.prepare(`
      SELECT DISTINCT p.id,p.status,login.email AS linked_email
      FROM people_oauth_emails e JOIN people_oauth_identities o USING(identity_hash)
      JOIN people p ON p.id=o.person_id LEFT JOIN people_emails login ON login.person_id=p.id
      WHERE e.email=? LIMIT 2
    `).all(email) as EmailPerson[];
  }

  function oauthHolder(db: DatabaseSync, identity: string) {
    return db.prepare(`
      SELECT p.id,p.status,e.email AS linked_email FROM people_oauth_identities o
      JOIN people p ON p.id=o.person_id LEFT JOIN people_emails e ON e.person_id=p.id
      WHERE o.identity_hash=?
    `).get(identity) as EmailPerson | undefined;
  }

  function recordVerifiedOAuthEmail(db: DatabaseSync, identity: string, email: string) {
    db.prepare(`
      INSERT INTO people_oauth_emails VALUES (?,?)
      ON CONFLICT(identity_hash) DO UPDATE SET email=excluded.email
    `).run(identity, email);
  }

  function oauthMember(identity: string, name: string, email?: string): number | 'confirm-email' | undefined {
    const db = database();
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = oauthHolder(db, identity);
      if (current?.status === 'inactive') {
        db.exec('COMMIT');
        return undefined;
      }
      const candidates = email ? emailCandidates(db, email) : [];
      if (!current?.linked_email && ((candidates.length === 1 && candidates[0].id !== current?.id) ||
          (!current && candidates.length > 1))) {
        db.exec('COMMIT');
        return 'confirm-email';
      }
      let personId = current?.id;
      if (!current) {
        const { lastInsertRowid } = db.prepare(`
          INSERT INTO people (kind,name,account,contact,department,position,status) VALUES ('users',?,?,?,'','','active')
        `).run(name, 'oauth-' + randomBytes(12).toString('hex'), email ?? '');
        db.prepare('INSERT INTO people_oauth_identities VALUES (?,?)').run(identity, lastInsertRowid);
        personId = Number(lastInsertRowid);
      } else if (email && current.status === 'active') {
        db.prepare("UPDATE people SET contact=? WHERE id=? AND contact=''").run(email, current.id);
      }
      if (email && personId !== undefined) recordVerifiedOAuthEmail(db, identity, email);
      db.exec('COMMIT');
      return personId;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function confirmOAuthLink(db: DatabaseSync, email: string, identity: string) {
    const candidates = emailCandidates(db, email);
    const target = candidates[0];
    const source = oauthHolder(db, identity);
    if (candidates.length !== 1 || (source?.linked_email && source.linked_email !== email) ||
        (target?.linked_email && target.linked_email !== email)) {
      return { status: 409, message: '该邮箱关联了多个账号或已有其他登录邮箱，请联系管理员。' };
    }
    if (target.status !== 'active' || source?.status === 'inactive') {
      return { status: 403, message: '该账号已停用，请联系管理员。' };
    }
    if (source && source.id !== target.id && db.prepare('SELECT 1 FROM people_passwords WHERE person_id=?').get(source.id)) {
      return { status: 409, message: '该快捷账号已设置账号密码，请联系管理员。' };
    }
    if (!target.linked_email) db.prepare('INSERT INTO people_emails VALUES (?,?)').run(email, target.id);
    if (source && source.id !== target.id) {
      db.prepare(`
        INSERT INTO people_resource_aliases (owner, person_id, key_epoch)
        SELECT owner, ?, key_epoch FROM people_resource_owners WHERE person_id=?
      `).run(target.id, source.id);
      db.prepare('UPDATE people_resource_aliases SET person_id=? WHERE person_id=?').run(target.id, source.id);
      db.prepare('UPDATE people_oauth_identities SET person_id=? WHERE person_id=?').run(target.id, source.id);
      db.prepare('DELETE FROM people WHERE id=?').run(source.id);
    } else if (!source) {
      db.prepare('INSERT INTO people_oauth_identities VALUES (?,?)').run(identity, target.id);
    }
    recordVerifiedOAuthEmail(db, identity, email);
    return { status: 200, personId: target.id };
  }

  function redeemEmailCode(
    email: string, purpose: 'register' | 'login' | 'setup', mac: Buffer, now: number, lifetime: number, administrator: boolean,
    linkIdentity?: string,
  ): { status: number; personId?: number; administrator?: boolean; message?: string } {
    const db = database();
    db.exec('BEGIN IMMEDIATE');
    try {
      const challenge = db.prepare('SELECT code_mac, sent_at, attempts FROM people_email_codes WHERE email=?')
        .get(email) as { code_mac: Uint8Array; sent_at: number; attempts: number } | undefined;
      if (!challenge || challenge.sent_at <= now - lifetime) {
        db.exec('COMMIT');
        return { status: 401, message: '验证码已过期，请重新发送。' };
      }
      if (challenge.attempts >= 5) {
        db.exec('COMMIT');
        return { status: 401, message: '这组验证码已失效，请重新发送。' };
      }
      if (!timingSafeEqual(mac, challenge.code_mac)) {
        db.prepare('UPDATE people_email_codes SET attempts=attempts+1 WHERE email=?').run(email);
        db.exec('COMMIT');
        return { status: 401, message: '验证码不正确，请核对本页面最后一次发送的邮件。' };
      }
      // Retain the send timestamp so a consumed code cannot bypass the resend interval.
      db.prepare('UPDATE people_email_codes SET attempts=5 WHERE email=?').run(email);
      if (purpose === 'setup') {
        db.exec('COMMIT');
        return { status: 200 };
      }
      if (administrator) {
        db.exec('COMMIT');
        return purpose === 'login' ? { status: 200, administrator: true } : { status: 409 };
      }
      if (purpose === 'login' && linkIdentity) {
        const result = confirmOAuthLink(db, email, linkIdentity);
        db.exec('COMMIT');
        return result;
      }
      const existing = db.prepare(`
        SELECT people.id, people.status FROM people_emails JOIN people ON people.id=people_emails.person_id
        WHERE people_emails.email=?
      `).get(email) as { id: number; status: string } | undefined;
      let result: { status: number; personId?: number; message?: string };
      if (existing?.status === 'inactive') result = { status: 403, message: '该账号已停用，请联系管理员。' };
      else if (existing) result = purpose === 'login' ? { status: 200, personId: existing.id } : { status: 409 };
      else {
        const linked = emailCandidates(db, email);
        const match = linked[0];
        if (linked.length > 1 || match?.linked_email) {
          result = { status: 409, message: '该邮箱关联的快捷账号需要确认，请使用原来的 Google 或 GitHub 入口登录。' };
        } else if (match?.status === 'inactive') {
          result = { status: 403, message: '该账号已停用，请联系管理员。' };
        } else if (match) {
          db.prepare('INSERT INTO people_emails VALUES (?,?)').run(email, match.id);
          result = { status: 200, personId: match.id };
        } else {
          const nickname = email.split('@', 1)[0].slice(0, 60);
          const account = 'email-' + randomBytes(12).toString('hex');
          const { lastInsertRowid } = db.prepare(`
            INSERT INTO people (kind,name,account,contact,department,position,status) VALUES ('users',?,?,?,'','','active')
          `).run(nickname, account, email);
          db.prepare('INSERT INTO people_emails VALUES (?,?)').run(email, lastInsertRowid);
          result = { status: 201, personId: Number(lastInsertRowid) };
        }
      }
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function hasLocalPasswordOwner() {
    return Boolean(database().prepare('SELECT 1 FROM local_password_owner WHERE id=1').get());
  }

  return { initialize: database, handle, oauthMember, memberSession, removeSession, startSession, passwordCredential, registerWithPassword,
    claimLocalPasswordOwner, isLocalPasswordOwner,
    hasLocalPasswordOwner,
    reserveEmailCode, cancelEmailCode, redeemEmailCode, close: () => { db?.close(); db = undefined; } };
}
