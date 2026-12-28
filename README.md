# Timetable Generator — BITS Pilani, Dubai Campus

Enter a BITS ID, get your core courses (CDCs) for that branch and semester already loaded,
add the electives you want, pick which sections you'd accept, and generate a clash-free
timetable. Everything runs in the browser — there is no backend, no database and no
account.

The app holds no timetable of its own: it reads whatever semester was last imported.
Each semester the campus publishes a coursewise timetable PDF, and one command turns it
into the app's data.

## New semester, one command

```bash
sh tools/new_semester.sh "2026-27- II Semester TIMETABLE - FD.pdf"
```

Drop the new PDF in this folder, run that one line, publish. It does all of this:

| | |
|---|---|
| `data/courses.json` | every course, section, instructor, room, hour and exam date in the file |
| `data/meta.json` | the semester label, which half of the year it is, the academic year the IDs are read against, and the midsem and compre windows, taken from the exam dates in the file itself |
| `data/cdcs.json` | the core courses, rebuilt from the academic bulletin and matched to the new semester |
| `index.html` | a fresh build stamp, so no student is served a mix of old and new |

Nothing else needs touching: a student's year of study, their core courses, the exam
calendar and the week's hours all follow the file you imported.

**Read the three things it prints.**

* `CHECK THE PDF …` — the source file says something impossible (a period 10, say).
  One line per row; look those rows up in the PDF.
* `… programme pages agree with their own year markers` — the bulletin is read two
  independent ways and they are compared. Anything less than all of them means a page
  changed shape and wants a look.
* `PROBLEM …` from the checker, which is the only thing that should stop you publishing.
  Lines marked `note` are expected gaps, such as courses the campus does not run.

Then open the app and sign in as one student of each year to see the courses are theirs.

Right now the app is loaded with **2025-26 Semester 2** (`FD - TT.pdf`), as a stand-in
until the real file arrives. `2026-27- I Semester TIMETABLE - FD.pdf` imports the same
way, and both PDF layouts the campus has used so far are handled. Importing an older file
for reference does not rewind `cdcYearBase`, so the app never moves students back a year.

If the campus changes the layout of the PDF, the import will say so rather than quietly
guess: that is when the parser in `tools/import_tt.py` needs a change, not the app.

## The campus week

Taken from the LEGEND page of the timetable itself, and held in `data/meta.json`:

| Period | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|
| Starts | 7:30 | 8:25 | 9:20 | 10:15 | 11:10 | 12:05 | 13:00 | 13:55 | 14:50 |
| Ends | 8:20 | 9:15 | 10:10 | 11:05 | 12:00 | 12:55 | 13:50 | 14:45 | 15:40 |

Monday to Friday; Friday normally runs to period 5 (12:00). Lunch is taken in the
6th, 7th or 8th period. Exams: midsem 90 minutes, compre FN 8:30–11:30 or AN 12:30–15:30.

## Running it locally

```bash
python3 -m http.server 8765
```

Then open http://127.0.0.1:8765. It must be served over http, not opened as a
`file://` path, because the browser blocks `fetch` of the data files otherwise.

## How it hangs together

| File | What it does |
|---|---|
| `index.html` | The three screens (ID, courses, timetable) as empty shells |
| `css/app.css` | All styling, including the print layout and the mobile layout |
| `js/id.js` | Parses a BITS ID into admission year, branch codes and campus |
| `js/data.js` | Loads and normalises the four data files |
| `js/state.js` | What the student has picked; saved per ID in `localStorage` |
| `js/solver.js` | Picks one section per L/T/P so nothing overlaps |
| `js/ui/*.js` | Course cards, the add-courses picker, section picker, exam calendar, grid |
| `tools/pdf_table.py` | Reads a PDF's text with its positions, so tables come out as rows |
| `tools/import_tt.py` | Timetable PDF → `data/courses.json` (+ the semester and exam dates in `meta.json`) |
| `tools/import_cdcs.py` | Academic bulletin PDF → `data/cdcs.json` and `data/branches.json` |
| `tools/new_semester.sh` | All of the above, then the checker |
| `tools/stamp.py` | Stamps `index.html` with a build id so no browser serves half an old app |
| `tools/validate.py` | Checks the data files for mistakes before you publish |

### The solver

Each course contributes one lecture, one tutorial and one practical section (whichever
of those it has). The search is depth-first over courses, fewest options first, with the
occupied hours as the only hard constraint. Among clash-free arrangements it keeps the
best-scoring one: fewer days on campus beats everything, then the student's preferences
(first period free, a free lunch period, a free day, fewer gaps). If nothing fits, it reports the smallest
set of courses that cannot coexist, says which single course could be dropped to fix it,
and offers an arrangement with the fewest overlapping hours.

