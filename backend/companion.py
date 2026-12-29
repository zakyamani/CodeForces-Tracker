from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import sqlite3
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlparse

MAX_COMPANION_BODY_BYTES = 1_048_576  # 1 MB
DEFAULT_COMPANION_PORT = 27121

CF_CONTEST_RE = re.compile(
    r"^/contest/(?P<contest_id>\d+)/problem/(?P<problem_index>[A-Za-z][A-Za-z0-9]*)/?$"
)
CF_PROBLEMSET_RE = re.compile(
    r"^/problemset/problem/(?P<contest_id>\d+)/(?P<problem_index>[A-Za-z][A-Za-z0-9]*)/?$"
)
CF_GYM_RE = re.compile(
    r"^/gym/(?P<contest_id>\d+)/problem/(?P<problem_index>[A-Za-z][A-Za-z0-9]*)/?$"
)
ATCODER_RE = re.compile(
    r"^/contests/(?P<contest>[^/]+)/tasks/(?P<task>[^/]+)/?$"
)
CSES_RE = re.compile(r"^/problemset/task/(?P<task_id>\d+)/?$")
TLX_RE = re.compile(r"^/problems/(?P<archive>[^/]+)/(?P<problem>[^/]+)/?$")


@dataclass(frozen=True)
class ParsedPlatformProblem:
    platform: str
    external_id: str
    contest_id: int | None
    problem_index: str | None
    canonical_url: str


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_multi_platform_url(raw_url: str) -> ParsedPlatformProblem:
    cleaned = raw_url.strip()
    if not cleaned:
        raise ValueError("Problem URL is required.")

    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("URL must start with http:// or https://.")

    host = (parsed.hostname or "").lower()
    path = parsed.path

    if host in {"codeforces.com", "www.codeforces.com"}:
        m = CF_CONTEST_RE.match(path) or CF_PROBLEMSET_RE.match(path)
        if m:
            cid = int(m.group("contest_id"))
            idx = m.group("problem_index").upper()
            return ParsedPlatformProblem(
                platform="codeforces",
                external_id=f"cf:{cid}:{idx}",
                contest_id=cid,
                problem_index=idx,
                canonical_url=f"https://codeforces.com/contest/{cid}/problem/{idx}",
            )
        m_gym = CF_GYM_RE.match(path)
        if m_gym:
            cid = int(m_gym.group("contest_id"))
            idx = m_gym.group("problem_index").upper()
            return ParsedPlatformProblem(
                platform="codeforces_gym",
                external_id=f"cfgym:{cid}:{idx}",
                contest_id=cid,
                problem_index=idx,
                canonical_url=f"https://codeforces.com/gym/{cid}/problem/{idx}",
            )

    if host in {"atcoder.jp", "www.atcoder.jp"}:
        m_ac = ATCODER_RE.match(path)
        if m_ac:
            contest = m_ac.group("contest").lower()
            task = m_ac.group("task").lower()
            return ParsedPlatformProblem(
                platform="atcoder",
                external_id=f"ac:{contest}:{task}",
                contest_id=None,
                problem_index=task.upper(),
                canonical_url=f"https://atcoder.jp/contests/{contest}/tasks/{task}",
            )

    if host in {"cses.fi", "www.cses.fi"}:
        m_cses = CSES_RE.match(path)
        if m_cses:
            task_id = m_cses.group("task_id")
            return ParsedPlatformProblem(
                platform="cses",
                external_id=f"cses:{task_id}",
                contest_id=None,
                problem_index=task_id,
                canonical_url=f"https://cses.fi/problemset/task/{task_id}",
            )

    if host in {"tlx.toki.id", "www.tlx.toki.id"}:
        m_tlx = TLX_RE.match(path)
        if m_tlx:
            archive = m_tlx.group("archive").lower()
            problem = m_tlx.group("problem").lower()
            return ParsedPlatformProblem(
                platform="tlx",
                external_id=f"tlx:{archive}:{problem}",
                contest_id=None,
                problem_index=problem.upper(),
                canonical_url=f"https://tlx.toki.id/problems/{archive}/{problem}",
            )

    digest = hashlib.sha1(cleaned.encode("utf-8")).hexdigest()[:16]
    return ParsedPlatformProblem(
        platform="other",
        external_id=f"other:{digest}",
        contest_id=None,
        problem_index=None,
        canonical_url=cleaned,
    )


