#!/usr/bin/env python3
"""Read how many electives each programme must complete into data/requirements.json.

   Every programme prints a summary line at the top of its semester-wise pattern page
   (bulletin pages 205-232) saying how many discipline electives it asks for. The open
   and humanities totals are not printed there: they are stated institute-wide in the
   twinning-programme footnotes, the same two numbers on every page that mentions them,
   so they are read from those and checked for disagreement rather than assumed.

       python3 tools/import_requirements.py <bulletin.pdf> --report --verify --app
"""

import importlib.util
import json
import pathlib
import re
import sys
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "requirements.json"
DEFAULT_PDF = ROOT / "Academic-Bulletin-2025-26.pdf"

PATTERN_PAGES = range(205, 233)
FOOTNOTE_PAGES = range(340, 430)

HEAD = re.compile(r"Semester\s*-?\s*wise\s+Patt?\s*ern\s+for\s+Students\s+Admitted\s+to\s+(.+?)\s*$",
                  re.I | re.M)
SUMMARY = re.compile(r"Discipline\s+Electives?\s*[-–:]?\s*(\d+)\s*Units?\s*\(?\s*(min)?\s*\)?"
                     r"\s*[-–]?\s*\(?\s*(\d+)\s*Courses?\s*\(?\s*(min)?", re.I)
OPEN_TOTAL = re.compile(r"Open\s+Elective[^.]{0,60}?out\s+of\s+(?:a\s+)?(?:total\s+)?"
                        r"(?:required\s+)?(\d+)|out\s+of\s+(\d+)\s+required[^.]{0,20}", re.I)
HUEL_TOTAL = re.compile(r"out\s+of\s+(?:the\s+)?total\s+(?:required\s+)?(\d+)\s*HUELs?|"
                        r"(\d+)\s*HUELs?\s+at\s+BITS|humanities\s+elective[^.]{0,40}?out\s+of\s+(\d+)",
                        re.I)

# Two pages print no heading of their own; the bulletin names them in the body instead.
UNHEADED = {217: "B.E. Mechanical", 221: "B.E. Robotics & Industrial Automation"}


def squash(text):
    return re.sub(r"[^a-z]", "", text.lower().replace("&", "and"))


