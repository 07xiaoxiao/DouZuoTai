"""Text-only transport for Muse's standard Hatch VM."""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import ssl
import time
import uuid
from contextlib import contextmanager
from urllib.parse import urlencode

import requests
import websocket
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat


ORIGIN = "https://muse.ai"
GATEWAY = "wss://hatch.metaaivm.com/v1/noise"
COOKIES = ("hatch_sess", "hatch_vml", "hatch_gw", "hatch_native_auth_device")
CAPABILITIES = ["delta_stream"]
MAX_FRAME = 48 * 1024
MAX_REPLY = 1024 * 1024


class DirectUnavailable(RuntimeError):
    """No chat submission was attempted, so another transport may be used."""


class DirectChatFailed(RuntimeError):
    """The submission may have reached Muse, so it must not be replayed."""


def _bootstrap(cookies, timeout):
    if not cookies.get("hatch_sess"):
        raise DirectUnavailable("missing_session")
    with requests.Session() as client:
        client.trust_env = False
        for name in COOKIES:
            value = cookies.get(name)
            if isinstance(value, str) and value and not re.search(r"[;\s]", value):
                client.cookies.set(name, value, domain="muse.ai", path="/", secure=True)
        response = client.get(ORIGIN + "/", headers={"Accept": "text/html"},
                              allow_redirects=False, timeout=timeout)
    if response.status_code != 200:
        raise DirectUnavailable(f"bootstrap_http_{response.status_code}")
    decoder = json.JSONDecoder()
    for chunk in re.findall(r'__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)', response.text):
        for line in json.loads(chunk).splitlines():
            if '"backendAuthStatus"' not in line:
                continue
            for opening in re.finditer(r"\{", line):
                try:
                    context, _ = decoder.raw_decode(line, opening.start())
                except ValueError:
                    continue
                if context.get("backendAuthStatus") != "authenticated":
                    continue
                if context.get("vmType") != "hatch_vm":
                    raise DirectUnavailable("vm_type")
                vm_id = context.get("vmId")
                token = context.get("authToken")
                notary = context.get("noiseNotaryToken")
                if not all(isinstance(x, str) and x for x in (vm_id, token, notary)):
                    continue
                inventory = context.get("cvmMigrationInventorySnapshot") or {}
                entries = inventory.get("vms") or []
                if not any(entry.get("vmId") == vm_id and entry.get("vmType") == "hatch_vm"
                           for entry in entries):
                    raise DirectUnavailable("vm_assignment")
                return GATEWAY + "?" + urlencode({"vm_id": vm_id, "auth_token": token,
                                                 "notary_token": notary, "app_id": "hatch-web",
                                                 "request_id": str(uuid.uuid4())})
    raise DirectUnavailable("gateway_context")


def _hash(value):
    return hashlib.sha256(value).digest()


def _mac(key, value):
    return hmac.digest(key, value, "sha256")


def _derive(chain, shared):
    secret = _mac(chain, shared)
    first = _mac(secret, b"\x01")
    return first, _mac(secret, first + b"\x02")


def _public(private):
    return private.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)


def _dh(private, peer):
    return private.exchange(X25519PublicKey.from_public_bytes(peer))


def _nonce(counter):
    return counter.to_bytes(12, "big")


def _handshake(sock):
    ephemeral = X25519PrivateKey.generate()
    ephemeral_public = _public(ephemeral)
    sock.send_binary(ephemeral_public)
    opcode, response = sock.recv_data()
    if opcode != websocket.ABNF.OPCODE_BINARY or len(response) < 96:
        raise DirectUnavailable("noise_response")
    seed = b"Noise_XX_25519_AESGCM_SHA256".ljust(32, b"\0")
    remote_ephemeral = response[:32]
    encrypted_static = response[32:80]
    encrypted_payload = response[80:]
    transcript = _hash(_hash(_hash(_hash(seed) + ephemeral_public)) + remote_ephemeral)
    chain, key = _derive(seed, _dh(ephemeral, remote_ephemeral))
    remote_static = AESGCM(key).decrypt(_nonce(0), encrypted_static, transcript)
    transcript = _hash(transcript + encrypted_static)
    chain, key = _derive(chain, _dh(ephemeral, remote_static))
    payload = AESGCM(key).decrypt(_nonce(0), encrypted_payload, transcript)
    if payload != b"\x12\x22\x0a\x20" + remote_static:
        raise DirectUnavailable("standard_vm_payload")
    transcript = _hash(transcript + encrypted_payload)
    client_static = X25519PrivateKey.generate()
    client_frame = AESGCM(key).encrypt(_nonce(1), _public(client_static), transcript)
    transcript = _hash(transcript + client_frame)
    chain, final_key = _derive(chain, _dh(client_static, remote_ephemeral))
    sock.send_binary(client_frame + AESGCM(final_key).encrypt(_nonce(0), b"", transcript))
    return _derive(chain, b"")


def _varint(value):
    result = bytearray()
    while value >= 128:
        result.append((value & 127) | 128)
        value >>= 7
    result.append(value)
    return bytes(result)


