"""Simulated Online Assessment (OA) mode for Delta Prep.

A code fixes an assessment: a spec (difficulty range, count, seconds per problem, topics, familiar/new mix, seed) and a
frozen snapshot of the problems drawn for it. Anyone with the code gets the identical set and timing. The problem pool is
the public question bank plus the hidden bank (data/hidden.json), which is only ever reachable through this module.

Server-side rules: one submission per problem, the per-problem deadline lives in SQLite (never trusted from the browser),
only the current problem is ever sent, no correctness feedback until the attempt is finished.
"""
import hashlib
import json
import math
import random
import re
import secrets
import time
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, HTTPException, Request
from itsdangerous import BadSignature, URLSafeTimedSerializer

from . import store
from .checker import answer_format, check_answer
from .content import content

GRACE = 3.0                       # seconds of network slack after a problem deadline
N_RANGE = (1, 20)
SEC_RANGE = (30, 900)
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def now() -> float:  # tests monkeypatch this
    return time.time()


PRESETS = [
    {"code": "WARMUP", "name": "Warm-up", "blurb": "A gentle start. Five approachable problems.",
     "spec": {"lo": 1, "hi": 4, "n": 5, "sec": 90, "topics": [], "mix": 0.5, "seed": 20260101}},
    {"code": "STANDARD", "name": "Standard", "blurb": "The benchmark. Eight problems from easy to hard.",
     "spec": {"lo": 3, "hi": 7, "n": 8, "sec": 120, "topics": [], "mix": 0.5, "seed": 20260202}},
    {"code": "GAUNTLET", "name": "Gauntlet", "blurb": "Twelve problems, the top end of the scale.",
     "spec": {"lo": 5, "hi": 10, "n": 12, "sec": 150, "topics": [], "mix": 0.5, "seed": 20260303}},
]
PRESET_BY_CODE = {p["code"]: p for p in PRESETS}

# Problems whose statement leans on something the UI cannot show are never drawn.
_NEEDS_DATA = re.compile(
    r"\b(attached|spreadsheet|csv|data ?set|data file|download|following (table|figure|image|diagram|picture|plot|chart)"
    r"|(table|figure|image|diagram|picture|plot|chart|graph) (below|above|shown|attached)|see (the )?(table|figure|image|diagram|picture|plot|chart))\b"
    r"|!\[|<img", re.I)


def eligible(q: Dict[str, Any]) -> bool:
    if q.get("oa_exclude") or q.get("skip") or "needs-data" in (q.get("tags") or []):
        return False
    if not q.get("statement") or not q.get("answer") or not q.get("explanation"):
        return False
    return not _NEEDS_DATA.search(q["statement"])


def pools() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    pub = [content.questions[i] for i in content.order if i in content.questions and eligible(content.questions[i])]
    hid = [q for q in content.hidden.values() if eligible(q)]
    return sorted(pub, key=lambda q: q["id"]), sorted(hid, key=lambda q: q["id"])


def known_topics() -> List[str]:
    pub, hid = pools()
    cnt: Dict[str, int] = {}
    for q in pub + hid:
        if q.get("topic"):
            cnt[q["topic"]] = cnt.get(q["topic"], 0) + 1
    return sorted(cnt, key=lambda t: (-cnt[t], t))


# ---------------------------------------------------------------- spec, code, generation
def canon(spec: Dict[str, Any]) -> Dict[str, Any]:
    return {"v": 1, "lo": int(spec["lo"]), "hi": int(spec["hi"]), "n": int(spec["n"]), "sec": int(spec["sec"]),
            "topics": sorted(set(spec.get("topics") or [])), "mix": round(float(spec.get("mix", 0.5)), 2), "seed": int(spec["seed"])}


def code_for(spec: Dict[str, Any], salt: int = 0) -> str:
    raw = json.dumps(canon(spec), sort_keys=True) + (f"#{salt}" if salt else "")
    d = hashlib.sha256(raw.encode()).digest()
    num = int.from_bytes(d[:5], "big")
    return "".join(ALPHABET[(num >> (5 * i)) & 31] for i in range(6))


