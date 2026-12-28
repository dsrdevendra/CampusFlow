#!/usr/bin/env python3
"""Turn a BITS Dubai coursewise-timetable PDF into data/courses.json.

    python3 tools/import_tt.py "FD - TT.pdf"                       # writes data/courses.json
    python3 tools/import_tt.py "FD - TT.pdf" -o data/sem2.json     # somewhere else
    python3 tools/import_tt.py "FD - TT.pdf" --report              # what it found, no writing

Both PDF layouts the campus has used are handled: the one that prints a whole
row as a single run, and the one that prints every cell separately.
"""

import argparse
import datetime
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from pdf_table import read_table                                    # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent

COURSE_NO = re.compile(r"^([A-Z]{2,6})\s*([A-Z]?\d{3}[A-Z]?)$")
CREDITS   = re.compile(r"^\d+(\s+\d+)*\s*\*?$")
DAYS      = re.compile(r"^(?:(?:M|T|W|Th|F)\d+\s*)+$")
DAY_TOKEN = re.compile(r"(Th|M|T|W|F)(\d+)")
ROOM      = re.compile(r"^[A-Z]{0,3}\d{1,4}[A-Z]?$")
SECTION   = re.compile(r"^([LPTQS])\s?(\d{1,2})$")
KIND_ONLY = re.compile(r"^([LPTQS])$")
DATE      = re.compile(r"^(\d{1,2})\.(\d{1,2})\.(\d{4})\s*(FN|AN)?$")
TBA       = re.compile(r"^TBA$", re.I)
LABEL_START = ("practical", "lecture", "tutorial", "workshop")
HEADERS   = {"com cod", "crse_id", "course", "course no.", "legend", "title", "credit",
             "sec", "room", "days", "hours", "lunch", "new", "dates & days"}


SMALL = {"of", "and", "for", "in", "to", "the", "with", "a", "an", "on", "at", "its", "by"}
# Words that stay in capitals when a BLOCK LETTERS title is made readable.
KEEP_CAPS = {"I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X",
             "AI", "ML", "IT", "IOT", "VLSI", "CAD", "CAM", "CNC", "GIS", "HVAC", "DBMS", "SQL",
             "CFD", "RF", "UAV", "HR", "MIS", "ERP", "PDE", "ODE", "DSP", "VHDL", "FPGA", "3D", "2D"}


def pretty(text, title=False):
    """BLOCK LETTERS from the PDF into something readable; mixed case is left alone."""
    if not text or (not title and not text.isupper()):
        return text
    if text.strip() in {"TBA", "TBD"}:
        return text.strip()
    words = []
    for i, word in enumerate(text.split()):
        bare = word.strip(".,&-()").upper()
        if bare in KEEP_CAPS:
            words.append(word.upper())
        elif title and i and word.strip(".,&").lower() in SMALL:
            words.append(word.lower())
        else:
            low = word.lower()
            words.append(low[:1].upper() + low[1:])
    return " ".join(words)


def iso(day, month, year):
    return f"{year}-{int(month):02d}-{int(day):02d}"


class Course:
    def __init__(self, code, title):
        self.code, self.title = code, title
        self.lecture_hours = self.practical_hours = None
        self.units = None
        self.ic = ""
        self.sections = {}
        self.exam_dates = []

    def section(self, sid):
        if sid not in self.sections:
            self.sections[sid] = {"id": sid, "kind": sid[0], "instructors": [], "room": None, "slots": []}
        return self.sections[sid]


def split_credits(cell):
    """'1 3 4' -> (1, 3, 4);  '3 0 3' -> (3, 0, 3);  '3' -> (None, None, 3)."""
    nums = [int(n) for n in re.findall(r"\d+", cell)]
    if len(nums) >= 3:
        return nums[0], nums[1], nums[2]
    if len(nums) == 2:
        return nums[0], None, nums[1]
    if len(nums) == 1:
        return None, None, nums[0]
    return None, None, None