def _integer(field, value):
    return _varint(field << 3) + _varint(value)


def _field(field, data):
    if isinstance(data, str):
        data = data.encode()
    return _varint((field << 3) | 2) + _varint(len(data)) + data


def _fields(data):
    pos = 0

    def read_varint():
        nonlocal pos
        result = 0
        for shift in range(0, 70, 7):
            if pos >= len(data):
                break
            byte = data[pos]
            pos += 1
            result |= (byte & 127) << shift
            if byte < 128:
                return result
        raise ValueError("invalid_varint")

    result = {}
    while pos < len(data):
        tag = read_varint()
        field, wire = tag >> 3, tag & 7
        if wire == 0:
            result[field] = read_varint()
            continue
        if wire not in (1, 2, 5):
            raise ValueError("invalid_wire_type")
        size = read_varint() if wire == 2 else (8 if wire == 1 else 4)
        if size > len(data) - pos:
            raise ValueError("truncated_frame")
        result[field] = data[pos:pos + size]
        pos += size
    return result


class _Channel:
    def __init__(self, sock):
        self.sock = sock
        send_key, receive_key = _handshake(sock)
        self.encrypt = AESGCM(send_key)
        self.decrypt = AESGCM(receive_key)
        self.sent = self.received = 0
        self.fragments = {}
        self.fragment_bytes = 0

    def _write(self, frame_id, envelope):
        frame = _integer(1, frame_id) + _integer(2, 0) + _integer(3, 1) + _field(4, envelope)
        self.sock.send_binary(self.encrypt.encrypt(_nonce(self.sent), frame, b""))
        self.sent += 1

    def send(self, stream_id, method, path, payload=None):
        headers = {"x-request-id": str(uuid.uuid4()), "x-app-id": "hatch-web",
                   "Accept": "application/json, application/x-ndjson",
                   "Accept-Encoding": "identity"}
        if payload is not None:
            headers["Content-Type"] = "application/json"
        request = _field(1, method) + _field(2, path)
        for key, value in headers.items():
            request += _field(3, _field(1, key) + _field(2, value))
        body = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else b""
        split = len(body) > MAX_FRAME
        if body and not split:
            request += _field(4, body)
        request += _integer(5, int(not split))
        envelope = _field(2, _integer(1, stream_id) + _field(2, request))
        self._write(self.sent + 1, envelope)
        if split:
            for offset in range(0, len(body), MAX_FRAME):
                end = offset + MAX_FRAME
                chunk = _field(1, body[offset:end]) + _integer(2, int(end >= len(body)))
                self._write(self.sent + 1, _field(2, _integer(1, stream_id) + _field(4, chunk)))

    def _envelope(self, frame):
        data = frame.get(4, b"")
        count = frame.get(3, 1)
        if count == 1:
            return data
        key, index = frame.get(1), frame.get(2, 0)
        if not 1 < count <= 256 or not 0 <= index < count:
            raise ValueError("invalid_gateway_fragment")
        expected, parts = self.fragments.setdefault(key, (count, {}))
        if expected != count or index in parts or self.fragment_bytes + len(data) > 16 * MAX_REPLY:
            raise ValueError("invalid_gateway_fragment")
        parts[index] = data
        self.fragment_bytes += len(data)
        if len(parts) != count:
            return b""
        result = b"".join(parts[i] for i in range(count))
        self.fragment_bytes -= len(result)
        del self.fragments[key]
        return result

    def read(self, stream_id, deadline, stop_event):
        while not stop_event.is_set() and time.monotonic() < deadline:
            self.sock.settimeout(max(0.05, min(1, deadline - time.monotonic())))
            try:
                opcode, data = self.sock.recv_data()
            except websocket.WebSocketTimeoutException:
                continue
            if opcode != websocket.ABNF.OPCODE_BINARY:
                raise ConnectionError("gateway_closed")
            frame = _fields(self.decrypt.decrypt(_nonce(self.received), data, b""))
            self.received += 1
            envelope = _fields(self._envelope(frame))
            response = _fields(envelope.get(1, b""))
            if response.get(1) != stream_id:
                continue
            head = _fields(response.get(3, b""))
            data = _fields(response.get(4, b""))
            done = bool(data.get(2) or head.get(4))
            yield head.get(1), head.get(3, b"") + data.get(1, b""), done
            if done:
                return

    def response(self, stream_id, deadline, stop_event):
        status = None
        body = bytearray()
        for code, chunk, done in self.read(stream_id, deadline, stop_event):
            status = code or status
            if status and status >= 400:
                return status, {}
            body.extend(chunk)
            if len(body) > MAX_REPLY:
                raise ValueError("rpc_response_too_large")
            if done:
                return status, json.loads(body) if body else {}
        raise TimeoutError("rpc_timeout")


