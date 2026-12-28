#!/usr/bin/env python3
"""Check the data files before you put them in front of 700 people.

    python3 tools/validate.py

Reports: duplicate course codes, sections with no hours, hours outside the
grid, a section that clashes with itself, CDC codes missing from the
catalogue, prerequisites that point nowhere, and exam dates outside the
exam window. Exits 1 if anything is wrong.
"""

import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

problems: list[str] = []
notes: list[str] = []


def summarise(items, text, limit=6):
    """One note for a whole class of expected gaps, not one note per course."""
    if not items:
        return
    sample = ", ".join(items[:limit])
    more = f" and {len(items) - limit} more" if len(items) > limit else ""
    notes.append(f"{len(items)} {text}: {sample}{more}")


def load(name):
    try:
        return json.loads((DATA / name).read_text())
    except Exception as exc:                      # noqa: BLE001
        problems.append(f"{name}: cannot read ({exc})")
        return None


def main() -> int:
    meta = load("meta.json")
    cdcs = load("cdcs.json")
    cat = load("courses.json")
    if not (meta and cdcs and cat):
        report()
        return 1

    hours = {h["hour"] for h in meta["hours"]}
    days = {d["key"] for d in meta["days"]}
    courses = cat.get("courses", [])

    seen = set()
    no_units, no_sections, no_hours, not_offered = [], [], [], []
    for c in courses:
        code = (c.get("code") or "").strip().upper()
        if not code:
            problems.append("a course has no code")
            continue
        if code in seen:
            problems.append(f"{code}: listed twice")
        seen.add(code)

        if c.get("units") is None and c.get("creditHours") is None:
            no_units.append(code)

        sections = c.get("sections") or []
        if not sections:
            no_sections.append(code)

        ids = set()
        for s in sections:
            sid = s.get("id") or "?"
            if sid in ids:
                problems.append(f"{code} {sid}: section id used twice")
            ids.add(sid)

            slots = s.get("slots") or []
            if not slots:
                no_hours.append(f"{code} {sid}")
            cells = set()
            for slot in slots:
                day, hour = slot.get("day"), slot.get("hour")
                if day not in days:
                    problems.append(f"{code} {sid}: day {day!r} is not in meta.json")
                if hour not in hours:
                    problems.append(f"{code} {sid}: hour {hour!r} is not in meta.json")
                cell = (day, hour)
                if cell in cells:
                    problems.append(f"{code} {sid}: {day} hour {hour} listed twice")
                cells.add(cell)

        for which, window in (meta.get("exams") or {}).items():
            ex = (c.get("exams") or {}).get(which)
            if not ex or not ex.get("date"):
                continue
            if window.get("from") and not (window["from"] <= ex["date"] <= window["to"]):
                problems.append(
                    f"{code}: {which} on {ex['date']} is outside {window['from']}..{window['to']}")

    for c in courses:
        for key in ("requires", "alongside", "unlocks"):
            for other in c.get(key) or []:
                if other.strip().upper() not in seen:
                    notes.append(f"{c['code']}: {key} points at {other}, which is not in the catalogue")

    # Only this semester's core courses matter: the other half of the year is not in this file.
    half = meta.get("semesterInYear", 2)
    for branch, semesters in (cdcs.get("bySemester") or {}).items():
        for sem, codes in semesters.items():
            if int(sem) % 2 != half % 2:
                continue
            for code in codes:
                if code.strip().upper() not in seen:
                    not_offered.append(f"{branch} sem {sem}: {code}")

    summarise(no_units, "courses with no units")
    summarise(no_sections, "courses with no timetabled hours (projects, seminars and the like)")
    summarise(no_hours, "sections with no hours")
    summarise(sorted({n.split(": ", 1)[1] for n in not_offered}),
              "core courses of this semester have no hours in the timetable file")

    if cdcs.get("semester") and meta.get("semester") and cdcs["semester"] != meta["semester"]:
        notes.append(f"cdcs.json is for {cdcs['semester']!r}, meta.json for {meta['semester']!r}")

    # A stale stamp means a browser can pair old code with new data: that is a real problem.
    try:
        import stamp
        page = (ROOT / "index.html").read_text()
        want = stamp.build_id()
        got = re.search(r'<meta name="build" content="([^"]+)">', page)
        if not got:
            problems.append("index.html has no build stamp -- run: python3 tools/stamp.py")
        elif got.group(1) != want:
            problems.append(f"index.html is stamped {got.group(1)}, the files are now {want} "
                            "-- run: python3 tools/stamp.py")
    except Exception as e:                                   # never fail the whole check on this
        notes.append(f"could not check the build stamp: {e}")

    print(f"{len(courses)} courses, {sum(len(c.get('sections') or []) for c in courses)} sections")
    report()
    return 1 if problems else 0


def report():
    for n in notes:
        print(f"  note     {n}")
    for p in problems:
        print(f"  PROBLEM  {p}")
    print("looks fine" if not problems else f"{len(problems)} problem(s) to fix")


if __name__ == "__main__":
    sys.exit(main())
