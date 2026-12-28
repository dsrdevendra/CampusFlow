#!/usr/bin/env python3
"""Pull the core courses (CDCs) of every programme out of an academic bulletin.

    python3 tools/import_cdcs.py Academic-Bulletin-2025-26.pdf --report
    python3 tools/import_cdcs.py Academic-Bulletin-2025-26.pdf --verify
    python3 tools/import_cdcs.py Academic-Bulletin-2025-26.pdf --app

The bulletin prints a "Semester-wise Pattern" page per programme: a two-column
table, First Semester on the left and Second Semester on the right, with one
block of rows per year of study. We read the page's own geometry, so a course
keeps the exact semester the bulletin gives it -- semester 3 for a second-year
first-semester course, and so on.

Two things the table says in print and we honour:

  * a row holding only the word "or" means the courses above and below it are
    alternatives. The student picks one, so neither is loaded as a core course.
  * each year block ends with a row of unit totals. Those rows are the year
    boundaries, and the I/II/III/IV markers in the margin are checked against
    them: any page where the two disagree is reported rather than guessed at.
"""

import argparse
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from pdf_table import read_rows                                     # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent

DEPT    = re.compile(r"^[A-Z]{2,6}$")
NUMBER  = re.compile(r"^[A-Z]?\d{3}[A-Z]?$")
IS_OR   = re.compile(r"^\s*or\s*$", re.I)
TOTAL   = re.compile(r"^(\d{1,2})(\s*[/-]\s*\d{1,2})?(\s*\(min\s*\)?)?\*?$", re.I)
YEARS   = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5}
# Practice School, thesis and study projects: real requirements, but never timetabled hours.
SKIP    = re.compile(r"T$|^BITS\s*F(22[12]|39[0-9]|41[0-9]|42[0-9])$")


def pages_of(rows):
    out = {}
    for r in rows:
        out.setdefault(r.page, []).append(r)
    for page in out.values():
        page.sort(key=lambda r: (-r.y, r.x))
    return out


def loose(word):
    """Matches a word even where the PDF splits it mid-letter: 'Pr ogramme', 'First Sem|ester'."""
    return re.compile(r"\s*".join(map(re.escape, word)), re.I)


LOOSE_PROG = loose("Programme")
LOOSE_YEAR = loose("Year")
LOOSE_HEAD = loose("Admitted to")
LOOSE_PATTERN = loose("Pattern")
LOOSE_FIRST = loose("First Semester")
LOOSE_SECOND = loose("Second Semester")


def y_lines(rows):
    """Blocks printed on the same baseline, top of the page first."""
    lines = {}
    for r in rows:
        lines.setdefault(round(r.y, 1), []).append(r)
    return [(y, sorted(lines[y], key=lambda b: b.x)) for y in sorted(lines, reverse=True)]


def joined(blocks):
    """A baseline's text with no gaps, plus the x each character was printed at."""
    text, xs = "", []
    for b in blocks:
        for c in b.cells:
            text += c
            xs += [b.x] * len(c)
    return text, xs


def programme_pages(by_page):
    """page number -> programme name, taken from that page's heading."""
    found = {}
    for page, rows in by_page.items():
        lines = y_lines(rows)
        for i, (_y, blocks) in enumerate(lines):
            text = " ".join(c for b in blocks for c in b.cells)
            m = LOOSE_HEAD.search(text)
            if not m or not LOOSE_PATTERN.search(text[:m.start()]):
                continue
            name = text[m.end():]
            if not name.strip() and i + 1 < len(lines):     # name wrapped to the next line
                name = " ".join(c for b in lines[i + 1][1] for c in b.cells)
            for cut in (LOOSE_PROG, LOOSE_YEAR):
                c = cut.search(name)
                if c:
                    name = name[:c.start()]
            name = re.sub(r"\s+", " ", name).strip(" -,")
            if name:
                found[page] = name
            break
    return found


