from fastapi import FastAPI, Request, HTTPException, Query, Depends
from fastapi.responses import HTMLResponse, Response, StreamingResponse
from fastapi.templating import Jinja2Templates
from fastapi.security import HTTPBasicCredentials
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from datetime import datetime
import asyncio
import aiosqlite
import sqlite3
import json
import httpx
import os
import csv
import base64
from io import StringIO
import time
from contextlib import asynccontextmanager
from http.cookiejar import DefaultCookiePolicy
from textwrap import indent
from typing import Literal
import logging
import secrets

if __package__:
    from . import database
    from .static_assets import MANIFEST_URL, STATIC_DIR, asset, manifest
else:
    import database
    from static_assets import MANIFEST_URL, STATIC_DIR, asset, manifest

logging.basicConfig(level=logging.INFO)
logging.getLogger("httpx").setLevel(logging.WARNING)
logger = logging.getLogger(__name__)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

class RejectCookies(DefaultCookiePolicy):
    def set_ok(self, cookie, request):
        return False


def notify_logs_changed():
    previous = app.state.log_change
    app.state.log_change = asyncio.Event()
    previous.set()


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.log_change = asyncio.Event()
    app.state.window = None
    app.state.counts = {}
    app.state.export_slots = asyncio.Semaphore(4)
    limits = httpx.Limits(max_connections=32, max_keepalive_connections=8)
    async with database.writer(DB_PATH, notify_logs_changed) as writer, httpx.AsyncClient(
        timeout=httpx.Timeout(10, connect=5, pool=5), limits=limits, follow_redirects=False
    ) as client:
        client.cookies.jar.set_policy(RejectCookies())
        app.state.writer = writer
        app.state.data_version = await writer.execute_fetchall("PRAGMA data_version")
        app.state.last_version_check = time.monotonic()
        app.state.forward_client = client
        yield


async def cache_policy(path: str, query: bytes, status: int) -> str:
    if status not in (200, 206, 304):
        return "no-store"
    if path in ("/", "/logs/view"):
        return "no-cache, private"
    if path.startswith("/static/"):
        if query.startswith(b"v="):
            current = await asyncio.to_thread(asset, path)
            if current == f"{path}?{query.decode('latin-1')}":
                return "public, max-age=31536000, immutable"
        return "no-cache"
    return "no-store"


class CacheControlMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_response(message: Message):
            if message["type"] == "http.response.start":
                policy = await cache_policy(scope["path"], scope["query_string"], message["status"])
                MutableHeaders(scope=message)["Cache-Control"] = policy
            await send(message)

        await self.app(scope, receive, send_response)


app = FastAPI(title="Webhook Catcher", lifespan=lifespan)
app.add_middleware(CacheControlMiddleware)


@app.api_route(MANIFEST_URL, methods=["GET", "HEAD"], include_in_schema=False)
def web_manifest():
    return Response(content=manifest()[1], media_type="application/manifest+json")


app.mount(
    "/static",
    StaticFiles(directory=STATIC_DIR),
    name="static"
)

templates = Jinja2Templates(
    directory=os.path.join(BASE_DIR, "templates")
)

templates.env.globals["asset"] = asset
templates.env.filters["tojson"] = lambda value, indent=2: json.dumps(value, indent=indent)

SENSITIVE_HEADERS = {
    "authorization", "proxy-authorization", "cookie", "set-cookie", "api-key",
    "x-api-key", "x-admin-token", "x-auth-token", "x-access-token",
    "x-webhook-secret", "x-gitlab-token", "x-telegram-bot-api-secret-token",
}
MAX_BODY_BYTES = int(os.getenv("MAX_BODY_BYTES", "1048576"))
REQUESTS_PER_MINUTE = int(os.getenv("REQUESTS_PER_MINUTE", "120"))
if MAX_BODY_BYTES < 1 or REQUESTS_PER_MINUTE < 1:
    raise ValueError("Request limits must be positive")


