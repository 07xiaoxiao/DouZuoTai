"""Generate and collect media in a single Muse side conversation."""
from __future__ import annotations

import base64
import hashlib
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from urllib.parse import quote, unquote, urlencode, urlsplit
import uuid

from direct_chat import CAPABILITIES, DirectUnavailable, open_channel
from engine import MuseGenerationError, _open_public_ref_image, _sniff_mime


class DirectMediaFailed(MuseGenerationError):
    """A submitted media turn must not be automatically resubmitted."""


_EXTENSIONS = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif",
    "image/avif": ".avif", "image/heif": ".heif", "image/heic": ".heic",
    "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "video/3gpp": ".3gp",
}
_OUTPUT_SUFFIXES = {
    "image": {ext for mime, ext in _EXTENSIONS.items() if mime.startswith("image/")},
    "video": {ext for mime, ext in _EXTENSIONS.items() if mime.startswith("video/")},
}
_MAX_DOWNLOAD = 256 * 1024 * 1024
_MAX_INLINE_BYTES = 10 * 1024 * 1024


def _inputs(prompt, references):
    items, hashes = [], set()
    total = 0
    for index, ref in enumerate(references, 1):
        header, sep, encoded = ref.partition(",")
        mime = header.removeprefix("data:").removesuffix(";base64")
        if not sep or header != f"data:{mime};base64" or mime not in (
                "image/png", "image/jpeg", "image/webp", "image/gif"):
            raise DirectUnavailable("reference_type")
        if len(encoded) > 4 * ((_MAX_INLINE_BYTES + 2) // 3):
            raise DirectUnavailable("reference_size")
        try:
            data = base64.b64decode(encoded, validate=True)
        except ValueError:
            raise DirectUnavailable("reference_encoding") from None
        total += len(data)
        if not data or total > _MAX_INLINE_BYTES:
            raise DirectUnavailable("reference_size")
        hashes.add(hashlib.sha256(data).digest())
        items.append({"type": "image", "mime_type": mime, "data_base64": encoded,
                      "filename": f"reference_{index}{_EXTENSIONS[mime]}"})
    return [*items, {"type": "text", "text": prompt}], hashes


def _gateway_path(value):
    if not isinstance(value, str) or not value or len(value) > 1024:
        return None
    if value.startswith("sandbox:"):
        value = value[len("sandbox:"):]
    if value.startswith(("/media/raw/", "/fs/raw/")):
        value = value.split("/", 3)[3]
    value = unquote(value).lstrip("/")
    if not value or any(seg in ("", ".", "..") for seg in value.split("/")):
        return None
    if any(c in value for c in ("\\", ":", "?", "#", "%")) or any(ord(c) < 32 for c in value):
        return None
    return value


def _assets(events, kind):
    def walk(item, hint=None, depth=0):
        if depth > 12:
            return
        if isinstance(item, list):
            for value in item:
                yield from walk(value, hint, depth + 1)
        elif isinstance(item, dict):
            category = item.get("kind") or item.get("type") or hint
            mime = item.get("mime_type") or item.get("mime") or item.get("mimeType") or ""
            path = _gateway_path(item.get(f"{kind}_path") or item.get("path"))
            variants = item.get("variants")
            url = (variants.get("original") if isinstance(variants, dict) else None) or item.get("url")
            if not isinstance(url, str) or not url.startswith("https://") or len(url) > 4096:
                url = None
            suffix = Path(path or (urlsplit(url).path if url else "")).suffix.lower()
            matching_type = isinstance(mime, str) and mime.startswith(kind + "/")
            if (path or url) and (category == kind or matching_type or suffix in _OUTPUT_SUFFIXES[kind]):
                width, height = item.get("width"), item.get("height")
                yield path, url, width, height
            for key, value in item.items():
                if key not in ("variants", "path", "image_path", "video_path", "url"):
                    yield from walk(value, (key[:-1] if key in ("images", "videos") else category), depth + 1)
        elif isinstance(item, str):
            for match in re.finditer(r"sandbox:/[^\s<>()\[\]`\"]+", item):
                path = _gateway_path(match.group())
                if path and Path(path).suffix.lower() in _OUTPUT_SUFFIXES[kind]:
                    yield path, None, None, None

    for event in events:
        if not isinstance(event, dict):
            continue
        name = event.get("event_name") or event.get("event") or ""
        if not isinstance(name, str) or "user" in name.lower() or event.get("role") == "user":
            continue
        payload = event.get("payload")
        if name in ("message.assistant", "delta.presentation") or event.get("role") == "assistant" or (
                isinstance(payload, dict) and (payload.get("images") or payload.get("videos"))):
            yield from walk(payload)
            yield from walk(event.get("display_text") or event.get("content"))
        yield from walk(event.get("resources"))


def _gateway_bytes(channel, stream_id, route, deadline, stop_event):
    channel.send(stream_id, "GET", route)
    successful = False
    for status, chunk, done in channel.read(stream_id, deadline, stop_event):
        if status is not None:
            successful = status == 200
            if not successful:
                return
        if successful and chunk:
            yield chunk
        if done:
            return
    raise TimeoutError("media_download_timeout")


def _cdn_bytes(url, deadline, stop_event):
    host = urlsplit(url).hostname or ""
    if not any(host == domain or host.endswith("." + domain)
               for domain in ("fbcdn.net", "fbsbx.com", "cdninstagram.com", "muse.ai", "metaaivm.com")):
        return
    with _open_public_ref_image(url) as response:
        while not stop_event.is_set() and time.monotonic() < deadline:
            data = response.read(64 * 1024)
            if not data:
                return
            yield data
    raise TimeoutError("media_download_timeout")


def _save(chunks, media_dir, kind, hashes, width, height):
    os.makedirs(media_dir, exist_ok=True)
    digest = hashlib.sha256()
    total = 0
    staged = None
    try:
        with tempfile.NamedTemporaryFile(dir=media_dir, prefix=".muse-", suffix=".part", delete=False) as f:
            staged = f.name
            head = bytearray()
            for chunk in chunks:
                total += len(chunk)
                if total > _MAX_DOWNLOAD:
                    raise DirectMediaFailed("已生成，但文件超出下载大小限制")
                if len(head) < 64:
                    head.extend(chunk[:64 - len(head)])
                digest.update(chunk)
                f.write(chunk)
        mime = _sniff_mime(head)
        ext = _EXTENSIONS.get(mime)
        if not ext or not mime.startswith(kind + "/") or digest.digest() in hashes:
            return None
        if mime == "image/png" and len(head) >= 24:
            width = int.from_bytes(head[16:20], "big")
            height = int.from_bytes(head[20:24], "big")
        name = uuid.uuid4().hex + ext
        destination = os.path.join(media_dir, name)
        os.replace(staged, destination)
        staged = None
        return {"path": destination, "filename": name, "size": total, "ext": ext, "mime": mime,
                "kind": kind, "via": "direct", "w": width, "h": height}
    finally:
        if staged:
            os.unlink(staged)


def _read_result(channel, sid, kind, deadline, stop_event, media_dir, hashes, progress):
    stream_id = 3
    history_url = "/chat/history?" + urlencode({"limit": 35, "session_id": sid})
    rejected = set()
    while not stop_event.is_set() and time.monotonic() < deadline:
        channel.send(stream_id, "GET", history_url)
        status, history = channel.response(stream_id, min(deadline, time.monotonic() + 10), stop_event)
        stream_id += 1
        if status in (401, 403):
            raise DirectMediaFailed("Muse 已接收任务，读取生成结果被拒绝")
        result = history.get("result", history) if isinstance(history, dict) else {}
        if status == 200 and isinstance(result, dict):
            events = [event for key in ("chat_events", "messages") for event in (result.get(key) or [])]
            for path, url, width, height in _assets(events, kind):
                key = (path, url)
                if key in rejected:
                    continue
                progress(85)
                if path:
                    for prefix in ("/media/raw/", "/fs/raw/"):
                        route = prefix + quote(path, safe="/")
                        chunks = _gateway_bytes(channel, stream_id, route, deadline, stop_event)
                        stream_id += 1
                        saved = _save(chunks, media_dir, kind, hashes, width, height)
                        if saved:
                            return saved
                if url:
                    try:
                        saved = _save(_cdn_bytes(url, deadline, stop_event), media_dir, kind, hashes, width, height)
                    except OSError:
                        saved = None
                    if saved:
                        return saved
                rejected.add(key)
        stop_event.wait(min(2, max(0, deadline - time.monotonic())))
    raise DirectMediaFailed("Muse 已接收任务，未能在时限内取回成品")


def generate(cookies, prompt, kind, references, deadline, media_dir, on_progress=None, stop_event=None,
             on_submit=None):
    """Submit once and poll only the new conversation that owns the media turn."""
    items, hashes = _inputs(prompt, references)
    stop_event = stop_event if stop_event is not None else threading.Event()
    highest = 0

    def progress(value):
        nonlocal highest
        if on_progress and value > highest:
            highest = value
            on_progress(value)

    sid = str(uuid.uuid4())
    with open_channel(cookies, deadline, stop_event) as channel:
        if stop_event.is_set() or time.monotonic() >= deadline:
            raise DirectUnavailable("generation_cancelled")
        if on_submit:
            on_submit("submitting")
        try:
            channel.send(2, "POST", "/chat/stream", {
                "items": items, "message": prompt, "node_id": str(uuid.uuid4()), "session_id": sid,
                "capabilities": CAPABILITIES, "timezone": "UTC",
                "metadata": {"thread_is_dictation_used": False},
            })
            status, ack = channel.response(2, min(deadline, time.monotonic() + 20), stop_event)
            root = ack.get("result", ack) if isinstance(ack, dict) else {}
            if not status or not 200 <= status < 300 or not isinstance(root, dict) or root.get("session_id") != sid:
                raise DirectMediaFailed(f"Muse 直连提交未确认（HTTP {status or 0}）")
            if on_submit:
                on_submit("submitted")
            progress(35)
            return _read_result(channel, sid, kind, deadline, stop_event, media_dir, hashes, progress)
        except DirectMediaFailed:
            raise
        except Exception as exc:
            raise DirectMediaFailed(f"Muse 直连任务提交或取回中断（{type(exc).__name__}）") from None
