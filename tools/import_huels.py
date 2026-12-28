#!/usr/bin/env python3
"""Read the Humanities Elective pool out of the academic bulletin.

The bulletin prints it under the heading "Pool of Humanities courses for first degree
programmes" -- a plain two-column table of course number, title and L/P/U, running over
about three pages. Everything before the heading (discipline electives, project courses)
and everything after the closing note (the "Other Courses" pool) is left alone.

    python3 -I tools/import_huels.py --report          # just print what it found
    python3 -I tools/import_huels.py --app             # write data/huels.json
    python3 -I tools/import_huels.py --app --check     # ... and say which ones run this term

The timetable import and this one are independent: a new timetable never touches the pool,
and a new bulletin never touches the timetable.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from pdf_table import read_rows                                     # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BULLETIN = ROOT / "Academic-Bulletin-2025-26.pdf"
OUT = ROOT / "data" / "huels.json"

# The pool sits in this stretch of the bulletin; widened a little so a reprint that shifts
# the pages by one or two still finds it.
PAGES = range(320, 340)
GUTTER = 250.0          # x of the gap between the bulletin's two columns

OPENS = re.compile(r"pool\s*of\s*humanities\s*courses", re.I)
CLOSES = re.compile(r"cannot\s*count\s*a", re.I)

# "HSS F350", "SANS F111", "GS F32 1", even "HS S F391" -- the PDF breaks a code anywhere,
# department letters included, so every part is allowed to carry spaces.
ENTRY = re.compile(r"^((?:[A-Z]\s*){2,5})([FGCNK])\s*(\d\s*\d\s*\d)([A-Z]?)\s+(.*)$")
HEADER = re.compile(r"^(course\b.*\btitle\b.*|course\s*no\.?|no\.?|l\s*p\s*u)$", re.I)
FOOTER = re.compile(r"^[IVX]+\s*-\s*\d+$")
# A title's trailing "3 0 3", "2 1 3", "3*" or bare "3".
TAIL = re.compile(r"\s*((?:\d+\s+){0,2}\d+\s*\*?)$")


def lines(path: Path):
    """Every printed line of the pool's pages, in reading order: left column, then right."""
    rows = read_rows(str(path), pages=list(PAGES))
    for page in PAGES:
        blocks = [r for r in rows if r.page == page]
        if not blocks:
            continue
        for keep in (lambda b: b.x < GUTTER, lambda b: b.x >= GUTTER):
            side = [b for b in blocks if keep(b)]
            byline: dict[float, list] = {}
            for b in side:
                byline.setdefault(round(b.y, 0), []).append(b)
            for y in sorted(byline, reverse=True):      # the page's top is the largest y
                text = "  ".join(" ".join(b.cells) for b in sorted(byline[y], key=lambda b: b.x))
                text = re.sub(r"\s+", " ", text).strip()
                if text:
                    yield page, text


def tidy(title: str) -> str:
    """Undo the breaks the PDF puts inside words: "Communicatio n", "Cultural S tudies"."""
    title = re.sub(r"\s*-\s*", "-", title)
    title = re.sub(r"\s+(?=\bCourse\b.*\bTitle\b)", " | ", title)      # a header that ran on
    title = title.split(" | ")[0]
    title = re.sub(r"(?<=[A-Za-z])\s+([a-z])\b", r"\1", title)           # ... Communicatio n
    title = re.sub(r"\b([A-Z])\s+(?=[a-z]{2,})", r"\1", title)           # ... Cultural S tudies
    return re.sub(r"\s+", " ", title).strip(" ,;:")