PERIODS = range(1, 10)          # the legend: "the number indicates period (1 to 9)"
WARNINGS = []


def slots_from(days_cell, where=""):
    """'W12 F2' -> four day/hour slots. A period outside 1-9 is dropped and reported."""
    out = []
    for day, hours in DAY_TOKEN.findall(days_cell):
        for h in hours:
            if int(h) in PERIODS:
                out.append({"day": day, "hour": int(h)})
            else:
                WARNINGS.append(f"{where}: {days_cell!r} has period {h}, which does not exist")
    return out


def take_tail(cells):
    """Pull exam dates, days, room and section id off a row, in that order."""
    cells = list(cells)
    # A course with no midsem prints a dash in that column. Stopping on it left the
    # day/hour code stranded at the end of the row, where it was read as an
    # instructor's name and the section lost its hours altogether: HSS F101's L1 sits
    # on a Friday and arrived with nothing to put on the grid.
    dates = []
    while cells and (DATE.match(cells[-1]) or cells[-1].strip() in {"-", "\u2013", "\u2014"}):
        cell = cells.pop()
        if DATE.match(cell):
            dates.insert(0, cell)

    # TBA stands in for whichever column is not settled yet, and is read here as the
    # placeholder it is rather than carried along as a value. Left in the row it drifted
    # into the instructor list and pushed the real name out, so a course whose teacher
    # the notice does name was printed as TBA anyway.
    days = None
    saw_days = False
    if cells and TBA.match(cells[-1]):
        cells.pop(); saw_days = True          # hours not announced for this section
    elif cells and DAYS.match(cells[-1]):
        days = cells.pop(); saw_days = True

    # A room only if taking it would not swallow the section id.
    room = None
    if len(cells) > 1 and saw_days and TBA.match(cells[-1]):
        cells.pop()                            # room not announced: left unset
    elif len(cells) > 1 and saw_days and ROOM.match(cells[-1]) and not SECTION.match(cells[-1]):
        room = cells.pop()

    sid = None
    if cells and cells[0].lower().startswith(LABEL_START):
        cells.pop(0)
    if cells and SECTION.match(cells[0]):
        m = SECTION.match(cells.pop(0))
        sid = m.group(1) + str(int(m.group(2)))
    elif len(cells) >= 2 and KIND_ONLY.match(cells[0]) and cells[1].isdigit():
        sid = cells[0] + str(int(cells[1]))
        del cells[:2]

    who = [c for c in cells if c and not DATE.match(c)]
    return sid, who, room, days, dates


def parse(path, warn):
    courses, order = {}, []
    current = None

    for row in read_table(path):
        cells = [c.strip() for c in row.cells if c.strip()]
        if not cells:
            continue
        head = cells[0].lower()
        if head == "legend":
            break
        if head in HEADERS or cells[0].startswith("COURSE "):
            continue

        # A new course: computer code, then the course number.
        if len(cells) >= 3 and cells[0].isdigit() and COURSE_NO.match(cells[1]):
            dept, number = COURSE_NO.match(cells[1]).groups()
            code = f"{dept} {number}"
            rest = cells[3:]
            credit = rest.pop(0) if rest and CREDITS.match(rest[0]) else ""

            course = courses.get(code)
            if not course:
                course = courses[code] = Course(code, pretty(cells[2], title=True))
                order.append(code)
            current = course
            course.lecture_hours, course.practical_hours, course.units = split_credits(credit)

            sid, who, room, days, dates = take_tail(rest)
            if who:
                course.ic = who[0]
            if dates:
                course.exam_dates = dates
            if sid:
                sec = course.section(sid)
                sec["room"] = room
                sec["slots"] += slots_from(days or "", course.code)
                sec["instructors"] = who[1:] if len(who) > 1 else who
            elif days:
                sec = course.section("L1")
                sec["room"] = room
                sec["slots"] += slots_from(days, course.code)
                sec["instructors"] = who
            continue

        # Otherwise: another section of the course above.
        if current is None:
            continue
        sid, who, room, days, dates = take_tail(cells)
        if not sid:
            if dates and not current.exam_dates:
                current.exam_dates = dates
            elif warn and (days or room):
                print(f"  ? unplaced row near {current.code}: {' | '.join(cells)}", file=sys.stderr)
            continue
        sec = current.section(sid)
        if room:
            sec["room"] = room
        if days:
            sec["slots"] += slots_from(days, f"{current.code} {sid}")
        if who:
            sec["instructors"] = who
        if dates and not current.exam_dates:
            current.exam_dates = dates

    return [courses[c] for c in order]