def validate_companion_origin(origin: str | None) -> bool:
    if origin is None or origin.strip() == "":
        return True
    lowered = origin.strip().lower()
    if lowered.startswith("chrome-extension://") or lowered.startswith("moz-extension://"):
        return True
    if lowered.startswith("http://") or lowered.startswith("https://"):
        return False
    return False


def upsert_companion_problem(
    conn: sqlite3.Connection, payload: dict[str, Any]
) -> dict[str, Any]:
    raw_url = str(payload.get("url") or "").strip()
    if not raw_url:
        raise ValueError("Payload is missing problem url.")

    parsed = parse_multi_platform_url(raw_url)
    name = str(payload.get("name") or "").strip() or parsed.external_id
    group_name_raw = payload.get("group")
    group_name = str(group_name_raw).strip() if group_name_raw else None

    raw_tl = payload.get("timeLimit")
    time_limit_ms = int(raw_tl) if isinstance(raw_tl, (int, float)) and raw_tl > 0 else None

    raw_ml = payload.get("memoryLimit")
    memory_limit_mb = int(raw_ml) if isinstance(raw_ml, (int, float)) and raw_ml > 0 else None

    batch = payload.get("batch") if isinstance(payload.get("batch"), dict) else {}
    batch_id = str(batch.get("id") or "single")
    batch_size = int(batch.get("size") or 1) if isinstance(batch.get("size"), int) else 1

    now_iso = _utc_now_iso()

    existing_problem = conn.execute(
        """
        SELECT id, name, group_name, time_limit_ms, memory_limit_mb
        FROM problems
        WHERE platform = ? AND external_id = ?
        """,
        (parsed.platform, parsed.external_id),
    ).fetchone()

    created_item = False
    if existing_problem is None:
        cursor = conn.execute(
            """
            INSERT INTO problems (
                platform, external_id, contest_id, problem_index,
                name, rating, group_name, time_limit_ms, memory_limit_mb, url
            )
            VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
            """,
            (
                parsed.platform,
                parsed.external_id,
                parsed.contest_id,
                parsed.problem_index,
                name,
                group_name,
                time_limit_ms,
                memory_limit_mb,
                parsed.canonical_url,
            ),
        )
        problem_id = int(cursor.lastrowid)
    else:
        problem_id = int(existing_problem["id"])
        # Only enrich NULL metadata fields; never overwrite existing notes/SR state.
        updates: list[str] = []
        values: list[object] = []
        if existing_problem["group_name"] is None and group_name is not None:
            updates.append("group_name = ?")
            values.append(group_name)
        if existing_problem["time_limit_ms"] is None and time_limit_ms is not None:
            updates.append("time_limit_ms = ?")
            values.append(time_limit_ms)
        if existing_problem["memory_limit_mb"] is None and memory_limit_mb is not None:
            updates.append("memory_limit_mb = ?")
            values.append(memory_limit_mb)
        if updates:
            values.append(problem_id)
            conn.execute(
                f"UPDATE problems SET {', '.join(updates)} WHERE id = ?",
                values,
            )

    existing_item = conn.execute(
        "SELECT id FROM upsolve_items WHERE problem_id = ?",
        (problem_id,),
    ).fetchone()
    if existing_item is None:
        item_cursor = conn.execute(
            """
            INSERT INTO upsolve_items (
                problem_id, source, status, created_at, updated_at
            )
            VALUES (?, 'companion', 'to_upsolve', ?, ?)
            """,
            (problem_id, now_iso, now_iso),
        )
        item_id = int(item_cursor.lastrowid)
        created_item = True
    else:
        item_id = int(existing_item["id"])

    conn.commit()

    return {
        "item_id": item_id,
        "problem_id": problem_id,
        "platform": parsed.platform,
        "external_id": parsed.external_id,
        "name": name,
        "group_name": group_name,
        "url": parsed.canonical_url,
        "batch_id": batch_id,
        "batch_size": batch_size,
        "created": created_item,
        "captured_at": now_iso,
    }


