"""Run an isolated, user-driven Muse sign-in for the local FrameDock admin."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import gettempdir
from threading import Event, Thread
import time
from urllib.parse import urlsplit
from uuid import uuid4

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
from get_muse_cookie import WS, find_chrome

MUSE = "https://muse.ai"
LOCAL_ACCOUNTS = "http://127.0.0.1:18610/admin/accounts"


class LoginError(Exception):
    pass


def emit(state, message):
    print(json.dumps({"state": state, "message": message}, ensure_ascii=True), flush=True)


def check_proxy(http, proxy):
    try:
        url = urlsplit(proxy)
        if (url.scheme != "http" or url.hostname not in {"127.0.0.1", "localhost", "::1"}
                or not url.port or url.username or url.password or url.path not in {"", "/"}
                or url.query or url.fragment):
            raise ValueError
        result = http.get("https://ipinfo.io/country", proxies={"https": proxy},
                          timeout=(4, 5), allow_redirects=False)
        if result.status_code == 200 and result.text.strip() == "JP":
            return
    except (ValueError, requests.RequestException):
        pass
    raise LoginError("无法确认日本代理出口，请检查本机代理后重试。")


@contextmanager
def temporary_profile():
    root = Path(gettempdir()).resolve()
    profile = root / f"framedock-muse-{uuid4().hex}"
    # Let Chromium inherit the current user's ordinary Windows temp-directory ACL.
    profile.mkdir()
    try:
        yield profile
    finally:
        if profile.resolve() == profile and not profile.is_symlink():
            for _ in range(6):
                shutil.rmtree(profile, ignore_errors=True)
                if not profile.exists():
                    break
                time.sleep(0.25)


def debugger_address(profile, process):
    deadline = time.monotonic() + 20
    # Chrome's Windows launcher can exit 0 before its browser process starts.
    while process.poll() in {None, 0} and time.monotonic() < deadline:
        try:
            port, route, *_ = (profile / "DevToolsActivePort").read_text().splitlines()
            if 0 < int(port) <= 65535 and route.startswith("/devtools/browser/"):
                return int(port), route
        except (OSError, ValueError):
            pass
        time.sleep(0.25)
    if process.poll() not in {None, 0}:
        raise LoginError(f"独立浏览器在启动时退出（代码 {process.returncode}）。")
    raise LoginError("独立浏览器启动超时，请重试。")


def muse_session_cookies(http, port):
    base = f"127.0.0.1:{port}"
    pages = http.get(f"http://{base}/json/list", timeout=2).json()
    for page in pages:
        address = urlsplit(page.get("url", ""))
        route = urlsplit(page.get("webSocketDebuggerUrl", "")).path
        if (page.get("type") != "page" or address.scheme != "https"
                or address.hostname not in {"muse.ai", "www.muse.ai"}
                or not route.startswith("/devtools/page/")):
            continue
        ws = WS(f"ws://{base}{route}", timeout=2)
        try:
            urls = [f"{MUSE}/", f"{MUSE}/api/session"]
            cookies = ws.call("Network.getCookies", {"urls": urls}, timeout=3).get("cookies", [])
        finally:
            ws.close()
        cookies = [cookie for cookie in cookies
                   if cookie.get("value") and cookie.get("domain", "").lstrip(".") in {"muse.ai", "www.muse.ai"}]
        if any(cookie["name"] == "hatch_sess" for cookie in cookies):
            return cookies
    return []


def close_browser(process, debugger):
    if debugger:
        port, route = debugger
        try:
            ws = WS(f"ws://127.0.0.1:{port}{route}", timeout=1)
            try:
                ws.call("Browser.close", timeout=1)
            finally:
                ws.close()
        except (OSError, RuntimeError):
            pass
        for _ in range(10):
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    pass
            except OSError:
                break
            time.sleep(0.2)
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=3)


def import_account(http, cookies, proxy, key, label):
    payload = {
        "label": label,
        "probe_on_import": True,
        "cookies": {item["name"]: item["value"] for item in cookies},
        "expires": {item["name"]: int(item["expires"]) for item in cookies if item.get("expires", -1) > 0},
        "proxy": {"server": proxy},
    }
    try:
        headers = {"Authorization": f"Bearer {key}"}
        if owner := os.environ.get("FRAMEDOCK_MUSE_RESOURCE_OWNER"):
            headers["X-FrameDock-Resource-Owner"] = owner
        response = http.post(LOCAL_ACCOUNTS, json=payload, headers=headers,
                             timeout=12, allow_redirects=False)
        if response.status_code == 200 and response.json().get("count") == 1:
            return
    except (requests.RequestException, ValueError):
        pass
    raise LoginError("未能确认导入结果，请先查看账号列表再重试。")


def run(canceled):
    proxy = os.environ.get("FRAMEDOCK_MUSE_PROXY", "")
    key = os.environ.pop("FRAMEDOCK_KEY", "")
    label = os.environ.get("FRAMEDOCK_MUSE_LABEL", "")
    if not key or not label:
        raise LoginError("本机 Muse2API 配置不完整。")
    chrome = find_chrome()
    if not chrome:
        raise LoginError("未找到可用的 Chrome 或 Edge。")

    with requests.Session() as http:
        http.trust_env = False
        check_proxy(http, proxy)
        if canceled.is_set():
            return False
        with temporary_profile() as profile:
            process = subprocess.Popen([
                chrome, "--new-window", "--no-first-run", "--no-default-browser-check",
                "--disable-background-networking", "--remote-debugging-address=127.0.0.1",
                "--remote-debugging-port=0", f"--user-data-dir={profile}",
                f"--proxy-server={proxy}", f"{MUSE}/",
            ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            debugger = None
            try:
                debugger = debugger_address(profile, process)
                if canceled.is_set():
                    return False
                emit("waiting", "请在打开的 Muse 窗口中完成登录。")
                deadline = time.monotonic() + 300
                last_seen = time.monotonic()
                while not canceled.is_set() and time.monotonic() < deadline:
                    try:
                        cookies = muse_session_cookies(http, debugger[0])
                        last_seen = time.monotonic()
                    except (requests.RequestException, OSError, RuntimeError, ValueError):
                        cookies = []
                        if time.monotonic() - last_seen >= 6:
                            return False
                    if cookies and not canceled.is_set():
                        emit("importing", "已读到 Muse 登录会话，正在导入。")
                        import_account(http, cookies, proxy, key, label)
                        return True
                    canceled.wait(1)
                if canceled.is_set():
                    return False
                raise LoginError("等待 Muse 登录超时，请重新打开登录窗口。")
            finally:
                close_browser(process, debugger)


def main():
    canceled = Event()

    def wait_for_cancel():
        try:
            os.read(sys.stdin.fileno(), 1)
        finally:
            canceled.set()

    Thread(target=wait_for_cancel, daemon=True).start()
    try:
        if run(canceled):
            emit("success", "Muse 账号已导入。")
        else:
            emit("canceled", "Muse 登录窗口已关闭。")
    except LoginError as exc:
        emit("canceled" if canceled.is_set() else "error", "已取消登录。" if canceled.is_set() else str(exc))
    except Exception:
        emit("error", "无法完成网页登录，请检查本机浏览器和 Muse2API 服务。")


if __name__ == "__main__":
    main()