## The data files

Four files in `data/`, all plain JSON. Three of them are generated — edit the PDFs' import
rather than the files, or your work is lost on the next import.

### `meta.json`
The campus week: period numbering and times, day keys, exam sessions. The importer keeps
`semester`, `source`, `updatedOn` and the exam windows in step with whatever was imported;
everything else is campus-level and stays put. `cdcYearBase` is the academic year the
core-course lists are read against (2026 = the 2026-27 year, so a 2024 admit is in year 3),
and `semesterInYear` says which half of that year the timetable covers
— bump it each July.

### `branches.json`
Programme code → programme name (`A7` → B.E. Computer Science), exactly as the bulletin's
own table lists them. Generated by `import_cdcs.py`.

### `cdcs.json`
```json
"bySemester": { "A7": { "4": ["CS F211", "CS F241", "CS F212", "BITS F225"] } },
"choices":    { "A7": { "4": [["ECON F211", "MGTS F211"]] } }
```
Programme code → semester of the programme → core course codes, read out of the academic
bulletin's "Semester-wise Pattern" page. `"1"` is the first semester of year one, `"4"` the
second semester of year two, and so on: the bulletin prints the two semesters in two
columns, and the importer reads the semester straight off the page, so a second-year
student in an even semester gets exactly their four courses and not their whole year.

`meta.semesterInYear` (1 or 2, set by the timetable importer) decides which half of the
year is running, so a student's year of study plus that number gives the semester.

`choices` holds the groups the bulletin prints as "one **or** the other" — Principles of
Economics or Principles of Management, General Mathematics or Multivariable Calculus,
Practice School or Thesis. None of them is loaded as a core course: the student is shown
the pair and picks one, the way they pick an elective. Dual degrees get the union of both
programmes' lists, or a combined key like `"B3A7"` if you add one.

### Publishing a change
Run `python3 tools/stamp.py` after editing anything in `js/`, `css/` or `data/`
(`new_semester.sh` does it for you). It hashes every served file into a build id, writes
that id into `index.html` and rewires the module imports to `?v=<id>`, so a student's
browser either has the whole new app or the whole old one -- never yesterday's code against
today's courses. `validate.py` refuses to pass while the stamp is out of date.

### `courses.json`
```json
{
  "code": "CS F303",
  "title": "Computer Networks",
  "dept": "CS",
  "units": 4,
  "ic": "M Raja",
  "tags": [],
  "requires": [],
  "alongside": [],
  "unlocks": [],
  "sections": [
    { "id": "L1", "kind": "L", "instructors": ["..."], "room": "6118",
      "slots": [{ "day": "T", "hour": 3 }, { "day": "T", "hour": 4 }] }
  ],
  "exams": {
    "midsem": { "date": "2026-03-30", "slot": "AN" },
    "compre": { "date": "2026-06-01", "slot": "AN" }
  }
}
```

* `kind` — `L` lecture, `P` practical, and whatever else the file uses (`Q` shows up on
  BITS F103); a student takes one section of each kind a course has.
* `hour` — 1 to 9, matching `meta.json` (period 1 is 07:30, period 9 ends 15:40).
* `day` — `M T W Th F`.
* A two-hour practical is two slots in the same day, e.g. hours 1 and 2.
* `units` or `creditHours`, whichever the course uses.
* Anything the file doesn't have can be left out; a course with no sections still counts
  towards the unit total and says so on the grid.

Run the checker after every data change:

```bash
python3 tools/validate.py
```

## Putting it online

It is a static site, so the server only hands out files: 700 students on registration day
is nothing. Any of these works, free:

* **GitHub Pages** — push the folder, Settings → Pages → deploy from the branch root.
* **Cloudflare Pages / Netlify** — drag the folder onto the dashboard, no build command.

Two things to do before the day:

1. Re-run `tools/validate.py` after the final data drop.
2. Check `updatedOn` in `meta.json` — the importer sets it to the day you imported, and
   the course screen shows it to students.

To publish a data correction mid-week, edit the JSON and redeploy; students pick it up on
their next refresh (the files are fetched with `no-cache`).

## What is kept on the student's device

Their ID, the courses they added, the sections they allowed, their preferences and any
saved timetable — all in `localStorage`, nowhere else. "Showing old courses? Reset saved
data" on the first screen clears it.
