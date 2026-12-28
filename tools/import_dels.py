#!/usr/bin/env python3
"""Read each branch's Discipline Electives out of the academic bulletin.

The bulletin prints them in "List of Courses for B.E. / M.Sc. / B.Pharm. Programmes": a run
of two-column pages, one block per branch, each block a heading in capitals, then CORE
COURSES, then DISCIPLINE ELECTIVE COURSES. The same course is a discipline elective for one
branch and an open elective for another -- CE F428 is Architectural & Urban's, not Computer
Science's -- so the list is kept per branch, never pooled.

    python3 -I tools/import_dels.py --report          # print every branch's list
    python3 -I tools/import_dels.py --verify          # prove no printed code was dropped
    python3 -I tools/import_dels.py --app             # write data/dels.json
    python3 -I tools/import_dels.py --check           # how many of them run this semester
    python3 -I tools/import_dels.py --only A7         # one branch

Branch codes are the ones in a BITS ID (A7 computer science, AA electronics and
communication...), the same table tools/import_cdcs.py uses.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from import_cdcs import PROGRAMME_CODES                            # noqa: E402
from pdf_table import read_rows                                    # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BULLETIN = ROOT / "Academic-Bulletin-2025-26.pdf"
OUT = ROOT / "data" / "dels.json"

PAGES = range(305, 330)
GUTTER = 250.0

OPENS = re.compile(r"list\s*of\s*courses\s*for\s*b\.?\s*e", re.I)
CLOSES = re.compile(r"pool\s*of\s*humanities|project\s*type\s*courses", re.I)

ENTRY = re.compile(r"^((?:[A-Z]\s*){2,5})([FGCNK])\s*(\d\s*\d\s*\d)([A-Z]?)\s*[*/]?\s*(.*)$")
LOOSE = re.compile(r"\b((?:[A-Z]\s*){2,5})([FGCNK])\s*(\d\s*\d\s*\d)([A-Z]?)\b")
NOISE = re.compile(r"^(or(\s+or)*|l\s*p\s*u|[IVX]+\s*-\s*\d+|[\d\s*]+)$", re.I)
# A heading is set in capitals; these structural labels are not branch names.
LABEL = re.compile(r"^(corecourses|disciplineelectivecourses)(lpu)?$")

# Heading -> branch code. Longest first: "mechanical with specialization" before "mechanical".
# "and" and "&" are both squashed to "and" before matching.
MATCH = [
    ("AH", "biotechnologywithspecializationinappliedmolecularbiology"),
    ("AF", "chemicalengineeringwithspecializationinenergy"),
    ("AG", "mechanicalengineeringwithspecializationinaerospace"),
    ("B6", "physicswithspecializationinspacescience"),
    ("AE", "architecturalandurbanengineering"),
    ("AJ", "environmentalandsustainabilityengineering"),
    ("AC", "electronicsandcomputerengineering"),
    ("AA", "electronicsandcommunicationengineering"),
    ("A8", "electronicsandinstrumentationengineering"),
    ("A3", "electricalandelectronicsengineering"),
    ("RIA", "roboticsandindustrialautomation"),
    ("B7", "semiconductorandnanoscience"),
    ("AD", "mathematicsandcomputing"),
    ("C2", "generalstudies"),
    ("C8", "bachelorofbusinessadministration"),
    ("A7", "computerscience"),
    ("A9", "biotechnology"),
    ("AB", "manufacturingengineering"),
    ("A1", "chemicalengineering"),
    ("A2", "civilengineering"),
    ("A4", "mechanicalengineering"),
    ("A5", "pharmacy"),
    ("B1", "biologicalsciences"),
    ("B2", "chemistry"),
    ("B3", "economics"),
    ("B4", "mathematics"),
    ("B5", "physics"),
]

# The bulletin leaves one block's heading unprinted; a block with no heading is named after
# the department its own core courses come from.
BY_DEPT = {"BBA": "C8"}


def squash(text: str) -> str:
    """Lower case, no spaces or punctuation, "&" read as "and" -- for matching headings."""
    text = text.replace("&", " and ").replace("\u2013", " ").replace("\u2014", " ")
    return re.sub(r"[^a-z]", "", text.lower())


def reading_order(path: Path):
    """Every printed line of those pages in reading order: left column, then right."""
    rows = read_rows(str(path), pages=list(PAGES))
    for page in PAGES:
        blocks = [r for r in rows if r.page == page]
        if not blocks:
            continue
        for keep in (lambda b: b.x < GUTTER, lambda b: b.x >= GUTTER):
            byline: dict[float, list] = defaultdict(list)
            for b in (b for b in blocks if keep(b)):
                byline[round(b.y, 0)].append(b)
            for y in sorted(byline, reverse=True):      # the page's top is the largest y
                text = "  ".join(" ".join(b.cells) for b in sorted(byline[y], key=lambda b: b.x))
                text = re.sub(r"\s+", " ", text).strip()
                if text:
                    yield page, text


def is_heading(text: str) -> bool:
    """A branch heading: capitals, no digits, and not one of the structural labels."""
    if any(ch.isdigit() for ch in text) or not 3 < len(text) < 72:
        return False
    letters = [c for c in text if c.isalpha()]
    if not letters or not all(c.isupper() for c in letters):
        return False
    return not LABEL.match(squash(text))


def code_for(heading: str):
    want = squash(heading)
    for code, needle in MATCH:
        if needle in want:
            return code
    return None


def parse(path: Path):
    """{branch heading: {"code": .., "core": [..], "del": [..]}} in bulletin order."""
    blocks: list[dict] = []
    inside = False
    heading_parts: list[str] = []
    mode = None

    for _page, text in reading_order(path):
        if not inside:
            inside = bool(OPENS.search(text))
            continue
        if CLOSES.search(text):
            break
        if NOISE.match(text):
            continue

        flat = squash(text)
        if flat.startswith("corecourses"):          # a core heading always opens a block
            blocks.append({"heading": " ".join(heading_parts), "core": [], "del": [],
                           "seen": {"core": [], "del": []}})
            heading_parts = []
            mode = "core"
            continue
        if flat.startswith("disciplineelectivecourses"):
            if not blocks:
                blocks.append({"heading": " ".join(heading_parts), "core": [], "del": [],
                               "seen": {"core": [], "del": []}})
            heading_parts = []
            mode = "del"
            continue

        if is_heading(text):
            if mode is not None:                    # a heading closes the block before it
                heading_parts = []
                mode = None
            heading_parts.append(text.strip())
            continue

        if not (blocks and mode):
            continue
        # Strict: a line that starts with a code is one entry. Loose: every code printed
        # on the line, whatever its position -- --verify holds the two against each other.
        for m in LOOSE.finditer(text):
            code = (f'{"".join(m.group(1).split())} '
                    f'{m.group(2)}{m.group(3).replace(" ", "")}{m.group(4)}')
            if code not in blocks[-1]["seen"][mode]:
                blocks[-1]["seen"][mode].append(code)
        m = ENTRY.match(text)
        if m:
            dept = "".join(m.group(1).split())
            code = f"{dept} {m.group(2)}{m.group(3).replace(' ', '')}{m.group(4)}"
            if code not in blocks[-1][mode]:
                blocks[-1][mode].append(code)

    for b in blocks:
        # Whose courses a branch's core is made of: its own department, for the project
        # courses the bulletin lets a student count inside their own discipline.
        tally = Counter(c.split()[0] for c in b["core"])
        total = sum(tally.values()) or 1
        b["depts"] = [d for d, n in tally.most_common() if n / total >= 0.2]
        b["clash"] = [c for c in b["del"] if c in b["core"]]
        b["code"] = code_for(b["heading"]) if b["heading"] else None
        if not b["code"] and b["core"]:
            common = Counter(c.split()[0] for c in b["core"]).most_common(1)[0][0]
            b["code"] = BY_DEPT.get(common)
            b["inferred"] = bool(b["code"])
            if b["code"]:
                b["heading"] = f"({common} courses; the bulletin prints no heading here)"

    # One branch can be printed as two blocks -- General Studies has a Communication stream
    # and a Development stream -- and a student of it may take either's electives.
    merged: list[dict] = []
    for b in blocks:
        twin = next((m for m in merged if m["code"] and m["code"] == b["code"]), None)
        if not twin:
            merged.append(b)
            continue
        twin["heading"] += " + " + b["heading"]
        twin["clash"] += b["clash"]
        twin["depts"] += [d for d in b["depts"] if d not in twin["depts"]]
        for key in ("core", "del"):
            twin[key] += [c for c in b[key] if c not in twin[key]]
            twin["seen"][key] += [c for c in b["seen"][key] if c not in twin["seen"][key]]
    return merged


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdf", nargs="?", default=str(BULLETIN))
    ap.add_argument("--report", action="store_true", help="print every branch's list")
    ap.add_argument("--verify", action="store_true", help="prove no printed code was dropped")
    ap.add_argument("--app", action="store_true", help="write data/dels.json")
    ap.add_argument("--check", action="store_true", help="how many of them run this semester")
    ap.add_argument("--only", help="one branch code, e.g. A7")
    args = ap.parse_args()

    blocks = parse(Path(args.pdf))
    if not blocks:
        print("PROBLEM found no course lists -- has the bulletin's heading changed?")
        return 1

    named = [b for b in blocks if b["code"]]
    print(f"{len(blocks)} branch blocks, {len(named)} of them tied to a branch code, "
          f"{sum(len(b['del']) for b in named)} discipline electives in all")
    for b in blocks:
        if not b["code"]:
            print(f"NOTE  no branch code for the block headed {b['heading']!r} "
                  f"({len(b['del'])} electives); left out")
        elif b.get("inferred"):
            print(f"NOTE  {b['code']} read from its own courses {b['heading']}")
    missing = sorted(set(PROGRAMME_CODES) - {b["code"] for b in named})
    if missing:
        print("NOTE  no list printed for: "
              + ", ".join(f"{c} {PROGRAMME_CODES[c]}" for c in missing))

    if args.report or args.only:
        for b in named:
            if args.only and b["code"] != args.only.upper():
                continue
            print(f"\n{b['code']}  {b['heading']}  ({len(b['del'])} electives)")
            for code in b["del"]:
                print(f"    {code}")

    if args.verify:
        bad = 0
        for b in blocks:
            # Codes the loose reading saw under this branch's elective heading but the
            # strict one did not: a code printed mid-line, where two columns ran together.
            dropped = [c for c in b["seen"]["del"] if c not in b["del"]]
            if dropped:
                bad += len(dropped)
                print(f"PROBLEM {b['code'] or b['heading']}: printed but not read: "
                      + ", ".join(dropped[:6]))
            both = b["clash"]
            if both:
                bad += len(both)
                print(f"PROBLEM {b['code'] or b['heading']}: read as core and elective: "
                      + ", ".join(both[:6]))
        if bad:
            return 1
        shared = Counter(c for b in named for c in b["del"])
        top, n = shared.most_common(1)[0]
        print(f"verify  every code printed under an elective heading was read; "
              f"{len(shared)} distinct courses, {top} shared by {n} branches")

    if args.check:
        tt = json.loads((ROOT / "data" / "courses.json").read_text())
        offered = {c["code"] for c in (tt["courses"] if isinstance(tt, dict) else tt)}
        print()
        for b in named:
            runs = [c for c in b["del"] if c in offered]
            print(f"  {b['code']:4} {len(runs):3} of {len(b['del']):3} run this semester   "
                  f"{b['heading'][:44]}")

    if args.app:
        OUT.write_text(json.dumps({
            "source": Path(args.pdf).name,
            "heading": "List of Courses for B.E. / M.Sc. / B.Pharm. Programmes",
            "note": "Discipline electives are per branch: a course listed here for one "
                    "branch is an open elective for another.",
            "projects": ["F266", "F366", "F367", "F376", "F377", "F491"],
            "projectNote": "A project course counts towards the discipline electives when "
                           "it is taken inside the student's own discipline; at most three.",
            "byBranch": {b["code"]: b["del"] for b in named},
            "depts": {b["code"]: b["depts"] for b in named},
            "names": {b["code"]: b["heading"] for b in named}
        }, indent=1) + "\n")
        print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
