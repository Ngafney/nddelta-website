"""Delta Prep: quant interview practice site (mounted at /prep).

Self-contained FastAPI sub-app: its own SQLite database, its own signed session cookie, no dependency on the
exchange services. Run standalone for development:

    PREP_DEV=1 PREP_SECRET=dev uvicorn app.prep.server:prep_app --port 8099
"""
import hmac
import html as _html
import json
import logging
import math
import os
import re
import smtplib
import sys
import time
from collections import defaultdict
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from itsdangerous import BadSignature, URLSafeTimedSerializer

from . import oa, store
from .checker import check_answer, validate_answer
from .content import content, question_points, tier

log = logging.getLogger("prep")
BASE = Path(__file__).resolve().parent
DEV = os.getenv("PREP_DEV") == "1"
SECRET = os.getenv("PREP_SECRET") or ("prep:" + os.getenv("SECRET_KEY", "")) if (os.getenv("PREP_SECRET") or os.getenv("SECRET_KEY")) else ""
if not SECRET:
    if DEV:
        SECRET = "dev-secret"
    else:
        raise RuntimeError("Set PREP_SECRET (or SECRET_KEY) for Delta Prep")
# Outside dev the signing key must be a real secret: refuse the dev default and other obviously weak values.
WEAK_SECRETS = {"dev", "dev-secret", "test-secret", "secret", "changeme", "change-me", "password", "prep", "prep:"}
if not DEV and (SECRET.lower() in WEAK_SECRETS or len(SECRET) < 16):
    raise RuntimeError("PREP_SECRET is missing, a known dev value, or shorter than 16 characters; set a long random value (python -c 'import secrets;print(secrets.token_urlsafe(48))')")
SECURE_COOKIES = os.getenv("PREP_SECURE_COOKIES", "0" if DEV else "1") != "0"   # always Secure outside dev
CONTACT_EMAIL = os.getenv("PREP_CONTACT_EMAIL", "ggardey@nd.edu").strip() or "ggardey@nd.edu"
ser = URLSafeTimedSerializer(SECRET, salt="prep-session")
ALLOWED_DOMAINS = [d.strip().lower() for d in os.getenv("PREP_EMAIL_DOMAINS", "nd.edu").split(",") if d.strip()]
ADMIN_TOKEN = os.getenv("PREP_ADMIN_TOKEN", "")
COOKIE = "prep_session"
SMTP_HOST = os.getenv("PREP_SMTP_HOST", "")
GOOGLE_CLIENT_ID = os.getenv("PREP_GOOGLE_CLIENT_ID", "")

prep_app = FastAPI(title="Delta Prep", docs_url=None, redoc_url=None, openapi_url=None)
prep_app.mount("/static", StaticFiles(directory=str(BASE / "static")), name="static")


# ---------------------------------------------------------------- helpers
class _Hits:
    """Rate-limit state lives in the database (table rate_hits) so every serverless instance shares it.
    clear() is kept for tests and only acts on an already-open connection."""
    def clear(self) -> None:
        if store._conn is not None:
            store.run("DELETE FROM rate_hits")


_hits = _Hits()


def _retry_msg(wait: float) -> str:
    mins = int(math.ceil(wait / 60.0))
    if wait <= 90:
        return f"Too many tries. Please wait {max(1, int(math.ceil(wait)))} seconds and try again."
    return f"Too many tries. Please wait about {mins} minutes and try again."


def _too_many(wait: float) -> HTTPException:
    return HTTPException(429, _retry_msg(wait), headers={"Retry-After": str(int(math.ceil(wait)))})


def limit_check(key: str, n: int, per: float) -> None:
    """Raise 429 (with a Retry-After header and a wait time in the message) when `key` already has n hits in `per` seconds."""
    wait = store.rate_wait(key, n, per)
    if wait:
        raise _too_many(wait)


def limit_hit(key: str) -> None:
    store.rate_hit(key)


def limit(key: str, n: int, per: float) -> None:
    """Check and record in one atomic statement."""
    wait = store.rate_take(key, n, per)
    if wait:
        raise _too_many(wait)


# Behind a reverse proxy set PREP_TRUST_PROXY=1 so the client address is taken from forwarding headers.
#  * PREP_CLIENT_IP_HEADER (for example x-real-ip on Vercel): a header the platform sets itself and overwrites on every
#    request, so it holds exactly the address the platform saw. Preferred when available.
#  * Otherwise X-Forwarded-For: each trusted proxy appends the peer it saw, so the RIGHTMOST entries are trustworthy and
#    anything to the left is client supplied. PREP_TRUSTED_HOPS (default 1) is the number of proxies in front of us.
# Without PREP_TRUST_PROXY every forwarding header is ignored and the socket peer address is used.
TRUST_PROXY = os.getenv("PREP_TRUST_PROXY", "") == "1"
CLIENT_IP_HEADER = os.getenv("PREP_CLIENT_IP_HEADER", "").strip().lower()
try:
    TRUSTED_HOPS = max(1, int(os.getenv("PREP_TRUSTED_HOPS", "1")))
except ValueError:
    TRUSTED_HOPS = 1


def client_ip(req: Request) -> str:
    peer = req.client.host if req.client else "?"
    if TRUST_PROXY:
        if CLIENT_IP_HEADER:
            v = req.headers.get(CLIENT_IP_HEADER, "").split(",")[-1].strip()
            if v:
                return v[:64]
        parts = [p.strip() for p in req.headers.get("x-forwarded-for", "").split(",") if p.strip()]
        if len(parts) >= TRUSTED_HOPS:
            return parts[-TRUSTED_HOPS][:64]
    return peer


