import hashlib
import json
from functools import lru_cache
from pathlib import Path
from urllib.parse import urljoin


STATIC_DIR = Path(__file__).resolve().parent / "static"
MANIFEST_URL = "/static/favicon/site.webmanifest"


def versioned_url(url: str, content: bytes) -> str:
    digest = hashlib.sha1(content, usedforsecurity=False).hexdigest()[:12]
    return f"{url}?v={digest}"


def file_signature(file: Path) -> tuple:
    stat = file.stat()
    return stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size, stat.st_ino


@lru_cache(maxsize=256)
def cached_url(url: str, file: Path, signature: tuple) -> str:
    return versioned_url(url, file.read_bytes())


def asset(url: str) -> str:
    if not url.startswith("/static/"):
        return url
    try:
        if url == MANIFEST_URL:
            return manifest()[0]
        file = (STATIC_DIR / url.removeprefix("/static/")).resolve()
        if not file.is_relative_to(STATIC_DIR):
            return url
        return cached_url(url, file, file_signature(file))
    except OSError:
        return url


@lru_cache(maxsize=1)
def manifest_source(file: Path, signature: tuple) -> tuple[bytes, tuple[str, ...]]:
    source = file.read_bytes()
    icons = tuple(urljoin(MANIFEST_URL, icon["src"]) for icon in json.loads(source)["icons"])
    return source, icons


def manifest() -> tuple[str, bytes]:
    file = STATIC_DIR / "favicon/site.webmanifest"
    source, icons = manifest_source(file, file_signature(file))
    return render_manifest(source, tuple(asset(url) for url in icons))


@lru_cache(maxsize=1)
def render_manifest(source: bytes, icons: tuple[str, ...]) -> tuple[str, bytes]:
    data = json.loads(source)
    for icon, url in zip(data["icons"], icons, strict=True):
        icon["src"] = url
    content = json.dumps(data).encode()
    return versioned_url(MANIFEST_URL, content), content