def parse_spec(d: Dict[str, Any]) -> Dict[str, Any]:
    try:
        lo, hi = int(d.get("lo", 1)), int(d.get("hi", 10))
        n = int(d.get("n", 8))
        sec = int(round(float(d.get("seconds", d.get("sec", 120)))))
        mix = float(d.get("mix", 0.5))
    except (TypeError, ValueError, OverflowError):
        raise HTTPException(400, "Check your settings.")
    if not (1 <= lo <= hi <= 10):
        raise HTTPException(400, "Difficulty must be between 1 and 10, low to high.")
    if not (N_RANGE[0] <= n <= N_RANGE[1]):
        raise HTTPException(400, f"Pick {N_RANGE[0]} to {N_RANGE[1]} problems.")
    if not (SEC_RANGE[0] <= sec <= SEC_RANGE[1]):
        raise HTTPException(400, "Time per problem must be between 30 seconds and 15 minutes.")
    topics = d.get("topics") or []
    if not isinstance(topics, list):
        topics = []
    known = set(known_topics())
    topics = sorted({str(t) for t in topics if str(t) in known})[:12]
    return {"lo": lo, "hi": hi, "n": n, "sec": sec, "topics": topics, "mix": min(1.0, max(0.0, mix)), "seed": secrets.randbelow(2 ** 31)}


def _snap(q: Dict[str, Any], hidden: bool) -> Dict[str, Any]:
    return {"id": q["id"], "hidden": hidden, "variant_of": q.get("variant_of"), "title": q.get("title", q["id"]),
            "topic": q.get("topic"), "difficulty": int(q["difficulty"]), "statement": q["statement"], "answer": q["answer"],
            "explanation": q.get("explanation", "")}