FORWARD_WEBHOOK_URL = os.getenv("FORWARD_WEBHOOK_URL")
FORWARD_WEBHOOK_TOKEN = os.getenv("FORWARD_WEBHOOK_TOKEN")
ADMIN_TOKEN = os.getenv("ADMIN_TOKEN", "").strip()
REPLAY_URLS = frozenset(
    url.strip() for url in os.getenv("REPLAY_URLS", "").split(",") if url.strip()
)
FRONTEND_PASSWORD = os.getenv("FRONTEND_PASSWORD")

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
DB_PATH = os.path.join(DATA_DIR, "webhooks.db")

def require_admin(request: Request):
    if not ADMIN_TOKEN:
        raise HTTPException(403, "Set ADMIN_TOKEN to enable admin operations")
    token = request.headers.get("X-Admin-Token", "")
    if not secrets.compare_digest(token.encode(), ADMIN_TOKEN.encode()):
        raise HTTPException(401, "Valid X-Admin-Token header required")


def get_optional_credentials(request: Request):
    """Get HTTP Basic credentials if provided, or None if not."""
    auth_header = request.headers.get("Authorization")
    if not auth_header or not auth_header.startswith("Basic "):
        return None
    try:
        credentials = base64.b64decode(auth_header[6:]).decode("utf-8")
        username, _, password = credentials.partition(":")
        return HTTPBasicCredentials(username=username, password=password)
    except Exception:
        return None

def verify_frontend_password(request: Request):
    """Dependency to require frontend password via HTTP Basic Auth.

    If FRONTEND_PASSWORD is not set, access is allowed without authentication.
    Username can be anything; only the password is checked.
    """
    if not FRONTEND_PASSWORD or FRONTEND_PASSWORD.strip() == "":
        return True  

    credentials = get_optional_credentials(request)
    if credentials and secrets.compare_digest(credentials.password.encode(), FRONTEND_PASSWORD.encode()):
        return True

    raise HTTPException(
        status_code=401,
        detail="Invalid password",
        headers={"WWW-Authenticate": "Basic realm=\"Webhook Catcher\""}
    )

def sanitize_headers(headers):
    """Redact sensitive header values"""
    return {k: '***REDACTED***' if k.lower() in SENSITIVE_HEADERS else v 
            for k, v in headers.items()}

def replay_destination(target: str) -> str:
    if not isinstance(target, str) or not target:
        raise HTTPException(400, "A replay URL is required")
    if target not in REPLAY_URLS:
        raise HTTPException(403, "Destination must match a configured REPLAY_URLS entry")
    try:
        url = httpx.URL(target)
    except httpx.InvalidURL:
        raise HTTPException(400, "Invalid replay URL") from None
    if url.scheme != "https" or not url.host or url.userinfo or url.fragment:
        raise HTTPException(400, "Use an HTTPS URL without credentials or fragments")
    return target


def try_json(data: str):
    """Safely parse JSON data"""
    try:
        return json.loads(data)
    except:
        return None

def extract_metadata(headers: dict) -> dict:
    """Extract useful metadata from headers"""
    return {
        "ip": headers.get("x-real-ip") or headers.get("x-forwarded-for") or "Unknown",
        "user_agent": headers.get("user-agent", "Unknown"),
        "source": headers.get("x-webhook-source", "Unknown"),
        "timestamp": headers.get("x-request-start", None)
    }

def format_timestamp(timestamp):
    """Format timestamp consistently with relative time"""
    try:
        dt = datetime.fromisoformat(timestamp)
        return {
            "iso": dt.isoformat(),
            "display": dt.strftime("%Y-%m-%d %H:%M:%S")
        }
    except:
        return {
            "iso": timestamp,
            "display": timestamp
        }

@app.exception_handler(sqlite3.OperationalError)
async def database_error(request: Request, error: sqlite3.OperationalError):
    logger.error("SQLite operation failed (%s)", getattr(error, "sqlite_errorname", "unknown"))
    return Response("Database unavailable", status_code=503, headers={"Retry-After": "5"})


