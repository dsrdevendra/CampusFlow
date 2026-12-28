/* App state, persisted per ID in localStorage. */

import { normaliseCode, course as getCourse, unitsOf } from './data.js';

const NS = 'ttgen:v1';
const keyFor = id => `${NS}:${id}`;
const LAST = `${NS}:last`;

export const DEFAULT_PREFS = {
  warnCompre: true,     // flag same-day / back-to-back exams
  avoidFirstHour: false,// try to keep the first period free
  avoidLunch: false,    // try to keep one lunch period free
  compact: true,        // fewer gaps between classes
  freeDay: ''           // '', 'M', 'T', ... try to keep this day empty
};

export const state = {
  id: null,
  admissionYear: null,
  branches: [],
  campus: null,
  year: null,
  cdcs: [],
  dropped: [],          // core courses removed from the page, kept so they can be put back
  extra: [],
  allowed: {},
  // what the blocks spell out, which clock they run on, how the week is drawn and
  // what decides a block's colour
  show: { who: false, names: false, ramadan: false, view: 'auto', colour: 'type' },
  prefs: { ...DEFAULT_PREFS },
  result: null          // last generated result (not persisted)
};

/** One section per kind: a student can only sit in one class at a time. */
function onePerKind(allowed) {
  const out = {};
  for (const [code, kinds] of Object.entries(allowed ?? {})) {
    const entry = {};
    for (const [kind, ids] of Object.entries(kinds ?? {})) {
      if (ids?.length) entry[kind] = [ids[0]];
    }
    if (Object.keys(entry).length) out[code] = entry;
  }
  return out;
}

export function startSession({ id, admissionYear, branches, campus, year, semester, cdcs }) {
  const stored = read(id);
  Object.assign(state, {
    id, admissionYear, branches, campus, year,
    semester,
    cdcs,
    dropped: (stored?.dropped ?? []).map(normaliseCode).filter(c => cdcs.includes(c)),
    extra: (stored?.extra ?? []).map(normaliseCode),
    allowed: onePerKind(stored?.allowed),
    show: { who: false, names: false, ramadan: false, view: 'auto', colour: 'type',
             ...(stored?.show ?? {}) },
    prefs: { ...DEFAULT_PREFS, ...(stored?.prefs ?? {}) },
    result: null
  });
  // Drop anything that is now also a CDC, so a course can never be listed twice.
  state.extra = state.extra.filter(c => !state.cdcs.includes(c));
  localStorage.setItem(LAST, id);
  persist();
}

/* A dropped core course is off the page and out of everything counted, generated or
   checked against the cap, but its code stays in cdcs so its card keeps its place. */
export const takenCodes = () =>
  [...state.cdcs.filter(c => !state.dropped.includes(c)), ...state.extra];

/** What a student may register for in one semester. */
export const LIMIT = { courses: 8, units: 25 };

/** Units the student holds now; a course missing from the timetable file counts for none. */
export function unitsTaken() {
  return takenCodes().reduce((n, c) => n + unitsOf(getCourse(c)), 0);
}

/** How the registration stands against the cap, counted in the student's own numbers.
 *  Null while they are inside it. */
export function limitBreach() {
  const courses = takenCodes().filter(c => getCourse(c)).length;
  const units = unitsTaken();
  if (courses <= LIMIT.courses && units <= LIMIT.units) return null;

  const over = [];
  if (courses > LIMIT.courses) over.push(`${courses} courses`);
  if (units > LIMIT.units) over.push(`${units} units`);
  const shed = [];
  if (courses > LIMIT.courses) shed.push(`${courses - LIMIT.courses} course`
    + (courses - LIMIT.courses > 1 ? 's' : ''));
  if (units > LIMIT.units) shed.push(`${units - LIMIT.units} units`);
  return {
    courses, units,
    text: `You have taken ${over.join(' and ')}. A semester allows at most `
        + `${LIMIT.courses} courses and ${LIMIT.units} units, so drop ${shed.join(' and ')} `
        + 'before you go on.'
  };
}

/** @returns {boolean} false when the student already holds this course. */
export function addCourse(code) {
  code = normaliseCode(code);
  if (takenCodes().includes(code)) return false;
  // A core course that was dropped comes back as a core course, in its own place, rather
  // than arriving a second time among the electives.
  if (state.dropped.includes(code)) { restoreCourse(code); return true; }
  state.extra.push(code);
  persist();
  return true;
}

/** Puts a dropped core course back where it was, with the sections it had. */
export function restoreCourse(code) {
  code = normaliseCode(code);
  state.dropped = state.dropped.filter(c => c !== code);
  persist();
}

export function removeCourse(code) {
  code = normaliseCode(code);
  /* A core course is compulsory and the picker does not hand it back, so removing it
     outright left a student who mis-clicked with no way to return it. It is set aside
     instead, keeping its sections, and its card holds the place it had. */
  if (state.cdcs.includes(code)) {
    if (!state.dropped.includes(code)) state.dropped.push(code);
    persist();
    return;
  }
  state.extra = state.extra.filter(c => c !== code);
  delete state.allowed[code];
  persist();
}

/** What the blocks spell out, and how the week is drawn. Kept per student. */
export function setShow(what, value) {
  state.show[what] = typeof value === 'string' ? value : !!value;
  persist();
}

/** Allowed section ids for a course+kind. Empty array means "any section is fine". */
export function allowedFor(code, kind) {
  return state.allowed[normaliseCode(code)]?.[kind] ?? [];
}

/** ids is the one section the student picked, or empty to let the generator choose. */
export function setAllowed(code, kind, ids) {
  code = normaliseCode(code);
  const entry = state.allowed[code] ?? (state.allowed[code] = {});
  if (ids.length) entry[kind] = [ids[0]]; else delete entry[kind];
  if (!Object.keys(entry).length) delete state.allowed[code];
  persist();
}

export function clearAllowed(code) {
  delete state.allowed[normaliseCode(code)];
  persist();
}

export function setPref(key, value) {
  state.prefs[key] = value;
  persist();
}

function read(id) {
  try { return JSON.parse(localStorage.getItem(keyFor(id)) ?? 'null'); }
  catch { return null; }
}

export function persist() {
  if (!state.id) return;
  const { extra, dropped, allowed, show, prefs } = state;
  try { localStorage.setItem(keyFor(state.id), JSON.stringify({ extra, dropped, allowed, show, prefs })); }
  catch { /* private mode or full storage: the app still works for this visit */ }
}

export function lastId() {
  try { return localStorage.getItem(LAST); } catch { return null; }
}

export function resetAll() {
  try {
    Object.keys(localStorage)
      .filter(k => k.startsWith(NS))
      .forEach(k => localStorage.removeItem(k));
  } catch { /* ignore */ }
  Object.assign(state, {
    id: null, admissionYear: null, branches: [], campus: null, year: null, dropped: [],
    cdcs: [], extra: [], allowed: {},
    show: { who: false, names: false, ramadan: false, view: 'auto', colour: 'type' },
    prefs: { ...DEFAULT_PREFS }, result: null
  });
}