def _events(channel, deadline, stop_event):
    pending = bytearray()
    for status, chunk, done in channel.read(3, deadline, stop_event):
        if status and not 200 <= status < 300:
            raise DirectChatFailed(f"subscription_http_{status}")
        pending.extend(chunk)
        if len(pending) > MAX_REPLY:
            raise DirectChatFailed("subscription_line_too_large")
        while b"\n" in pending or (done and pending):
            line, _, rest = pending.partition(b"\n")
            pending = bytearray(rest)
            if line.strip():
                event = json.loads(line)
                if isinstance(event, dict):
                    yield event


@contextmanager
def open_channel(cookies, deadline, stop_event):
    preflight = min(deadline, time.monotonic() + 6)
    sock = None
    try:
        url = _bootstrap(cookies, max(0.1, min(3, preflight - time.monotonic())))
        remaining = preflight - time.monotonic()
        if remaining <= 0 or stop_event.is_set():
            raise DirectUnavailable("bootstrap_timeout")
        sock = websocket.create_connection(url, origin=ORIGIN, timeout=remaining, redirect_limit=0,
                                          http_no_proxy=["hatch.metaaivm.com"],
                                          sslopt={"cert_reqs": ssl.CERT_REQUIRED, "check_hostname": True})
        if sock.getstatus() != 101:
            raise DirectUnavailable("upgrade_failed")
        sock.settimeout(max(0.1, preflight - time.monotonic()))
        channel = _Channel(sock)
        channel.send(1, "POST", "/api/ping", {"presence": "active"})
        status, _ = channel.response(1, preflight, stop_event)
        if not status or not 200 <= status < 300:
            raise DirectUnavailable("rpc_ping_failed")
    except DirectUnavailable:
        if sock is not None:
            sock.shutdown()
        raise
    except Exception as exc:
        if sock is not None:
            sock.shutdown()
        if isinstance(exc, websocket.WebSocketBadStatusException):
            raise DirectUnavailable(f"gateway_http_{exc.status_code}") from None
        raise DirectUnavailable(type(exc).__name__) from None
    try:
        yield channel
    finally:
        sock.shutdown()


def stream(cookies, prompt, timeout, stop_event, timings):
    """Yield assistant deltas for one fresh side chat for each API request."""
    if len(prompt.encode()) > MAX_FRAME // 2:
        raise DirectUnavailable("prompt_size")
    began = time.monotonic()
    deadline = began + timeout
    with open_channel(cookies, deadline, stop_event) as channel:
        if stop_event.is_set():
            return
        timings["direct_ready_ms"] = round((time.monotonic() - began) * 1000)
        yield from _chat_reply(channel, prompt, deadline, stop_event)


def _chat_reply(channel, prompt, deadline, stop_event):
    try:
        sid = str(uuid.uuid4())
        channel.send(2, "POST", "/chat/stream", {
            "node_id": str(uuid.uuid4()), "session_id": sid, "message": prompt,
            "capabilities": CAPABILITIES, "metadata": {"thread_is_dictation_used": False},
            "timezone": time.tzname[0] or "UTC",
        })
        status, ack = channel.response(2, min(deadline, time.monotonic() + 15), stop_event)
        if not status or not 200 <= status < 300 or not isinstance(ack, dict):
            raise DirectChatFailed(f"chat_ack_{status}")
        ack_root = ack.get("result") if isinstance(ack.get("result"), dict) else ack
        if ack_root.get("session_id") != sid:
            raise DirectChatFailed("chat_session_mismatch")
        channel.send(3, "POST", "/chat/subscribe", {"after_stream_seq": 0,
                     "after_chat_event_seq": 0, "capabilities": CAPABILITIES, "session_id": sid})
        seen = set()
        has_text = finished = idle = False
        for event in _events(channel, deadline, stop_event):
            name = event.get("event") or event.get("event_name") or event.get("type") or ""
            payload = event.get("payload") if isinstance(event.get("payload"), dict) else event
            if name == "task.status":
                state = payload.get("status")
                if state in ("failed", "error", "cancelled", "canceled"):
                    raise DirectChatFailed("upstream_task_failed")
                finished = bool(state and state not in ("running", "queued", "pending"))
            elif name == "agent.status":
                activity = payload.get("activity_code")
                if activity:
                    idle = activity != "working"
            if isinstance(name, str) and "user" not in name.lower() and (
                    "delta" in name.lower() or isinstance(payload.get("delta"), str)):
                seq = event.get("seq") or event.get("stream_seq") or payload.get("stream_seq")
                delta = next((payload[k] for k in ("delta", "text", "content", "display_text")
                              if isinstance(payload.get(k), str) and payload[k]), None)
                if delta and (not isinstance(seq, int) or seq not in seen):
                    if isinstance(seq, int):
                        seen.add(seq)
                    has_text = True
                    yield delta
            if has_text and finished and idle:
                return
        if not stop_event.is_set():
            raise DirectChatFailed("incomplete_reply")
    except DirectChatFailed:
        raise
    except Exception as exc:
        if stop_event.is_set():
            return
        raise DirectChatFailed(type(exc).__name__) from None