@app.get("/", response_class=HTMLResponse)
def home(request: Request, _: bool = Depends(verify_frontend_password)):
    return templates.TemplateResponse(request, "index.html", {"request": request})


async def check_external_writes():
    now = time.monotonic()
    if now - app.state.last_version_check < 25:
        return
    app.state.last_version_check = now
    version = await app.state.writer.execute_fetchall("PRAGMA data_version")
    if version != app.state.data_version:
        app.state.data_version = version
        notify_logs_changed()


async def log_events():
    change = app.state.log_change
    yield "event: ready\ndata: {}\n\n"
    while True:
        try:
            await asyncio.wait_for(change.wait(), timeout=30)
        except TimeoutError:
            await check_external_writes()
            yield "event: ping\ndata: {}\n\n"
            continue
        change = app.state.log_change
        yield "event: changed\ndata: {}\n\n"


@app.get("/sse/webhooks")
async def webhook_updates(_: bool = Depends(verify_frontend_password)):
    return StreamingResponse(
        log_events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )

@app.get("/healthz")
def health_check():
    """Simple health check endpoint"""
    try:
        with database.read_snapshot(DB_PATH) as conn:
            conn.execute("SELECT 1 FROM webhooks LIMIT 1")
        return {"status": "ok", "admin_protected": bool(ADMIN_TOKEN)}
    except sqlite3.Error:
        logger.error("Database health check failed")
        raise HTTPException(503, "Database unavailable") from None


async def forward_webhook(headers: dict, body: bytes, original_url: str) -> dict:
    """Forward webhook to configured endpoint if enabled"""
    if not FORWARD_WEBHOOK_URL:
        return {"status": "disabled", "message": "Forwarding not configured"}
    
    try:
        forward_headers = {
            "Content-Type": headers.get("content-type", "application/octet-stream"),
            "X-Forwarded-From": original_url,
            "X-Original-Timestamp": datetime.now().isoformat()
        }
        
        if FORWARD_WEBHOOK_TOKEN:
            forward_headers["Authorization"] = f"Bearer {FORWARD_WEBHOOK_TOKEN}"
        
        safe_headers = {k: v for k, v in headers.items() 
                       if k.lower() not in SENSITIVE_HEADERS}
        forward_headers.update({f"X-Original-{k}": v for k, v in safe_headers.items()})
        
        response = await app.state.forward_client.post(
            FORWARD_WEBHOOK_URL, content=body, headers=forward_headers
        )

        return {
            "status": "success" if response.is_success else "error",
            "response_status": response.status_code,
            "response_time_ms": int(response.elapsed.total_seconds() * 1000)
        }
    except (httpx.HTTPError, ValueError, httpx.InvalidURL) as error:
        logger.warning("Forwarding failed (%s)", type(error).__name__)
        return {"status": "error", "error": "Forwarding failed"}


