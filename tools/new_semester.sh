#!/bin/sh
# Load a new semester into the app. One argument: the timetable PDF the campus published.
#
#   sh tools/new_semester.sh "2027-28- I Semester TIMETABLE - FD.pdf"
#
# It rewrites data/courses.json, points data/meta.json at the new semester and its
# exam dates, rebuilds the core-course lists, and checks the result.

set -e
cd "$(dirname "$0")/.."

if [ -z "$1" ]; then
  echo "give me the timetable PDF, e.g.  sh tools/new_semester.sh 'FD - TT.pdf'" >&2
  exit 1
fi

BULLETIN=${2:-Academic-Bulletin-2025-26.pdf}

echo "== timetable =="
python3 tools/import_tt.py "$1"

if [ -f "$BULLETIN" ]; then
  echo
  echo "== core courses =="
  python3 tools/import_cdcs.py "$BULLETIN" --app --verify | sed -n "/programme pages agree/,\$p"

  echo
  echo "== humanities pool =="
  python3 tools/import_huels.py "$BULLETIN" --app --verify --check

  echo
  echo "== discipline electives =="
  python3 tools/import_dels.py "$BULLETIN" --app --verify

  echo
  echo "== how many electives each branch needs =="
  python3 tools/import_requirements.py "$BULLETIN" --app --verify
else
  echo "(no bulletin at $BULLETIN, keeping the core courses, the humanities pool and the discipline electives as they are)"
fi

PREREQS="${PREREQS:-Pre-requisite_course_details_catalogue.pdf}"
if [ -f "$PREREQS" ]; then
  echo
  echo "== prerequisites =="
  python3 tools/import_prereqs.py "$PREREQS" --app --verify
else
  echo "(no prerequisite catalogue at $PREREQS, keeping the prerequisites as they are)"
fi

echo
echo "== stamp =="
python3 tools/stamp.py

echo
echo "== check =="
python3 tools/validate.py
