"""Storage for Delta Prep accounts, progress and Zetamac runs.

Two backends behind one tiny API (q, q1, run, run_rc):
  * SQLite (default, a file or :memory:), exactly as before.
  * Postgres when PREP_DATABASE_URL is set (Supabase pooler URL, transaction mode, port 6543). Used on Vercel.

Application SQL is written once, in the portable subset both engines accept (ON CONFLICT ... DO NOTHING/UPDATE, RETURNING,
`?` placeholders). `translate()` adapts it for Postgres: placeholders, INSERT OR IGNORE / OR REPLACE, json_extract.
Nothing relies on per-process state: serverless instances do not share memory, so every compare-and-set, counter and rate
limit lives in SQL (single statements, or optimistic updates with a rowcount check), never in a Python lock.
"""
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BASE = Path(__file__).resolve().parent
DB_PATH = os.getenv("PREP_DB") or ("/data/prep/prep.db" if Path("/data").is_dir() else str(BASE / "data" / "prep.db"))
PG_URL = os.getenv("PREP_DATABASE_URL", "").strip()
_lock = threading.RLock()          # guards this process's single connection only; correctness never depends on it

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  created REAL NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  is_admin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS codes(
  email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires REAL NOT NULL, tries INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS progress(
  user_id INTEGER NOT NULL, qid TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, hints INTEGER NOT NULL DEFAULT 0,
  first_seen REAL, solved_at REAL, revealed_at REAL,
  difficulty INTEGER NOT NULL DEFAULT 1, points INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, qid)
);
CREATE INDEX IF NOT EXISTS progress_user ON progress(user_id);
CREATE TABLE IF NOT EXISTS zeta_pending(
  run_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, mode TEXT NOT NULL,
  settings TEXT NOT NULL, duration INTEGER NOT NULL, started REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS zeta_pending_user ON zeta_pending(user_id, started);
CREATE TABLE IF NOT EXISTS zeta_runs(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, mode TEXT NOT NULL,
  settings TEXT NOT NULL, is_default INTEGER NOT NULL, score INTEGER NOT NULL,
  duration INTEGER NOT NULL, created REAL NOT NULL, voice INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS zeta_user ON zeta_runs(user_id);
CREATE TABLE IF NOT EXISTS oa_codes(
  code TEXT PRIMARY KEY, spec TEXT NOT NULL, problems TEXT NOT NULL, preset INTEGER NOT NULL DEFAULT 0,
  creator INTEGER, created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS oa_attempts(
  id TEXT PRIMARY KEY, user_id INTEGER, code TEXT NOT NULL, started REAL NOT NULL,
  cur INTEGER NOT NULL DEFAULT 0, cur_start REAL NOT NULL, status TEXT NOT NULL DEFAULT 'active',
  answers TEXT NOT NULL DEFAULT '[]', score REAL, grade TEXT, correct INTEGER, time_used REAL, finished REAL,
  is_retake INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS oa_att_code ON oa_attempts(code, status);
CREATE INDEX IF NOT EXISTS oa_att_user ON oa_attempts(user_id);
CREATE TABLE IF NOT EXISTS rate_hits(k TEXT NOT NULL, ts REAL NOT NULL);
CREATE INDEX IF NOT EXISTS rate_hits_k ON rate_hits(k, ts);
"""

# ---------------------------------------------------------------- dialect adapter (SQLite flavored SQL -> Postgres)
PK = {"users": ("id",), "codes": ("email",), "progress": ("user_id", "qid"), "zeta_pending": ("run_id",),
      "zeta_runs": ("id",), "oa_codes": ("code",), "oa_attempts": ("id",)}
SERIAL_TABLES = ("users", "zeta_runs")     # inserts into these return the new id (lastrowid on SQLite, RETURNING id on Postgres)

_OR_RE = re.compile(r"^\s*INSERT\s+OR\s+(IGNORE|REPLACE)\s+INTO\s+(\w+)\s*\(([^)]*)\)(.*)$", re.I | re.S)
_JSON_RE = re.compile(r"json_extract\(\s*([\w.]+)\s*,\s*'\$\.(\w+)'\s*\)", re.I)


def _placeholders(sql: str) -> str:
    """? -> %s outside string literals; a literal % becomes %% (psycopg treats % as special)."""
    out, quote = [], False
    for ch in sql:
        if ch == "'":
            quote = not quote
            out.append(ch)
        elif ch == "%":
            out.append("%%")
        elif ch == "?" and not quote:
            out.append("%s")
        else:
            out.append(ch)
    return "".join(out)


PG_SCHEMA = "prep"      # every table lives in its own schema, so a shared Supabase project's other tables are never touched
_TABLES = "users|codes|progress|zeta_pending|zeta_runs|oa_codes|oa_attempts|rate_hits"
_QUAL_RE = re.compile(rf"\b(FROM|JOIN|INTO|UPDATE)\s+({_TABLES})\b", re.I)


def translate(sql: str) -> str:
    m = _OR_RE.match(sql)
    if m:
        kind, table, cols, rest = m.group(1).upper(), m.group(2), m.group(3), m.group(4)
        sql = f"INSERT INTO {table}({cols}){rest.rstrip().rstrip(';')}"
        if kind == "IGNORE":
            sql += " ON CONFLICT DO NOTHING"
        else:
            pk = PK[table.lower()]
            sets = ", ".join(f"{c.strip()}=EXCLUDED.{c.strip()}" for c in cols.split(",") if c.strip() not in pk)
            sql += f" ON CONFLICT({', '.join(pk)}) DO UPDATE SET {sets}"
    sql = _JSON_RE.sub(lambda m: f"(({m.group(1)}::json->>'{m.group(2)}')::double precision)", sql)
    # qualify tables outside string literals (search_path is unreliable behind a transaction-mode pooler)
    parts = sql.split("'")
    sql = "'".join(_QUAL_RE.sub(lambda m: f"{m.group(1)} {PG_SCHEMA}.{m.group(2)}", p) if i % 2 == 0 else p for i, p in enumerate(parts))
    return _placeholders(sql)


def _returning_id(sql: str) -> bool:
    m = re.match(r"^\s*INSERT\s+INTO\s+(\w+)", sql, re.I)
    return bool(m and m.group(1).lower() in SERIAL_TABLES and not re.search(r"\bRETURNING\b", sql, re.I))


# ---------------------------------------------------------------- connections
_conn: Any = None
_conn_kind = ""                     # "sqlite" | "pg"
_pg_url = PG_URL
_schema_done = False


def using_pg() -> bool:
    return bool(_pg_url)


def pg_schema_sql() -> str:
    return (BASE / "schema_pg.sql").read_text(encoding="utf-8")


def _pg_connect(url: str) -> Any:
    import psycopg
    from psycopg.rows import dict_row
    # autocommit: every statement is its own transaction (one round trip). prepare_threshold=None: no server-side prepared
    # statements, required by Supabase's transaction-mode pooler (port 6543).
    return psycopg.connect(url, autocommit=True, prepare_threshold=None, row_factory=dict_row, connect_timeout=10)


def ensure_schema(url: Optional[str] = None) -> None:
    """Create/upgrade the `prep` Postgres schema and its tables. Idempotent, additive only (never drops or alters anything
    outside schema prep); an advisory lock serializes concurrent cold starts."""
    c = _pg_connect(url or _pg_url)
    try:
        with c.transaction():
            c.execute("SELECT pg_advisory_xact_lock(727274)")
            c.execute(pg_schema_sql())
    finally:
        c.close()


def conn() -> Any:
    global _conn, _conn_kind
    if _conn is None:
        if _pg_url:
            _conn, _conn_kind = _pg_connect(_pg_url), "pg"
        else:
            Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True) if DB_PATH != ":memory:" else None
            c = sqlite3.connect(DB_PATH, check_same_thread=False, isolation_level=None)
            c.row_factory = sqlite3.Row
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA foreign_keys=ON")
            c.executescript(SCHEMA)
            _migrate(c)
            _conn, _conn_kind = c, "sqlite"
    return _conn


def _migrate(c: sqlite3.Connection) -> None:
    """Additive, idempotent column/index migrations for SQLite databases created by older versions."""
    cols = {r["name"] for r in c.execute("PRAGMA table_info(progress)")}
    if "last_ans" not in cols:
        c.execute("ALTER TABLE progress ADD COLUMN last_ans TEXT")
    if "last_at" not in cols:
        c.execute("ALTER TABLE progress ADD COLUMN last_at REAL")
    try:   # one active assessment per user and code, enforced by the database (a double click cannot start two)
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS oa_active_one ON oa_attempts(user_id, code) WHERE status='active' AND user_id IS NOT NULL")
    except sqlite3.DatabaseError:
        pass


def _drop_conn() -> None:
    global _conn
    if _conn is not None:
        try:
            _conn.close()
        except Exception:
            pass
    _conn = None


def reset_for_tests(path: str) -> None:
    """Fresh empty database. With PREP_TEST_PG_URL set, tests run against that Postgres (tables emptied), else a new SQLite file."""
    global DB_PATH, _pg_url
    _drop_conn()
    test_pg = os.getenv("PREP_TEST_PG_URL", "").strip()
    if test_pg:
        _pg_url = test_pg
        ensure_schema(test_pg)
        conn().execute("TRUNCATE " + ", ".join(f"{PG_SCHEMA}.{t}" for t in _TABLES.split("|")) + " RESTART IDENTITY")
    else:
        _pg_url = ""
        DB_PATH = path


def _run(sql: str, args: tuple, mode: str) -> Any:
    """mode: 'all' rows | 'rc' rowcount | 'id' lastrowid. One reconnect and one schema repair are allowed per call."""
    global _schema_done
    repaired = False
    with _lock:
        for attempt in range(3):
            c = conn()
            try:
                if _conn_kind == "pg":
                    s = translate(sql)
                    want_id = mode == "id" and _returning_id(sql)
                    if want_id:
                        s += " RETURNING id"
                    cur = c.execute(s, args)
                    if mode == "all":
                        return cur.fetchall()
                    if mode == "rc":
                        return cur.rowcount
                    return cur.fetchone()["id"] if want_id else 0
                cur = c.execute(sql, args)
                return cur.fetchall() if mode == "all" else (cur.rowcount if mode == "rc" else cur.lastrowid)
            except Exception as e:
                if _conn_kind != "pg":
                    raise
                import psycopg
                if isinstance(e, (psycopg.errors.UndefinedTable, psycopg.errors.UndefinedColumn, psycopg.errors.InvalidSchemaName)) and not repaired:
                    repaired = True          # first request on a fresh database: build the schema, then retry
                    ensure_schema()
                    continue
                if isinstance(e, (psycopg.OperationalError, psycopg.InterfaceError)) and attempt < 2:
                    _drop_conn()             # frozen instance whose pooled connection was closed: reconnect once
                    continue
                raise
    raise RuntimeError("unreachable")


def q(sql: str, args: tuple = ()) -> List[Any]:
    """Run any statement; returns its rows (SELECT, or INSERT/UPDATE/DELETE ... RETURNING)."""
    return _run(sql, tuple(args), "all")


def q1(sql: str, args: tuple = ()) -> Optional[Any]:
    rows = q(sql, args)
    return rows[0] if rows else None


def run(sql: str, args: tuple = ()) -> int:
    """Execute; returns the new row id for inserts into users / zeta_runs, else 0 or lastrowid."""
    return _run(sql, tuple(args), "id")


def run_rc(sql: str, args: tuple = ()) -> int:
    """Like run() but returns the number of rows changed (for compare-and-set updates)."""
    return _run(sql, tuple(args), "rc")


# ---------------------------------------------------------------- rate limits (in the database, shared by every instance)
def rate_wait(key: str, n: int, per: float, now: Optional[float] = None) -> float:
    """Seconds until `key` may act again (0 when it is under n hits in `per` seconds). Does not record a hit."""
    t = now if now is not None else time.time()
    r = q1("SELECT COUNT(*) AS c, MIN(ts) AS m FROM rate_hits WHERE k=? AND ts>?", (key, t - per))
    if r and r["c"] >= n:
        return max(1.0, float(r["m"]) + per - t)
    return 0.0


def rate_hit(key: str, now: Optional[float] = None) -> None:
    run("INSERT INTO rate_hits(k,ts) VALUES(?,?)", (key, now if now is not None else time.time()))


def rate_take(key: str, n: int, per: float) -> float:
    """Atomic check-and-record in one statement. Returns 0 when the hit was recorded, else the seconds to wait."""
    t = time.time()
    if secrets.randbelow(50) == 0:
        run("DELETE FROM rate_hits WHERE ts<?", (t - 7200,))      # windows are at most an hour
    got = run_rc("INSERT INTO rate_hits(k,ts) SELECT CAST(? AS TEXT), CAST(? AS DOUBLE PRECISION) "
                 "WHERE (SELECT COUNT(*) FROM rate_hits WHERE k=? AND ts>?) < ?", (key, t, key, t - per, n))
    return 0.0 if got else max(1.0, rate_wait(key, n, per, t) or 1.0)


def housekeeping() -> None:
    """Delete expired scratch rows (called from the health check, which a cron pings)."""
    t = time.time()
    run("DELETE FROM rate_hits WHERE ts<?", (t - 7200,))
    run("DELETE FROM codes WHERE expires<?", (t - 3600,))
    run("DELETE FROM zeta_pending WHERE started<?", (t - 7200,))


# ---- passwords and codes ----
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(password.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${h.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt, h = stored.split("$")
        got = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2 ** 14, r=8, p=1, dklen=32)
        return hmac.compare_digest(got.hex(), h)
    except Exception:
        return False


def hash_code(email: str, code: str) -> str:
    return hashlib.sha256(f"{email}:{code}".encode()).hexdigest()


def new_code(email: str, ttl: int = 900) -> str:
    code = f"{secrets.randbelow(10 ** 6):06d}"
    run("INSERT INTO codes(email,code_hash,expires,tries) VALUES(?,?,?,0) ON CONFLICT(email) DO UPDATE SET "
        "code_hash=EXCLUDED.code_hash, expires=EXCLUDED.expires, tries=0", (email, hash_code(email, code), time.time() + ttl))
    return code


def check_code(email: str, code: str) -> bool:
    """Atomic: the try counter is incremented in the same statement that checks it, so parallel guesses cannot exceed 8."""
    row = q1("UPDATE codes SET tries=tries+1 WHERE email=? AND expires>=? AND tries<8 RETURNING code_hash", (email, time.time()))
    if not row:
        return False
    if hmac.compare_digest(row["code_hash"], hash_code(email, code.strip())):
        run("DELETE FROM codes WHERE email=?", (email,))
        return True
    return False