def parse(path: Path):
    """The pool, in the order the bulletin prints it."""
    out: list[dict] = []
    inside = False
    for page, text in lines(path):
        if not inside:
            inside = bool(OPENS.search(text))
            continue
        if CLOSES.search(text):
            break
        if HEADER.match(text) or FOOTER.match(text):
            continue

        m = ENTRY.match(text)
        if m:
            dept, letter, digits, suffix, rest = m.groups()
            dept = "".join(dept.split())
            code = f"{dept} {letter}{digits.replace(' ', '')}{suffix}"
            units, starred = None, False
            tail = TAIL.search(rest)
            if tail:
                nums = tail.group(1)
                starred = "*" in nums
                parts = [int(n) for n in re.findall(r"\d+", nums)]
                units = parts[-1] if parts else None
                rest = rest[: tail.start()]
            out.append({"code": code, "title": tidy(rest), "units": units,
                        "starred": starred, "page": page})
        elif out and not re.fullmatch(r"[\d\s*]+", text):
            # a title that wrapped onto the next line
            out[-1]["title"] = tidy(f"{out[-1]['title']} {text}")
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdf", nargs="?", default=str(BULLETIN))
    ap.add_argument("--report", action="store_true", help="print the pool")
    ap.add_argument("--verify", action="store_true",
                    help="sweep the same pages again and prove no code was dropped")
    ap.add_argument("--app", action="store_true", help="write data/huels.json")
    ap.add_argument("--check", action="store_true",
                    help="say which of them run in the imported timetable")
    args = ap.parse_args()

    pool = parse(Path(args.pdf))
    if not pool:
        print("PROBLEM found no humanities pool -- has the bulletin's heading changed?")
        return 1

    seen, courses = set(), []
    for c in pool:
        if c["code"] in seen:
            print(f"NOTE  {c['code']} is printed twice in the pool; kept once")
            continue
        seen.add(c["code"])
        courses.append(c)

    by_dept: dict[str, int] = {}
    for c in courses:
        by_dept[c["code"].split()[0]] = by_dept.get(c["code"].split()[0], 0) + 1
    print(f"{len(courses)} courses in the humanities pool  "
          + "  ".join(f"{d} {n}" for d, n in sorted(by_dept.items())))

    if args.report:
        for c in courses:
            star = " *" if c["starred"] else ""
            print(f"  {c['code']:11} {c['title'][:58]:60} {c['units'] or '?'}u{star}")

    if args.verify:
        # A second, looser sweep of the same stretch: every code-shaped string printed there.
        loose = re.compile(r"\b((?:[A-Z]\s*){2,5})([FGCNK])\s*(\d\s*\d\s*\d)([A-Z]?)\b")
        inside, printed = False, set()
        for _page, text in lines(Path(args.pdf)):
            if not inside:
                inside = bool(OPENS.search(text))
                continue
            if CLOSES.search(text):
                break
            for m in loose.finditer(text):
                printed.add(f'{"".join(m.group(1).split())} '
                            f'{m.group(2)}{m.group(3).replace(" ", "")}{m.group(4)}')
        missed = sorted(printed - seen)
        extra = sorted(seen - printed)
        if missed or extra:
            for c in missed:
                print(f"PROBLEM {c} is printed in the pool but was not read")
            for c in extra:
                print(f"PROBLEM {c} was read but is not printed in the pool")
            return 1
        print(f"verify  all {len(printed)} codes printed in the pool were read, and no others")

    if args.check:
        tt = json.loads((ROOT / "data" / "courses.json").read_text())
        offered = {c["code"] for c in (tt["courses"] if isinstance(tt, dict) else tt)}
        running = [c for c in courses if c["code"] in offered]
        print(f"\n{len(running)} of them have hours in the imported timetable:")
        for c in running:
            print(f"  {c['code']:11} {c['title'][:58]}")
        # The other way round: a humanities course on the timetable that the pool leaves out
        # is either a core course or a gap in the reading -- worth a look either way.
        theirs = {c["code"] for c in courses}
        strays = sorted(c["code"] + "  " + c["title"]
                        for c in (tt["courses"] if isinstance(tt, dict) else tt)
                        if c["dept"] in ("HSS", "GS", "SANS") and c["code"] not in theirs)
        if strays:
            print(f"\n{len(strays)} humanities course(s) run this term but are not in the pool "
                  "(core courses, normally):")
            for line in strays:
                print(f"  {line}")

    if args.app:
        OUT.write_text(json.dumps({
            "source": Path(args.pdf).name,
            "heading": "Pool of Humanities courses for first degree programmes",
            "note": "A student cannot count a course of their own discipline as a "
                    "humanities elective, even though it is listed in this pool.",
            "codes": [c["code"] for c in courses],
            "courses": [{k: c[k] for k in ("code", "title", "units")} for c in courses]
        }, indent=1) + "\n")
        print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