def to_int(v: Any, what: str = "number", default: Optional[int] = None) -> int:
    """int() that turns every bad value (None, 'a', 1e999, huge strings, lists) into a 400 instead of a 500."""
    if v is None and default is not None:
        return default
    if isinstance(v, bool) or isinstance(v, (list, dict)):
        raise HTTPException(400, f"Bad {what}.")
    try:
        return int(v)
    except (TypeError, ValueError, OverflowError):
        raise HTTPException(400, f"Bad {what}.")


def current_user(req: Request) -> Optional[Dict[str, Any]]:
    tok = req.cookies.get(COOKIE)
    if not tok:
        return None
    try:
        uid = ser.loads(tok, max_age=60 * 60 * 24 * 30)["uid"]
    except (BadSignature, KeyError, TypeError):
        return None
    row = store.q1("SELECT * FROM users WHERE id=? AND verified=1", (uid,))
    return dict(row) if row else None


def need_user(req: Request) -> Dict[str, Any]:
    u = current_user(req)
    if not u:
        raise HTTPException(401, "Please log in.")
    return u


def set_session(resp: Response, req: Request, uid: int) -> None:
    secure = SECURE_COOKIES or req.headers.get("x-forwarded-proto", req.url.scheme) == "https"
    resp.set_cookie(COOKIE, ser.dumps({"uid": uid}), max_age=60 * 60 * 24 * 30, httponly=True,
                    samesite="lax", secure=secure, path="/")


def norm_email(raw: str) -> str:
    e = (raw or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}", e):
        raise HTTPException(400, "Enter a valid email address.")
    dom = e.split("@", 1)[1]
    if not any(dom == d or dom.endswith("." + d) for d in ALLOWED_DOMAINS):
        raise HTTPException(400, "Sign up with your Notre Dame email (@nd.edu).")
    return e


def send_code(email: str, code: str) -> bool:
    """Email the verification code. Returns True when actually sent."""
    if not SMTP_HOST:
        log.warning("PREP_SMTP_HOST not set; verification code for %s is %s", email, code)
        print(f"[prep] verification code for {email}: {code}", flush=True)
        return False
    msg = EmailMessage()
    msg["Subject"] = "Your Delta Prep verification code"
    msg["From"] = os.getenv("PREP_SMTP_FROM", os.getenv("PREP_SMTP_USER", "prep@nddelta.com"))
    msg["To"] = email
    msg.set_content(f"Your Delta Prep code is {code}. It expires in 15 minutes.\n\nIf you did not sign up, ignore this email.")
    port = int(os.getenv("PREP_SMTP_PORT", "587"))
    with smtplib.SMTP(SMTP_HOST, port, timeout=20) as s:
        s.starttls()
        if os.getenv("PREP_SMTP_USER"):
            s.login(os.getenv("PREP_SMTP_USER", ""), os.getenv("PREP_SMTP_PASS", ""))
        s.send_message(msg)
    return True


async def body(req: Request) -> Dict[str, Any]:
    try:
        data = await req.json()
    except Exception:
        raise HTTPException(400, "Bad request body.")
    return data if isinstance(data, dict) else {}


# ---------------------------------------------------------------- pages
@prep_app.get("/")
def index() -> FileResponse:
    return FileResponse(BASE / "static" / "index.html", headers={"Cache-Control": "no-cache"})


@prep_app.get("/zetamac")
def zetamac_page() -> FileResponse:
    return FileResponse(BASE / "static" / "zetamac.html", headers={"Cache-Control": "no-cache"})


def _legal(name: str) -> HTMLResponse:
    html = (BASE / "static" / name).read_text(encoding="utf-8").replace("{CONTACT_EMAIL}", _html.escape(CONTACT_EMAIL))
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


@prep_app.get("/privacy")
def privacy_page() -> HTMLResponse:
    return _legal("privacy.html")


@prep_app.get("/terms")
def terms_page() -> HTMLResponse:
    return _legal("terms.html")


@prep_app.get("/api/config")
def config() -> Dict[str, Any]:
    return {"email_domains": ALLOWED_DOMAINS, "email_configured": bool(SMTP_HOST), "dev": DEV, "google_client_id": GOOGLE_CLIENT_ID,
            "questions": len(content.order), "counts": content.counts()}


