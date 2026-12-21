import asyncio
import logging
import os
import sqlite3
from contextlib import asynccontextmanager, closing, contextmanager, suppress
from datetime import datetime, timedelta

import aiosqlite


RETENTION_DAYS = int(os.getenv("LOG_RETENTION_DAYS", "0"))
CLEANUP_INTERVAL = int(os.getenv("LOG_CLEANUP_INTERVAL_SECONDS", "3600"))
if RETENTION_DAYS < 0 or CLEANUP_INTERVAL < 1:
    raise ValueError("Retention days must be nonnegative and cleanup interval positive")


@contextmanager
def read_snapshot(path):
    with closing(sqlite3.connect(path, timeout=5)) as conn:
        conn.execute("BEGIN")
        yield conn


async def prune(conn):
    cutoff = (datetime.now() - timedelta(days=RETENTION_DAYS)).isoformat()
    while True:
        async with conn.execute(
            """DELETE FROM webhooks WHERE id IN (
                SELECT id FROM webhooks WHERE timestamp < ?
                ORDER BY timestamp, id LIMIT 500
            )""",
            (cutoff,),
        ) as cursor:
            if cursor.rowcount < 500:
                return


async def cleanup_loop(conn, on_change):
    while True:
        await asyncio.sleep(CLEANUP_INTERVAL)
        try:
            before = conn.total_changes
            await prune(conn)
            if conn.total_changes != before:
                on_change()
        except sqlite3.Error:
            logging.getLogger(__name__).error("Webhook retention cleanup failed")


@asynccontextmanager
async def writer(path, on_change):
    await asyncio.to_thread(os.makedirs, os.path.dirname(path), exist_ok=True)
    async with aiosqlite.connect(path, timeout=5, isolation_level=None) as conn:
        async with conn.execute("PRAGMA journal_mode=WAL") as cursor:
            if (await cursor.fetchone())[0] != "wal":
                raise RuntimeError("SQLite WAL mode unavailable")
        await conn.executescript("""
            CREATE TABLE IF NOT EXISTS webhooks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT,
                headers TEXT,
                body TEXT
            );
            CREATE INDEX IF NOT EXISTS webhooks_timestamp ON webhooks(timestamp, id);
        """)
        cleanup = None
        if RETENTION_DAYS:
            await prune(conn)
            cleanup = asyncio.create_task(cleanup_loop(conn, on_change))
        try:
            yield conn
        finally:
            if cleanup:
                cleanup.cancel()
                with suppress(asyncio.CancelledError):
                    await cleanup