async def limited_body(request: Request) -> bytes:
    state = request.app.state
    window = int(time.monotonic() // 60)
    if state.window != window:
        state.counts.clear()
        state.window = window
    client = request.client.host if request.client else "unknown"
    count = state.counts.get(client, 0)
    if count >= REQUESTS_PER_MINUTE:
        raise HTTPException(429, "Request limit reached", headers={"Retry-After": "60"})
    state.counts[client] = count + 1

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY_BYTES:
            raise HTTPException(413, "Payload too large")
        body.extend(chunk)
    return bytes(body)


@app.post("/webhook")
async def webhook(request: Request, body: bytes = Depends(limited_body)):
    return await capture_webhook(dict(request.headers), body, str(request.url.replace(query="")))


def display_body(body: str | bytes) -> str:
    if isinstance(body, bytes):
        return "base64:" + base64.b64encode(body).decode("ascii")
    return body


async def capture_webhook(headers: dict, body: bytes, original_url: str):
    try:
        stored_body = body if b"\x00" in body else body.decode("utf-8")
    except UnicodeDecodeError:
        stored_body = body
    body_str = display_body(stored_body)
    try:
        json.loads(body_str)
        is_json = True
    except (ValueError, RecursionError):
        is_json = False

    timestamp = datetime.now().isoformat()
    await app.state.writer.execute(
        "INSERT INTO webhooks (timestamp, headers, body) VALUES (?, ?, ?)",
        (timestamp, json.dumps(sanitize_headers(headers)), stored_body),
    )
    notify_logs_changed()

    forwarding_result = None
    if FORWARD_WEBHOOK_URL:
        forwarding_result = await forward_webhook(headers, body, original_url)
    return {
        "status": "success",
        "timestamp": timestamp,
        "received_body": body_str,
        "is_json": is_json,
        "forwarding": forwarding_result,
    }


def get_webhook_logs(offset: int = 0, limit: int = 20, search: str = None):
    """Helper function to fetch webhook logs"""
    with database.read_snapshot(DB_PATH) as conn:
        c = conn.cursor()
        search = (search or "").strip()
        if search:
            conn.create_function("display_body", 1, display_body)
            conn.create_function("safe_headers", 1, lambda raw: json.dumps(sanitize_headers(json.loads(raw))))
            search_terms = [f"%{term}%" for term in search.split()]
            where_clauses = []
            params = []
            
            for term in search_terms:
                where_clauses.extend([
                    "display_body(body) LIKE ?",
                    "safe_headers(headers) LIKE ?",
                    "timestamp LIKE ?"
                ])
                params.extend([term, term, term])
            
            where_sql = " OR ".join(where_clauses)
            
            c.execute(f"SELECT COUNT(*) FROM webhooks WHERE {where_sql}", params)
            total_count = c.fetchone()[0]
            
            c.execute(f"""
                SELECT * FROM webhooks 
                WHERE {where_sql}
                ORDER BY timestamp DESC, id DESC LIMIT ? OFFSET ?
            """, params + [limit, offset])
        else:
            c.execute("SELECT COUNT(*) FROM webhooks")
            total_count = c.fetchone()[0]
            c.execute("""
                SELECT * FROM webhooks 
                ORDER BY timestamp DESC, id DESC
                LIMIT ? OFFSET ?
            """, (limit, offset))
        
        logs = []
        for row in c.fetchall():
            headers = json.loads(row[2])
            body = display_body(row[3])
            logs.append({
                "id": row[0],
                "timestamp": format_timestamp(row[1]),  
                "headers": sanitize_headers(headers),
                "metadata": extract_metadata(headers),
                "body": body,
                "parsed_body": try_json(body),
                "matches": highlight_search_matches(body, search) if search else None
            })
        
        return logs, total_count, (offset + len(logs)) < total_count
        

def highlight_search_matches(text: str, search: str) -> list:
    """Find and highlight search matches in text"""
    if not search:
        return []
    
    matches = []
    try:
        search_terms = search.lower().split()
        text_lower = text.lower()
        
        for term in search_terms:
            start = 0
            while True:
                pos = text_lower.find(term, start)
                if pos == -1:
                    break
                    
                context_start = max(0, pos - 20)
                context_end = min(len(text), pos + len(term) + 20)
                
                matches.append({
                    "term": term,
                    "context": f"...{text[context_start:context_end]}..."
                })
                
                if len(matches) >= 50:
                    return matches
                start = pos + len(term)
                
        return matches
    except:
        return []

@app.get("/logs/view", response_class=HTMLResponse)
def view_logs(request: Request, _: bool = Depends(verify_frontend_password)):
    """Full logs page view"""
    logs, total_count, has_more = get_webhook_logs(limit=10)  
    return templates.TemplateResponse(request, "logs.html", {
        "request": request,
        "logs": logs,
        "count": len(logs),
        "total_count": total_count,
        "has_more": has_more,
        "offset": 0,
        "limit": 10
    })

@app.get("/logs")
def get_logs(
    request: Request,
    search: str = Query(None, max_length=256),
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    _: bool = Depends(verify_frontend_password)
):
    """Partial logs view for HTMX updates"""
    try:
        logs, total_count, has_more = get_webhook_logs(offset, limit, search)
        
        template_data = {
            "request": request,
            "logs": logs,
            "count": total_count,
            "total_count": total_count,
            "has_more": has_more,
            "offset": offset,
            "limit": limit,
            "empty": len(logs) == 0
        }

        if "application/json" in request.headers.get("accept", ""):
            return {
                "logs": logs,
                "count": total_count,
                "total_count": total_count,
                "has_more": has_more,
                "empty": len(logs) == 0
            }
        
        return templates.TemplateResponse(request, "logs_list.html", template_data)
    except Exception as error:
        logger.error("Log retrieval failed (%s)", type(error).__name__)
        raise HTTPException(500, "Unable to retrieve logs") from None


def export_record(row):
    webhook_id, timestamp, headers, body = row
    return {
        "id": webhook_id,
        "timestamp": timestamp,
        "headers": sanitize_headers(json.loads(headers)),
        "body": display_body(body),
    }


@app.get("/export/{webhook_id}")
def export_webhook(webhook_id: int, _: bool = Depends(verify_frontend_password)):
    with database.read_snapshot(DB_PATH) as conn:
        row = conn.execute(
            "SELECT id, timestamp, headers, body FROM webhooks WHERE id = ?",
            (webhook_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Webhook not found")
    return Response(
        content=json.dumps(export_record(row), indent=2, ensure_ascii=False),
        media_type="application/json",
        headers={"Content-Disposition": f"attachment; filename=webhook-{webhook_id}.json"},
    )


async def export_snapshot(_: bool = Depends(verify_frontend_password)):
    slots = app.state.export_slots
    try:
        await asyncio.wait_for(slots.acquire(), timeout=5)
    except TimeoutError:
        raise HTTPException(503, "Export capacity reached", headers={"Retry-After": "5"}) from None
    try:
        async with aiosqlite.connect(DB_PATH, timeout=5) as conn:
            await conn.execute("BEGIN")
            yield conn
    finally:
        slots.release()


def encode_batch(rows, format):
    if format == "json":
        return ",\n".join(
            indent(json.dumps(export_record(row), indent=2, ensure_ascii=False), "  ")
            for row in rows
        )
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=["id", "timestamp", "headers", "body"])
    writer.writerows(export_record(row) for row in rows)
    return output.getvalue()


async def stream_export(conn, format):
    async with conn.execute(
        "SELECT id, timestamp, headers, body FROM webhooks ORDER BY timestamp DESC, id DESC"
    ) as cursor:
        yield "[" if format == "json" else "id,timestamp,headers,body\r\n"
        first = True
        while rows := await cursor.fetchmany(8):
            if format == "json":
                yield "\n" if first else ",\n"
            yield await asyncio.to_thread(encode_batch, rows, format)
            first = False
        if format == "json":
            yield "]" if first else "\n]"


@app.get("/export")
async def export_logs(
    format: Literal["json", "csv"] = "json",
    conn: aiosqlite.Connection = Depends(export_snapshot),
):
    headers = {"Content-Disposition": f"attachment; filename=webhooks.{format}"}
    if format == "json":
        async with conn.execute("SELECT COUNT(*) FROM webhooks") as cursor:
            headers["X-Total-Count"] = str((await cursor.fetchone())[0])
    return StreamingResponse(
        stream_export(conn, format),
        media_type="application/json" if format == "json" else "text/csv",
        headers=headers,
    )


@app.post("/test")
async def test_webhook(request: Request, body: bytes = Depends(limited_body)):
    if not body or body == b"{}":
        payload = {
            "event": "test",
            "timestamp": datetime.now().isoformat(),
            "message": "Test webhook payload",
        }
    else:
        try:
            payload = json.loads(body)
        except (ValueError, RecursionError):
            raise HTTPException(400, "Invalid JSON payload") from None

    webhook_url = str(request.url_for("webhook"))
    encoded = json.dumps(payload).encode()
    if len(encoded) > MAX_BODY_BYTES:
        raise HTTPException(413, "Payload too large")
    await capture_webhook({"content-type": "application/json"}, encoded, webhook_url)
    return {"status": "sent", "response_status": 200, "url": webhook_url, "payload": payload}


def replay_record(webhook_id):
    with database.read_snapshot(DB_PATH) as conn:
        return conn.execute("SELECT headers, body FROM webhooks WHERE id = ?", (webhook_id,)).fetchone()


@app.post("/replay/{webhook_id}")
async def replay_webhook(
    webhook_id: int, target_url: str = Query(None),
    _=Depends(require_admin),
    body_data: bytes = Depends(limited_body),
):
    if not target_url:
        try:
            target_url = json.loads(body_data).get("target_url")
        except (ValueError, AttributeError):
            raise HTTPException(400, "A replay URL is required") from None
    target_url = replay_destination(target_url)

    row = await asyncio.to_thread(replay_record, webhook_id)
    if not row:
        raise HTTPException(status_code=404, detail=f"Webhook {webhook_id} not found")
        
    headers = json.loads(row[0])
    body = row[1]
    
    replay_headers = {
        key: value for key, value in headers.items()
        if key.lower() in {"content-type", "content-language"}
    }

    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=False, trust_env=False) as client:
            response = await client.post(
                target_url, 
                headers=replay_headers, 
                content=body
            )
        
        return {
            "status": "replayed", 
            "response_status": response.status_code,
            "target_url": target_url,
            "webhook_id": webhook_id
        }
    except (httpx.HTTPError, ValueError, httpx.InvalidURL) as error:
        logger.warning("Replay failed (%s)", type(error).__name__)
        raise HTTPException(502, "Replay request failed") from None


@app.post("/clear")
async def clear_logs(_=Depends(require_admin)):
    await app.state.writer.execute("DELETE FROM webhooks")
    notify_logs_changed()
    return {"status": "cleared"}

@app.get("/config")
def get_config():
    """Get current configuration status"""
    return {
        "forwarding_enabled": bool(FORWARD_WEBHOOK_URL),
        "authentication_enabled": bool(FORWARD_WEBHOOK_TOKEN),
        "admin_protection_enabled": bool(ADMIN_TOKEN),
        "total_webhooks": get_total_webhook_count()
    }

def get_total_webhook_count():
    """Get total count of webhooks received"""
    try:
        with database.read_snapshot(DB_PATH) as conn:
            return conn.execute("SELECT COUNT(*) FROM webhooks").fetchone()[0]
    except sqlite3.Error:
        return 0

@app.get("/webhooks")
def list_webhooks(request: Request, limit: int = Query(50, ge=1, le=100), _: bool = Depends(verify_frontend_password)):
    """List available webhooks for replay testing"""
    with database.read_snapshot(DB_PATH) as conn:
        total_count = conn.execute("SELECT COUNT(*) FROM webhooks").fetchone()[0]
        rows = conn.execute("""
            SELECT id, timestamp, body, headers FROM webhooks
            ORDER BY timestamp DESC, id DESC LIMIT ?
        """, (limit,)).fetchall()

    webhooks = []
    for row in rows:
        webhook_id, timestamp, body, headers = row
        
        preview = display_body(body)
        body_preview = preview[:100] + "..." if len(preview) > 100 else preview
        
        headers_dict = json.loads(headers)
        content_type = headers_dict.get("content-type", "unknown")
        
        webhooks.append({
            "id": webhook_id,
            "timestamp": timestamp,
            "body_preview": body_preview,
            "content_type": content_type,
            "size_bytes": len(body) if isinstance(body, bytes) else len(body.encode("utf-8"))
        })
    
    return {
        "webhooks": webhooks,
        "count": len(webhooks),
        "total_count": total_count
    }
