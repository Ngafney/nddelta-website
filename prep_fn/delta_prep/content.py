"""Loads Delta Prep content from data/*.json and exposes it without the solutions."""
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

from .checker import answer_format

DATA = Path(__file__).resolve().parent / "data"

HINT_FACTOR = {0: 1.0, 1: 0.8, 2: 0.65}


def tier(d: int) -> str:
    return "Easy" if d <= 3 else ("Medium" if d <= 7 else "Hard")


def question_points(difficulty: int, hints: int, wrong_attempts: int) -> int:
    """Points for one solve: 10 x difficulty, minus 20%/35% for 1/2 hints, minus 10% per wrong try (floor 50%)."""
    hf = HINT_FACTOR.get(min(hints, 2), 0.65)
    af = max(0.5, 1.0 - 0.1 * wrong_attempts)
    return max(1, round(10 * difficulty * hf * af))


def _load(name: str, default: Any) -> Any:
    p = DATA / name
    if not p.exists():
        return default
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


class Content:
    def __init__(self) -> None:
        self.reload()

    def reload(self) -> None:
        self.questions: Dict[str, Dict[str, Any]] = {}
        self.order: List[str] = []
        for q in _load("questions.json", []):
            self._add(q, parent=None)
        self.lessons: List[Dict[str, Any]] = _load("lessons.json", [])
        for lesson in self.lessons:
            for p in lesson.get("problems", []):
                p = dict(p)
                p["section"] = "learn"
                p["lesson"] = lesson["id"]
                self._add(p, parent=None, listed=False)
        self.bestof: Dict[str, Any] = _load("bestof.json", {"title": "Delta 75", "groups": []})
        self.programs: Dict[str, Any] = _load("programs.json", {"columns": [], "rows": []})
        self.resources: Dict[str, Any] = _load("resources.json", {"groups": []})
        self.firms: Dict[str, Any] = _load("firms.json", {"firms": []})
        self.firm_types: Dict[str, Any] = _load("firm_types.json", {"types": []})
        self.competitions: Dict[str, Any] = _load("competitions.json", {"intro": [], "groups": [], "competitions": []})
        self.guide: Dict[str, Any] = _load("guide.json", {"sections": [], "checklist": [], "programs": [], "reddit_threads": []})
        self.options_primer: str = _load("primer.json", {}).get("primer", "")
        self.fermi: List[Dict[str, Any]] = _load("fermi.json", [])
        self._load_hidden()

    def _load_hidden(self) -> None:
        """Hidden bank for assessments only (data/hidden.json). Deliberately NOT in self.questions / self.order, so no
        practice API, search, Best of or Learn view can ever reach it. Missing, empty or broken files give an empty bank."""
        self.hidden: Dict[str, Dict[str, Any]] = {}
        try:
            raw = _load("hidden.json", [])
        except (ValueError, OSError):
            raw = []
        for q in raw if isinstance(raw, list) else []:
            if not isinstance(q, dict) or "skip" in q or not q.get("id") or q["id"] in self.questions:
                continue
            q = dict(q)
            q.pop("followups", None)
            try:
                q["difficulty"] = int(q.get("difficulty", 1))
            except (TypeError, ValueError):
                continue
            q["hidden"] = True
            self.hidden[q["id"]] = q

    def _add(self, q: Dict[str, Any], parent: Optional[str], listed: bool = True) -> None:
        q = dict(q)
        q["parent"] = parent
        fups = q.pop("followups", []) or []
        q["followup_ids"] = [f["id"] for f in fups]
        q["listed"] = listed and parent is None
        q["difficulty"] = int(q.get("difficulty", 1))
        self.questions[q["id"]] = q
        if listed and parent is None:
            self.order.append(q["id"])
        for f in fups:
            f = dict(f)
            f.setdefault("topic", q.get("topic"))
            f.setdefault("section", q.get("section"))
            f.setdefault("difficulty", min(10, q["difficulty"] + 1))
            f.setdefault("source", q.get("source"))
            f.setdefault("is_followup", True)
            self._add(f, parent=q["id"], listed=False)

    # ---- views (no solutions) ----
    def summary(self, q: Dict[str, Any]) -> Dict[str, Any]:
        d = q["difficulty"]
        src = q.get("source") or {}
        return {
            "id": q["id"], "title": q.get("title", q["id"]), "topic": q.get("topic"), "section": q.get("section"),
            "difficulty": d, "tier": tier(d), "tags": q.get("tags", []), "minutes": q.get("minutes"),
            "upvotes": src.get("upvotes", 0) or 0, "source": {"name": src.get("name"), "url": src.get("url")},
            "followups": q.get("followup_ids", []), "parent": q.get("parent"),
        }

    def detail(self, q: Dict[str, Any]) -> Dict[str, Any]:
        out = self.summary(q)
        src = q.get("source") or {}
        out.update({
            "statement": q.get("statement", ""),
            "answer": answer_format(q.get("answer", {}), q.get("statement", "")),
            "n_hints": len(q.get("hints", [])),
            "source": {"name": src.get("name"), "url": src.get("url"), "author": src.get("author")},
            "followup_titles": [{"id": f, "title": self.questions[f].get("title", f)} for f in q.get("followup_ids", [])],
        })
        return out

    def lesson_minutes(self, lesson: Dict[str, Any]) -> int:
        """Estimate from content: about 4 minutes of reading plus each problem's own minutes (or 2 + difficulty), rounded to 5."""
        total = 4.0
        for p in lesson.get("problems", []):
            q = self.questions.get(p.get("id"), p)
            m = q.get("minutes")
            total += float(m) if isinstance(m, (int, float)) and m > 0 else 2.0 + float(q.get("difficulty", 2))
        return max(5, int(round(total / 5.0)) * 5)

    def counts(self) -> Dict[str, int]:
        """Problem counts, one definition for the whole API. listed = top-level questions in the Questions list;
        followups = harder follow-up questions nested under a listed question; lesson = problems that live only in Learn.
        total = listed + followups + lesson = everything a student can solve (and what progress totals use)."""
        listed = len(self.order)
        followups = sum(1 for q in self.questions.values() if q.get("parent"))
        lesson = sum(1 for q in self.questions.values() if not q.get("parent") and not q.get("listed"))
        return {"listed": listed, "followups": followups, "lesson": lesson, "total": len(self.questions)}

    def public_lessons(self) -> List[Dict[str, Any]]:
        out = []
        for lesson in self.lessons:
            l2 = {k: v for k, v in lesson.items() if k != "problems"}
            l2["problems"] = [self.summary(self.questions[p["id"]]) for p in lesson.get("problems", []) if p["id"] in self.questions]
            l2["minutes"] = self.lesson_minutes(lesson)
            out.append(l2)
        return out


content = Content()