def classify_exams(courses):
    """The earlier cluster of dates is the midsem, the later one the compre."""
    months = sorted({f"{m.group(3)}-{int(m.group(2)):02d}"
                     for c in courses for d in c.exam_dates
                     for m in [DATE.match(d)] if m})
    if not months:
        return {}, {}
    # Midsems and compres sit in two clumps of months; split at the widest gap.
    index = [int(m[:4]) * 12 + int(m[5:]) for m in months]
    gaps = [(index[i + 1] - index[i], i + 1) for i in range(len(index) - 1)]
    split = months[max(gaps)[1]] if gaps else months[0]
    out = {}
    for c in courses:
        exams = {}
        for d in c.exam_dates:
            m = DATE.match(d)
            day, month, year, session = m.groups()
            key = f"{year}-{int(month):02d}"
            which = "midsem" if key < split else "compre"
            exams[which] = {"date": iso(day, month, year), "slot": session or "FN"}
        out[c.code] = exams
    return out, {"months": months, "split": split}


def build(path, semester, warn=False):
    WARNINGS.clear()
    courses = parse(path, warn)
    exams, info = classify_exams(courses)

    out = []
    for c in courses:
        sections = []
        for sid, s in sorted(c.sections.items(), key=lambda kv: (kv[1]["kind"], int(kv[0][1:]))):
            seen, slots = set(), []
            for slot in s["slots"]:
                key = (slot["day"], slot["hour"])
                if key not in seen:
                    seen.add(key)
                    slots.append(slot)
            sections.append({"id": sid, "kind": s["kind"],
                             "instructors": [pretty(n) for n in (s["instructors"] or ([c.ic] if c.ic else []))],
                             "room": s["room"], "slots": slots})
        out.append({
            "code": c.code,
            "title": c.title,
            "dept": c.code.split()[0],
            "units": c.units,
            "lectureHours": c.lecture_hours,
            "practicalHours": c.practical_hours,
            "ic": pretty(c.ic),
            "tags": [],
            "requires": [], "alongside": [], "unlocks": [],
            "sections": sections,
            "exams": exams.get(c.code, {})
        })

    return {
        "note": f"Imported from {pathlib.Path(path).name} by tools/import_tt.py. Do not hand-edit; re-run the importer.",
        "semester": semester,
        "source": pathlib.Path(path).name,
        "courses": out
    }, info


