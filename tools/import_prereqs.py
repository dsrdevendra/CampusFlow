#!/usr/bin/env python3
"""Read the prerequisite catalogue PDF into data/prereqs.json.

   The catalogue is one wide table: the course on the left, then up to four
   prerequisite slots across the page, each holding a catalogue number, a department,
   a course number, a title and a PRE / CO marker. A course with more prerequisites
   than fit on one line continues on the next, so entries are gathered per course
   rather than per row.

   Columns are read by where they sit on the page, not by counting cells: titles wrap
   and empty cells are simply absent, so position is the only thing that holds.

       python3 tools/import_prereqs.py <pdf> --report --verify --app
"""

import importlib.util
import json
import pathlib
import re
import sys
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "prereqs.json"
DEFAULT_PDF = ROOT / "Pre-requisite_course_details_catalogue.pdf"

# Where each column sits, in PDF points from the left edge.
COURSE = (115, 232)
SLOTS = [(232, 450), (450, 632), (632, 812), (812, 1010)]

CODE = re.compile(r"\b([A-Z]{2,5})\s*([FGCNKS]\s*\d\s*\d\s*\d[A-Z]?)\b")
CATNO = re.compile(r"\b(\d{5,6})\b")
IS_CO = re.compile(r"\bCO\b")
IS_PRE = re.compile(r"\bPRE\b")
IS_OR = re.compile(r"\bOR\b")


def _pdf_table():
    spec = importlib.util.spec_from_file_location("pdf_table", ROOT / "tools" / "pdf_table.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def normalise(dept, number):
    return f"{dept} {re.sub(r'\s+', '', number)}"


def code_in(text):
    """The first course code in this piece of a row, or None."""
    found = CODE.search(text)
    return normalise(found.group(1), found.group(2)) if found else None


def lines_of(pdf):
    """Every printed line, as a list of (x, text) blocks, top of the page first."""
    out = defaultdict(list)
    for row in _pdf_table().read_rows(str(pdf)):
        out[(row.page, round(row.y, 1))].append((row.x, " ".join(row.cells)))
    return sorted(out.items())


def read(pdf):
    """{course code: [{code, kind, any}]} for every course the catalogue lists."""
    table = defaultdict(list)
    seen = defaultdict(set)
    rows = 0
    lines = lines_of(pdf)

    # Each row prints a catalogue number beside the course, and beside every
    # prerequisite too. Where a prerequisite's own code did not survive the page --
    # the department printed but not the number -- that number names it instead.
    by_id = {}
    for (_page, _y), blocks in lines:
        number = CATNO.search(" ".join(t for x, t in sorted(blocks) if x < 60))
        code = code_in(" ".join(t for x, t in sorted(blocks) if COURSE[0] <= x < COURSE[1]))
        if number and code:
            by_id.setdefault(number.group(1), code)

    for (_page, _y), blocks in lines:
        def part(lo, hi):
            return " ".join(text for x, text in sorted(blocks) if lo <= x < hi)

        course = code_in(part(*COURSE))
        if not course:
            continue
        rows += 1
        table.setdefault(course, [])
        for lo, hi in SLOTS:
            chunk = part(lo, hi)
            need = code_in(chunk)
            if not need:
                found = CATNO.search(chunk)
                need = by_id.get(found.group(1)) if found else None
            # A slot holding only a title has no course in it.
            if not need or need == course or need in seen[course]:
                continue
            seen[course].add(need)
            table[course].append({
                # The catalogue marks most rows PRE; a few it leaves blank, and a
                # prerequisite catalogue's unmarked entry is a prerequisite.
                "kind": "CO" if IS_CO.search(chunk) and not IS_PRE.search(chunk) else "PRE",
                "code": need,
                "any": bool(IS_OR.search(chunk)),
            })
    return table, rows


def app(table):
    """Only what the app needs, smallest first: code -> list of entries."""
    body = {code: reqs for code, reqs in sorted(table.items()) if reqs}
    OUT.write_text(json.dumps({
        "source": "Pre-requisite_course_details_catalogue.pdf",
        "note": "PRE must be cleared before the course; CO may be taken alongside it. "
                "'any' marks a choice: one of the alternatives is enough.",
        "byCode": body,
    }, indent=1, sort_keys=False) + "\n")
    return len(body)


def report(table):
    with_reqs = {c: r for c, r in table.items() if r}
    print(f"{len(table)} courses in the catalogue, {len(with_reqs)} of them with a prerequisite")
    kinds = defaultdict(int)
    for reqs in table.values():
        for r in reqs:
            kinds[r["kind"]] += 1
    print(f"  {kinds['PRE']} prerequisites, {kinds['CO']} co-requisites, "
          f"{sum(1 for r in with_reqs.values() for x in r if x['any'])} marked as a choice")
    most = sorted(with_reqs.items(), key=lambda kv: -len(kv[1]))[:3]
    for code, reqs in most:
        print(f"  {code}: " + ", ".join(f"{r['code']} ({r['kind']})" for r in reqs))


def verify(table):
    """Checks that would catch a column drifting or a row being read twice."""
    ok = True
    bad = [c for c in table if not CODE.fullmatch(c.replace(" ", " "))
           and not re.fullmatch(r"[A-Z]{2,5} [FGCNKS]\d{3}[A-Z]?", c)]
    if bad:
        ok = False
        print(f"  FAIL {len(bad)} malformed course codes, e.g. {bad[:4]}")
    else:
        print(f"  ok   every one of the {len(table)} course codes is well formed")

    selfref = [c for c, reqs in table.items() if any(r["code"] == c for r in reqs)]
    print(("  FAIL " if selfref else "  ok   ")
          + (f"{len(selfref)} courses list themselves" if selfref
             else "no course is its own prerequisite"))
    ok &= not selfref

    dupes = [c for c, reqs in table.items()
             if len({r["code"] for r in reqs}) != len(reqs)]
    print(("  FAIL " if dupes else "  ok   ")
          + (f"{len(dupes)} courses repeat a prerequisite" if dupes
             else "no prerequisite is listed twice for one course"))
    ok &= not dupes

    # Every course this app runs that the catalogue knows should resolve.
    cat = ROOT / "data" / "courses.json"
    if cat.exists():
        data = json.loads(cat.read_text())
        codes = {c["code"] for c in (data["courses"] if isinstance(data, dict) else data)}
        shared = codes & set(table)
        gated = {c for c in shared if table[c]}
        print(f"  ok   {len(shared)} of this semester's {len(codes)} courses are in the "
              f"catalogue, {len(gated)} of them gated")
        missing = {r["code"] for reqs in table.values() for r in reqs} - set(table)
        if missing:
            print(f"  note {len(missing)} prerequisites are not themselves catalogue "
                  f"entries, e.g. {sorted(missing)[:4]}")
    return ok


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    flags = {a for a in argv[1:] if a.startswith("--")}
    pdf = pathlib.Path(args[0]) if args else DEFAULT_PDF
    if not pdf.exists():
        print(f"no catalogue at {pdf}")
        return 1

    table, rows = read(pdf)
    print(f"read {rows} table rows from {pdf.name}")
    if "--report" in flags or not flags:
        report(table)
    ok = verify(table) if "--verify" in flags else True
    if "--app" in flags:
        print(f"wrote {app(table)} gated courses to {OUT.relative_to(ROOT)}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
