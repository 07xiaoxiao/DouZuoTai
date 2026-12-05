import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Activity, CliStatus, Device, DouyinAccount, DouyinWork, Invitation, Overview, WorksQuery } from './src/lib/douyin-admin';
import { douyinOperations, isFeatureGroup, normalizeFeatureFields, type FeatureRow } from './src/lib/douyin-features';
import { readJsonBody } from './localMuseAdmin';

const day = 86_400_000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const tokenPattern = /^[\w-]{43}$/;
const idPattern = '[a-f0-9-]{36}';
const devicePath = new RegExp(`^/devices/(${idPattern})$`);
const removeAuthorizationPath = new RegExp(`^/devices/(${idPattern})/remove-authorization$`);
const invitePath = new RegExp(`^/invitations/(${idPattern})$`);
const worksPath = new RegExp(`^/works/(${idPattern})$`);
const agentPaths = new Set(['/enroll', '/binding-state', '/heartbeat', '/work-jobs/claim', '/work-jobs/ready', '/work-jobs/complete']);
const worksLimit = 20;
const queueTimeout = 60_000;
const runTimeout = 75_000;
const resultLifetime = 15 * 60_000;
const localLinkLifetime = 60_000;
const supportedOperations = JSON.stringify(['works', ...Object.entries(douyinOperations)
  .filter(([, operation]) => !operation.retired).map(([id]) => id)]);
const queryErrors: Record<string, string> = {
  auth: '抖音账号授权已失效，请在绑定设备上重新扫码。',
  account: '设备当前登录的抖音账号已变化，请刷新账号列表。',
  cli: '设备上的抖音 CLI 无法完成查询，请检查客户端后重试。',
  api: '抖音开放接口拒绝了本次请求。',
  response: '抖音返回的作品数据格式无法识别，请更新客户端后重试。',
  timeout: '抖音 CLI 查询超时，请稍后重试。',
  uncertain: '抖音尚未确认操作结果。请先在抖音核对，避免重复提交。',
  cancelled: '设备未选择文件或操作已过期，未向抖音发送请求。',
};

type DeviceRow = {
  id: string; name: string; platform: string; online: number; last_seen: number;
  cli_status: CliStatus; cli_version: string | null; account_id: string | null;
  nickname: string | null; authorization: DouyinAccount['authorization'] | null;
  account_count?: number;
};

function device(row: DeviceRow): Device {
  return { id: row.id, name: row.name, platform: row.platform, online: Boolean(row.online), lastSeen: row.last_seen,
    cliStatus: row.cli_status, cliVersion: row.cli_version,
    accountCount: row.account_count ?? 0, account: row.account_id && row.nickname && row.authorization
      ? { id: row.account_id, nickname: row.nickname, authorization: row.authorization } : null };
}

function field(input: unknown, max: number) {
  return typeof input === 'string' && input.trim() && input.trim().length <= max ? input.trim() : undefined;
}

function account(input: unknown): DouyinAccount | null | undefined {
  if (input === null) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const row = input as Record<string, unknown>;
  const id = field(row.id, 128);
  const nickname = field(row.nickname, 100);
  const authorization = row.authorization;
  if (!id || !nickname || (authorization !== 'authorized' && authorization !== 'expired' && authorization !== 'unknown')) return undefined;
  return { id, nickname, authorization };
}

function workUrl(input: unknown) {
  if (typeof input !== 'string' || input.length > 1000) return null;
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      ['www.douyin.com', 'v.douyin.com', 'www.iesdouyin.com'].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}

function works(input: unknown): DouyinWork[] | undefined {
  if (!Array.isArray(input) || input.length > worksLimit) return undefined;
  const items: DouyinWork[] = [];
  for (const value of input) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const id = field(value.id, 128);
    const title = field(value.title, 220);
    if (!id || !title) return undefined;
    const count = (item: unknown) => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0 ? item : null;
    const publishedAt = count(value.publishedAt);
    items.push({ id, title, publishedAt: publishedAt && publishedAt <= 8_640_000_000_000_000 ? publishedAt : null,
      likes: count(value.likes), comments: count(value.comments), shares: count(value.shares), url: workUrl(value.url) });
  }
  return items;
}

