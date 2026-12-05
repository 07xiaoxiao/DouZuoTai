"""账号池与任务存储（JSON 落盘，原子写）。"""
from __future__ import annotations

import json
import os
import tempfile
import threading
import time
import uuid

from proxy import public_proxy
from resource_scope import in_scope, resource_owner

_LOCK = threading.Lock()

# 登录会话存在性检查；可用性仍须经上游认证（与 engine 一致）
# hatch_vml 是可选工作区令牌，缺失不能据此拒绝会话导入
ESSENTIAL_COOKIES = ("hatch_sess",)


def _is_pos(v) -> bool:
    try:
        return int(v) > 0
    except (TypeError, ValueError):
        return False


# hatch_vml 固定约 2 天，且不因使用而延长 —— 它就是决定账号寿命的那条 cookie。
# 实测对照：生成前后 synced_at 变了、也捞到新 cookie，但 4 条核心 cookie 的
# expires 一动不动。所以拿不到 hatch_vml 的 expires 时，按「导入时间 + 2 天」估算，
# 而不是退回到 hatch_native_auth_device 的 30 天（那个不决定生死，会误导用户）。
VML_TTL = 2 * 86400


def min_expiry(cookies_exp: dict | None) -> int | None:
    """核心 cookie 里最早过期的那个（通用兜底，不区分哪条决定寿命）。"""
    if not cookies_exp:
        return None
    vals = []
    for name in ESSENTIAL_COOKIES:
        v = cookies_exp.get(name)
        try:
            v = int(v)
        except (TypeError, ValueError):
            continue
        if v > 0:
            vals.append(v)
    if not vals:
        for v in cookies_exp.values():
            try:
                v = int(v)
            except (TypeError, ValueError):
                continue
            if v > 0:
                vals.append(v)
    return min(vals) if vals else None


def account_expiry(cookies_exp: dict | None,
                   base_ts: int | None = None) -> int | None:
    """账号实际失效时间。

    优先级：
      1) hatch_vml 的真实 expires（最准）；
      2) 拿不到就用 base_ts(导入/同步时刻) + VML_TTL 估算 —— 因为寿命就是 2 天；
      3) 都没有再退回核心 cookie 最早过期。
    """
    ce = cookies_exp or {}
    vml = ce.get("hatch_vml")
    if _is_pos(vml):
        return int(vml)
    if base_ts:
        return int(base_ts) + VML_TTL
    return min_expiry(ce)


def _read(path: str, default):
    if not os.path.isfile(path):
        return default
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return default


def _write(path: str, obj, *, durable: bool = False):
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, indent=1)
            if durable:
                f.flush()
                os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


