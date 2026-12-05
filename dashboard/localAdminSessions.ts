import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rolePermissions, type Role, type RoleCode, type RolePermissions } from './src/lib/role-permissions';

type RoleFields = { name?: string; description?: string; enabled?: boolean; permissions?: RolePermissions };
type AnnouncementContent = { title: string; body: string; kind: 'normal' | 'popup' };
const roleQuery = `
  SELECT roles.code, roles.name, roles.description, roles.enabled, policies.rules
  FROM admin_roles roles LEFT JOIN admin_role_permissions policies USING (code)
`;

function roleFromRow(row: Record<string, unknown>): Role {
  const code = row.code as RoleCode;
  return {
    code, name: String(row.name), description: String(row.description), enabled: row.enabled === 1,
    permissions: rolePermissions(code, typeof row.rules === 'string' ? JSON.parse(row.rules) : null),
  };
}

export function localAdminSessions(databasePath: string) {
  let db: DatabaseSync | undefined;

  function database() {
    if (db) return db;
    mkdirSync(dirname(databasePath), { recursive: true });
    const opened = new DatabaseSync(databasePath);
    try {
      opened.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS admin_sessions (
          token_hash BLOB PRIMARY KEY,
          expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS admin_owner (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          email TEXT,
          setup_hash BLOB,
          setup_expires_at INTEGER
        ) STRICT;
        INSERT OR IGNORE INTO admin_owner (id) VALUES (1);
        CREATE TABLE IF NOT EXISTS admin_owner_oauth (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          email TEXT NOT NULL,
          identity TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS admin_owner_oauth_aliases (
          identity TEXT PRIMARY KEY,
          email TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS admin_menu_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          version INTEGER NOT NULL,
          settings TEXT NOT NULL
        ) STRICT;
        INSERT OR IGNORE INTO admin_menu_settings VALUES (1, 0, '{}');
        CREATE TABLE IF NOT EXISTS admin_roles (
          code TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL,
          enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
        ) STRICT;
        INSERT OR IGNORE INTO admin_roles VALUES
          ('admin', '管理员', '管理抖作台的账号、设备及权限', 1),
          ('user', '用户', '普通业务用户', 1);
        UPDATE admin_roles SET description = '管理抖作台的账号、设备及权限'
          WHERE code = 'admin' AND description LIKE '管理 FrameDock 后台和 %账号';
        CREATE TABLE IF NOT EXISTS admin_role_permissions (
          code TEXT PRIMARY KEY,
          rules TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS admin_announcements (
          id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('normal', 'popup')), published_at INTEGER NOT NULL,
          published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1)),
          revision INTEGER NOT NULL DEFAULT 1, deleted_at INTEGER
        ) STRICT;
        CREATE INDEX IF NOT EXISTS admin_announcements_latest ON admin_announcements(published_at DESC);
        CREATE TABLE IF NOT EXISTS admin_announcement_reads (
          announcement_id TEXT NOT NULL, reader TEXT NOT NULL, PRIMARY KEY (announcement_id, reader)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS admin_audit (
          id INTEGER PRIMARY KEY, timestamp INTEGER NOT NULL, method TEXT NOT NULL,
          path TEXT NOT NULL, target TEXT NOT NULL, status INTEGER NOT NULL
        ) STRICT;
      `);
      const announcementColumns = new Set(opened.prepare('PRAGMA table_info(admin_announcements)').all().map(({ name }) => name));
      if (!announcementColumns.has('published')) opened.exec('ALTER TABLE admin_announcements ADD COLUMN published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1))');
      if (!announcementColumns.has('revision')) opened.exec('ALTER TABLE admin_announcements ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
      if (!announcementColumns.has('deleted_at')) opened.exec('ALTER TABLE admin_announcements ADD COLUMN deleted_at INTEGER');
      db = opened;
      return db;
    } catch (error) {
      opened.close();
      throw error;
    }
  }

  return {
    audit(method: string, path: string, target: string, status: number) {
      database().prepare('INSERT INTO admin_audit(timestamp,method,path,target,status) VALUES (?,?,?,?,?)')
        .run(Math.floor(Date.now() / 1000), method, path, target, status);
    },
    listAudit(query: string, result: string, page: number) {
      const filter = `WHERE (?='' OR instr(method || ' ' || path || ' ' || target || ' ' || status, ?) > 0)
        AND (? NOT IN ('success','failure') OR (?='success' AND status<400) OR (?='failure' AND status>=400))`;
      const q = query.trim().slice(0, 100);
      const args = [q, q, result, result, result];
      const db = database();
      const total = Number(db.prepare('SELECT count(*) n FROM admin_audit ' + filter).get(...args)?.n ?? 0);
      const current = Number.isSafeInteger(page) ? Math.max(1, Math.min(page, Math.ceil(total / 20))) : 1;
      const rows = db.prepare('SELECT *, 0 AS elapsed FROM admin_audit ' + filter + ' ORDER BY id DESC LIMIT 20 OFFSET ?')
        .all(...args, (current - 1) * 20);
      return { rows, total, page: current };
    },
    announcements(reader: string, manage: boolean) {
      const rows = database().prepare(`
        SELECT a.id,a.title,a.body,a.kind,a.published_at AS publishedAt,a.published,a.revision,
          r.announcement_id IS NOT NULL AS isRead
        FROM admin_announcements a LEFT JOIN admin_announcement_reads r
          ON r.announcement_id=a.id AND r.reader=?
        WHERE a.deleted_at IS NULL AND (? = 1 OR a.published = 1)
        ORDER BY a.published_at DESC,a.id DESC LIMIT 100
      `).all(reader, Number(manage));
      return rows.map(({ isRead, published, ...row }) => ({ ...row, read: Boolean(isRead), published: Boolean(published) }));
    },
    publishAnnouncement(id: string, title: string, body: string, kind: 'normal' | 'popup', now: number) {
      const db = database();
      const result = db.prepare(`INSERT INTO admin_announcements (id,title,body,kind,published_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
        .run(id, title, body, kind, now);
      if (result.changes === 1) return true;
      return Boolean(db.prepare('SELECT 1 FROM admin_announcements WHERE id=? AND title=? AND body=? AND kind=? AND deleted_at IS NULL')
        .get(id, title, body, kind));
    },
    editAnnouncement(id: string, revision: number, content: AnnouncementContent) {
      return database().prepare(`UPDATE admin_announcements SET title=?,body=?,kind=?,revision=revision+1
        WHERE id=? AND revision=? AND deleted_at IS NULL`).run(content.title, content.body, content.kind, id, revision).changes === 1;
    },
    setAnnouncementPublished(id: string, revision: number, published: boolean) {
      return database().prepare(`UPDATE admin_announcements SET published=?,revision=revision+1
        WHERE id=? AND revision=? AND deleted_at IS NULL`).run(Number(published), id, revision).changes === 1;
    },
    deleteAnnouncement(id: string, revision: number, now: number) {
      return database().prepare(`UPDATE admin_announcements SET deleted_at=?,published=0,revision=revision+1
        WHERE id=? AND revision=? AND deleted_at IS NULL`).run(now, id, revision).changes === 1;
    },
    readAnnouncement(id: string, reader: string) {
      const db = database();
      db.prepare(`INSERT OR IGNORE INTO admin_announcement_reads (announcement_id, reader)
        SELECT id,? FROM admin_announcements WHERE id=? AND published=1 AND deleted_at IS NULL`).run(reader, id);
    },
    ownerEmail() {
      return database().prepare('SELECT email FROM admin_owner WHERE id=1').get()?.email as string | null;
    },
    setupAvailable(now: number) {
      return Boolean(database().prepare(`
        SELECT 1 FROM admin_owner WHERE id=1 AND email IS NULL AND setup_hash IS NOT NULL AND setup_expires_at>?
      `).get(now));
    },
    issueSetup(tokenHash: Buffer, expiresAt: number) {
      return database().prepare(`
        UPDATE admin_owner SET setup_hash=?,setup_expires_at=? WHERE id=1 AND email IS NULL
      `).run(tokenHash, expiresAt).changes === 1;
    },
    validSetup(tokenHash: Buffer, now: number) {
      return Boolean(database().prepare(`
        SELECT 1 FROM admin_owner WHERE id=1 AND email IS NULL AND setup_hash=? AND setup_expires_at>?
      `).get(tokenHash, now));
    },
    finishSetup(tokenHash: Buffer, email: string, now: number, identity?: string) {
      const db = database();
      db.exec('BEGIN IMMEDIATE');
      try {
        const claimed = db.prepare(`
        UPDATE admin_owner SET email=?,setup_hash=NULL,setup_expires_at=NULL
        WHERE id=1 AND email IS NULL AND setup_hash=? AND setup_expires_at>?
        `).run(email, tokenHash, now).changes === 1;
        if (claimed && identity) db.prepare('INSERT INTO admin_owner_oauth VALUES (1,?,?)').run(email, identity);
        db.exec('COMMIT');
        return claimed;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    ownerOAuth() {
      return database().prepare('SELECT email, identity FROM admin_owner_oauth WHERE id=1').get() as
        { email: string; identity: string } | undefined;
    },
    ownerOAuthAlias(identity: string) {
      return database().prepare('SELECT email FROM admin_owner_oauth_aliases WHERE identity=?').get(identity)?.email as string | undefined;
    },
    linkOwnerOAuth(email: string, identity: string) {
      const db = database();
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = db.prepare('SELECT email,identity FROM admin_owner_oauth WHERE id=1').get();
        if (current?.email === email) {
          if (current.identity !== identity) {
            db.prepare(`INSERT INTO admin_owner_oauth_aliases VALUES (?,?)
              ON CONFLICT(identity) DO UPDATE SET email=excluded.email`).run(identity, email);
          }
        } else {
          db.prepare('DELETE FROM admin_owner_oauth_aliases').run();
          db.prepare(`INSERT INTO admin_owner_oauth VALUES (1,?,?)
            ON CONFLICT(id) DO UPDATE SET email=excluded.email, identity=excluded.identity`).run(email, identity);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    has(tokenHash: Buffer, now: number) {
      return Boolean(database().prepare(
        'SELECT 1 FROM admin_sessions WHERE token_hash = ? AND expires_at > ?',
      ).get(tokenHash, now));
    },
    replace(previousHash: Buffer | undefined, nextHash: Buffer, now: number, expiresAt: number) {
      const connection = database();
      connection.exec('BEGIN IMMEDIATE');
      try {
        connection.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(now);
        if (previousHash) connection.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(previousHash);
        connection.prepare('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)').run(nextHash, expiresAt);
        connection.exec('COMMIT');
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    },
    remove(tokenHash: Buffer) {
      database().prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
    },
    readMenuSettings() {
      const row = database().prepare('SELECT version, settings FROM admin_menu_settings WHERE id = 1').get() as
        { version: number; settings: string };
      return { version: row.version, settings: JSON.parse(row.settings) };
    },
    saveMenuSettings(version: number, settings: string) {
      return database().prepare(
        'UPDATE admin_menu_settings SET version = version + 1, settings = ? WHERE id = 1 AND version = ?',
      ).run(settings, version).changes === 1;
    },
    listRoles() {
      return database().prepare(roleQuery + ' ORDER BY roles.code').all().map(roleFromRow);
    },
    readRole(code: RoleCode) {
      const row = database().prepare(roleQuery + ' WHERE roles.code = ?').get(code);
      return row && roleFromRow(row);
    },
    updateRole(code: RoleCode, changes: RoleFields) {
      const connection = database();
      connection.exec('BEGIN IMMEDIATE');
      try {
        const written = connection.prepare(`
          UPDATE admin_roles SET name = coalesce(?, name), description = coalesce(?, description),
            enabled = coalesce(?, enabled) WHERE code = ?
        `).run(changes.name ?? null, changes.description ?? null,
          changes.enabled === undefined ? null : Number(changes.enabled), code);
        if (written.changes === 1 && changes.permissions !== undefined) {
          connection.prepare(`
            INSERT INTO admin_role_permissions (code, rules) VALUES (?, ?)
            ON CONFLICT(code) DO UPDATE SET rules = excluded.rules
          `).run(code, JSON.stringify(rolePermissions(code, changes.permissions)));
        }
        const row = connection.prepare(roleQuery + ' WHERE roles.code = ?').get(code);
        const result = row && roleFromRow(row);
        connection.exec('COMMIT');
        return result;
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    },
    close() {
      db?.close();
      db = undefined;
    },
  };
}