# ---------------------------------------------------------------- auth
@prep_app.post("/api/auth/signup")
async def signup(req: Request) -> Dict[str, Any]:
    ip = client_ip(req)
    limit("signup-raw:" + ip, 200, 3600)       # coarse guard against garbage floods; failed validation is cheap
    if not SMTP_HOST and not DEV:
        raise HTTPException(503, "Email sign-up is not available right now. Use Continue with Google instead.")
    d = await body(req)
    email = norm_email(d.get("email", ""))
    # real limits count signups that pass validation: 30 per hour per address (campus NAT) and 5 per hour per email
    limit_check("signup:" + ip, 30, 3600)
    limit_check("signup-email:" + email, 5, 3600)
    name = re.sub(r"\s+", " ", str(d.get("name", "")).strip())[:24]
    pw = str(d.get("password", ""))
    if len(name) < 2:
        raise HTTPException(400, "Pick a display name (shown on the leaderboard).")
    if len(pw) < 8:
        raise HTTPException(400, "Password must be at least 8 characters.")
    row = store.q1("SELECT verified FROM users WHERE email=?", (email,))
    if row and row["verified"]:
        raise HTTPException(409, "That email already has an account. Log in instead.")
    h = store.hash_password(pw)
    # atomic upsert: creates the account, or refreshes an unverified one; a verified one is never touched
    if not store.q1("INSERT INTO users(email,display_name,pw_hash,verified,created) VALUES(?,?,?,0,?) "
                    "ON CONFLICT(email) DO UPDATE SET display_name=EXCLUDED.display_name, pw_hash=EXCLUDED.pw_hash "
                    "WHERE users.verified=0 RETURNING id", (email, name, h, time.time())):
        raise HTTPException(409, "That email already has an account. Log in instead.")
    limit_hit("signup:" + ip)
    limit_hit("signup-email:" + email)
    code = store.new_code(email)
    sent = send_code(email, code)
    out: Dict[str, Any] = {"ok": True, "email_sent": sent}
    if DEV and not sent:
        out["dev_code"] = code
    return out


@prep_app.post("/api/auth/verify")
async def verify(req: Request, resp: Response) -> Dict[str, Any]:
    limit("verify:" + client_ip(req), 60, 900)
    d = await body(req)
    email = norm_email(d.get("email", ""))
    if not store.check_code(email, str(d.get("code", ""))):
        raise HTTPException(400, "That code is wrong or expired.")
    row = store.q1("UPDATE users SET verified=1 WHERE email=? RETURNING id", (email,))
    if not row:
        raise HTTPException(400, "That code is wrong or expired.")
    set_session(resp, req, row["id"])
    return {"ok": True}


@prep_app.post("/api/auth/resend")
async def resend(req: Request) -> Dict[str, Any]:
    limit("resend:" + client_ip(req), 20, 900)
    d = await body(req)
    email = norm_email(d.get("email", ""))
    limit("resend-email:" + email, 4, 900)
    row = store.q1("SELECT * FROM users WHERE email=? AND verified=0", (email,))
    out: Dict[str, Any] = {"ok": True}
    if row:
        code = store.new_code(email)
        sent = send_code(email, code)
        if DEV and not sent:
            out["dev_code"] = code
    return out


@prep_app.post("/api/auth/login")
async def login(req: Request, resp: Response) -> Dict[str, Any]:
    limit("login:" + client_ip(req), 40, 900)
    d = await body(req)
    email = str(d.get("email", "")).strip().lower()
    row = store.q1("SELECT * FROM users WHERE email=?", (email,))
    if not row or not store.verify_password(str(d.get("password", "")), row["pw_hash"]):
        raise HTTPException(400, "Wrong email or password.")
    if not row["verified"]:
        raise HTTPException(403, "Verify your email first (check for the 6-digit code).")
    set_session(resp, req, row["id"])
    return {"ok": True}


@prep_app.post("/api/auth/google")
async def google_login(req: Request, resp: Response) -> Dict[str, Any]:
    """Sign in with Google. The browser sends the Google ID token; we verify it with Google, require a verified
    email on an allowed domain (nd.edu) and the right audience, then create or reuse the account."""
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(503, "Google sign-in is not set up yet.")
    limit("google:" + client_ip(req), 30, 900)
    cred = str((await body(req)).get("credential", ""))
    if not cred or len(cred) > 4000:
        raise HTTPException(400, "Missing credential.")
    import httpx
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get("https://oauth2.googleapis.com/tokeninfo", params={"id_token": cred})
    except httpx.HTTPError:
        raise HTTPException(502, "Could not reach Google. Try again.")
    if r.status_code != 200:
        raise HTTPException(400, "Google sign-in failed.")
    info = r.json()
    if info.get("aud") != GOOGLE_CLIENT_ID or info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise HTTPException(400, "Google sign-in failed.")
    if str(info.get("email_verified")).lower() != "true" or int(info.get("exp", 0)) < time.time():
        raise HTTPException(400, "Google sign-in failed.")
    email = norm_email(info.get("email", ""))  # enforces the nd.edu domain
    first = (info.get("given_name") or email.split("@")[0]).strip()[:14]
    last = (info.get("family_name") or "").strip()[:1]
    name = (first + (" " + last + "." if last else "")).strip() or "Student"
    # atomic create-or-verify in one round trip
    uid = store.q1("INSERT INTO users(email,display_name,pw_hash,verified,created) VALUES(?,?,?,1,?) "
                   "ON CONFLICT(email) DO UPDATE SET verified=1 RETURNING id", (email, name, "google", time.time()))["id"]
    set_session(resp, req, uid)
    return {"ok": True}


@prep_app.post("/api/auth/logout")
def logout(resp: Response) -> Dict[str, Any]:
    resp.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@prep_app.post("/api/auth/rename")
async def rename(req: Request) -> Dict[str, Any]:
    u = need_user(req)
    name = re.sub(r"\s+", " ", str((await body(req)).get("name", "")).strip())[:24]
    if len(name) < 2:
        raise HTTPException(400, "Name too short.")
    store.run("UPDATE users SET display_name=? WHERE id=?", (name, u["id"]))
    return {"ok": True}


# ---------------------------------------------------------------- progress / stats
# "Properly solved" = solved_at set and the solution never revealed. A problem revealed before solving can still be
# answered (the page says Correct) but earns nothing and never counts toward stats or any board.
PROPER = "solved_at IS NOT NULL AND revealed_at IS NULL"