def header_of(rows):
    """x of the First Semester column, its units column, the Second Semester column and its units."""
    for _y, blocks in y_lines(rows):
        text, xs = joined(blocks)
        m1, m2 = LOOSE_FIRST.search(text), LOOSE_SECOND.search(text)
        if not (m1 and m2 and m1.start() < m2.start()):
            continue
        first, second = xs[m1.start()], xs[m2.start()]
        units = [xs[m.start()] for m in re.finditer(r"U", text)]
        u1 = next((x for x in units if first < x < second), None)
        u2 = next((x for x in reversed(units) if x > second), None)
        if u1 is None or u2 is None:                        # no "U" headings: split the difference
            u1, u2 = (first + second) / 2, second + 125
        return first, u1, second, u2
    return None


CAPS = re.compile(r"^[A-Z]{1,6}$")


def codes_on(rows):
    """(code, x, y) for every course code printed on the page.

    The PDF splits cells wherever it likes -- Mechanical's page prints "BITS F101" as
    "BI" + "TS" + "F101" -- so a department is built from consecutive capital-letter cells
    and the number from the cells that follow it.
    """
    out = []
    for y, blocks in y_lines(rows):
        flat = [(c, b.x) for b in blocks for c in b.cells]
        i = 0
        while i < len(flat):
            dept, hit = "", None
            for k in range(i, min(i + 3, len(flat))):
                if not CAPS.match(flat[k][0]):
                    break
                dept += flat[k][0]
                if not DEPT.match(dept):
                    continue
                number, j = "", k + 1
                while j < len(flat) and len(number) < 6:
                    number += flat[j][0]
                    j += 1
                    if NUMBER.match(number):
                        hit = (f"{dept} {number}", flat[i][1], j)
                        break
                if hit:
                    break
            if hit:
                out.append((hit[0], hit[1], y))
                i = hit[2]
            else:
                i += 1
    return out


def or_rows(rows, cols):
    """Baselines where one column holds the word 'or' and nothing else."""
    first, u1, second, u2 = cols
    bands = {1: (first - 75, u1 - 4), 2: (u1 + 10, u2 - 4)}
    out = []
    for y, blocks in y_lines(rows):
        for col, (lo, hi) in bands.items():
            cells = [c for b in blocks if lo <= b.x < hi for c in b.cells if c.strip()]
            if cells and all(IS_OR.match(c) for c in cells):
                out.append((col, y))
    return out


def is_total(cell):
    """'18', '21(min)', '18/21' -- a year's unit total, never a single course's units.

    A minimum on its own ('3(min)' against an elective row) is not a total: the figure has to
    be a full year's worth, which no single row of the table ever is.
    """
    m = TOTAL.match(cell)
    return bool(m) and (int(m.group(1)) >= 8 or bool(m.group(2)))


def total_rows(rows, cols):
    """The y of each year block's closing totals, which the table prints under both columns.

    A totals row carries nothing but the two figures: an elective row like
    "Discipline Electives 9(min) | Discipline Electives 9(min)" has the same shape under the
    units columns, and is told apart by the words printed beside them.
    """
    first, u1, second, u2 = cols
    code_ys = [y for _c, _x, y in codes_on(rows)]
    titles = []                                             # baselines with words in a column
    for y, blocks in y_lines(rows):
        for b in blocks:
            if any(c.strip() for c in b.cells) and (first - 75 <= b.x < u1 - 18
                                                    or u1 + 10 <= b.x < u2 - 18):
                titles.append(y)
                break
    left, right = [], []
    for y, blocks in y_lines(rows):
        for b in blocks:
            for c in b.cells:
                if not c.strip() or not is_total(c):
                    continue
                if u1 - 34 <= b.x <= u1 + 20:
                    left.append(y)
                elif u2 - 34 <= b.x <= u2 + 20:
                    right.append(y)
    out = []
    for y in left:
        near = [r for r in right if abs(r - y) <= 8]         # the totals may wrap a baseline apart
        if not near:
            continue
        mid = (y + near[0]) / 2
        if any(abs(mid - cy) <= 6 for cy in code_ys):        # a course row, not a totals row
            continue
        if any(abs(mid - ty) <= 7 for ty in titles):         # an elective row's minimum
            continue
        if all(abs(mid - got) > 8 for got in out):
            out.append(mid)
    return sorted(out, reverse=True)


