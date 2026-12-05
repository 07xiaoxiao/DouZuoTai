"""Local client-key storage and per-model API usage accounting."""

from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import logging
from pathlib import Path
import secrets
import sqlite3
import threading
import time
import uuid

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers

from resource_scope import ADMIN_OWNER, MEMBER_OWNER, resource_aliases, resource_owner, scoped_owners

MODEL_COLUMNS = {
    "muse-spark": "spark_calls",
    "muse-image": "image_calls",
    "muse-video": "video_calls",
}
MODEL_ROUTES = {
    "/v1/chat/completions": "muse-spark",
    "/v1/responses": "muse-spark",
    "/v1/images/tasks": "muse-image",
    "/v1/images/generations": "muse-image",
    "/v1/images/edits": "muse-image",
    "/v1/videos": "muse-video",
    "/v1/videos/generations": "muse-video",
}
PUBLIC_COLUMNS = "id, label, suffix, enabled, created_at, last_used, spark_calls, image_calls, video_calls"
STATS_TIMEZONE = timezone(timedelta(hours=8))
LEGACY_KEY_ID = "legacy"


def _token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _scope_where(column="owner"):
    owners = scoped_owners()
    return (f"{column} IN ({','.join('?' for _ in owners)})", owners) if owners else ("1", ())


def _public(row):
    return {
        "id": row["id"], "label": row["label"], "suffix": row["suffix"],
        "enabled": bool(row["enabled"]), "created_at": row["created_at"], "last_used": row["last_used"],
        "usage": {model: row[column] for model, column in MODEL_COLUMNS.items()},
    }