def solved_rows(uid: int) -> List[Any]:
    return store.q(f"SELECT * FROM progress WHERE user_id=? AND {PROPER}", (uid,))


def zeta_bests(uid: int) -> Dict[str, int]:
    """Best counted score per mode in one query."""
    out = {"visual": 0, "audio": 0}
    for r in store.q("SELECT mode, MAX(score) AS m FROM zeta_runs WHERE user_id=? AND is_default=1 GROUP BY mode", (uid,)):
        out[r["mode"]] = int(r["m"] or 0)
    return out


def zeta_best(uid: int, mode: str) -> int:
    return zeta_bests(uid).get(mode, 0)


def totals_by_tier() -> Dict[str, int]:
    t = {"Easy": 0, "Medium": 0, "Hard": 0}
    for q in content.questions.values():
        t[tier(q["difficulty"])] += 1
    return t


def user_stats(uid: int) -> Dict[str, Any]:
    """All counts come from the same loop, so solved == sum(by_tier) == sum(by_topic) and tier totals cover the same
    set of problems (listed + follow-ups + lesson problems, see content.counts())."""
    rows = solved_rows(uid)
    by_tier = {"Easy": 0, "Medium": 0, "Hard": 0}
    by_topic: Dict[str, int] = defaultdict(int)
    qpts = dpts = n = n_listed = 0
    ids = []
    for r in rows:
        q = content.questions.get(r["qid"])
        if not q:
            continue
        n += 1
        n_listed += 1 if q.get("listed") else 0
        ids.append(r["qid"])
        by_tier[tier(q["difficulty"])] += 1
        by_topic[q.get("topic") or "Other"] += 1
        qpts += r["points"]
        dpts += r["difficulty"]
    zb = zeta_bests(uid)
    zv, za = zb["visual"], zb["audio"]
    counts = content.counts()
    return {"solved": n, "solved_listed": n_listed, "by_tier": by_tier, "tier_totals": totals_by_tier(), "counts": counts,
            "by_topic": dict(by_topic), "difficulty_points": dpts, "question_points": qpts, "zetamac_best": zv, "audio_best": za,
            "overall": qpts + 2 * (zv + za), "solved_ids": ids,
            "oa": oa.user_oa_stats(uid)}  # assessments are reported separately and never feed "overall"


@prep_app.get("/api/me")
def me(req: Request) -> Dict[str, Any]:
    u = current_user(req)
    if not u:
        return {"user": None}
    return {"user": {"id": u["id"], "name": u["display_name"], "email": u["email"]}, "stats": user_stats(u["id"])}


# ---------------------------------------------------------------- guests (signed cookie)
GUEST_COOKIE = "prep_guest"
guest_ser = URLSafeTimedSerializer(SECRET, salt="prep-guest")
UNLOCK_ATTEMPTS = 3


def guest_load(req: Request) -> Dict[str, Any]:
    """Signed per-browser record for logged-out visitors: wrong attempts per question, questions solved or revealed,
    and the last wrong answer (to ignore double submits). Tampering invalidates the cookie, which resets it to empty."""
    tok = req.cookies.get(GUEST_COOKIE)
    g: Dict[str, Any] = {"w": {}, "d": [], "r": [], "l": None}
    if tok:
        try:
            raw = guest_ser.loads(tok, max_age=60 * 60 * 24 * 30)
            if isinstance(raw, dict):
                g["w"] = {str(k): int(v) for k, v in dict(raw.get("w", {})).items()}
                g["d"] = [str(x) for x in raw.get("d", [])]
                g["r"] = [str(x) for x in raw.get("r", [])]
                g["l"] = raw.get("l")
        except (BadSignature, TypeError, ValueError, AttributeError):
            pass
    return g


def guest_save(resp: Response, req: Request, g: Dict[str, Any]) -> None:
    w = dict(list(g["w"].items())[-60:])
    d, r = g["d"][-150:], g["r"][-150:]
    secure = SECURE_COOKIES or req.headers.get("x-forwarded-proto", req.url.scheme) == "https"
    resp.set_cookie(GUEST_COOKIE, guest_ser.dumps({"w": w, "d": d, "r": r, "l": g.get("l")}), max_age=60 * 60 * 24 * 30,
                    httponly=True, samesite="lax", secure=secure, path="/")


# ---------------------------------------------------------------- questions
def get_q(qid: str) -> Dict[str, Any]:
    q = content.questions.get(qid) if isinstance(qid, str) and len(qid) <= 120 else None
    if not q:
        raise HTTPException(404, "No such question.")
    return q


def progress(uid: int, qid: str, difficulty: int) -> Any:
    row = store.q1("SELECT * FROM progress WHERE user_id=? AND qid=?", (uid, qid))
    if not row:
        store.run("INSERT INTO progress(user_id,qid,first_seen,difficulty) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", (uid, qid, time.time(), difficulty))
        row = store.q1("SELECT * FROM progress WHERE user_id=? AND qid=?", (uid, qid))
    return row


def _status(r: Any) -> str:
    if r["revealed_at"]:
        return "revealed"
    return "solved" if r["solved_at"] else "tried"