class Store:
    def __init__(self, cfg):
        self.cfg = cfg
        self.accounts: list[dict] = _read(cfg.accounts_file, [])
        for a in self.accounts:
            ce = a.get("cookies_exp") or {}
            if _is_pos(ce.get("hatch_vml")):
                a["expires_at"] = int(ce["hatch_vml"])
        self.tasks: dict[str, dict] = _read(cfg.tasks_file, {})

    # ---------- 账号 ----------
    def add_account(self, cookies: dict, label: str = "",
                    cookies_exp: dict | None = None) -> dict:
        with _LOCK:
            return self._add_account(cookies, label, cookies_exp)

    def _add_account(self, cookies: dict, label: str, cookies_exp: dict | None,
                     proxy: dict | None = None, meta_email: str | None = None,
                     muse_identity: str | None = None) -> dict:
        aid = uuid.uuid4().hex[:12]
        exp = {k: int(v) for k, v in (cookies_exp or {}).items() if _is_pos(v)}
        now = int(time.time())
        acc = {"id": aid, "label": label or aid, "cookies": cookies,
               "cookies_exp": exp, "expires_at": account_expiry(exp, now),
               "expiry_anchor": None,
               "enabled": True, "created_at": now, "last_imported_at": now,
               "last_used": None, "last_keepalive": None, "use_count": 0,
               "ok": None, "note": "", "synced_at": None}
        if resource_owner.get() is not None:
            acc["owner"] = resource_owner.get()
        if proxy is not None:
            acc["proxy"] = proxy
        if meta_email:
            acc["meta_email"] = meta_email
        if muse_identity:
            acc["muse_identity"] = muse_identity
        accounts = [*self.accounts, acc]
        _write(self.cfg.accounts_file, accounts)
        self.accounts = accounts
        return acc

    def import_browser_session(self, cookies: dict, label: str, cookies_exp: dict,
                               proxy: dict | None = None, *, meta_email: str | None = None,
                               muse_identity: str | None = None) -> tuple[dict, bool]:
        session = cookies["hatch_sess"]
        with _LOCK:
            accounts = self.scoped_accounts()
            matches = [acc for acc in accounts if muse_identity and acc.get("muse_identity") == muse_identity]
            if not matches:
                matches = [acc for acc in accounts if (acc.get("cookies") or {}).get("hatch_sess") == session
                           and (not muse_identity or not acc.get("muse_identity") or acc["muse_identity"] == muse_identity)]
            for acc in matches[:1]:
                previous_cookies = acc.get("cookies") or {}
                rotated = previous_cookies.get("hatch_sess") != session
                previous_cookies = {} if rotated else previous_cookies
                exp = {} if rotated else (acc.get("cookies_exp") or {}).copy()
                for name, value in cookies.items():
                    if _is_pos(cookies_exp.get(name)):
                        exp[name] = int(cookies_exp[name])
                    elif previous_cookies.get(name) != value:
                        exp.pop(name, None)
                anchor = int(time.time()) if rotated else acc.get("expiry_anchor") or acc.get("created_at")
                updated = {**acc, "cookies": {**previous_cookies, **cookies},
                           "cookies_exp": exp, "expires_at": account_expiry(exp, anchor),
                           "last_imported_at": int(time.time())}
                if rotated:
                    updated.update(expiry_anchor=anchor, synced_at=None, last_keepalive=None, ok=None)
                if meta_email:
                    updated["meta_email"] = meta_email
                if muse_identity:
                    updated["muse_identity"] = muse_identity
                _write(self.cfg.accounts_file, [updated if a is acc else a for a in self.accounts])
                acc.update(updated)
                return acc, True

            return self._add_account(cookies, label, cookies_exp, proxy, meta_email, muse_identity), False

    def remember_muse_identity(self, aid: str, session: str, identity: str):
        with _LOCK:
            account = self.get_account(aid)
            if account and not account.get("muse_identity") and account.get("cookies", {}).get("hatch_sess") == session:
                updated = {**account, "muse_identity": identity}
                _write(self.cfg.accounts_file, [updated if item is account else item for item in self.accounts])
                account.update(updated)

    @staticmethod
    def public_account(account: dict) -> dict:
        item = {k: v for k, v in account.items() if k not in ("cookies", "proxy", "owner", "muse_identity")}
        item.setdefault("last_imported_at", account.get("created_at"))
        item["proxy"] = public_proxy(account.get("proxy"))
        item["cookie_count"] = len(account.get("cookies", {}))
        return item

    def scoped_accounts(self) -> list[dict]:
        return [a for a in self.accounts if in_scope(a)]

    def list_accounts(self) -> list[dict]:
        out = []
        for a in self.scoped_accounts():
            item = self.public_account(a)
            ce = a.get("cookies_exp") or {}
            if _is_pos(ce.get("hatch_vml")):
                item["expires_at"] = int(ce["hatch_vml"])
            item["cookie_count"] = len(a.get("cookies", {}))
            item["essential_ok"] = all(
                a.get("cookies", {}).get(n) for n in ESSENTIAL_COOKIES)
            # 有效期是 hatch_vml 的实测 expires，还是按「2 天寿命」推算的
            item["expires_estimated"] = not _is_pos(ce.get("hatch_vml"))
            out.append(item)
        return out

    def delete_account(self, aid: str) -> bool:
        with _LOCK:
            n = len(self.accounts)
            self.accounts = [a for a in self.accounts if a["id"] != aid or not in_scope(a)]
            _write(self.cfg.accounts_file, self.accounts)
            return len(self.accounts) != n

    def pick_account(self, preferred_id: str | None = None, rotate: bool = True,
                     force_rotate: bool = False, exclude_id: str | None = None,
                     exclude_ids: set[str] | list[str] | None = None,
                     record_use: bool = True) -> dict | None:
        """选择可用账号：优先复用当前已预热的健康账号（减少切号重连耗时），每满 15 次或遇错自动轮转。
        exclude_ids: 需要排除的账号 ID 集合（例如正在被其他并发线程占用的账号）。"""
        with _LOCK:
            live = [a for a in self.scoped_accounts() if a.get("enabled", True) and a.get("cookies")]
            if not live:
                return None
            blocked = set(exclude_ids or [])
            if exclude_id:
                blocked.add(exclude_id)
            if blocked:
                available = [a for a in live if a["id"] not in blocked]
                if available:
                    live = available
                elif exclude_ids is not None:
                    # 并发模式下要求避开所有繁忙账号，但当前无剩余空闲账号
                    return None
                elif len(live) > 1:
                    live = [a for a in live if a["id"] != exclude_id] or live
            if preferred_id and not rotate and not force_rotate:
                for a in live:
                    if a["id"] == preferred_id and a.get("ok") is not False:
                        self._sticky_id = preferred_id
                        self._sticky_count = 1
                        if record_use:
                            a["last_used"] = time.time()
                            a["use_count"] = a.get("use_count", 0) + 1
                            _write(self.cfg.accounts_file, self.accounts)
                        return a
            healthy = [a for a in live if a.get("ok") is not False]
            candidates = healthy if healthy else live
            candidates.sort(key=lambda a: (a.get("last_used") or 0.0, a.get("use_count") or 0))
            acc = candidates[0]
            self._sticky_id = acc["id"]
            self._sticky_count = 1
            if record_use:
                acc["last_used"] = time.time()
                acc["use_count"] = acc.get("use_count", 0) + 1
                _write(self.cfg.accounts_file, self.accounts)
            return acc

    def touch_keepalive(self, aid: str, ok: bool | None = True, note: str = ""):
        """ok=None 仅记录未确认的检测；保留上次账号状态、成功保活时间和有效期。"""
        with _LOCK:
            now_ts = int(time.time())
            for a in self.accounts:
                if a["id"] == aid and in_scope(a):
                    if ok is not None:
                        a["ok"] = ok
                    if ok is True:
                        a["last_keepalive"] = now_ts
                        # ponytail: 只信实际 Cookie 到期时间或原导入锚点，不凭检测成功虚推 48h。
                        a["expires_at"] = account_expiry(
                            a.get("cookies_exp"), a.get("expiry_anchor") or a.get("created_at"))
                    if note:
                        a["note"] = note[:300]
                    a["checked_at"] = now_ts
            _write(self.cfg.accounts_file, self.accounts)

    def mark(self, aid: str, ok: bool, note: str = ""):
        with _LOCK:
            for a in self.accounts:
                if a["id"] == aid and in_scope(a):
                    a["ok"] = ok
                    a["note"] = note[:300]
                    a["checked_at"] = int(time.time())
            _write(self.cfg.accounts_file, self.accounts)

    def get_account(self, aid: str) -> dict | None:
        for a in self.accounts:
            if a["id"] == aid and in_scope(a):
                return a
        return None

    def update_account(self, aid: str, **kw) -> dict | None:
        """更新标签 / 启用状态 / cookies / 有效期等；值为 None 的字段跳过。

        传了 cookies_exp 会自动重算 expires_at，不用调用方自己算。
        估算锚点 expiry_anchor 的维护规则（避免有效期被反复虚推）：
          - 读到了 hatch_vml 的真实 expires  -> 清空锚点，直接用真值；
          - 读不到且锚点为空                -> 把锚点钉在当下（只钉一次）；
          - 补入全新会话 cookie（重登）      -> 调用方显式传 expiry_anchor=now 重置。
        """
        with _LOCK:
            for a in self.accounts:
                if a["id"] == aid and in_scope(a):
                    for k, v in kw.items():
                        if v is not None or k == "ok":
                            a[k] = v
                    if "cookies_exp" in kw and kw["cookies_exp"] is not None:
                        ce = a["cookies_exp"]
                        if _is_pos(ce.get("hatch_vml")):
                            a["expiry_anchor"] = None
                        elif not a.get("expiry_anchor"):
                            a["expiry_anchor"] = int(time.time())
                        a["expires_at"] = account_expiry(
                            ce, a.get("expiry_anchor") or a.get("created_at"))
                    _write(self.cfg.accounts_file, self.accounts)
                    return a
        return None

    def stats(self) -> dict:
        now = int(time.time())
        accounts = self.scoped_accounts()
        total = len(accounts)
        enabled = sum(1 for a in accounts if a.get("enabled", True))
        bad = sum(1 for a in accounts
                  if a.get("enabled", True) and a.get("ok") is False)
        healthy = sum(1 for a in accounts
                      if a.get("enabled", True) and a.get("ok") is True)
        expiring = sum(1 for a in accounts
                       if a.get("enabled", True)
                       and a.get("expires_at")
                       and a["expires_at"] - now < 3 * 86400)
        expired = sum(1 for a in accounts
                      if a.get("enabled", True)
                      and a.get("expires_at") and a["expires_at"] <= now)
        return {"total": total, "enabled": enabled, "disabled": total - enabled,
                "healthy": healthy, "error": bad,
                "expiring": expiring, "expired": expired}

    # ---------- 任务 ----------
    def create_task(self, kind: str, prompt: str, *, client_key_id: str | None = None,
                    metadata: dict | None = None, references: list[str] | None = None) -> dict:
        with _LOCK:
            tid = "task_" + uuid.uuid4().hex[:20]
            t = {"id": tid, "object": "task", "kind": kind, "prompt": prompt,
                 "status": "queued", "created_at": int(time.time()),
                 "updated_at": int(time.time()), "result": None, "error": None}
            if client_key_id is not None:
                t["client_key_id"] = client_key_id
            if resource_owner.get() is not None:
                t["owner"] = resource_owner.get()
            if metadata:
                t.update(metadata)
            if references:
                _write(self._task_inputs_path(tid), references, durable=True)
            try:
                _write(self.cfg.tasks_file, {**self.tasks, tid: t}, durable=True)
            except Exception:
                self.remove_task_inputs(tid)
                raise
            self.tasks[tid] = t
            return t

    def _task_inputs_path(self, tid: str) -> str:
        return os.path.join(os.path.dirname(self.cfg.tasks_file), "task-inputs", tid + ".json")

    def task_inputs(self, tid: str) -> list[str]:
        with open(self._task_inputs_path(tid), encoding="utf-8") as f:
            return json.load(f)

    def remove_task_inputs(self, tid: str):
        try:
            os.unlink(self._task_inputs_path(tid))
        except FileNotFoundError:
            pass

    def update_task(self, tid: str, **kw):
        with _LOCK:
            t = self.tasks.get(tid)
            if not t or not in_scope(t):
                return None
            updated = {**t, **kw, "updated_at": int(time.time())}
            _write(self.cfg.tasks_file, {**self.tasks, tid: updated},
                   durable="submission_state" in kw or kw.get("status") in ("failed", "completed"))
            t.update(updated)
            return t

    def get_task(self, tid: str) -> dict | None:
        task = self.tasks.get(tid)
        return task if task and in_scope(task) else None

    def list_tasks(self, limit: int = 50) -> list[dict]:
        items = sorted((t for t in self.tasks.values() if in_scope(t)),
                       key=lambda t: t.get("created_at") or 0, reverse=True)
        return items[:limit]

    def delete_task(self, tid: str) -> bool:
        with _LOCK:
            if self.get_task(tid):
                del self.tasks[tid]
                _write(self.cfg.tasks_file, self.tasks)
                self.remove_task_inputs(tid)
                return True
            return False

    def clear_tasks(self, keep: int = 0) -> int:
        with _LOCK:
            items = self.list_tasks(len(self.tasks))
            keep_ids = {t["id"] for t in items[:keep]}
            removed = len(items) - len(keep_ids)
            self.tasks = {k: v for k, v in self.tasks.items() if k in keep_ids or not in_scope(v)}
            _write(self.cfg.tasks_file, self.tasks)
            for task in items[keep:]:
                self.remove_task_inputs(task["id"])
            return max(0, removed)