def years_on(rows):
    """The I/II/III/IV markers in the margin: a cross-check on the totals rows."""
    marks = {}
    for r in rows:
        if len(r.cells) == 1 and r.cells[0] in YEARS and r.x < 95:
            marks.setdefault(YEARS[r.cells[0]], r.y)
    return sorted((y, pos) for y, pos in marks.items())


def parse(path, want_pages=None):
    rows = read_rows(path, pages=want_pages)
    by_page = pages_of(rows)
    out = {}
    for page, name in sorted(programme_pages(by_page).items()):
        rows_p = by_page[page]
        cols = header_of(rows_p)
        if not cols:
            continue
        totals = total_rows(rows_p, cols)
        if not totals:
            continue
        first, u1, second, u2 = cols

        def block_of(y):
            """Year of study: how many totals rows this course sits below, plus one."""
            return 1 + sum(1 for t in totals if y < t)

        items = []
        for code, x, y in codes_on(rows_p):
            items.append({"code": code, "col": 1 if x < u1 else 2,
                          "year": block_of(y), "y": y})

        # Alternatives: the courses either side of an "or" row, in that column.
        groups = []
        for col, y in or_rows(rows_p, cols):
            same = sorted([it for it in items if it["col"] == col], key=lambda it: -it["y"])
            above = [it for it in same if it["y"] > y]
            below = [it for it in same if it["y"] < y]
            if above and below and y - below[0]["y"] < 34 and above[-1]["y"] - y < 34:
                groups.append({above[-1]["code"], below[0]["code"]})
        merged = []
        for g in groups:
            for m in merged:
                if m & g:
                    m |= g
                    break
            else:
                merged.append(set(g))

        in_a_choice = {c for g in merged for c in g}
        semesters, choices = {}, {}
        for it in items:
            if SKIP.match(it["code"]):
                continue
            sem = (it["year"] - 1) * 2 + it["col"]
            if it["code"] in in_a_choice:
                continue
            semesters.setdefault(sem, [])
            if it["code"] not in semesters[sem]:
                semesters[sem].append(it["code"])
        for g in merged:
            if all(SKIP.match(c) for c in g):
                continue
            where = [it for it in items if it["code"] in g]
            sem = (where[0]["year"] - 1) * 2 + where[0]["col"]
            choices.setdefault(str(sem), []).append(sorted(g))

        # The margin's own year markers must land in the block the totals rows give them.
        checks = [f"year {yr} marker sits in block {block_of(pos)}"
                  for yr, pos in years_on(rows_p) if block_of(pos) != yr]
        out[name] = {"page": page,
                     "semesters": {str(k): v for k, v in sorted(semesters.items())},
                     "choices": choices,
                     "checks": checks}
    return out


def for_students(name):
    """A first-degree pattern the app serves: not a twinning programme, not a higher degree."""
    return not (COLLAB.search(name)
                or re.match(r"(M\.\s*E\.|M\.\s*Phil|Higher Degree)", name))