@prep_app.get("/api/questions")
def questions(req: Request) -> Dict[str, Any]:
    u = current_user(req)
    solved = {}
    if u:
        for r in store.q("SELECT qid, solved_at, revealed_at FROM progress WHERE user_id=?", (u["id"],)):
            solved[r["qid"]] = _status(r)
    items = []
    for qid in content.order:
        s = content.summary(content.questions[qid])
        s["status"] = solved.get(qid)
        s["followup_status"] = [solved.get(f) for f in s["followups"]]
        items.append(s)
    topics: List[str] = []
    for s in items:
        if s["topic"] not in topics:
            topics.append(s["topic"])
    # counts: listed = len(questions); followups are nested under them; total = everything solvable (progress totals use it)
    return {"questions": items, "topics": topics, "counts": content.counts()}


@prep_app.get("/api/questions/{qid}")
def question(qid: str, req: Request) -> Dict[str, Any]:
    q = get_q(qid)
    out = content.detail(q)
    u = current_user(req)
    if u:
        row = store.q1("SELECT * FROM progress WHERE user_id=? AND qid=?", (u["id"], qid))
        if row:
            proper = bool(row["solved_at"]) and not row["revealed_at"]
            out["state"] = {"attempts": row["attempts"], "hints": row["hints"], "solved": proper,
                            "revealed": bool(row["revealed_at"])}
            if row["solved_at"] or row["revealed_at"]:
                out["explanation"] = q.get("explanation", "")
                out["revealed_answer"] = _answer_text(q)
            out["hints_shown"] = q.get("hints", [])[: row["hints"]]
    else:
        g = guest_load(req)
        out["state"] = {"attempts": g["w"].get(qid, 0), "hints": 0, "solved": qid in g["d"], "revealed": qid in g["r"]}
    return out


def _answer_text(q: Dict[str, Any]) -> str:
    a = q.get("answer", {})
    if a.get("type") == "choice":
        ch = a.get("choices", [])
        i = int(a.get("correct", 0))
        return ch[i] if 0 <= i < len(ch) else ""
    return str(a.get("value", ""))


@prep_app.post("/api/questions/{qid}/hint")
async def hint(qid: str, req: Request) -> Dict[str, Any]:
    q = get_q(qid)
    hints = q.get("hints", [])
    n = to_int((await body(req)).get("n"), "hint number", default=1)
    if n < 1 or n > len(hints):
        raise HTTPException(400, "No such hint.")
    u = current_user(req)
    if u:
        row = progress(u["id"], qid, q["difficulty"])
        if n > row["hints"] + 1:
            raise HTTPException(400, "Open the hints in order.")
        if n > row["hints"]:
            store.run("UPDATE progress SET hints=? WHERE user_id=? AND qid=? AND hints<?", (n, u["id"], qid, n))
    return {"hint": hints[n - 1], "n": n, "of": len(hints)}


def _followup_ok(u: Optional[Dict[str, Any]], g: Optional[Dict[str, Any]], q: Dict[str, Any]) -> bool:
    """A follow-up needs its parent solved or revealed (by this user, or recorded in this guest's signed cookie)."""
    par = q.get("parent")
    if not par:
        return True
    if u:
        r = store.q1("SELECT solved_at, revealed_at FROM progress WHERE user_id=? AND qid=?", (u["id"], par))
        return bool(r and (r["solved_at"] or r["revealed_at"]))
    return par in (g or {}).get("d", []) or par in (g or {}).get("r", [])


def _full_reveal(q: Dict[str, Any]) -> Dict[str, Any]:
    return {"explanation": q.get("explanation", ""), "answer_text": _answer_text(q),
            "followups": [{"id": f, "title": content.questions[f].get("title", f)} for f in q.get("followup_ids", [])]}


DUP_WINDOW = 3.0   # seconds: the same wrong answer re-sent this fast (double click, Enter spam) is one attempt


@prep_app.post("/api/questions/{qid}/check")
async def check(qid: str, req: Request, resp: Response) -> Dict[str, Any]:
    q = get_q(qid)
    u = current_user(req)
    limit(f"check:{u['id'] if u else client_ip(req)}", 40, 60)
    d = await body(req)
    raw = d.get("answer", "")
    if isinstance(raw, (dict, list)):
        raw = ""
    msg = validate_answer(raw, q.get("answer", {}))
    if msg:                       # empty or not a number: tell the student, do not count an attempt
        raise HTTPException(400, msg)
    key = str(raw).strip().lower()[:80]
    g = None if u else guest_load(req)
    if not _followup_ok(u, g, q):
        raise HTTPException(403, "Solve the main question first to unlock this follow-up.")
    ok = check_answer(raw, q.get("answer", {}))
    out: Dict[str, Any] = {"correct": ok}
    now = time.time()
    if u:
        row = progress(u["id"], qid, q["difficulty"])
        if row["revealed_at"]:
            out["revealed"] = True            # solution was shown first: can retype it, but it earns and counts nothing
            out["points"] = 0
        elif row["solved_at"]:
            out["already_solved"] = True      # idempotent: same answer again returns the original result
            out["points"] = row["points"]
        elif ok:
            pts = question_points(q["difficulty"], row["hints"], row["attempts"])
            won = store.run_rc("UPDATE progress SET solved_at=?, points=?, difficulty=? WHERE user_id=? AND qid=? "
                               "AND solved_at IS NULL AND revealed_at IS NULL", (now, pts, q["difficulty"], u["id"], qid))
            if won:
                out["points"] = pts
            else:
                out["already_solved"] = True
                out["points"] = (store.q1("SELECT points FROM progress WHERE user_id=? AND qid=?", (u["id"], qid)) or {"points": 0})["points"]
        else:
            # one atomic statement: count the wrong answer unless it repeats the previous one inside the duplicate window
            # (double click) or the problem got solved/revealed meanwhile. Safe across serverless instances.
            hit = store.q1("UPDATE progress SET attempts=attempts+1, last_ans=?, last_at=? WHERE user_id=? AND qid=? "
                           "AND solved_at IS NULL AND revealed_at IS NULL "
                           "AND NOT (last_ans=? AND last_at IS NOT NULL AND ?-last_at<?) RETURNING attempts",
                           (key, now, u["id"], qid, key, now, DUP_WINDOW))
            if hit:
                att = hit["attempts"]
            else:
                out["duplicate"] = True       # double submit: not counted again
                att = row["attempts"]
            out["attempts"] = att
            out["can_reveal"] = att >= UNLOCK_ATTEMPTS
        if ok:
            out["stats"] = user_stats(u["id"])
    else:
        assert g is not None
        if ok:
            if qid not in g["d"] and qid not in g["r"]:
                g["d"].append(qid)
        else:
            last = g.get("l")
            if isinstance(last, list) and len(last) == 3 and last[0] == qid and last[1] == key and now - float(last[2]) < DUP_WINDOW:
                out["duplicate"] = True
            else:
                g["w"][qid] = g["w"].get(qid, 0) + 1
                g["l"] = [qid, key, now]
            out["attempts"] = g["w"].get(qid, 0)
            out["can_reveal"] = g["w"].get(qid, 0) >= UNLOCK_ATTEMPTS
        guest_save(resp, req, g)
    if ok:
        out.update(_full_reveal(q))
    return out


