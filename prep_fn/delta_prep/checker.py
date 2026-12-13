"""Answer checking for Delta Prep questions.

Answers are checked on the server so the browser never holds the solution.
Three answer types: number, text, choice (see tools/SPEC in the content repo).

Number parsing rules (documented here and surfaced to students through format_hint):
  * Allowed: integers, decimals with a period ("0.7", ".7", "7."), fractions ("3/8"), mixed numbers ("1 1/2"),
    scientific notation with a small exponent ("1e-3"), a leading "$", a leading "+/-", a trailing "%".
  * Commas are accepted ONLY as thousands separators in correct groups of three ("1,000", "12,345.5").
    Anything else ("0,7", "7,0", "50,") is rejected with a message, never guessed. A space is accepted only inside a
    mixed number ("1 1/2") or as a thousands separator ("1 000").
  * Percent: a trailing "%" means the answer may be given either as the typed number or as that number divided by
    100, so "50%" matches 50 and 0.5, and "5%" matches 5 and 0.05.
  * Limits: at most 40 characters, exponent magnitude at most 30. Infinity, NaN and anything else are rejected.
  * Exact answers must match exactly (as a number, so 0.50 == 1/2). If the exact answer is not a short decimal
    (more than 3 decimal places, or never terminates, like 1/3 or 4.6667) a typed decimal is also accepted when it has
    at least 3 significant figures and equals the exact value rounded or truncated to the places typed
    (1/3: 0.333, 0.3333, 0.334 is wrong; 0.33 is wrong). Answers with an explicit "tol" use that absolute tolerance.
"""
import math
import re
import unicodedata
from fractions import Fraction
from typing import Any, Dict, Optional

MAX_LEN = 40
MAX_EXP = 30
MIN_SIG_FIGS = 3

_NUM = r"(?:\d+(?:\.\d*)?|\.\d+)"
_NUM_RE = re.compile(rf"^[+-]?{_NUM}(?:[eE][+-]?\d{{1,3}})?$")
_THOUSANDS_RE = re.compile(r"^[+-]?\d{1,3}(?:[, ]\d{3})+(?:\.\d*)?$")
_MIXED_RE = re.compile(r"^([+-]?)(\d+)\s+(\d+)\s*/\s*(\d+)$")

BAD_NUMBER = "Enter a number or a fraction like 3/8. Use a period for decimals (0.5, not 0,5)."
EMPTY_ANSWER = "Type an answer first."
TOO_LONG = "That answer is too long."


def _dec(s: str) -> Optional[Fraction]:
    """Strict decimal string to Fraction; None for anything outside the allowed grammar or with a huge exponent."""
    if _THOUSANDS_RE.match(s):
        s = s.replace(",", "").replace(" ", "")
    if not _NUM_RE.match(s):
        return None
    m = re.search(r"[eE]([+-]?\d+)$", s)
    if m and abs(int(m.group(1))) > MAX_EXP:
        return None
    try:
        return Fraction(s)  # Fraction parses decimal strings and exponents exactly; the caps above keep it cheap
    except (ValueError, ZeroDivisionError, OverflowError):
        return None


def _clean(raw: Any) -> Optional[str]:
    s = unicodedata.normalize("NFKC", str(raw if raw is not None else ""))
    s = s.replace("−", "-").replace("–", "-").replace("—", "-").strip()
    if s.startswith("$"):
        s = s[1:].strip()
    elif s.startswith("-$") or s.startswith("+$"):
        s = s[0] + s[2:].strip()
    return s


def parse_number_pct(raw: Any) -> "tuple[Optional[Fraction], bool]":
    """Return (value, had_percent_sign). value is None when the text is not an acceptable number."""
    s = _clean(raw)
    if not s or len(s) > MAX_LEN:
        return None, False
    pct = s.endswith("%")
    if pct:
        s = s[:-1].strip()
    m = _MIXED_RE.match(s)
    if m:
        sign, whole, a, b = m.groups()
        if int(b) == 0:
            return None, pct
        v = Fraction(int(whole)) + Fraction(int(a), int(b))
        return (-v if sign == "-" else v), pct
    if "/" in s:
        parts = s.split("/")
        if len(parts) != 2:
            return None, pct
        fa, fb = _dec(parts[0].strip()), _dec(parts[1].strip())
        if fa is None or fb is None or fb == 0:
            return None, pct
        return fa / fb, pct
    return _dec(s), pct


def parse_number(raw: Any) -> Optional[Fraction]:
    """Parse a typed number (see module docstring). Returns None when it is not an acceptable number."""
    return parse_number_pct(raw)[0]


def _decimals_of(v: Fraction, cap: int = 12) -> Optional[int]:
    """Number of decimal places if v terminates within cap places, else None."""
    d = v.denominator
    for p in (2, 5):
        while d % p == 0:
            d //= p
    if d != 1:
        return None
    for n in range(cap + 1):
        if (v * 10 ** n).denominator == 1:
            return n
    return None


def _short_decimal(v: Fraction, max_places: int = 3) -> bool:
    n = _decimals_of(v)
    return n is not None and n <= max_places


def _typed_places(user: str) -> Optional[int]:
    s = _clean(user)
    if s is None or "/" in s or re.search(r"[eE]", s):
        return None
    s = s.rstrip("%").strip().lstrip("+-").replace(",", "").replace(" ", "")
    if "." not in s:
        return None
    return len(s.split(".", 1)[1])