def write_app_files(data, catalogue):
    """data/cdcs.json and data/branches.json, the way the app reads them."""
    offered = set()
    if catalogue.exists():
        offered = {c["code"] for c in json.loads(catalogue.read_text())["courses"]}

    by_branch, choices_by, unmapped, report, checks = {}, {}, {}, [], []
    for name, got in sorted(data.items()):
        if not for_students(name):
            continue                                  # twinning and higher-degree patterns
        code = code_for(name)
        target = by_branch if code else unmapped
        key = code or name
        if key in target:                             # keep the first (main) page for a code
            continue
        target[key] = got["semesters"]
        if got["choices"]:
            choices_by[key] = got["choices"]
        for c in got["checks"]:
            checks.append(f"{key} (p{got['page']}): {c}")
        if code:
            have = sum(len([c for c in v if c in offered]) for v in got["semesters"].values())
            total = sum(len(v) for v in got["semesters"].values())
            report.append((key, name, have, total, got["page"]))

    cdcs = {
        "note": ("Core courses per programme code, per semester of the programme: \"1\" is the first "
                 "semester of year 1, \"4\" the second semester of year 2, and so on. Imported from "
                 "the academic bulletin by tools/import_cdcs.py, which reads the semester straight "
                 "from the bulletin's two-column pattern table."),
        "source": "Academic-Bulletin-2025-26.pdf",
        "bySemester": by_branch,
        "choices": choices_by,
        "choicesNote": ("Programme code -> semester -> groups of courses the bulletin prints as one "
                        "OR the other. None of them is loaded as a core course: the student picks "
                        "one from the course list."),
        "unmappedProgrammes": unmapped
    }
    (ROOT / "data" / "cdcs.json").write_text(json.dumps(cdcs, indent=1, ensure_ascii=False))

    branches = {
        "note": "Programme codes as the bulletin lists them (page III-55); the code sits in the ID after the year.",
        "codes": PROGRAMME_CODES
    }
    (ROOT / "data" / "branches.json").write_text(json.dumps(branches, indent=1, ensure_ascii=False))
    return report, checks