@prep_app.post("/api/questions/{qid}/reveal")
async def reveal(qid: str, req: Request, resp: Response) -> Dict[str, Any]:
    q = get_q(qid)
    u = current_user(req)
    g = None if u else guest_load(req)
    if not _followup_ok(u, g, q):
        raise HTTPException(403, "Solve the main question first to unlock this follow-up.")
    need = f"Give it a few real attempts first ({UNLOCK_ATTEMPTS} wrong answers unlocks the solution)."
    if u:
        row = progress(u["id"], qid, q["difficulty"])
        if not row["solved_at"] and not row["revealed_at"]:
            if row["attempts"] < UNLOCK_ATTEMPTS:
                raise HTTPException(403, need)
            store.run("UPDATE progress SET revealed_at=? WHERE user_id=? AND qid=? AND solved_at IS NULL AND revealed_at IS NULL",
                      (time.time(), u["id"], qid))
    else:
        assert g is not None
        if qid not in g["d"] and qid not in g["r"]:
            if g["w"].get(qid, 0) < UNLOCK_ATTEMPTS:
                raise HTTPException(403, need)
            g["r"].append(qid)    # revealed: its follow-ups open, but it never counts as solved
            guest_save(resp, req, g)
    return _full_reveal(q)


# ---------------------------------------------------------------- static content
@prep_app.get("/api/lessons")
def lessons() -> Dict[str, Any]:
    return {"lessons": content.public_lessons()}


@prep_app.get("/api/bestof")
def bestof() -> Dict[str, Any]:
    out = dict(content.bestof)
    groups = []
    for g in out.get("groups", []):
        groups.append({"topic": g["topic"], "items": [content.summary(content.questions[i]) for i in g["ids"] if i in content.questions]})
    out["groups"] = groups
    return out


@prep_app.get("/api/primer")
def primer() -> Dict[str, Any]:
    return {"primer": content.options_primer}


@prep_app.get("/api/programs")
def programs() -> Dict[str, Any]:
    return content.programs


@prep_app.get("/api/resources")
def resources() -> Dict[str, Any]:
    return content.resources


@prep_app.get("/api/firms")
def firms() -> Dict[str, Any]:
    return content.firms


@prep_app.get("/api/firm-types")
def firm_types() -> Dict[str, Any]:
    return content.firm_types


@prep_app.get("/api/competitions")
def competitions() -> Dict[str, Any]:
    return content.competitions


@prep_app.get("/api/guide")
def guide() -> Dict[str, Any]:
    return content.guide


@prep_app.get("/api/fermi")
def fermi() -> Dict[str, Any]:
    # the truth is sent with the question: this game scores locally and is for practice, not the leaderboard
    return {"questions": content.fermi}


# ---------------------------------------------------------------- leaderboards
BOARDS = {
    "solved": ("Problems solved", "COUNT(*)", "FROM progress p JOIN users u ON u.id=p.user_id WHERE p.solved_at IS NOT NULL AND p.revealed_at IS NULL"),
    "difficulty": ("Difficulty points", "SUM(p.difficulty)", "FROM progress p JOIN users u ON u.id=p.user_id WHERE p.solved_at IS NOT NULL AND p.revealed_at IS NULL"),
}


BOARD_TITLES = {"solved": "Problems solved", "difficulty": "Difficulty points", "overall": "Overall score",
                "zetamac": "Zetamac (arithmetic)", "audio": "Audio arithmetic"}
BOARD_EMPTY = {
    "solved": "Nobody has solved a problem yet. Solve one and you are first on the board.",
    "difficulty": "No points yet. Solve a problem and claim the top spot.",
    "overall": "No scores yet. Solve a problem or play a game to claim the top spot.",
    "zetamac": "No scores yet. Play the default 120 second game while logged in to get on this board.",
    "audio": "No scores yet. Play the default 120 second audio game while logged in to get on this board.",
}