def update_meta(data, meta_path):
    """Point meta.json at the semester just imported: label, exam windows, date."""
    if not meta_path.exists():
        return None
    meta = json.loads(meta_path.read_text())
    meta["semester"] = data["semester"]
    # 1 or 2: which half of the academic year this is, so a student's year of study turns into
    # the semester the bulletin numbers its core courses by.
    half = re.search(r"Semester\s*([12])\s*$", data["semester"])
    if half:
        meta["semesterInYear"] = int(half.group(1))

    # The academic year the ID is read against: 2026 means 2026-27, so a 2024 admit is in
    # year 3. It follows the newest timetable imported and never goes backwards, so pulling an
    # older file in for reference does not rewind the app under the students using it.
    year = re.match(r"(\d{4})-\d{2}", data["semester"])
    if year:
        found = int(year.group(1))
        if found >= meta.get("cdcYearBase", 0):
            meta["cdcYearBase"] = found
        else:
            meta.setdefault("notes", {})["cdcYearBase"] = (
                f"kept at {meta['cdcYearBase']}: {data['semester']} is older than that")

    meta["source"] = data["source"]
    meta["updatedOn"] = datetime.date.today().isoformat()

    for which in ("midsem", "compre"):
        dates = sorted(c["exams"][which]["date"] for c in data["courses"] if c["exams"].get(which))
        if not dates:
            continue
        window = meta.setdefault("exams", {}).setdefault(which, {"label": which.title()})
        window["from"], window["to"] = dates[0], dates[-1]

    meta_path.write_text(json.dumps(meta, indent=1, ensure_ascii=False) + "\n")
    return meta


def guess_semester(path):
    txt = pathlib.Path(path).stem.upper()
    rows = read_table(path)
    head = " ".join(c for r in rows[:12] for c in r.cells).upper()
    m = re.search(r"(FIRST|SECOND)\s+SEMESTER\s+(\d{4}-\d{2})", head) or \
        re.search(r"(\d{4}-\d{2}).{0,20}(I{1,2})\s+SEMESTER", txt)
    if m and m.group(1) in ("FIRST", "SECOND"):
        return f"{m.group(2)} Semester {1 if m.group(1) == 'FIRST' else 2}"
    if m:
        return f"{m.group(1)} Semester {len(m.group(2))}"
    return txt.title()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("-o", "--out", default=str(ROOT / "data" / "courses.json"))
    ap.add_argument("--semester", default=None)
    ap.add_argument("--report", action="store_true", help="print what was found, write nothing")
    ap.add_argument("--keep-meta", action="store_true",
                    help="do not touch data/meta.json (by default the semester and exam dates follow the import)")
    args = ap.parse_args()

    semester = args.semester or guess_semester(args.pdf)
    data, info = build(args.pdf, semester, warn=args.report)

    courses = data["courses"]
    sections = sum(len(c["sections"]) for c in courses)
    slots = sum(len(s["slots"]) for c in courses for s in c["sections"])
    no_sections = [c["code"] for c in courses if not c["sections"]]
    no_exam = [c["code"] for c in courses if not c["exams"]]

    print(f"{semester}: {len(courses)} courses, {sections} sections, {slots} scheduled hours")
    print(f"  exam months {info.get('months')} split at {info.get('split')}")
    print(f"  {len(no_sections)} courses with no timetabled hours (projects, seminars and the like)")
    print(f"  {len(no_exam)} courses with no exam date")
    for w in WARNINGS:
        print(f"  CHECK THE PDF  {w}")
    if args.report:
        for c in courses[:8]:
            line = ", ".join(f"{s['id']} {' '.join(d['day'] + str(d['hour']) for d in s['slots'])}"
                             for s in c["sections"])
            print(f"   {c['code']:<12} {c['title'][:34]:<34} u={c['units']} | {line}")
        return

    pathlib.Path(args.out).write_text(json.dumps(data, indent=1, ensure_ascii=False))
    print(f"  wrote {args.out}")

    meta_path = ROOT / "data" / "meta.json"
    if not args.keep_meta and pathlib.Path(args.out).resolve() == (ROOT / "data" / "courses.json"):
        meta = update_meta(data, meta_path)
        if meta:
            mid, com = meta["exams"].get("midsem", {}), meta["exams"].get("compre", {})
            print(f"  meta.json now says {meta['semester']}, year base {meta.get('cdcYearBase')}, "
                  f"midsem {mid.get('from')}..{mid.get('to')}, compre {com.get('from')}..{com.get('to')}")
            kept = (meta.get("notes") or {}).get("cdcYearBase")
            if kept:
                print(f"  NOTE  year base {kept}")


if __name__ == "__main__":
    main()