function featureRows(input: unknown): FeatureRow[] | undefined {
  if (!Array.isArray(input) || input.length > 20) return undefined;
  const rows: FeatureRow[] = [];
  for (const row of input) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return undefined;
    const title = field(row.title, 220);
    if (!title) return undefined;
    const facts = Array.isArray(row.facts) ? row.facts.slice(0, 8).flatMap((item: unknown) => {
      if (!item || typeof item !== 'object') return [];
      const fact = item as Record<string, unknown>;
      const label = field(fact.label, 40);
      const value = field(fact.value, 220);
      return label && value ? [{ label, value }] : [];
    }) : [];
    rows.push({ id: field(row.id, 128) ?? '', title, subtitle: field(row.subtitle, 220) ?? '',
      text: field(row.text, 12_000) ?? '', url: workUrl(row.url), facts,
      time: typeof row.time === 'number' && Number.isSafeInteger(row.time) && row.time > 0 && row.time < 253402300800000 ? row.time : null });
  }
  return rows;
}

export function isDouyinAgentPath(path: string) { return agentPaths.has(path); }

export function localDouyin(filename: string) {
  let connection: DatabaseSync | undefined;
  function database() {
    if (connection) return connection;
    mkdirSync(dirname(filename), { recursive: true });
    const db = new DatabaseSync(filename);
    try {
      db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS device_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1), offline_seconds INTEGER NOT NULL
        ) STRICT;
        INSERT OR IGNORE INTO device_settings VALUES (1, 180);
        CREATE TABLE IF NOT EXISTS device_invitations (
          id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, label TEXT NOT NULL, created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL, used_at INTEGER, revoked_at INTEGER
        ) STRICT;
        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, name TEXT NOT NULL, platform TEXT NOT NULL,
          last_seen INTEGER NOT NULL, online INTEGER NOT NULL, cli_status TEXT NOT NULL DEFAULT 'unknown',
          cli_version TEXT, account_id TEXT, nickname TEXT, authorization TEXT, revoked_at INTEGER
        ) STRICT;
        CREATE TABLE IF NOT EXISTS device_activity (
          id INTEGER PRIMARY KEY, category TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL,
          detail TEXT NOT NULL, timestamp INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS device_activity_category ON device_activity(category, id DESC);
        CREATE TABLE IF NOT EXISTS device_work_queries (
          id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id), account_id TEXT NOT NULL,
          requester TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, deadline INTEGER NOT NULL,
          result TEXT, error TEXT, operation TEXT NOT NULL DEFAULT 'works', parameters TEXT NOT NULL DEFAULT '{}',
          is_write INTEGER NOT NULL DEFAULT 0, authorized_at INTEGER
        ) STRICT;
        CREATE INDEX IF NOT EXISTS device_work_queries_queue ON device_work_queries(device_id,status,created_at);
        CREATE TABLE IF NOT EXISTS device_accounts (
          device_id TEXT NOT NULL, account_id TEXT NOT NULL, nickname TEXT NOT NULL,
          authorization TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (device_id, account_id)
        ) STRICT;
      `);
      const devices = new Set(db.prepare('PRAGMA table_info(devices)').all().map((column) => column.name));
      if (!devices.has('works_support')) {
        db.exec('ALTER TABLE devices ADD COLUMN works_support INTEGER NOT NULL DEFAULT 0');
      }
      if (!devices.has('owner')) db.exec('ALTER TABLE devices ADD COLUMN owner TEXT');
      if (!devices.has('authorization_blocked')) db.exec('ALTER TABLE devices ADD COLUMN authorization_blocked INTEGER NOT NULL DEFAULT 0');
      if (!devices.has('multiple_accounts')) db.exec('ALTER TABLE devices ADD COLUMN multiple_accounts INTEGER NOT NULL DEFAULT 0');
      db.exec(`INSERT OR IGNORE INTO device_accounts(device_id,account_id,nickname,authorization)
        SELECT id,account_id,coalesce(nickname,'抖音账号'),coalesce(authorization,'unknown') FROM devices
        WHERE account_id IS NOT NULL AND authorization_blocked=0 AND multiple_accounts=0`);
      if (!db.prepare('PRAGMA table_info(device_activity)').all().some((column) => column.name === 'owner_scope')) {
        db.exec("ALTER TABLE device_activity ADD COLUMN owner_scope TEXT NOT NULL DEFAULT 'legacy'");
      }
      if (!db.prepare('PRAGMA table_info(device_invitations)').all().some((column) => column.name === 'owner')) {
        db.exec('ALTER TABLE device_invitations ADD COLUMN owner TEXT');
      }
      const jobs = new Set(db.prepare('PRAGMA table_info(device_work_queries)').all().map((column) => column.name));
      for (const [column, declaration] of Object.entries({ operation: "TEXT NOT NULL DEFAULT 'works'", parameters: "TEXT NOT NULL DEFAULT '{}'", is_write: 'INTEGER NOT NULL DEFAULT 0', authorized_at: 'INTEGER' })) {
        if (!jobs.has(column)) db.exec(`ALTER TABLE device_work_queries ADD COLUMN ${column} ${declaration}`);
      }
      connection = db;
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  function transact<T>(run: () => T): T {
    const db = database();
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function record(category: string, kind: string, subject: string, detail: string, now: number, owner: unknown = null) {
    database().prepare('INSERT INTO device_activity(category, kind, subject, detail, timestamp, owner_scope) VALUES (?, ?, ?, ?, ?, ?)')
      .run(category, kind, subject, detail, now, typeof owner === 'string' ? owner : 'admin');
  }

  function offlineSeconds() {
    return database().prepare('SELECT offline_seconds FROM device_settings WHERE id=1').get()!.offline_seconds as number;
  }

  function markOffline(now: number) {
    const timeout = offlineSeconds() * 1000;
    const rows = database().prepare(`UPDATE devices SET online=0
      WHERE revoked_at IS NULL AND online=1 AND last_seen <= ? RETURNING name,last_seen,owner`).all(now - timeout);
    for (const row of rows) record('status', '设备离线', String(row.name), '', Number(row.last_seen) + timeout, row.owner);
  }

  function expireQueries(now: number) {
    const db = database();
    db.prepare(`UPDATE device_work_queries SET status='failed',error='该抖音功能已下线。'
      WHERE status='queued' AND operation NOT IN (SELECT value FROM json_each(?))`).run(supportedOperations);
    db.prepare(`UPDATE device_work_queries SET status='failed',error=CASE WHEN is_write=1 AND status='running'
      THEN '抖音尚未确认操作结果。请先在抖音核对，避免重复提交。' ELSE '等待设备响应超时，请确认客户端在线。' END
      WHERE status IN ('queued','running') AND deadline<=?`).run(now);
    db.prepare('DELETE FROM device_work_queries WHERE created_at<?').run(now - resultLifetime);
  }

  function reply(res: ServerResponse, status: number, content: object) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(content));
  }

  const localLinks = new Map<string, { actor: string; owner: string | null; expiresAt: number }>();

  async function handle(req: IncomingMessage, res: ServerResponse, path: string, actor: string, requester = '', canModify = false,
      owner: string | null = null) {
    const method = req.method;
    const now = Date.now();
    let body: Record<string, unknown> = {};
    if (method === 'POST' || method === 'PATCH') {
      if (req.headers['content-type']?.split(';', 1)[0] !== 'application/json') return reply(res, 415, { error: '请使用 JSON 请求。' });
      try { body = await readJsonBody(req, path === '/work-jobs/complete' ? 260_000 : 4096); }
      catch { return reply(res, 400, { error: '请求格式无效。' }); }
    }
    const db = database();
    const feature = path.match(/^\/features\/([a-z]+)(?:\/(accounts|[a-f0-9-]{36}))?$/);
    const group = feature && isFeatureGroup(feature[1]) ? feature[1] : undefined;
    const listAccounts = path === '/accounts' || path === '/works/accounts' || Boolean(group && feature?.[2] === 'accounts');
    if (method === 'GET' && (path === '/overview' || path === '/devices' || listAccounts || path === '/activity/status')) {
      transact(() => markOffline(now));
    }
    if (method === 'GET' && path === '/overview') {
      const overview = db.prepare(`
        SELECT count(*) devices, count(*) FILTER (WHERE online=1) online, count(*) FILTER (WHERE online=0) offline,
          count(*) FILTER (WHERE cli_status='failed') failed FROM devices WHERE revoked_at IS NULL AND owner IS ?
      `).get(owner);
      const accounts = db.prepare(`SELECT count(DISTINCT a.account_id) FILTER (WHERE a.authorization='authorized') authorized,
        count(DISTINCT a.account_id) FILTER (WHERE a.authorization='expired') expired
        FROM device_accounts a JOIN devices d ON d.id=a.device_id
        WHERE d.revoked_at IS NULL AND d.owner IS ? AND a.removed=0`).get(owner);
      return reply(res, 200, { ...overview, ...accounts } as Overview);
    }
    if (method === 'GET' && listAccounts) {
      const rows = db.prepare(`
        SELECT d.id,d.name,d.online,d.last_seen,d.cli_status,d.works_support,a.account_id,a.nickname,a.authorization
        FROM devices d JOIN device_accounts a ON d.id=a.device_id
        WHERE d.revoked_at IS NULL AND d.owner IS ? AND a.removed=0 ORDER BY d.last_seen DESC,d.id,a.account_id
      `).all(owner) as (DeviceRow & { works_support: number })[];
      return reply(res, 200, { records: rows.map((row) => ({
        deviceId: row.id, deviceName: row.name, lastSeen: row.last_seen, online: Boolean(row.online), cliStatus: row.cli_status,
        account: { id: row.account_id, nickname: row.nickname, authorization: row.authorization },
        worksSupported: row.works_support >= 2, featuresSupported: row.works_support >= 4,
      })) });
    }
    if (method === 'GET' && path === '/devices') {
      const rows = db.prepare(`SELECT d.id,d.name,d.platform,d.last_seen,d.online,d.cli_status,d.cli_version,
        a.account_id,a.nickname,a.authorization,(SELECT count(*) FROM device_accounts v WHERE v.device_id=d.id AND v.removed=0) account_count
        FROM devices d LEFT JOIN device_accounts a ON a.device_id=d.id AND a.account_id=(
          SELECT account_id FROM device_accounts WHERE device_id=d.id AND removed=0
          ORDER BY authorization='authorized' DESC,account_id LIMIT 1)
        WHERE d.revoked_at IS NULL AND d.owner IS ? ORDER BY d.last_seen DESC,d.id`).all(owner) as DeviceRow[];
      return reply(res, 200, { records: rows.map(device) });
    }
    if (method === 'POST' && (path === '/works' || group && !feature?.[2])) {
      const opId = group && typeof body.operation === 'string' ? body.operation : 'works';
      const op = group && Object.hasOwn(douyinOperations, opId) ? douyinOperations[opId] : undefined;
      if (group && op?.group !== group) return reply(res, 400, { error: '请选择此页面支持的操作。' });
      if (op?.retired) return reply(res, 410, { error: '该抖音功能已下线。' });
      if (op?.write && (!canModify || body.confirmed !== true)) return reply(res, 403, { error: '请确认操作，并检查当前角色的修改权限。' });
      const values = op ? normalizeFeatureFields(op, body.fields) : {};
      if (!values) return reply(res, 400, { error: '请检查操作参数。作品链接需要包含数字作品 ID。' });
      const parameters = JSON.stringify(values);
      const id = field(body.deviceId, 36);
      const accountId = field(body.accountId, 128);
      if (!id || !accountId) return reply(res, 400, { error: '请选择要查询的抖音账号。' });
      const result = transact(() => {
        markOffline(now);
        expireQueries(now);
        const selected = db.prepare(`SELECT a.authorization,d.online,d.works_support,d.cli_status FROM devices d
          JOIN device_accounts a ON a.device_id=d.id AND a.account_id=? AND a.removed=0
          WHERE d.id=? AND d.revoked_at IS NULL AND d.owner IS ?`).get(accountId, id, owner);
        if (!selected || selected.authorization !== 'authorized') {
          return { error: '这个账号已更换或授权已失效，请刷新列表。' };
        }
        if (!selected.online || selected.cli_status !== 'ready') return { error: '绑定设备离线或 CLI 不可用。' };
        if (Number(selected.works_support) < (op ? 4 : 2)) return { error: '请更新绑定设备上的 Windows 客户端。' };
        const existing = db.prepare(`SELECT id,status FROM device_work_queries WHERE device_id=? AND account_id=? AND requester=?
          AND operation=? AND parameters=? AND status IN ('queued','running')`).get(id, accountId, requester, opId, parameters);
        if (existing) return existing;
        const count = db.prepare("SELECT count(*) n FROM device_work_queries WHERE device_id=? AND status IN ('queued','running')").get(id);
        if (Number(count?.n) >= 5) return { error: '该设备的查询队列已满，请稍后再试。' };
        const jobId = randomUUID();
        db.prepare(`INSERT INTO device_work_queries(id,device_id,account_id,requester,status,created_at,deadline,operation,parameters,is_write)
          VALUES (?,?,?,?,'queued',?,?,?,?,?)`).run(jobId, id, accountId, requester, now, now + queueTimeout, opId, parameters, Number(Boolean(op?.write)));
        if (op?.write) record('operations', op.label, actor, values.videoId ?? id, now, owner);
        return { id: jobId, status: 'queued' };
      });
      return reply(res, 'error' in result ? 409 : 202, result);
    }
    const workId = path.match(worksPath)?.[1] ?? (group && feature?.[2]);
    if (method === 'GET' && workId) {
      const result = transact(() => {
        expireQueries(now);
        return db.prepare(`SELECT q.id,q.status,q.result,q.error,q.operation
          FROM device_work_queries q JOIN devices d ON d.id=q.device_id
          WHERE q.id=? AND q.requester=? AND d.owner IS ?`).get(workId, requester, owner);
      });
      if (!result || (group ? douyinOperations[String(result.operation)]?.group !== group : result.operation !== 'works')) {
        return reply(res, 404, { error: '查询记录已失效，请重新查询。' });
      }
      return reply(res, 200, { id: result.id, status: result.status,
        ...(typeof result.result === 'string' ? { [group ? 'rows' : 'works']: JSON.parse(result.result) } : {}),
        ...(typeof result.error === 'string' ? { error: result.error } : {}) } as WorksQuery);
    }
    if (method === 'GET' && path === '/invitations') {
      const records = db.prepare(`SELECT id, label, created_at AS createdAt, expires_at AS expiresAt,
        CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked'
          WHEN expires_at<=? THEN 'expired' ELSE 'pending' END AS status
        FROM device_invitations WHERE owner IS ? ORDER BY created_at DESC LIMIT 200`).all(now, owner) as Invitation[];
      return reply(res, 200, { records });
    }
    if (method === 'POST' && path === '/invitations') {
      const label = field(body.label, 80);
      if (!label) return reply(res, 400, { error: '请输入 1–80 个字符的邀请名称。' });
      const code = secret();
      const key = randomUUID();
      transact(() => {
        db.prepare('INSERT INTO device_invitations(id,digest,label,created_at,expires_at,owner) VALUES (?,?,?,?,?,?)')
          .run(key, hash(code), label, now, now + day, owner);
        record('installation', '创建绑定邀请', label, actor, now, owner);
      });
      return reply(res, 201, { id: key, code, expiresAt: now + day });
    }
    if (method === 'POST' && path === '/link-this-device') {
      for (const [digest, link] of localLinks) {
        if (link.expiresAt <= now) localLinks.delete(digest);
      }
      if (localLinks.size >= 1024) return reply(res, 429, { error: '设备接入请求过多，请稍后重试。' });
      const code = secret();
      localLinks.set(hash(code), { actor, owner, expiresAt: now + localLinkLifetime });
      return reply(res, 201, { code });
    }
    const invite = path.match(invitePath)?.[1];
    const deviceId = path.match(devicePath)?.[1];
    const authorizationDevice = path.match(removeAuthorizationPath)?.[1];
    if (method === 'POST' && authorizationDevice) {
      const accountId = field(body.accountId, 128);
      if (!accountId) return reply(res, 400, { error: '请选择要移除授权的抖音账号。' });
      const removed = transact(() => {
        const device = db.prepare('SELECT name FROM devices WHERE id=? AND owner IS ? AND revoked_at IS NULL').get(authorizationDevice, owner);
        if (!device || db.prepare('UPDATE device_accounts SET removed=1 WHERE device_id=? AND account_id=? AND removed=0')
          .run(authorizationDevice, accountId).changes === 0) return false;
        db.prepare(`UPDATE devices SET account_id=NULL,nickname=NULL,authorization=NULL,authorization_blocked=1 WHERE id=? AND account_id=?`)
          .run(authorizationDevice, accountId);
        db.prepare(`UPDATE device_work_queries SET status='failed',error='抖音账号授权已移除。'
          WHERE device_id=? AND account_id=? AND (status='queued' OR (status='running' AND authorized_at IS NULL))`).run(authorizationDevice, accountId);
        record('status', '移除抖音授权', String(device.name), actor, now, owner);
        return true;
      });
      return removed ? reply(res, 200, { ok: true }) : reply(res, 404, { error: '账号授权已变更，请刷新后重试。' });
    }
    if (method === 'DELETE' && (invite || deviceId)) {
      const revoked = transact(() => {
        if (invite) {
          const result = db.prepare(`UPDATE device_invitations SET revoked_at=? WHERE id=? AND used_at IS NULL
            AND revoked_at IS NULL AND expires_at>? AND owner IS ? RETURNING label`).get(now, invite, now, owner);
          if (result) record('installation', '撤销绑定邀请', String(result.label), actor, now, owner);
          return Boolean(result);
        }
        const result = db.prepare(`UPDATE devices SET revoked_at=?,online=0
          WHERE id=? AND revoked_at IS NULL AND owner IS ? RETURNING name`).get(now, deviceId!, owner);
        if (result) {
          record('installation', '解绑设备', String(result.name), actor, now, owner);
          db.prepare(`UPDATE device_work_queries SET status='failed',error='设备已解绑。'
            WHERE device_id=? AND status IN ('queued','running')`).run(deviceId!);
        }
        return Boolean(result);
      });
      return revoked ? reply(res, 200, { ok: true }) : reply(res, 404, { error: '记录不存在或已失效。' });
    }
    if (method === 'POST' && path === '/enroll') {
      const name = field(body.name, 100);
      const platform = field(body.platform, 40);
      if (!name || !platform || typeof body.code !== 'string' || !tokenPattern.test(body.code)) {
        return reply(res, 400, { error: '请提供有效的绑定码、设备名称和平台。' });
      }
      const id = randomUUID();
      const token = secret();
      const inviteDigest = hash(body.code);
      const localLink = localLinks.get(inviteDigest);
      const enrolled = transact(() => {
        const used = localLink && localLink.expiresAt > now
          ? { label: localLink.actor, owner: localLink.owner }
          : db.prepare(`UPDATE device_invitations SET used_at=? WHERE digest=? AND expires_at>?
            AND used_at IS NULL AND revoked_at IS NULL RETURNING label,owner`).get(now, inviteDigest, now);
        if (!used) return false;
        db.prepare('INSERT INTO devices(id,digest,name,platform,last_seen,online,owner) VALUES (?,?,?,?,?,1,?)')
          .run(id, hash(token), name, platform, now, used.owner);
        record('installation', '设备绑定成功', name, String(used.label), now, used.owner);
        return true;
      });
      if (localLink) localLinks.delete(inviteDigest);
      return enrolled ? reply(res, 201, { id, token, heartbeatSeconds: 30 }) : reply(res, 409, { error: '绑定码已使用、已过期或已撤销。' });
    }
    if (method === 'POST' && path === '/binding-state') {
      const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      const bound = token && db.prepare('SELECT id,owner,account_id FROM devices WHERE digest=? AND revoked_at IS NULL').get(hash(token));
      return bound ? reply(res, 200, { id: bound.id, administratorDevice: bound.owner === null, accountId: bound.account_id,
        profile: hash('device-profile:' + (bound.owner ?? 'admin')) })
        : reply(res, 401, { error: '设备尚未绑定或已解绑。' });
    }
    if (method === 'POST' && path === '/heartbeat') {
      const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      if (!token) return reply(res, 401, { error: '设备需要有效的绑定凭证。' });
      const cliStatus = body.cliStatus;
      const version = body.cliVersion === null ? null : field(body.cliVersion, 48);
      const reported = account(body.account);
      const accounts = Array.isArray(body.accounts) && body.accounts.length <= 12 ? body.accounts.map(account) : [];
      if (body.multiAccount === true && (!Array.isArray(body.accounts) || body.accounts.length > 12 || accounts.some((item) => !item))) {
        return reply(res, 400, { error: '设备状态格式不正确。' });
      }
      if ((cliStatus !== 'unknown' && cliStatus !== 'ready' && cliStatus !== 'failed') || version === undefined ||
          (cliStatus === 'ready' && !version) || reported === undefined) return reply(res, 400, { error: '设备状态格式不正确。' });
      const updated = transact(() => {
        const digest = hash(token);
        if (!db.prepare('SELECT id FROM devices WHERE digest=? AND revoked_at IS NULL').get(digest)) return false;
        markOffline(now);
        const previous = db.prepare('SELECT * FROM devices WHERE digest=?').get(digest) as DeviceRow & {
          owner: string | null; authorization_blocked: number; multiple_accounts: number;
        };
        const multi = previous.multiple_accounts === 1 || body.multiAccount === true;
        const scanned = body.authorizedByScan === true && reported?.authorization === 'authorized' ? reported : null;
        const blocked = previous.authorization_blocked === 1 && !(body.authorizedByScan === true && reported?.authorization === 'authorized');
        const visible = multi ? null : blocked ? null : reported;
        db.prepare(`UPDATE devices SET last_seen=?,online=1,cli_status=?,cli_version=?,account_id=?,nickname=?,authorization=?,works_support=?,authorization_blocked=? WHERE id=?`)
          .run(now, cliStatus, version, multi ? previous.account_id : visible?.id ?? null,
            multi ? previous.nickname : visible?.nickname ?? null, multi ? previous.authorization : visible?.authorization ?? null,
            body.worksProtocol === 4 ? 4 : body.worksProtocol === 3 ? 3 : body.worksProtocol === 2 ? 2 : Number(body.worksSupport === true), Number(blocked), previous.id);
        if (body.multiAccount === true) {
          if (!previous.multiple_accounts) db.prepare('UPDATE devices SET multiple_accounts=1 WHERE id=?').run(previous.id);
          const refresh = db.prepare('UPDATE device_accounts SET nickname=?,authorization=? WHERE device_id=? AND account_id=? AND removed=0');
          for (const item of accounts) {
            if (item && item.id !== scanned?.id) refresh.run(item.nickname, item.authorization, previous.id, item.id);
          }
          if (scanned) {
            const count = db.prepare('SELECT count(*) n FROM device_accounts WHERE device_id=? AND removed=0').get(previous.id);
            const known = db.prepare('SELECT 1 FROM device_accounts WHERE device_id=? AND account_id=? AND removed=0').get(previous.id, scanned.id);
            if (Number(count?.n) >= 12 && !known) return { limit: true };
            db.prepare(`INSERT INTO device_accounts(device_id,account_id,nickname,authorization) VALUES (?,?,?,?)
              ON CONFLICT(device_id,account_id) DO UPDATE SET nickname=excluded.nickname,authorization=excluded.authorization,removed=0`)
              .run(previous.id, scanned.id, scanned.nickname, scanned.authorization);
            record('status', '抖音账号已授权', previous.name, scanned.nickname, now, previous.owner);
          }
        } else if (!multi && visible) {
          db.prepare('UPDATE device_accounts SET removed=1 WHERE device_id=? AND account_id<>?').run(previous.id, visible.id);
          db.prepare(`INSERT INTO device_accounts(device_id,account_id,nickname,authorization) VALUES (?,?,?,?)
            ON CONFLICT(device_id,account_id) DO UPDATE SET nickname=excluded.nickname,authorization=excluded.authorization,removed=0`)
            .run(previous.id, visible.id, visible.nickname, visible.authorization);
        } else if (!multi && !blocked) {
          db.prepare("UPDATE device_accounts SET authorization='unknown' WHERE device_id=? AND removed=0").run(previous.id);
        }
        if (!previous.online) record('status', '设备恢复在线', previous.name, '', now, previous.owner);
        if (previous.cli_status !== cliStatus && cliStatus === 'failed') record('installation', 'CLI 安装或检查失败', previous.name, '', now, previous.owner);
        if (previous.cli_status !== cliStatus && cliStatus === 'ready') record('installation', 'CLI 可用', previous.name, version ?? '', now, previous.owner);
        if (visible && (visible.id !== previous.account_id || visible.authorization !== previous.authorization)) {
          if (visible.authorization !== 'unknown') record('status', visible.authorization === 'expired' ? '抖音授权失效' : '抖音账号已授权', previous.name, visible.nickname, now, previous.owner);
        }
        const removedAccountIds = multi ? db.prepare('SELECT account_id FROM device_accounts WHERE device_id=? AND removed=1')
          .all(previous.id).map(({ account_id }) => account_id) : [];
        return { ok: true, id: previous.id, authorizationBlocked: blocked, removedAccountIds };
      });
      if (updated && 'limit' in updated) return reply(res, 409, { error: '这台设备已达到 12 个抖音账号的上限。' });
      return updated ? reply(res, 200, updated) : reply(res, 401, { error: '设备尚未绑定或已解绑。' });
    }
    if (method === 'POST' && (path === '/work-jobs/claim' || path === '/work-jobs/complete' || path === '/work-jobs/ready')) {
      const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      const selected = token && db.prepare('SELECT id,account_id,owner,multiple_accounts FROM devices WHERE digest=? AND revoked_at IS NULL').get(hash(token));
      if (!selected) return reply(res, 401, { error: '设备尚未绑定或已解绑。' });
      const id = String(selected.id);
      if (path.endsWith('/claim')) {
        const job = transact(() => {
          expireQueries(now);
          if (db.prepare("SELECT id FROM device_work_queries WHERE device_id=? AND status='running'").get(id)) return null;
          return db.prepare(`UPDATE device_work_queries SET status='running',deadline=CASE WHEN operation IN ('uploadVideo','uploadCover') THEN ? ELSE ? END WHERE id=(
            SELECT q.id FROM device_work_queries q JOIN device_accounts a
              ON a.device_id=q.device_id AND a.account_id=q.account_id AND a.removed=0 AND a.authorization='authorized'
            WHERE q.device_id=? AND (?=1 OR q.account_id=?) AND q.status='queued'
            AND (?=1 OR q.operation='works') ORDER BY q.created_at LIMIT 1
          ) RETURNING id,account_id AS accountId,operation,parameters,deadline`).get(now + 360_000, now + runTimeout, id,
            Number(body.multiAccount === true), selected.multiple_accounts ? null : selected.account_id, Number(body.featuresProtocol === 2)) ?? null;
        });
        return reply(res, 200, { job });
      }
      const jobId = field(body.id, 36);
      if (!jobId) return reply(res, 400, { error: '查询结果格式无效。' });
      if (path.endsWith('/ready')) {
        const active = db.prepare(`UPDATE device_work_queries SET authorized_at=? WHERE id=? AND device_id=?
          AND status='running' AND is_write=1 AND deadline>? AND authorized_at IS NULL AND EXISTS (
            SELECT 1 FROM devices d JOIN device_accounts a ON a.device_id=d.id
            WHERE d.id=device_work_queries.device_id AND d.revoked_at IS NULL
            AND a.account_id=device_work_queries.account_id AND a.removed=0 AND a.authorization='authorized')
          RETURNING id`).get(now, jobId, id, now);
        return active ? reply(res, 200, { ok: true }) : reply(res, 409, { error: '操作已失效，请重新发起。' });
      }
      const apiLog = typeof body.logId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(body.logId) ? body.logId : undefined;
      const error = typeof body.error === 'string' && Object.hasOwn(queryErrors, body.error)
        ? queryErrors[body.error] + (apiLog ? ` 请求编号 ${apiLog}。` : '') : undefined;
      const saved = transact(() => {
        expireQueries(now);
        const existing = db.prepare('SELECT status,account_id,operation,is_write,authorized_at FROM device_work_queries WHERE id=? AND device_id=?').get(jobId, id);
        if (!existing || existing.status !== 'running') return false;
        const stillAuthorized = db.prepare("SELECT 1 FROM device_accounts WHERE device_id=? AND account_id=? AND removed=0 AND authorization='authorized'").get(id, existing.account_id);
        const failed = error ?? (!stillAuthorized ? (existing.is_write === 1 ? queryErrors.uncertain : queryErrors.account) : undefined);
        if (!failed && existing.is_write === 1 && !existing.authorized_at) return undefined;
        const result = failed ? null : existing.operation === 'works' ? works(body.works) : featureRows(body.rows);
        if (result === undefined) return undefined;
        db.prepare('UPDATE device_work_queries SET status=?,result=?,error=? WHERE id=? AND device_id=?')
          .run(failed ? 'failed' : 'done', failed ? null : JSON.stringify(result), failed ?? null, jobId, id);
        if (existing.is_write === 1) record('operations', failed ? '抖音操作未成功' : '抖音操作已受理', id, failed ?? '', now, selected.owner);
        return true;
      });
      if (saved === undefined) return reply(res, 400, { error: '查询结果格式无效。' });
      return saved ? reply(res, 200, { ok: true }) : reply(res, 409, { error: '查询已完成或过期。' });
    }
    if (method === 'GET' && ['/activity/status', '/activity/installation', '/activity/operations'].includes(path)) {
      const records = db.prepare('SELECT id,kind,subject,detail,timestamp FROM device_activity WHERE category=? AND owner_scope=? ORDER BY timestamp DESC,id DESC LIMIT 200')
        .all(path.slice('/activity/'.length), owner ?? 'admin') as Activity[];
      return reply(res, 200, { records });
    }
    if (path === '/settings' && method === 'GET') return reply(res, 200, { offlineSeconds: offlineSeconds() });
    if (path === '/settings' && method === 'PATCH') {
      const value = body.offlineSeconds;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 60 || value > 3600) {
        return reply(res, 400, { error: '离线判定时间必须是 60–3600 秒的整数。' });
      }
      transact(() => {
        db.prepare('UPDATE device_settings SET offline_seconds=? WHERE id=1').run(value);
        markOffline(now);
        record('status', '更新离线判定时间', actor, `${value} 秒`, now);
      });
      return reply(res, 200, { offlineSeconds: value });
    }
    return reply(res, 404, { error: '接口不存在。' });
  }

  function attachLocalDevice(name: string) {
    const db = database();
    const id = '00000000-0000-4000-8000-000000000001';
    const token = secret();
    const now = Date.now();
    transact(() => {
      const existing = db.prepare('SELECT 1 FROM devices WHERE id=?').get(id);
      db.prepare(`INSERT INTO devices(id,digest,name,platform,last_seen,online) VALUES(?,?,?,'Windows',?,1)
        ON CONFLICT(id) DO UPDATE SET digest=excluded.digest,name=excluded.name,last_seen=excluded.last_seen,
          online=1, revoked_at=NULL`).run(id, hash(token), name, now);
      if (!existing) record('installation', '本机客户端已接入', name, '', now);
    });
    return { id, token, heartbeatSeconds: 30 };
  }

  return { handle, attachLocalDevice, close: () => { connection?.close(); connection = undefined; } };
}