def board_rows(board: str) -> List[Dict[str, Any]]:
    if board in BOARDS:
        _, agg, frm = BOARDS[board]
        rows = store.q(f"SELECT u.id uid, u.display_name name, {agg} score {frm} AND u.hidden=0 AND u.verified=1 "
                       "GROUP BY u.id ORDER BY score DESC, MIN(p.solved_at) ASC LIMIT 200")
    elif board in ("zetamac", "audio"):
        mode = "visual" if board == "zetamac" else "audio"
        rows = store.q("SELECT u.id uid, u.display_name name, MAX(z.score) score FROM zeta_runs z JOIN users u ON u.id=z.user_id "
                       "WHERE z.mode=? AND z.is_default=1 AND u.hidden=0 AND u.verified=1 GROUP BY u.id "
                       "ORDER BY score DESC, MIN(z.created) ASC LIMIT 200", (mode,))
    elif board == "overall":
        # one query (no per-user round trips): problem points + 2 x best counted game score in each mode
        rows = store.q("SELECT u.id AS uid, u.display_name AS name, "
                       "COALESCE((SELECT SUM(p.points) FROM progress p WHERE p.user_id=u.id AND " + PROPER.replace("solved_at", "p.solved_at").replace("revealed_at", "p.revealed_at") + "),0) "
                       "+ 2*(COALESCE((SELECT MAX(z.score) FROM zeta_runs z WHERE z.user_id=u.id AND z.mode='visual' AND z.is_default=1),0) "
                       "+ COALESCE((SELECT MAX(z.score) FROM zeta_runs z WHERE z.user_id=u.id AND z.mode='audio' AND z.is_default=1),0)) AS score "
                       "FROM users u WHERE u.hidden=0 AND u.verified=1 ORDER BY u.id")
        out = [{"uid": r["uid"], "name": r["name"], "score": int(r["score"])} for r in rows if int(r["score"]) > 0]
        return sorted(out, key=lambda r: -r["score"])[:200]
    else:
        raise HTTPException(404, "No such leaderboard.")
    return [dict(r) for r in rows]


@prep_app.get("/api/leaderboard/{board}")
def leaderboard(board: str, req: Request) -> Dict[str, Any]:
    u = current_user(req)
    rows = board_rows(board)
    out, mine = [], None
    for i, r in enumerate(rows):
        row = {"rank": i + 1, "name": r["name"], "score": r["score"], "me": bool(u and r["uid"] == u["id"])}
        if row["me"]:
            mine = row
        if i < 100:
            out.append(row)
    return {"board": board, "rows": out, "me": mine, "title": BOARD_TITLES.get(board, board), "empty": BOARD_EMPTY.get(board, ""),
            "kind": "game" if board in ("zetamac", "audio") else "questions"}


# ---------------------------------------------------------------- zetamac / audio runs
DEFAULT_SETTINGS = {"add": True, "sub": True, "mul": True, "div": True,
                    "add_left": [2, 100], "add_right": [2, 100], "mul_left": [2, 12], "mul_right": [2, 100]}
DEFAULT_DURATION = 120


def is_default(settings: Dict[str, Any], duration: int) -> bool:
    return duration == DEFAULT_DURATION and not settings.get("decimal") and all(settings.get(k) == v for k, v in DEFAULT_SETTINGS.items())


ZETA_MIN_GAP = 0.3         # seconds between two answers (the fastest humans sit near 0.5)
ZETA_MAX_RATE = 1.6        # answers per second over a whole run (top human scores are about 0.8 per second)
ZETA_WINDOWS = ((10, 4.0), (30, 13.0))   # any run of n answers cannot span fewer than this many seconds
ZETA_MAX_TIMES = 400
ZETA_PENDING_MAX = 3       # open runs per user; starting a fourth discards the oldest


def zeta_plausible(score: int, times: List[float], dur: int, elapsed: float) -> List[str]:
    """Server-side plausibility checks on a claimed run. Returns flags (empty = looks human). The browser's score is only a
    count of its own timestamps, so everything here is about whether those timestamps could come from a person."""
    flags: List[str] = []
    if elapsed < dur - 2 or elapsed > dur + 45:
        flags.append("timing")                       # the run must take about as long as the server saw it take
    if score != len(times):
        flags.append("pacing")
    if times:
        if times[0] < 0.35 or times[-1] > dur + 1.5 or times[-1] > elapsed + 1.5:
            flags.append("pacing")                   # answers cannot be timestamped later than the server saw the run last
        if any(b - a < ZETA_MIN_GAP for a, b in zip(times, times[1:])) or any(t2 < t1 for t1, t2 in zip(times, times[1:])):
            flags.append("pacing")
        for n, span in ZETA_WINDOWS:
            if len(times) >= n and any(times[i + n - 1] - times[i] < span for i in range(len(times) - n + 1)):
                flags.append("rate")
                break
        if len(times) >= 25:
            gaps = [b - a for a, b in zip(times, times[1:])]
            mean = sum(gaps) / len(gaps)
            sd = math.sqrt(sum((g - mean) ** 2 for g in gaps) / len(gaps))
            if sd < 0.05 * max(mean, 0.1):
                flags.append("uniform")              # evenly spaced like a timer, not like a person
    if score > dur * ZETA_MAX_RATE:
        flags.append("rate")
    return sorted(set(flags))


