/* Which courses a student can still add, and in plain words why not.

   A section a student has picked speaks for that hour: they cannot sit in two rooms at
   once, so a course whose every section wants one of those hours is shown in the list
   but cannot be chosen. Only the week rules a course out here -- how many courses a
   student may register for is asked when they want a timetable or an exam calendar,
   never while they are still choosing. Two things can rule one out:

     1. an hour that is already taken by a section the student picked -- certain, and
        nameable: the day, the hour and whose class it is;
     2. no arrangement at all, once the courses whose sections are still open are free
        to move -- only asked when the first test clears, and only when something can
        actually move.

   Verdicts are worked out once per set of choices and kept, so typing in the search
   box costs nothing. */

import { course as getCourse, sectionsOfKind, slotKey, dayLabel, hourLabel, prettyDate }
  from './data.js';
import { state, takenCodes, allowedFor } from './state.js';
import { optionsFor, feasible } from './solver.js';

let key = null;        // the choices these verdicts were worked out for
let cache = new Map();
let held = null;       // cell -> "CS F301 L1"
let allFixed = false;  // every course the student has is pinned to one section

/** A signature of everything a verdict depends on. */
function signature() {
  return JSON.stringify([takenCodes(), state.allowed]);
}

/** The one section of this kind the student is committed to, if there is one. A kind
 *  that runs a single section is settled too: there is nothing there to choose. */
function fixedSection(c, kind) {
  const pool = sectionsOfKind(c, kind);
  const want = allowedFor(c.code, kind);
  if (want.length === 1) return pool.find(s => s.id === want[0]) ?? null;
  return pool.length === 1 ? pool[0] : null;
}

function rebuild() {
  held = new Map();
  allFixed = true;
  for (const code of takenCodes()) {
    const c = getCourse(code);
    if (!c) continue;
    for (const kind of c.kinds) {
      const sec = fixedSection(c, kind);
      if (!sec) { allFixed = false; continue; }
      for (const slot of sec.slots) held.set(slotKey(slot.day, slot.hour), `${code} ${sec.id}`);
    }
  }
}

/** "Tuesday 09:20 - 10:10" for a grid cell. */
function whenLabel(cell) {
  const i = cell.lastIndexOf('-');
  return `${dayLabel(cell.slice(0, i))} ${hourLabel(+cell.slice(i + 1))}`;
}

/** A course whose paper sits in the same slot as one the student already has.
 *  A compre is the end of it; a midsem can be sorted out with the instructors, so only
 *  the compre rules a course out -- the midsem is said plainly and left to the student. */
function examClash(c, which) {
  const mine = c.exams?.[which];
  if (!mine?.date) return null;
  for (const other of takenCodes()) {
    const theirs = getCourse(other)?.exams?.[which];
    if (theirs?.date === mine.date && theirs.slot === mine.slot) {
      return `Its ${which} is on ${prettyDate(mine.date)} in the same sitting as ${other}.`;
    }
  }
  return null;
}

function judge(code) {
  const c = getCourse(code);
  if (!c) return { ok: true };
  if (takenCodes().includes(code)) return { ok: true };

  const compre = examClash(c, 'compre');
  if (compre) return { ok: false, why: compre, kind: 'exam' };

  // Worth knowing before they choose, but never a reason to stop them.
  const midsem = examClash(c, 'midsem');
  const fits = midsem ? { ok: true, note: midsem } : { ok: true };

  // A combination whose own sections overlap is not a way the course can be taken,
  // so it is not evidence that the course fits. It is still kept in the solver, which
  // needs something to put on the grid when the student's own picks leave nothing.
  const all = optionsFor(code);
  const combos = all.some(o => !o.selfOverlap) ? all.filter(o => !o.selfOverlap) : all;
  if (!combos.some(o => o.cells.length)) return fits;   // no hours listed to clash with

  // 1. An hour already spoken for cannot be shared.
  let hit = null;
  const clear = combos.filter(o => {
    const bad = o.cells.find(cell => held.has(cell));
    if (bad && !hit) hit = bad;
    return !bad;
  });
  if (!clear.length) {
    const many = combos.length > 1;
    const whose = many ? `All ${combos.length} of its sections want` : 'Its only section wants';
    return {
      ok: false, kind: 'clash',
      why: `${whose} an hour you are already in class \u2014 ${whenLabel(hit)} is ${held.get(hit)}.`
    };
  }

  // 2. Room here, but only if the courses you have not pinned down are free to move.
  if (!allFixed && !feasible([...takenCodes(), code], state.prefs)) {
    return {
      ok: false, kind: 'nofit',
      why: 'There is no way to arrange your courses that leaves room for this one.'
    };
  }
  return fits;
}

/** @returns {{ok:boolean, why?:string, kind?:string}} */
export function fitOf(code) {
  const now = signature();
  if (now !== key) { key = now; cache = new Map(); rebuild(); }
  if (!cache.has(code)) cache.set(code, judge(code));
  return cache.get(code);
}

/** Courses the student has that still have a section to choose, in bulletin order. */
export function unpinned() {
  return takenCodes().filter(code => {
    const c = getCourse(code);
    return c && c.kinds.some(k => !fixedSection(c, k));
  });
}