class CompanionEventHub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]] = []
        self.enabled: bool = False
        self.running: bool = False
        self.port: int = DEFAULT_COMPANION_PORT
        self.last_captured_at: str | None = None
        self.total_captured: int = 0
        self.last_error: str | None = None

    def subscribe(self, loop: asyncio.AbstractEventLoop) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=50)
        with self._lock:
            self._subscribers.append((loop, queue))
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        with self._lock:
            self._subscribers = [(lp, q) for lp, q in self._subscribers if q is not queue]

    def publish(self, event: dict[str, Any]) -> None:
        with self._lock:
            self.last_captured_at = str(event.get("captured_at") or _utc_now_iso())
            self.total_captured += 1
            subscribers = list(self._subscribers)

        for loop, queue in subscribers:
            def _put(q: asyncio.Queue[dict[str, Any]] = queue, ev: dict[str, Any] = event) -> None:
                try:
                    q.put_nowait(ev)
                except asyncio.QueueFull:
                    pass

            try:
                loop.call_soon_threadsafe(_put)
            except RuntimeError:
                pass

    def status_dict(self) -> dict[str, Any]:
        with self._lock:
            return {
                "enabled": self.enabled,
                "running": self.running,
                "port": self.port,
                "last_captured_at": self.last_captured_at,
                "total_captured": self.total_captured,
                "last_error": self.last_error,
            }


def create_companion_server(
    conn_factory,
    hub: CompanionEventHub,
    port: int,
) -> ThreadingHTTPServer:
    class CompanionRequestHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

        def do_OPTIONS(self) -> None:  # noqa: N802
            origin = self.headers.get("Origin")
            if not validate_companion_origin(origin):
                self.send_response(403)
                self.end_headers()
                return
            self.send_response(204)
            if origin:
                self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_POST(self) -> None:  # noqa: N802
            client_ip = self.client_address[0] if self.client_address else ""
            if client_ip not in {"127.0.0.1", "::1", "localhost"}:
                self.send_response(403)
                self.end_headers()
                return

            origin = self.headers.get("Origin")
            if not validate_companion_origin(origin):
                # Drain small request body so Windows Winsock does not RST before client reads 403.
                try:
                    unread = int(self.headers.get("Content-Length") or 0)
                    if 0 < unread <= 65536:
                        self.rfile.read(unread)
                except (ValueError, OSError):
                    pass
                body = b'{"detail":"Origin not allowed for local listener."}'
                self.send_response(403)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(body)
                return

            raw_length = self.headers.get("Content-Length")
            try:
                content_length = int(raw_length) if raw_length is not None else -1
            except ValueError:
                content_length = -1

            if content_length < 0 or content_length > MAX_COMPANION_BODY_BYTES:
                body = b'{"detail":"Invalid or oversized payload (max 1 MB)."}'
                self.send_response(413 if content_length > MAX_COMPANION_BODY_BYTES else 400)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(body)
                return

            body = self.rfile.read(content_length)
            try:
                payload = json.loads(body.decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("JSON payload must be an object.")
            except (UnicodeDecodeError, ValueError) as exc:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"detail": str(exc)}).encode("utf-8"))
                return

            conn = conn_factory()
            try:
                result = upsert_companion_problem(conn, payload)
                hub.publish(result)
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                if origin:
                    self.send_header("Access-Control-Allow-Origin", origin)
                self.end_headers()
                self.wfile.write(json.dumps(result).encode("utf-8"))
            except ValueError as exc:
                self.send_response(422)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"detail": str(exc)}).encode("utf-8"))
            except Exception as exc:
                self.send_response(500)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"detail": str(exc)}).encode("utf-8"))
            finally:
                conn.close()

    return ThreadingHTTPServer(("127.0.0.1", port), CompanionRequestHandler)


class CompanionListenerManager:
    def __init__(self, conn_factory, hub: CompanionEventHub) -> None:
        self._conn_factory = conn_factory
        self._hub = hub
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        enabled = os.getenv("COMPANION_ENABLED", "true").strip().lower() not in {
            "0",
            "false",
            "no",
            "off",
        }
        try:
            port = int(os.getenv("COMPANION_PORT", str(DEFAULT_COMPANION_PORT)))
        except ValueError:
            port = DEFAULT_COMPANION_PORT

        self._hub.enabled = enabled
        self._hub.port = port
        self._hub.last_error = None

        if not enabled:
            self._hub.running = False
            return

        try:
            server = create_companion_server(self._conn_factory, self._hub, port)
        except OSError as exc:
            self._hub.running = False
            self._hub.last_error = str(exc)
            return

        thread = threading.Thread(
            target=server.serve_forever,
            name="companion-listener",
            daemon=True,
        )
        thread.start()
        self._server = server
        self._thread = thread
        self._hub.running = True

    def stop(self) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None
        self._hub.running = False