class ClientKeys:
    def __init__(self, path, people_db=None):
        self.path = Path(path)
        self.people_db = Path(people_db).resolve() if people_db else None
        self._ready = False
        self._lock = threading.Lock()

    def _connect(self):
        if not self._ready:
            with self._lock:
                if not self._ready:
                    self.path.parent.mkdir(parents=True, exist_ok=True)
                    with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
                        db.execute("PRAGMA journal_mode=WAL")
                        db.execute("""
                            CREATE TABLE IF NOT EXISTS client_keys (
                                id TEXT PRIMARY KEY,
                                token_hash TEXT NOT NULL UNIQUE,
                                label TEXT NOT NULL,
                                suffix TEXT NOT NULL,
                                enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
                                created_at INTEGER NOT NULL,
                                last_used INTEGER,
                                spark_calls INTEGER NOT NULL DEFAULT 0,
                                image_calls INTEGER NOT NULL DEFAULT 0,
                                video_calls INTEGER NOT NULL DEFAULT 0
                            )
                        """)
                        db.execute("""
                            CREATE TABLE IF NOT EXISTS model_request_hours (
                                hour INTEGER NOT NULL,
                                key_id TEXT NOT NULL,
                                model TEXT NOT NULL,
                                success INTEGER NOT NULL,
                                failure INTEGER NOT NULL,
                                PRIMARY KEY (hour, key_id, model)
                            ) WITHOUT ROWID
                        """)
                        db.execute("""
                            CREATE TABLE IF NOT EXISTS activity_log (
                                id INTEGER PRIMARY KEY AUTOINCREMENT,
                                kind TEXT NOT NULL, timestamp INTEGER NOT NULL,
                                method TEXT NOT NULL, path TEXT NOT NULL,
                                target TEXT NOT NULL, status INTEGER NOT NULL, elapsed INTEGER NOT NULL
                            )
                        """)
                        db.execute("CREATE INDEX IF NOT EXISTS activity_by_kind ON activity_log(kind, id)")
                        for table in ("client_keys", "activity_log"):
                            if "owner" not in {row[1] for row in db.execute(f"PRAGMA table_info({table})")}:
                                db.execute(f"ALTER TABLE {table} ADD COLUMN owner TEXT NOT NULL DEFAULT 'admin'")
                        if "owner_epoch" not in {row[1] for row in db.execute("PRAGMA table_info(client_keys)")}:
                            db.execute("ALTER TABLE client_keys ADD COLUMN owner_epoch INTEGER NOT NULL DEFAULT 0")
                    self._ready = True
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        return db

    def owner_epoch(self, owner):
        if owner == ADMIN_OWNER:
            return 0
        if not self.people_db:
            return None
        try:
            with closing(sqlite3.connect(self.people_db.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
                row = db.execute("""
                    SELECT ownership.key_epoch
                    FROM people_resource_owners AS ownership JOIN people ON people.id=ownership.person_id
                    WHERE ownership.owner=? AND people.status='active'
                """, (owner,)).fetchone()
                if not row:
                    row = db.execute("""
                        SELECT alias.key_epoch FROM people_resource_aliases alias JOIN people ON people.id=alias.person_id
                        WHERE alias.owner=? AND people.status='active'
                    """, (owner,)).fetchone()
                return row[0] if row else None
        except sqlite3.Error:
            return None

    def aliases_for(self, owner):
        if not owner or owner == ADMIN_OWNER or not self.people_db:
            return ()
        try:
            with closing(sqlite3.connect(self.people_db.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
                rows = db.execute("""
                    WITH owners AS (
                        SELECT owner,person_id FROM people_resource_owners
                        UNION ALL SELECT owner,person_id FROM people_resource_aliases
                    )
                    SELECT owner FROM owners
                    WHERE person_id=(SELECT person_id FROM owners WHERE owner=?) AND owner<>?
                """, (owner, owner))
                return tuple(row[0] for row in rows if MEMBER_OWNER.fullmatch(row[0]))
        except sqlite3.Error:
            return ()

    def create(self, label):
        token = "fd_" + secrets.token_urlsafe(32)
        key_id = uuid.uuid4().hex
        owner = resource_owner.get() or ADMIN_OWNER
        epoch = self.owner_epoch(owner)
        if epoch is None:
            raise PermissionError("用户已停用或无法核实状态")
        with closing(self._connect()) as db, db:
            db.execute(
                "INSERT INTO client_keys (id, token_hash, label, suffix, created_at, owner, owner_epoch) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (key_id, _token_hash(token), label, token[-4:], int(time.time()), owner, epoch),
            )
            row = db.execute(f"SELECT {PUBLIC_COLUMNS} FROM client_keys WHERE id=?", (key_id,)).fetchone()
        return token, _public(row)

    def list(self):
        with closing(self._connect()) as db:
            where, args = _scope_where()
            rows = db.execute(f"SELECT {PUBLIC_COLUMNS},owner,owner_epoch FROM client_keys WHERE {where} ORDER BY created_at DESC, rowid DESC", args)
            epochs = {owner: self.owner_epoch(owner) for owner in scoped_owners()}
            result = []
            for row in rows:
                key = _public(row)
                if row["owner"] in epochs:
                    key["enabled"] = key["enabled"] and row["owner_epoch"] == epochs[row["owner"]]
                result.append(key)
            return result

    def set_enabled(self, key_id, enabled):
        with closing(self._connect()) as db, db:
            where, args = _scope_where()
            if enabled:
                current = db.execute(f"SELECT owner,owner_epoch FROM client_keys WHERE id=? AND {where}", (key_id, *args)).fetchone()
                if not current:
                    return None
                if current["owner_epoch"] != self.owner_epoch(current["owner"]):
                    raise PermissionError("该 Key 已撤销，请重新生成")
            updated = db.execute(f"UPDATE client_keys SET enabled=? WHERE id=? AND {where}",
                                 (int(enabled), key_id, *args))
            if not updated.rowcount:
                return None
            row = db.execute(f"SELECT {PUBLIC_COLUMNS} FROM client_keys WHERE id=?", (key_id,)).fetchone()
        return _public(row)

    def authenticate(self, token):
        entry = self.credentials(token)
        return entry["id"] if entry else None

    def credentials(self, token):
        if not token.startswith("fd_") or len(token) != 46:
            return None
        with closing(self._connect()) as db:
            entry = db.execute(
                "SELECT id, owner, owner_epoch FROM client_keys WHERE token_hash=? AND enabled=1", (_token_hash(token),),
            ).fetchone()
        return entry if entry and self.owner_epoch(entry["owner"]) == entry["owner_epoch"] else None

    def task_allowed(self, owner, key_id, epoch=None):
        current = self.owner_epoch(owner)
        if current is None or current != epoch:
            return False
        if not key_id:
            return True
        with closing(self._connect()) as db:
            return bool(db.execute("""
                SELECT 1 FROM client_keys WHERE id=? AND owner=? AND enabled=1 AND owner_epoch=?
            """, (key_id, owner, current)).fetchone())

    def record_usage(self, key_id, model, success=True):
        column = MODEL_COLUMNS.get(model)
        now = int(time.time())
        update = f", {column}={column}+1" if column else ""
        owner = resource_owner.get() or ADMIN_OWNER
        default_key = LEGACY_KEY_ID if owner == ADMIN_OWNER else "test:" + owner
        with closing(self._connect()) as db, db:
            if key_id and success:
                db.execute(
                    f"UPDATE client_keys SET last_used=max(coalesce(last_used, 0), ?) {update} WHERE id=?",
                    (now, key_id),
                )
            if column:
                db.execute("""
                    INSERT INTO model_request_hours (hour, key_id, model, success, failure) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (hour, key_id, model) DO UPDATE SET
                        success=success+excluded.success, failure=failure+excluded.failure
                """, (now // 3600, key_id or default_key, model, int(success), int(not success)))

    def usage_stats(self, days, model=None, key_id=None):
        today = datetime.now(STATS_TIMEZONE).replace(hour=0, minute=0, second=0, microsecond=0)
        start = int((today - timedelta(days=days - 1)).timestamp()) // 3600
        count, step = (24, 1) if days == 1 else (days, 24)
        trend = [
            {
                "label": datetime.fromtimestamp((start + i * step) * 3600, STATS_TIMEZONE)
                    .strftime("%H:%M" if days == 1 else "%m-%d"),
                "success": 0, "failure": 0,
            }
            for i in range(count)
        ]
        by_model = dict.fromkeys(MODEL_COLUMNS, 0)
        summary = {"success": 0, "failure": 0}
        where, owners = _scope_where("client_keys.owner")
        default_keys = tuple("test:" + owner if owner != ADMIN_OWNER else LEGACY_KEY_ID for owner in owners) or (LEGACY_KEY_ID,)
        default_where = ",".join("?" for _ in default_keys)
        with closing(self._connect()) as db:
            keys = [{"id": row["id"], "label": row["label"], "suffix": row["suffix"]}
                    for row in db.execute(f"SELECT id, label, suffix FROM client_keys WHERE {where} ORDER BY label, id", owners)]
            for default_key in default_keys:
                if db.execute("SELECT 1 FROM model_request_hours WHERE key_id=? AND hour>=? LIMIT 1",
                              (default_key, start)).fetchone():
                    keys.append({"id": default_key, "label": "接口测试" if default_key != LEGACY_KEY_ID else "服务默认 Key", "suffix": None})
            buckets = db.execute(f"""
                SELECT (hour - ?) / ? AS slot, key_id, model, sum(success) AS success, sum(failure) AS failure
                FROM model_request_hours LEFT JOIN client_keys ON client_keys.id=model_request_hours.key_id
                WHERE hour>=? AND hour<? AND (? IS NULL OR model=?) AND (? IS NULL OR key_id=?)
                  AND ({where} OR key_id IN ({default_where}))
                GROUP BY slot, key_id, model
            """, (start, step, start, start + count * step, model, model, key_id, key_id, *owners, *default_keys)).fetchall()
        by_key = {}
        for row in buckets:
            point = trend[row["slot"]]
            key = by_key.setdefault(row["key_id"], {
                "id": row["key_id"], "models": dict.fromkeys(MODEL_COLUMNS, 0), "success": 0, "failure": 0,
            })
            for field in summary:
                for aggregate in (summary, point, key):
                    aggregate[field] += row[field]
            total = row["success"] + row["failure"]
            by_model[row["model"]] += total
            key["models"][row["model"]] += total
        return {"summary": summary, "trend": trend, "models": by_model, "keys": keys,
                "by_key": list(by_key.values())}

    def log_activity(self, kind, method, path, target, status, elapsed):
        with closing(self._connect()) as db, db:
            row = db.execute(
                "INSERT INTO activity_log(kind,timestamp,method,path,target,status,elapsed,owner) VALUES (?,?,?,?,?,?,?,?)",
                (kind, int(time.time()), method, path, target, status, elapsed, resource_owner.get() or ADMIN_OWNER),
            )
            if row.lastrowid % 100 == 0:
                for category in ("requests", "operations"):
                    db.execute("""
                        DELETE FROM activity_log WHERE kind=? AND id < (
                            SELECT id FROM activity_log WHERE kind=? ORDER BY id DESC LIMIT 1 OFFSET 9999
                        )
                    """, (category, category))

    def activity(self, kind, query, result, page, size):
        terms = "kind=?"
        values = [kind]
        where, owners = _scope_where()
        terms += f" AND {where}"
        values.extend(owners)
        if query:
            terms += " AND instr(lower(method || ' ' || path || ' ' || target || ' ' || status), lower(?)) > 0"
            values.append(query)
        if result == "success":
            terms += " AND status < 400"
        elif result == "failure":
            terms += " AND status >= 400"
        with closing(self._connect()) as db:
            db.execute("BEGIN")
            count = db.execute(f"SELECT count(*) FROM activity_log WHERE {terms}", values).fetchone()[0]
            page = min(page, max(1, (count + size - 1) // size))
            rows = db.execute(f"""
                SELECT id,timestamp,method,path,target,status,elapsed FROM activity_log WHERE {terms}
                ORDER BY id DESC LIMIT ? OFFSET ?
            """, (*values, size, (page - 1) * size))
            return {"rows": [dict(row) for row in rows], "total": count, "page": page}


class ClientKeyUsageMiddleware:
    def __init__(self, app, key_store, master_key):
        self.app = app
        self.key_store = key_store
        self.master_key = master_key

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        parts = headers.get("authorization", "").split(None, 1)
        bearer = parts[1].strip() if len(parts) == 2 and parts[0].lower() == "bearer" else ""
        master_key = self.master_key()
        owner = ADMIN_OWNER
        path = scope["path"]
        if master_key and bearer == master_key:
            requested = headers.get("x-framedock-resource-owner", "")
            if MEMBER_OWNER.fullmatch(requested):
                owner = requested
        elif path.startswith("/v1/") and bearer.startswith("fd_"):
            entry = await run_in_threadpool(self.key_store.credentials, bearer)
            if entry:
                scope.setdefault("state", {})["client_key_id"] = entry["id"]
                owner = entry["owner"]
        aliases_token = resource_aliases.set(await run_in_threadpool(self.key_store.aliases_for, owner) if owner != ADMIN_OWNER else ())
        owner_token = resource_owner.set(owner)
        started = False
        began_at = time.monotonic()

        async def record(status):
            state = scope.get("state", {})
            route = getattr(scope.get("route"), "path", "")
            method = scope["method"]
            if route.startswith("/v1/") and not route.startswith("/v1/media/"):
                kind = "requests"
            elif route.startswith("/admin/") and not route.startswith("/admin/activity") and (
                method in ("POST", "PUT", "PATCH", "DELETE") or route == "/admin/apikey"
            ) and state.get("admin_authenticated"):
                kind = "operations"
            else:
                kind = None
            key_id = state.get("client_key_id")
            model = None
            if state.get("model_api_authenticated") and method == "POST" and not state.get("client_usage_replay"):
                model = MODEL_ROUTES.get(route)
            success = 200 <= status < 300
            try:
                if kind:
                    params = scope.get("path_params", {})
                    identifier = next((params[k] for k in ("aid", "tid", "key_id") if k in params), "")
                    target = identifier if identifier.isascii() and all(c.isalnum() or c in "_-" for c in identifier) and len(identifier) <= 64 else ""
                    await run_in_threadpool(self.key_store.log_activity, kind, method, route, target, status,
                                            round((time.monotonic() - began_at) * 1000))
                if model or (key_id and success):
                    await run_in_threadpool(self.key_store.record_usage, key_id, model, success)
            except sqlite3.Error:
                logging.getLogger("muse2api").exception("Failed to save API activity")

        async def track_response(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                await record(message["status"])
            await send(message)

        try:
            await self.app(scope, receive, track_response)
        except Exception:
            if not started:
                await record(500)
            raise
        finally:
            resource_owner.reset(owner_token)
            resource_aliases.reset(aliases_token)
