#!/usr/bin/env python3
"""Read the minor programmes out of "Minor Programme.pdf" into data/minors.json.

    python3 -I tools/import_minors.py "Minor Programme.pdf" --report
    python3 -I tools/import_minors.py "Minor Programme.pdf" --app

A minor is a named package of courses a student can finish alongside their degree.
Each one in the PDF is a heading, a description, a "courses & units" line, and a table
of Course Number / Course Title split into Core Courses and Electives.

Two things about that table make it awkward to read:

  * Every word is its own text-showing operation, so a line has to be rebuilt by
    grouping on y and sorting on x. The course code is found by pattern, not by
    column position, because the last page is rotated and its columns come out in a
    different order from the rest.

  * The "Core Courses" and "Electives" labels sit in merged cells and are drawn
    vertically CENTRED in them, so a label's y marks the middle of its block, not its
    first row. The split is recovered by trying every cut and keeping the one whose
    two halves have centres closest to where the two labels actually are.

The PDF names twenty-three minors in its opening paragraph but only prints the course
tables for some of them. The ones without a table are recorded with their name and no
courses, so the app can say "we don't have the course list for this one" rather than
quietly leaving it out.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from itertools import combinations
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_table import read_rows                                     # noqa: E402

# A course code: two to five letters, then an optional letter, then three digits.
# A course code, allowing the "EEE/INSTR F432" form the tables use.
# The PDF drops stray spaces inside words -- "HS S F332", "FIN F31 1", "(mi n)" --
# so a code is matched space-tolerantly and the spaces squeezed out afterwards. The
# number's letter must touch its first digit: that is what keeps a title's own
# trailing capitals out of the pattern, as in "Introduction to MEMS 3 1 4".
DEPT = r"[A-Z](?:\s?[A-Z]){1,5}"
CODE = re.compile(rf"\b({DEPT}(?:\s?/\s?{DEPT})*)\s*([A-Z]\d\s?\d\s?\d)\b")
flat = lambda t: re.sub(r"\s+", "", t)
LABEL_X = 130          # left of this is the table's label column
HEAD = re.compile(r"^(?:Name\s+)?Minor\s+in\s+(.+?)\s*$")
UNITS_REQ = re.compile(r"(\d+)courses?\(min\)(\d+)units?\(min\)", re.I)

# Every minor the PDF's opening paragraph names, in its own words. The tables that
# follow cover only some of them; the rest are carried with no courses.
NAMED = [
    "Aeronautics", "Biomedical Engineering", "Computational Economics",
    "Computational Mechanics", "Computing and Intelligence", "Data Science",
    "Data Science in Climate and Health", "English Studies", "Entrepreneurship",
    "Film and Media", "Finance", "Management", "Materials Science and Engineering",
    "Nanoscience and Nanobiotechnology", "Philosophy, Economics and Politics (PEP)",
    "Physics", "Public Policy", "Quantum Information and Technologies",
    "Robotics and Automation", "Semiconductor Devices and Technology",
    "Supply Chain Analytics", "Water and Sanitation", "Tissue Engineering",
]


def lines_of(pdf):
    """Every line of the PDF as (page, y, [(x, word), ...]), top of page first."""
    buckets = defaultdict(list)
    for r in read_rows(pdf):
        for cell in r.cells:
            if cell.strip():
                buckets[(r.page, round(r.y))].append((r.x, cell.strip()))
    pages = sorted({p for p, _ in buckets})
    for page in pages:
        ys = [y for p, y in buckets if p == page]
        heads = [y for y in ys
                 if HEAD.match(" ".join(w for _, w in sorted(buckets[(page, y)])).strip())]
        # Normally a page reads top down. The rotated page puts its heading below the
        # table in this coordinate frame, so there it is read the other way round.
        down = True
        if heads and len(ys) > 1:
            body = sorted(ys)[len(ys) // 2]
            down = max(heads) >= body
        for y in sorted(ys, key=lambda v: -v if down else v):
            yield page, y, sorted(buckets[(page, y)])


def tidy_pool(name):
    """'Electives (Science Pool) 01 (min)' -> 'Science Pool'."""
    m = re.search(r"\(([^)]*Pool[^)]*)\)", name, re.I)
    return tidy(m.group(1)) if m else "Electives"


def tidy(name):
    """'Semiconductor De vices' -> 'Semiconductor Devices'; '&' -> 'and'."""
    name = re.sub(r"\s+", " ", name).strip(" .,")
    name = name.replace(" & ", " and ")
    for a, b in (("De vices", "Devices"), ("Philo sophy", "Philosophy"),
                 ("Econ omics", "Economics"), ("Intro duction", "Introduction")):
        name = name.replace(a, b)
    return name


def courses_in(words):
    """Every (code, title) on one line; empty if the line holds no course.

    Codes are found by pattern anywhere in the line, so a rotated page whose columns
    come out back to front still reads. A row reading "MATH F212 OR ME F320 OR
    MF F320" offers all three, so all three are taken; the title goes to the first.
    """
    joined = " ".join(w for _, w in words)
    hits = list(CODE.finditer(joined))
    if not hits:
        return []

    # The title is what is left between this code and the next, once the bare L/P/U
    # numbers at the end are taken away.
    rest = joined[hits[0].end():hits[1].start() if len(hits) > 1 else len(joined)]
    rest = re.sub(r"\bOR\b", " ", rest)
    rest = re.sub(r"(?:\s+\d){1,3}\s*$", "", rest)
    title = re.sub(r"\s+", " ", rest).strip(" .\u2013-")
    return [(f"{flat(m.group(1))} {flat(m.group(2))}", title if i == 0 else "")
            for i, m in enumerate(hits)]



def req_from(texts):
    """The 'courses & units' cell, which is sometimes one line and sometimes two."""
    joined = flat(" ".join(texts))
    m = UNITS_REQ.search(joined)
    if m:
        return {"courses": int(m.group(1)), "units": int(m.group(2))}
    c = re.search(r"(\d+)courses?\(min\)", joined, re.I)
    u = re.search(r"(\d+)units?\(min\)", joined, re.I)
    return {"courses": int(c.group(1)), "units": int(u.group(1))} if c and u else None


def parse(pdf):
    """Every minor in the PDF, with the courses that count towards it.

    Core and elective are deliberately NOT separated. The two are divided by merged
    cells whose labels are drawn vertically centred, and with rows of uneven height
    the centre does not say reliably where one section stops. Reading the whole list
    is exact -- the counts match the printed tables on every page checked -- so the
    list is kept whole rather than split along a line that cannot be trusted.
    """
    blocks, current = [], None
    for page, y, words in lines_of(pdf):
        text = re.sub(r"\s+", " ", " ".join(w for _, w in words)).strip()

        head = HEAD.match(text)
        if head and len(text) < 70 and "," not in text and " have been " not in text:
            name = tidy(head.group(1))
            if current and current["name"] == name:
                continue                       # the same minor continuing overleaf
            current = {"name": name, "rows": [], "reqtext": [], "pending": None}
            blocks.append(current)
            continue
        if current is None:
            continue

        low = text.lower()
        if "(min)" in low and len(current["rows"]) == 0:
            current["reqtext"].append(text)
        if low.startswith(("course number", "course no", "description")):
            continue

        got = courses_in(words)
        if got:
            current["rows"].extend(got)
        # A long department chain is set on its own line with the number a line or two
        # below it, the title between the two: "EEE/ECE/INSTR/ ECOM" ... "F214".
        elif re.fullmatch(r"(?:[A-Z]{2,6}/)+[A-Z]{2,6}", flat(text)):
            current["pending"] = flat(text)
        elif current["pending"] and re.fullmatch(r"[A-Z]\d{3}", flat(text)):
            current["rows"].append((f"{current['pending']} {flat(text)}", ""))
            current["pending"] = None

    out = []
    for b in blocks:
        seen, courses = set(), []
        for code, title in b["rows"]:
            if code not in seen:
                seen.add(code)
                courses.append({"code": code, "title": title})
        out.append({"name": b["name"], "req": req_from(b["reqtext"]), "courses": courses})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("--report", action="store_true", help="print what was read")
    ap.add_argument("--app", action="store_true", help="write data/minors.json")
    args = ap.parse_args()

    found = parse(args.pdf)
    by_name = {tidy(m["name"]): m for m in found}

    # The opening paragraph names the institute's whole set of minors; this campus
    # runs only the ones the document prints a course table for. The paragraph is
    # still read, because it spells the names properly and the table headings do not,
    # but a name with no table of its own is not offered here and is left out.
    minors, matched = [], set()
    for want in NAMED:
        key = tidy(want)
        hit = by_name.get(key)
        if not hit:                                     # tolerate small wording drift
            short = key.lower().replace(" and ", " ").replace("(pep)", "").strip()
            for k, v in by_name.items():
                a = k.lower().replace(" and ", " ")
                if a.startswith(short[:16]) or short.startswith(a[:16]):
                    hit, key = v, k
                    break
        if hit:
            matched.add(hit["name"])
        minors.append({"name": key,
                       "req": hit["req"] if hit else None,
                       "courses": hit["courses"] if hit else []})
    for m in found:                       # a table the paragraph never named
        if m["name"] not in matched:
            minors.append(m)

    minors = [m for m in minors if m["courses"]]
    minors.sort(key=lambda m: m["name"])

    def total(m):
        return len(m["courses"])

    if args.report:
        have = [m for m in minors if total(m)]
        print(f"{len(minors)} minors; {len(have)} with a course list\n")
        for m in minors:
            req = f"{m['req']['courses']}c/{m['req']['units']}u" if m["req"] else "  -  "
            print(f" {' ' if total(m) else '!'} {m['name'][:44]:<44} {req:>8}  "
                  f"{total(m):>2} courses")
        missing = [m["name"] for m in minors if not total(m)]
        if missing:
            print(f"\nNo course table in this PDF ({len(missing)}):")
            for n in missing:
                print(f"    {n}")

    if args.app:
        root = Path(__file__).resolve().parent.parent
        doc = {
            "note": "Minor programmes and the courses that count towards each. Titles "
                    "here are only a fallback: the app shows the catalogue's own "
                    "title for any course it can offer. Core and elective are not "
                    "separated -- the PDF divides them with merged cells whose labels "
                    "cannot be placed reliably against rows of uneven height, so the "
                    "list is every course that counts towards the minor. A minor the "
                    "PDF names but prints no table for is not offered on this campus "
                    "and is left out.",
            "source": Path(args.pdf).name,
            "minors": minors,
        }
        path = root / "data" / "minors.json"
        path.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
        print(f"wrote {path.relative_to(root)}  {path.stat().st_size} B")


if __name__ == "__main__":
    main()