@prep_app.post("/api/zeta/start")
async def zeta_start(req: Request) -> Dict[str, Any]:
    u = current_user(req)
    limit(f"zeta-start:{u['id'] if u else client_ip(req)}", 60, 3600)
    d = await body(req)
    mode = d.get("mode") if d.get("mode") in ("visual", "audio") else "visual"
    duration = to_int(d.get("duration"), "duration", default=DEFAULT_DURATION)
    if duration not in (30, 60, 120, 300, 600):
        raise HTTPException(400, "Bad duration.")
    settings = d.get("settings", {})
    if not isinstance(settings, dict) or len(json.dumps(settings, default=str)) > 2000:
        raise HTTPException(400, "Bad settings.")
    run_id = os.urandom(8).hex()
    if u:
        now = time.time()
        store.run("INSERT INTO zeta_pending(run_id,user_id,mode,settings,duration,started) VALUES(?,?,?,?,?,?)",
                  (run_id, u["id"], mode, json.dumps(settings), duration, now))
        # keep only the newest ZETA_PENDING_MAX open runs per user and drop stale ones (the new run is always kept)
        store.run("DELETE FROM zeta_pending WHERE user_id=? AND (started<? OR run_id NOT IN "
                  "(SELECT run_id FROM zeta_pending WHERE user_id=? ORDER BY started DESC LIMIT ?))",
                  (u["id"], now - 3600, u["id"], ZETA_PENDING_MAX))
    return {"run_id": run_id, "saving": bool(u)}


@prep_app.post("/api/zeta/submit")
async def zeta_submit(req: Request) -> Dict[str, Any]:
    u = need_user(req)
    d = await body(req)
    raw_times = d.get("times", [])
    if not isinstance(raw_times, list):
        raise HTTPException(400, "Bad times.")
    try:
        score = int(d.get("score", 0))
        times = [float(t) for t in raw_times[:ZETA_MAX_TIMES + 1]]
    except (TypeError, ValueError, OverflowError):
        raise HTTPException(400, "Bad score or times.")
    # claim the run atomically: only one submit (from any instance) can ever consume it
    row = store.q1("DELETE FROM zeta_pending WHERE run_id=? AND user_id=? RETURNING *", (str(d.get("run_id", ""))[:40], u["id"]))
    if not row:
        raise HTTPException(400, "Unknown or expired run.")
    elapsed = time.time() - row["started"]
    dur = row["duration"]
    problems = zeta_plausible(score, times, dur, elapsed) if all(math.isfinite(t) for t in times) else ["pacing"]
    if len(raw_times) > ZETA_MAX_TIMES or score < 0:
        problems = sorted(set(problems) | {"rate"})
    settings = json.loads(row["settings"] or "{}")
    default = is_default(settings, dur) and not problems
    store.run("INSERT INTO zeta_runs(user_id,mode,settings,is_default,score,duration,created,voice) VALUES(?,?,?,?,?,?,?,?)",
              (u["id"], row["mode"], row["settings"], 1 if default else 0, score if not problems else 0, dur, time.time(),
               1 if d.get("voice") else 0))
    best = zeta_best(u["id"], row["mode"])
    return {"ok": not problems, "flags": problems, "score": score, "best": best, "counted": default}


@prep_app.get("/api/zeta/mine")
def zeta_mine(req: Request) -> Dict[str, Any]:
    u = need_user(req)
    runs = store.q("SELECT id, mode, score, duration, is_default, created, voice FROM zeta_runs WHERE user_id=? ORDER BY created DESC LIMIT 200",
                   (u["id"],))
    return {"runs": [dict(r) for r in runs], "best": {"visual": zeta_best(u["id"], "visual"), "audio": zeta_best(u["id"], "audio")}}


# ---------------------------------------------------------------- assessments (OA), see oa.py
prep_app.include_router(oa.build_router(sys.modules[__name__]), prefix="/api/oa")


# ---------------------------------------------------------------- admin
@prep_app.post("/api/admin/reload")
def admin_reload(req: Request) -> Dict[str, Any]:
    if not ADMIN_TOKEN or req.headers.get("x-admin-token") != ADMIN_TOKEN:
        raise HTTPException(403, "No.")
    content.reload()
    return {"ok": True, "questions": len(content.order), "firms": len(content.firms.get("firms", [])),
            "competitions": len(content.competitions.get("competitions", []))}


@prep_app.get("/api/admin/whoami")
def admin_whoami(req: Request) -> Dict[str, Any]:
    """Deploy check: shows which address the server derives for you and the raw forwarding headers (admin token only)."""
    if not ADMIN_TOKEN or not hmac.compare_digest(req.headers.get("x-admin-token", ""), ADMIN_TOKEN):
        raise HTTPException(403, "No.")
    return {"client_ip": client_ip(req), "trusted_hops": TRUSTED_HOPS, "trust_proxy": TRUST_PROXY,
            "x_forwarded_for": req.headers.get("x-forwarded-for"), "x_forwarded_proto": req.headers.get("x-forwarded-proto"),
            "peer": req.client.host if req.client else None, "x_real_ip": req.headers.get("x-real-ip"),
            "client_ip_header": CLIENT_IP_HEADER or None, "path": req.url.path, "backend": "postgres" if store.using_pg() else "sqlite"}


# ---------------------------------------------------------------- never leak a traceback
@prep_app.exception_handler(Exception)
async def _unhandled(req: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error on %s", req.url.path)
    return JSONResponse({"detail": "Something went wrong on our side. Please try again."}, status_code=500)