def _sig_figs(u: Fraction) -> int:
    """Significant figures of a typed decimal, counted from its first nonzero digit (0 for zero)."""
    if u == 0:
        return 0
    places = _decimals_of(u) or 0
    n = abs(u) * 10 ** places
    n = int(n)
    return len(str(n))


def _near(u: Fraction, v: Fraction, places: int) -> bool:
    """u equals v rounded (half up) or truncated to `places` decimal places."""
    scale = 10 ** places
    x = abs(v) * scale
    t = abs(u) * scale
    if (u < 0) != (v < 0):
        return False
    return t == math.floor(x + Fraction(1, 2)) or t == math.floor(x)


def validate_number_text(user: Any) -> Optional[str]:
    """None when acceptable, else a short message for the student. Callers must not count a failed validation as an attempt."""
    s = str(user if user is not None else "").strip()
    if not s:
        return EMPTY_ANSWER
    if len(s) > 200:
        return TOO_LONG
    if parse_number(s) is None:
        return BAD_NUMBER
    return None


def check_number(user: str, ans: Dict[str, Any]) -> bool:
    u, pct = parse_number_pct(user)
    if u is None:
        return False
    v = parse_number(str(ans["value"]))
    if v is None:
        return False
    cands = [(u, 0), (u / 100, 2)] if pct else [(u, 0)]
    if "tol" in ans:
        tol = float(ans["tol"])
        return any(abs(float(c) - float(v)) <= tol for c, _ in cands)
    for c, _ in cands:
        if c == v:
            return True
    if _short_decimal(v):
        return False
    # the exact answer is long or endless (1/3, 4.6667): accept a decimal that is v rounded or truncated to the places typed
    places = _typed_places(user)
    if places is None:
        return False
    for c, extra in cands:
        if _sig_figs(c) >= MIN_SIG_FIGS and _near(c, v, places + extra):
            return True
    return False


def _norm_text(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def check_text(user: str, ans: Dict[str, Any]) -> bool:
    accepted = {_norm_text(ans.get("value", ""))}
    accepted.update(_norm_text(a) for a in ans.get("accept", []))
    accepted.discard("")
    return _norm_text(user) in accepted


def check_choice(user: Any, ans: Dict[str, Any]) -> bool:
    try:
        return int(user) == int(ans["correct"])
    except (TypeError, ValueError, OverflowError):
        return False


def check_answer(user: Any, ans: Dict[str, Any]) -> bool:
    t = ans.get("type")
    if t == "number":
        return check_number(str(user)[:200], ans)
    if t == "text":
        return check_text(str(user)[:200], ans)
    if t == "choice":
        return check_choice(user, ans)
    return False


def validate_answer(user: Any, ans: Dict[str, Any]) -> Optional[str]:
    """Pre-check shared by the question API: a message when the submission is empty or malformed (answer NOT checked)."""
    t = ans.get("type", "number")
    if t == "choice":
        try:
            int(user)
        except (TypeError, ValueError, OverflowError):
            return "Pick one of the choices."
        return None
    if t == "text":
        s = str(user if user is not None else "").strip()
        if not s:
            return EMPTY_ANSWER
        if len(s) > 200:
            return TOO_LONG
        return None
    return validate_number_text(user)


def format_hint(ans: Dict[str, Any], statement: str = "") -> Dict[str, str]:
    """Short, solution-safe description of the accepted answer format: {kind, hint, placeholder}. Never reveals the value."""
    t = ans.get("type", "number")
    if t == "choice":
        return {"kind": "choice", "hint": "Pick one choice.", "placeholder": ""}
    if t == "text":
        return {"kind": "text", "hint": "Type a short word or phrase.", "placeholder": "Type your answer"}
    st = (statement or "").lower()
    money = bool(re.search(r"\bcents?\b|dollars? and cents|\bto the nearest dollar\b", st))
    v = parse_number(str(ans.get("value", "")))
    if "tol" in ans:
        tol = float(ans["tol"])
        places = max(0, int(math.ceil(-math.log10(tol * 2)))) if tol > 0 else 3
        return {"kind": "decimal", "hint": f"A decimal to {places} places (within {ans['tol']}).", "placeholder": f"Decimal, {places} places"}
    if v is None:
        return {"kind": "number", "hint": "A number.", "placeholder": "Answer"}
    if money:
        return {"kind": "dollars", "hint": "Dollars to the nearest cent (2 decimal places).", "placeholder": "Dollars, 2 decimals"}
    if v.denominator == 1:
        return {"kind": "integer", "hint": "A whole number.", "placeholder": "Whole number"}
    if _short_decimal(v):
        return {"kind": "decimal", "hint": "A decimal, or a fraction written a/b.", "placeholder": "Decimal or fraction"}
    return {"kind": "fraction", "hint": "A fraction written a/b, or a decimal with at least 3 significant figures.", "placeholder": "Fraction a/b or decimal"}


def answer_format(ans: Dict[str, Any], statement: str = "") -> Dict[str, Any]:
    """What the browser may know about an answer (never the solution)."""
    if ans.get("type") == "choice":
        return {"type": "choice", "choices": ans.get("choices", []), **{"format_hint": "Pick one choice.", "format_kind": "choice"}}
    f = format_hint(ans, statement)
    return {"type": ans.get("type", "number"), "format_hint": f["hint"], "format_kind": f["kind"], "placeholder": f["placeholder"]}
