"""Vercel Python function for Delta Prep (nddelta.com/prep). Generated copy lives in the website repo as api/prep.py;
the source of truth is Exchange/services/webui/prep-deploy/vercel/api_prep.py (copied by prep-deploy/sync_to_site.py).

Vercel looks for the top-level name `app` (ASGI). The Prep package is vendored next to this folder in prep_fn/delta_prep.
vercel.json sends /prep/:path* here as /api/prep?__path=:path* (the same convention the other site functions use);
PathFix puts the original /prep/... path back before FastAPI routes it. If Vercel already preserved the original path
the middleware leaves it alone, so both behaviors work.
"""
import os
import sys
from pathlib import Path
from urllib.parse import parse_qsl, urlencode

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "prep_fn"))
os.environ.pop("PREP_DEV", None)               # the dev-only code echo and dev secret are never allowed in production
os.environ.setdefault("PREP_TRUST_PROXY", "1")  # Vercel is directly in front of this function
os.environ.setdefault("PREP_CLIENT_IP_HEADER", "x-real-ip")   # set by Vercel on every request; client values are overwritten

from fastapi import FastAPI  # noqa: E402
from fastapi.responses import PlainTextResponse  # noqa: E402

from delta_prep import store  # noqa: E402
from delta_prep.server import prep_app  # noqa: E402


class PathFix:
    """Restore /prep/<rest> from the ?__path=<rest> query the rewrite adds (and drop that param)."""

    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            pairs = parse_qsl(scope.get("query_string", b"").decode("latin-1"), keep_blank_values=True)
            rest = next((v for k, v in pairs if k == "__path"), None)
            path = scope["path"]
            if rest is not None or path in ("/api/prep", "/api/prep/"):
                if not (path == "/prep" or path.startswith("/prep/")):
                    path = "/prep/" + (rest or "").lstrip("/")
                scope = dict(scope)
                scope["path"] = path
                scope["raw_path"] = path.encode()
                scope["query_string"] = urlencode([(k, v) for k, v in pairs if k != "__path"]).encode()
        await self.inner(scope, receive, send)


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(PathFix)     # outermost: runs before routing


@app.get("/prep/healthz")
def healthz() -> PlainTextResponse:
    """Hits the database (so a cron ping also keeps the free Supabase project awake) and prunes expired scratch rows."""
    store.housekeeping()
    return PlainTextResponse("ok")


app.mount("/prep", prep_app)    # after the routes above so /prep/healthz is not swallowed by the mount