def _pdf_table():
    spec = importlib.util.spec_from_file_location("pdf_table", ROOT / "tools" / "pdf_table.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def page_text(pdf, pages):
    """{page number: its text}, for the pages asked for."""
    out = {}
    for row in _pdf_table().read_table(str(pdf), tol=2.0, pages=pages):
        out.setdefault(row.page, []).append(" ".join(row.cells))
    return {p: "\n".join(v) for p, v in out.items()}


def tidy(name):
    return re.sub(r"\s+", " ", name).strip() \
        .replace("B .E.", "B.E.").replace("B. E.", "B.E.").replace("M. Sc.", "M.Sc.") \
        .replace("M.Sc .", "M.Sc.").replace("Disc ipline", "Discipline") \
        .replace("Chemica l", "Chemical").replace("Comput er", "Computer") \
        .replace("wi th", "with").replace("Pr ogramme", "Programme") \
        .replace("Com munication", "Communication").replace("Course s", "Courses") \
        .removesuffix(" Programme").strip(" ,")


def read_programmes(pages):
    """[(programme name, discipline electives, units, is a minimum)] in page order."""
    out, name = [], None
    for p in sorted(pages):
        text = pages[p].replace("U nits", "Units").replace("Disc ipline", "Discipline") \
                       .replace("Discipline elective", "Discipline Electives") \
                       .replace("Course s", "Courses")
        head = HEAD.search(text)
        if p in UNHEADED:
            name = UNHEADED[p]
        elif head:
            name = tidy(head.group(1))
        found = SUMMARY.search(text)
        if not (name and found):
            continue
        units, min_u, courses, min_c = found.groups()
        if any(o[0] == name for o in out):
            continue
        out.append((name, int(courses), int(units), bool(min_u or min_c)))
    return out


def read_totals(pages):
    """The open and humanities totals, as the footnotes state them again and again."""
    opens, huels = Counter(), Counter()
    for text in pages.values():
        for line in text.split("\n"):
            if re.search(r"open\s+elective", line, re.I):
                for a, b in OPEN_TOTAL.findall(line):
                    if a or b:
                        opens[int(a or b)] += 1
            if re.search(r"humanities|HUEL", line, re.I):
                for trio in HUEL_TOTAL.findall(line):
                    got = next((x for x in trio if x), None)
                    if got:
                        huels[int(got)] += 1
    return opens, huels


# The bulletin and the ID-code table spell a few programmes differently.
ALIAS = {"bearchitectureandurbanengineering": "bearchitecturalandurbanengineering"}


def match_branches(programmes):
    """Tie each programme to the ID-code the app knows it by.

       Names rarely agree letter for letter: the bulletin truncates a heading that
       wrapped, and a plain name sits inside its own specialisation. So every pair is
       scored by how far the two names agree from the start, and the clearest pairs are
       taken first. One code can cover two streams -- General Studies prints two -- and
       then both are kept and the count is given as a range."""
    codes = json.loads((ROOT / "data" / "branches.json").read_text())["codes"]
    want = {code: ALIAS.get(squash(name), squash(name)) for code, name in codes.items()}

    def agree(a, b):
        n = 0
        while n < min(len(a), len(b)) and a[n] == b[n]:
            n += 1
        return n

    pairs = []
    for i, (name, courses, units, is_min) in enumerate(programmes):
        key = ALIAS.get(squash(name), squash(name))
        for code, needle in want.items():
            score = agree(key, needle)
            # Eight letters in is past "B.E. Elec"; below that the names are not
            # agreeing -- unless they agree entirely, as short ones like "B.Pharm." do.
            if score >= 8 or score == len(key) == len(needle):
                pairs.append((score, score == len(needle) == len(key), i, code))
    pairs.sort(key=lambda t: (-t[0], not t[1]))

    by_code, taken = {}, set()
    for _score, _exact, i, code in pairs:
        if code in by_code or i in taken:
            continue
        name, courses, units, is_min = programmes[i]
        by_code[code] = {"name": codes[code], "bulletin": [name], "del": courses,
                         "delUnits": units, "delIsMin": is_min}
        taken.add(i)

    # A stream the bulletin lists separately but the ID code does not distinguish.
    for _score, _exact, i, code in pairs:
        if i in taken or code not in by_code:
            continue
        name, courses, units, is_min = programmes[i]
        entry = by_code[code]
        entry["bulletin"].append(name)
        entry["delMax"] = max(entry.get("delMax", entry["del"]), courses)
        entry["del"] = min(entry["del"], courses)
        entry["delUnits"] = min(entry["delUnits"], units)
        taken.add(i)

    unmatched = [programmes[i][0] for i in range(len(programmes)) if i not in taken]
    return by_code, unmatched, codes


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    flags = {a for a in argv[1:] if a.startswith("--")}
    pdf = pathlib.Path(args[0]) if args else DEFAULT_PDF
    if not pdf.exists():
        print(f"no bulletin at {pdf}")
        return 1

    programmes = read_programmes(page_text(pdf, PATTERN_PAGES))
    opens, huels = read_totals(page_text(pdf, FOOTNOTE_PAGES))
    by_code, unmatched, codes = match_branches(programmes)
    oel = opens.most_common(1)[0][0] if opens else None
    huel = huels.most_common(1)[0][0] if huels else None

    print(f"{len(programmes)} programmes on pages {PATTERN_PAGES.start}-{PATTERN_PAGES.stop - 1}, "
          f"{len(by_code)} of them tied to an ID code")
    print(f"open electives: {oel} (said {opens[oel]} times), "
          f"humanities: {huel} (said {huels[huel]} times)")

    if "--report" in flags or not flags:
        for code, r in sorted(by_code.items()):
            star = "+" if r["delIsMin"] else " "
            print(f"  {code:3} {r['name'][:46]:46} {r['del']}{star} DEL "
                  f"({r['delUnits']}U) -> {r['del'] + (oel or 0) + (huel or 0)}{star} electives")

    ok = True
    if "--verify" in flags:
        other_open = {k: v for k, v in opens.items() if k != oel}
        other_huel = {k: v for k, v in huels.items() if k != huel}
        print(("  note " if other_open else "  ok   ")
              + (f"the footnotes also say {other_open} open electives" if other_open
                 else "every footnote agrees on the open-elective total"))
        print(("  note " if other_huel else "  ok   ")
              + (f"the footnotes also say {other_huel} humanities" if other_huel
                 else "every footnote agrees on the humanities total"))
        if unmatched:
            print(f"  note {len(unmatched)} programmes have no ID code: {unmatched}")
        missing = sorted(set(codes) - set(by_code))
        if missing:
            print(f"  note {len(missing)} ID codes have no pattern page: "
                  + ", ".join(f"{m} ({codes[m]})" for m in missing))
        if not by_code or oel is None or huel is None:
            print("  FAIL nothing usable was read")
            ok = False
        else:
            print(f"  ok   {len(by_code)} branches carry a discipline-elective count")

    if "--app" in flags:
        OUT.write_text(json.dumps({
            "source": "Academic-Bulletin-2025-26.pdf, pages 205-232 and the twinning footnotes",
            "note": "Discipline electives are per programme. Open and humanities electives are "
                    "the same for every branch. Counts marked as a minimum are printed that way "
                    "in the bulletin: there the unit total binds, not the number of courses.",
            "caution": "Read from the BITS Pilani bulletin. Check against a Dubai handbook "
                       "before treating these as final.",
            "openElectives": oel,
            "humanitiesElectives": huel,
            "byBranch": dict(sorted(by_code.items())),
        }, indent=1) + "\n")
        print(f"wrote {len(by_code)} branches to {OUT.relative_to(ROOT)}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