def generate(spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Deterministic: same spec and same content give the same problems, in increasing difficulty."""
    spec = canon(spec)
    rng = random.Random(spec["seed"])
    lo, hi, n, topics = spec["lo"], spec["hi"], spec["n"], set(spec["topics"])

    def ok(q: Dict[str, Any]) -> bool:
        return lo <= q["difficulty"] <= hi and (not topics or q.get("topic") in topics)

    pub, hid = [q for q in pools()[0] if ok(q)], [q for q in pools()[1] if ok(q)]
    k = min(len(hid), int(math.floor(n * spec["mix"] + 0.5)))
    if n - k > len(pub):
        k = n - len(pub)
    if k < 0 or k > len(hid) or n > len(pub) + len(hid):
        raise ValueError("not enough problems")
    flags = [True] * k + [False] * (n - k)
    rng.shuffle(flags)
    targets = [lo + (hi - lo) * i / (n - 1) if n > 1 else (lo + hi) / 2 for i in range(n)]
    rng.shuffle(targets)
    chosen: List[Tuple[Dict[str, Any], bool]] = []
    used, blocked = set(), set()

    def pick(pool: List[Dict[str, Any]], target: float) -> Optional[Dict[str, Any]]:
        cands = [q for q in pool if q["id"] not in used and q["id"] not in blocked]
        if not cands:
            return None
        best = min(abs(q["difficulty"] - target) for q in cands)
        return rng.choice([q for q in cands if abs(q["difficulty"] - target) == best])

    for want_hidden, target in zip(flags, targets):
        q = pick(hid if want_hidden else pub, target)
        is_h = want_hidden
        if q is None:
            q = pick(pub if want_hidden else hid, target)
            is_h = not want_hidden
        if q is None:
            raise ValueError("not enough problems")
        used.add(q["id"])
        if is_h and q.get("variant_of"):
            blocked.add(q["variant_of"])
        if not is_h:
            blocked.update(h["id"] for h in hid if h.get("variant_of") == q["id"])
        chosen.append((q, is_h))
    keyed = sorted(((q["difficulty"], rng.random(), q, h) for q, h in chosen), key=lambda t: (t[0], t[1]))
    return [_snap(q, h) for _, _, q, h in keyed]


# ---------------------------------------------------------------- scoring
def grade_letter(score: float) -> str:
    for cut, g in ((97, "A+"), (90, "A"), (85, "B+"), (78, "B"), (72, "B-"), (66, "C+"), (58, "C"), (50, "C-"), (40, "D")):
        if score >= cut:
            return g
    return "F"


def score_attempt(items: List[Dict[str, Any]], answers: List[Dict[str, Any]], sec: int) -> Dict[str, Any]:
    """90 points for correctness weighted by difficulty, up to 10 for speed on the problems you got right."""
    tot = sum(it["difficulty"] for it in items) or 1
    right = fast = 0.0
    n_ok = 0
    for it, a in zip(items, answers):
        if a.get("ok"):
            n_ok += 1
            right += it["difficulty"]
            fast += it["difficulty"] * max(0.0, 1.0 - min(float(a.get("used", sec)), sec) / sec)
    score = round(90.0 * right / tot + 10.0 * fast / tot, 1)
    return {"score": score, "grade": grade_letter(score), "correct": n_ok,
            "time_used": round(sum(min(float(a.get("used", sec)), sec) for a in answers), 1)}


def pct_rank(score: float, others: List[float]) -> Optional[int]:
    if not others:
        return None
    below = sum(1 for s in others if s < score - 1e-9)
    equal = sum(1 for s in others if abs(s - score) <= 1e-9)
    return int(round(100.0 * (below + 0.5 * equal) / len(others)))


# ---------------------------------------------------------------- persistence helpers
def _spec_of(row: Any) -> Dict[str, Any]:
    return json.loads(row["spec"])


def get_code(code: str, create_preset: bool = False) -> Any:
    code = re.sub(r"[\s\-]", "", str(code or "")).upper()
    if not re.fullmatch(r"[A-Z0-9]{4,12}", code):
        raise HTTPException(404, "No such assessment.")
    row = store.q1("SELECT * FROM oa_codes WHERE code=?", (code,))
    if row is None and code in PRESET_BY_CODE and create_preset:
        spec = canon(PRESET_BY_CODE[code]["spec"])
        try:
            items = generate(spec)
        except ValueError:
            raise HTTPException(503, "This assessment is not ready yet.")
        # first writer wins; a concurrent instance drawing the same (deterministic) set is harmless
        store.run("INSERT INTO oa_codes(code,spec,problems,preset,creator,created) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                  (code, json.dumps(spec), json.dumps(items), 1, None, now()))
        row = store.q1("SELECT * FROM oa_codes WHERE code=?", (code,))
    if row is None:
        if code in PRESET_BY_CODE:
            return {"code": code, "spec": json.dumps(canon(PRESET_BY_CODE[code]["spec"])), "problems": None, "preset": 1}
        raise HTTPException(404, "No such assessment.")
    return row


def sweep() -> None:
    """Finish attempts whose whole schedule has run out (abandoned tests), so boards and percentiles are complete."""
    t = now()
    for r in store.q("SELECT a.id FROM oa_attempts a JOIN oa_codes c ON c.code=a.code WHERE a.status='active' "
                     "AND a.started + (json_extract(c.spec,'$.n') * json_extract(c.spec,'$.sec')) + ? < ?", (GRACE + 5, t)):
        _load_and_advance(r["id"])


def _load_and_advance(aid: str) -> Optional[Dict[str, Any]]:
    """Return (attempt dict, items, spec), moving past any problems whose deadline plus grace has gone.
    Optimistic: the save only applies if the attempt is still where we read it (cur, status), so two instances advancing
    the same attempt cannot both write; the loser re-reads."""
    for _ in range(4):
        row = store.q1("SELECT a.*, c.spec AS c_spec, c.problems AS c_problems FROM oa_attempts a JOIN oa_codes c ON c.code=a.code WHERE a.id=?", (aid,))
        if row is None:
            return None
        att = dict(row)
        spec, items = json.loads(att.pop("c_spec")), json.loads(att.pop("c_problems"))
        att["answers"] = json.loads(att["answers"] or "[]")
        if att["status"] != "active":
            return {"att": att, "items": items, "spec": spec}
        n, sec, t = len(items), spec["sec"], now()
        before = att["cur"]
        changed = False
        while att["cur"] < n and t > att["cur_start"] + sec + GRACE:
            dl = att["cur_start"] + sec
            att["answers"].append({"i": att["cur"], "ans": None, "ok": False, "used": sec, "st": "timeout", "start": att["cur_start"], "deadline": dl})
            att["cur"] += 1
            att["cur_start"] = dl
            changed = True
        if att["cur"] >= n:
            _finish(att, items, spec)
            changed = True
        if not changed or _save(att, before):
            return {"att": att, "items": items, "spec": spec}
    raise HTTPException(503, "Busy, please try again.")


def _save(att: Dict[str, Any], expect_cur: int) -> bool:
    """Compare-and-set write: succeeds only while the stored attempt is still active at cur == expect_cur."""
    return store.run_rc("UPDATE oa_attempts SET cur=?, cur_start=?, answers=?, status=?, score=?, grade=?, correct=?, time_used=?, finished=? "
                        "WHERE id=? AND status='active' AND cur=?",
                        (att["cur"], att["cur_start"], json.dumps(att["answers"]), att["status"], att.get("score"), att.get("grade"),
                         att.get("correct"), att.get("time_used"), att.get("finished"), att["id"], expect_cur)) > 0


def _finish(att: Dict[str, Any], items: List[Dict[str, Any]], spec: Dict[str, Any]) -> None:
    """Fill in the final score fields (in memory); the caller persists them with _save."""
    res = score_attempt(items, att["answers"], spec["sec"])
    att.update(res)
    att["status"] = "done"
    att["finished"] = att.get("finished") or min(att["cur_start"], now())


def board(code: str, viewer: Optional[int] = None) -> Dict[str, Any]:
    sweep()
    rows = store.q("SELECT a.*, u.display_name name, u.hidden uhidden, u.verified uver FROM oa_attempts a LEFT JOIN users u ON u.id=a.user_id "
                   "WHERE a.code=? AND a.status='done'", (code,))
    best: Dict[int, Any] = {}
    count: Dict[int, int] = {}
    pool: List[Tuple[Optional[int], float, str]] = []   # (user id or None, score, attempt id)
    for r in rows:
        try:
            answered = any(a.get("st") == "answered" for a in json.loads(r["answers"] or "[]"))
        except (ValueError, AttributeError):
            answered = True
        if r["user_id"] is None:
            if answered:     # blank or abandoned guest attempts must not inflate "taken" or push percentiles up
                pool.append((None, r["score"], r["id"]))
            continue
        count[r["user_id"]] = count.get(r["user_id"], 0) + 1
        b = best.get(r["user_id"])
        if b is None or (r["score"], -r["time_used"], -r["finished"]) > (b["score"], -b["time_used"], -b["finished"]):
            best[r["user_id"]] = r
    for uid, r in best.items():
        try:
            answered = any(a.get("st") == "answered" for a in json.loads(r["answers"] or "[]"))
        except (ValueError, AttributeError):
            answered = True
        if answered:
            pool.append((uid, r["score"], r["id"]))
    ranked = sorted((r for r in best.values() if not r["uhidden"] and r["uver"]), key=lambda r: (-r["score"], r["time_used"], r["finished"]))
    out = []
    for i, r in enumerate(ranked):
        others = [s for (_, s, aid) in pool if aid != r["id"]]
        out.append({"rank": i + 1, "name": r["name"], "score": r["score"], "grade": r["grade"], "time_used": r["time_used"],
                    "percentile": pct_rank(r["score"], others), "retakes": count[r["user_id"]] - 1, "is_retake": bool(r["is_retake"]),
                    "me": bool(viewer and r["user_id"] == viewer)})
    return {"rows": out, "takers": len(pool), "pool": pool}


def result_payload(att: Dict[str, Any], spec: Dict[str, Any]) -> Dict[str, Any]:
    b = board(att["code"], att["user_id"])
    others = [s for (uid, s, aid) in b["pool"] if aid != att["id"] and (att["user_id"] is None or uid != att["user_id"])]
    mine = next((r for r in b["rows"] if r["me"]), None)
    return {"score": att["score"], "grade": att["grade"], "correct": att["correct"], "n": spec["n"], "time_used": att["time_used"],
            "time_total": spec["n"] * spec["sec"], "percentile": pct_rank(att["score"], others), "others": len(others),
            "is_retake": bool(att["is_retake"]), "on_board": bool(att["user_id"]), "rank": mine["rank"] if mine else None,
            "best": mine["score"] if mine else None, "code": att["code"]}


def user_oa_stats(uid: int) -> Dict[str, Any]:
    rows = store.q("SELECT id, code, score, grade, finished, is_retake FROM oa_attempts WHERE user_id=? AND status='done' ORDER BY finished DESC", (uid,))
    if not rows:
        return {"taken": 0, "codes": 0, "best": 0, "avg": 0, "recent": []}
    sc = [r["score"] for r in rows]
    return {"taken": len(rows), "codes": len({r["code"] for r in rows}), "best": max(sc), "avg": round(sum(sc) / len(sc), 1),
            "recent": [{"id": r["id"], "code": r["code"], "score": r["score"], "grade": r["grade"], "finished": r["finished"],
                        "is_retake": bool(r["is_retake"])} for r in rows[:8]]}


def _answer_text(a: Dict[str, Any]) -> str:
    if a.get("type") == "choice":
        ch = a.get("choices", [])
        i = int(a.get("correct", 0))
        return ch[i] if 0 <= i < len(ch) else ""
    return str(a.get("value", ""))


def _user_answer_text(a: Dict[str, Any], raw: Any) -> str:
    if raw is None:
        return ""
    if a.get("type") == "choice":
        try:
            return a["choices"][int(raw)]
        except (ValueError, TypeError, IndexError, KeyError):
            return ""
    return str(raw)


# ---------------------------------------------------------------- router
def build_router(srv: Any) -> APIRouter:
    r = APIRouter()
    oa_ser = URLSafeTimedSerializer(srv.SECRET, salt="prep-oa")

    def who(req: Request) -> Tuple[Optional[Dict[str, Any]], str]:
        u = srv.current_user(req)
        return u, (f"u{u['id']}" if u else "ip" + srv.client_ip(req))

    def token_for(aid: str, uid: Optional[int]) -> str:
        return oa_ser.dumps({"a": aid, "u": uid or 0})

    def resolve(req: Request, ref: Any) -> str:
        u = srv.current_user(req)
        ref = str(ref or "")
        if "." in ref:
            try:
                p = oa_ser.loads(ref, max_age=60 * 60 * 24 * 2)
                aid, tu = str(p["a"]), int(p["u"])
            except (BadSignature, KeyError, TypeError, ValueError):
                raise HTTPException(400, "This session is not valid.")
            if tu and (not u or u["id"] != tu):
                raise HTTPException(400, "This session is not valid.")
            return aid
        row = store.q1("SELECT user_id FROM oa_attempts WHERE id=?", (ref,)) if re.fullmatch(r"[0-9a-f]{20}", ref) else None
        if not row or not u or row["user_id"] != u["id"]:
            raise HTTPException(400, "This session is not valid.")
        return ref

    def info(row: Any, viewer: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        spec = _spec_of(row)
        preset = PRESET_BY_CODE.get(row["code"])
        b = board(row["code"], viewer["id"] if viewer else None)
        out: Dict[str, Any] = {"code": row["code"], "preset": bool(preset), "name": preset["name"] if preset else None,
                               "blurb": preset["blurb"] if preset else None, "n": spec["n"], "seconds": spec["sec"], "lo": spec["lo"],
                               "hi": spec["hi"], "topics": spec["topics"], "taken": b["takers"],
                               "top": ({"name": b["rows"][0]["name"], "score": b["rows"][0]["score"]} if b["rows"] else None)}
        if viewer:
            mine = next((x for x in b["rows"] if x["me"]), None)
            out["me"] = {"best": mine["score"] if mine else None, "grade": mine["grade"] if mine else None, "rank": mine["rank"] if mine else None}
            act = store.q1("SELECT id FROM oa_attempts WHERE user_id=? AND code=? AND status='active' ORDER BY started DESC", (viewer["id"], row["code"]))
            if act:
                st = _load_and_advance(act["id"])
                if st and st["att"]["status"] == "active":
                    out["resume"] = token_for(act["id"], viewer["id"])
        return out

    def _active_state(uid: int, code: str) -> Optional[Dict[str, Any]]:
        act = store.q1("SELECT id FROM oa_attempts WHERE user_id=? AND code=? AND status='active' ORDER BY started DESC", (uid, code))
        if act:
            st = _load_and_advance(act["id"])
            if st and st["att"]["status"] == "active":
                return st
        return None

    @r.get("/config")
    def oa_config(req: Request) -> Dict[str, Any]:
        srv.limit("oa-read:" + srv.client_ip(req), 120, 60)
        u = srv.current_user(req)
        presets = []
        for p in PRESETS:
            row = {"code": p["code"], "spec": json.dumps(canon(p["spec"]))}
            presets.append(info(row, u) | {"name": p["name"], "blurb": p["blurb"]})
        pub, hid = pools()
        return {"presets": presets, "topics": known_topics(), "limits": {"n": list(N_RANGE), "seconds": list(SEC_RANGE)},
                "ready": len(pub) + len(hid) >= 3}

    @r.post("/create")
    async def oa_create(req: Request) -> Dict[str, Any]:
        u, key = who(req)
        srv.limit("oa-create:" + key, 15, 3600)
        spec = parse_spec(await srv.body(req))
        try:
            items = generate(spec)
        except ValueError:
            raise HTTPException(400, "Not enough problems for those settings. Widen the difficulty range or topics.")
        salt = 0
        while True:
            code = code_for(spec, salt)
            # the database decides who owns a code: first insert wins, a clash moves to the next salt
            made = store.run_rc("INSERT INTO oa_codes(code,spec,problems,preset,creator,created) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                                (code, json.dumps(canon(spec)), json.dumps(items), 0, u["id"] if u else None, now()))
            if made or code in PRESET_BY_CODE:
                break
            salt += 1
        return info(get_code(code), u)

    @r.get("/code/{code}")
    def oa_code(code: str, req: Request) -> Dict[str, Any]:
        srv.limit("oa-read:" + srv.client_ip(req), 120, 60)
        return info(get_code(code), srv.current_user(req))

    @r.get("/code/{code}/board")
    def oa_board(code: str, req: Request) -> Dict[str, Any]:
        srv.limit("oa-read:" + srv.client_ip(req), 120, 60)
        row = get_code(code)
        u = srv.current_user(req)
        b = board(row["code"], u["id"] if u else None)
        mine = next((x for x in b["rows"] if x["me"]), None)
        return {"code": row["code"], "rows": b["rows"][:100], "me": mine, "takers": b["takers"]}

    def state_payload(st: Dict[str, Any], token: str) -> Dict[str, Any]:
        att, items, spec = st["att"], st["items"], st["spec"]
        if att["status"] == "done":
            return {"status": "done", "token": token, "result": result_payload(att, spec)}
        i = att["cur"]
        it = items[i]
        rem = att["cur_start"] + spec["sec"] - now()
        return {"status": "active", "token": token, "code": att["code"], "index": i, "n": len(items), "seconds": spec["sec"],
                "remaining": round(max(0.0, rem), 2),
                "problem": {"number": i + 1, "statement": it["statement"], "answer": answer_format(it["answer"], it.get("statement", ""))}}

    @r.post("/code/{code}/start")
    async def oa_start(code: str, req: Request) -> Dict[str, Any]:
        u, key = who(req)
        srv.limit("oa-start:" + key, 20, 3600)
        row = get_code(code, create_preset=True)
        if u:
            st = _active_state(u["id"], row["code"])
            if st:
                return state_payload(st, token_for(st["att"]["id"], u["id"]))
        aid = secrets.token_hex(10)
        t = now()
        uid = u["id"] if u else None
        # one statement: is_retake is computed in SQL; the unique index (user, code) where active makes a racing second
        # start (double click, two tabs, two instances) insert nothing, and we then resume the winner's attempt
        made = store.run_rc("INSERT INTO oa_attempts(id,user_id,code,started,cur,cur_start,status,answers,is_retake) "
                            "SELECT CAST(? AS TEXT), CAST(? AS BIGINT), CAST(? AS TEXT), CAST(? AS DOUBLE PRECISION), 0, "
                            "CAST(? AS DOUBLE PRECISION), 'active', '[]', "
                            "CASE WHEN CAST(? AS BIGINT) IS NOT NULL AND EXISTS(SELECT 1 FROM oa_attempts WHERE user_id=? AND code=?) THEN 1 ELSE 0 END WHERE 1=1 "
                            "ON CONFLICT DO NOTHING", (aid, uid, row["code"], t, t, uid, uid, row["code"]))
        if not made and u:
            st = _active_state(u["id"], row["code"])
            if st:
                return state_payload(st, token_for(st["att"]["id"], u["id"]))
            raise HTTPException(503, "Busy, please try again.")
        st = _load_and_advance(aid)
        return state_payload(st, token_for(aid, u["id"] if u else None))

    @r.post("/attempt/state")
    async def oa_state(req: Request) -> Dict[str, Any]:
        d = await srv.body(req)
        aid = resolve(req, d.get("token"))
        srv.limit("oa-state:" + aid, 120, 60)
        st = _load_and_advance(aid)
        if not st:
            raise HTTPException(400, "This session is not valid.")
        u = srv.current_user(req)
        return state_payload(st, token_for(aid, st["att"]["user_id"]))

    @r.post("/attempt/answer")
    async def oa_answer(req: Request) -> Dict[str, Any]:
        d = await srv.body(req)
        aid = resolve(req, d.get("token"))
        srv.limit("oa-ans:" + aid, 60, 60)
        try:
            idx = int(d.get("index"))
        except (TypeError, ValueError, OverflowError):
            raise HTTPException(400, "Bad request.")
        raw = d.get("answer", "")
        raw = "" if raw is None else str(raw).strip()[:80]
        st = _load_and_advance(aid)
        if not st:
            raise HTTPException(400, "This session is not valid.")
        att, items, spec = st["att"], st["items"], st["spec"]
        tok = token_for(aid, att["user_id"])
        if att["status"] == "active" and att["cur"] == idx:
            t = now()
            dl = att["cur_start"] + spec["sec"]
            it = items[idx]
            if raw == "":
                # an empty answer sent as the clock hits zero is the page auto-submitting: that is a timeout, not a skip
                st_name, ok = ("timeout" if t >= dl - 0.75 else "skipped"), False
            else:
                st_name, ok = "answered", bool(check_answer(raw, it["answer"]))
            att["answers"].append({"i": idx, "ans": raw or None, "ok": ok, "used": round(min(max(t - att["cur_start"], 0.0), spec["sec"]), 2),
                                   "st": st_name, "start": att["cur_start"], "deadline": dl})
            att["cur"] += 1
            att["cur_start"] = min(t, dl)
            if att["cur"] >= len(items):
                _finish(att, items, spec)
            if not _save(att, idx):
                # a parallel request already answered this problem: first one wins, ours is dropped
                st = _load_and_advance(aid)
                att, items, spec = st["att"], st["items"], st["spec"]
        # any other index (late, repeated, or from the future) is ignored without a word about the answer
        return state_payload({"att": att, "items": items, "spec": spec}, tok)

    @r.post("/attempt/abandon")
    async def oa_abandon(req: Request) -> Dict[str, Any]:
        """Leave the test for good: what was answered is scored, every remaining problem is marked 'abandoned'."""
        d = await srv.body(req)
        aid = resolve(req, d.get("token"))
        srv.limit("oa-ab:" + aid, 20, 60)
        for _ in range(4):
            st = _load_and_advance(aid)
            if not st:
                raise HTTPException(400, "This session is not valid.")
            att, items, spec = st["att"], st["items"], st["spec"]
            if att["status"] != "active":
                break
            before, t = att["cur"], now()
            while att["cur"] < len(items):
                i = att["cur"]
                dl = att["cur_start"] + spec["sec"]
                att["answers"].append({"i": i, "ans": None, "ok": False, "used": 0.0, "st": "abandoned", "start": att["cur_start"], "deadline": dl})
                att["cur"] += 1
            att["cur_start"] = t
            _finish(att, items, spec)
            if _save(att, before):
                break
        return state_payload({"att": att, "items": items, "spec": spec}, token_for(aid, att["user_id"]))

    @r.post("/attempt/review")
    async def oa_review(req: Request) -> Dict[str, Any]:
        d = await srv.body(req)
        aid = resolve(req, d.get("token"))
        srv.limit("oa-rev:" + aid, 40, 60)
        st = _load_and_advance(aid)
        if not st:
            raise HTTPException(400, "This session is not valid.")
        att, items, spec = st["att"], st["items"], st["spec"]
        if att["status"] != "done":
            raise HTTPException(403, "Finish the assessment to see the review.")
        u = srv.current_user(req)
        solved = set()
        if u and att["user_id"] == u["id"]:
            solved = {x["qid"] for x in store.q("SELECT qid FROM progress WHERE user_id=? AND solved_at IS NOT NULL", (u["id"],))}
        probs = []
        for it, a in zip(items, att["answers"]):
            pub_id = None if it["hidden"] else it["id"]
            var = it.get("variant_of") if it["hidden"] and it.get("variant_of") in content.questions else None
            probs.append({"number": a["i"] + 1, "title": it["title"], "topic": it["topic"], "difficulty": it["difficulty"], "statement": it["statement"],
                          "answer_type": it["answer"].get("type"), "your_answer": _user_answer_text(it["answer"], a.get("ans")),
                          "correct_answer": _answer_text(it["answer"]), "explanation": it["explanation"], "ok": a["ok"], "status": a["st"],
                          "used": a["used"], "origin": "new" if it["hidden"] else "practice", "practice_id": pub_id or var,
                          "variant": bool(var), "solved_in_practice": bool((pub_id or var) in solved) if (pub_id or var) else False})
        info_row = get_code(att["code"])
        return {"result": result_payload(att, spec), "problems": probs, "spec": {"n": spec["n"], "seconds": spec["sec"], "lo": spec["lo"], "hi": spec["hi"]},
                "code": att["code"], "name": (PRESET_BY_CODE.get(att["code"]) or {}).get("name"), "finished": att["finished"], "id": att["id"]}

    @r.post("/admin/refreeze")
    def oa_refreeze(req: Request) -> Dict[str, Any]:
        """Drop the frozen problem set of official presets nobody has attempted yet, so the next start redraws them from the current bank."""
        if not srv.ADMIN_TOKEN or req.headers.get("x-admin-token") != srv.ADMIN_TOKEN:
            raise HTTPException(403, "No.")
        gone = []
        for p in PRESETS:
            if store.run_rc("DELETE FROM oa_codes WHERE code=? AND NOT EXISTS(SELECT 1 FROM oa_attempts WHERE code=?)", (p["code"], p["code"])):
                gone.append(p["code"])
        return {"ok": True, "refrozen": gone}

    return r