SEM_NAME = {1: "year 1 sem 1", 2: "year 1 sem 2", 3: "year 2 sem 1", 4: "year 2 sem 2",
            5: "year 3 sem 1", 6: "year 3 sem 2", 7: "year 4 sem 1", 8: "year 4 sem 2",
            9: "year 5 sem 1", 10: "year 5 sem 2"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("-o", "--out")
    ap.add_argument("--report", action="store_true", help="list the courses of every semester")
    ap.add_argument("--verify", action="store_true", help="show the pages whose own markers disagree")
    ap.add_argument("--only", help="substring of the programme name")
    ap.add_argument("--app", action="store_true", help="write data/cdcs.json and data/branches.json")
    args = ap.parse_args()

    data = parse(args.pdf)
    if args.only:
        data = {k: v for k, v in data.items() if args.only.lower() in k.lower()}

    for name, got in data.items():
        total = sum(len(v) for v in got["semesters"].values())
        print(f"p{got['page']:<4} {name}  ({total} courses)")
        if args.report:
            for sem, codes in got["semesters"].items():
                print(f"      sem {sem:>2} ({SEM_NAME.get(int(sem), '?')}): {', '.join(codes)}")
            for sem, groups in got["choices"].items():
                for g in groups:
                    print(f"      sem {sem:>2} choice: {' or '.join(g)}")

    if args.out:
        pathlib.Path(args.out).write_text(json.dumps(data, indent=1, ensure_ascii=False))
        print(f"wrote {args.out}")

    if args.verify:
        mine = {n: g for n, g in data.items() if for_students(n)}
        bad = [(got["page"], name, got["checks"]) for name, got in mine.items() if got["checks"]]
        print(f"\n{len(mine) - len(bad)} of {len(mine)} programme pages agree with their own "
              "year markers")
        for page, name, checks in bad:
            print(f"  p{page} {name[:46]}: {'; '.join(checks)}")

    if args.app:
        rows, checks = write_app_files(data, ROOT / "data" / "courses.json")
        print("\ncode   programme                                        in timetable")
        for code, name, have, total, _page in rows:
            print(f"{code:<6} {name[:48]:<48} {have:>3}/{total}")
        if checks:
            print("\nCHECK THE BULLETIN -- these pages disagree with their own year markers:")
            for c in checks:
                print("  " + c)
        done = {code for code, *_ in rows}
        gaps = [f"{c} {PROGRAMME_CODES[c]}" for c in PROGRAMME_CODES if c not in done]
        if gaps:
            print("\ncodes with no pattern page in this bulletin (those students get no core courses):")
            for g in gaps:
                print("  " + g)
        strays = [n for n in json.loads((ROOT / "data" / "cdcs.json").read_text())
                  ["unmappedProgrammes"]]
        if strays:
            print("\nprogrammes with a pattern page but no code in the bulletin's code table:")
            for n in strays:
                print(f"  {n} -- add it to PROGRAMME_CODES once you know the ID code")
        print("\nwrote data/cdcs.json and data/branches.json")


# ───────── programme codes, from the bulletin's own table (III-55) ─────────

PROGRAMME_CODES = {
    "A1": "B.E. Chemical",
    "A2": "B.E. Civil",
    "A3": "B.E. Electrical & Electronics",
    "A4": "B.E. Mechanical",
    "A5": "B.Pharm.",
    "A7": "B.E. Computer Science",
    "A8": "B.E. Electronics and Instrumentation",
    "A9": "B.E. Biotechnology",
    "AA": "B.E. Electronics and Communication",
    "AB": "B.E. Manufacturing",
    "AC": "B.E. Electronics and Computer Engineering",
    "AD": "B.E. Mathematics and Computing",
    "AE": "B.E. Architectural and Urban Engineering",
    "AF": "B.E. Chemical with specialization in Energy, Environment and Sustainability",
    "AG": "B.E. Mechanical with specialization in Aerospace",
    "AH": "B.E. Biotechnology with specialization in Applied Molecular Biology",
    "AI": "B.E. Biomedical Sciences and Engineering",
    "AJ": "B.E. Environmental and Sustainability Engineering",
    "B1": "M.Sc. Biological Sciences",
    "B2": "M.Sc. Chemistry",
    "B3": "M.Sc. Economics",
    "B4": "M.Sc. Mathematics",
    "B5": "M.Sc. Physics",
    "B6": "M.Sc. Physics with specialization in Space Science and Technology",
    "B7": "M.Sc. Semiconductor and Nanoscience",
    "C2": "M.Sc. General Studies",
    "C8": "Bachelor of Business Administration (Honours)",
}

# Checked longest first, so a specialization never matches its parent programme.
MATCH = [
    ("AH", "specializationinapplied"),          # ...in Applied Molecular Biology
    ("AF", "chemicalwithspecializationinenergy"),
    ("AG", "mechanicalwithspecializationinaerospace"),
    ("B6", "physicsspecializationinspacescience"),
    ("AE", "architectureandurbanengineering"),
    ("AE", "architecturalandurbanengineering"),
    ("AJ", "environmentalandsustainabilityengineering"),
    ("AC", "electronics&computerengineering"),
    ("AA", "electronics&communication"),
    ("A8", "electronicsandinstrumentation"),
    ("AD", "mathematicsandcomputing"),
    ("A3", "electrical&electronics"),
    ("A7", "computerscience"),
    ("C8", "bachelorofbusinessadministration"),
    ("B1", "biologicalsciences"),
    ("B7", "semiconductorandnanoscience"),
    ("C2", "generalstudies"),
    ("A9", "biotechnology"),
    ("AB", "manufacturing"),
    ("A1", "chemical"),
    ("A2", "civil"),
    ("A4", "mechanical"),
    ("A5", "pharm"),
    ("B2", "chemistry"),
    ("B3", "economics"),
    ("B4", "mathematics"),
    ("B5", "physics"),
]

COLLAB = re.compile(r"(rmit|buffalo|isu|iowa|dual|ub\b|rpi|csp|at BITS Pilani and)", re.I)


def code_for(name):
    """Programme code for a bulletin heading, or None."""
    if COLLAB.search(name):
        return None                                   # twinning programmes keep their own codes
    squashed = re.sub(r"[^a-z&]", "", name.lower())
    squashed = re.sub(r"^(be|bsc|msc|bpharm|bachelorof)", "", squashed)
    for code, needle in MATCH:
        if needle in squashed or needle in re.sub(r"[^a-z&]", "", name.lower()):
            return code
    return None


if __name__ == "__main__":
    main()
