/* Loads and normalises the data files, and exposes small lookups over them. */

export const KIND_NAME = { L: 'Lectures', T: 'Tutorials', P: 'Practicals', Q: 'Q sections', S: 'S sections' };
export const KIND_ORDER = ['L', 'T', 'P', 'Q', 'S'];

export const db = {
  meta: null,        // data/meta.json
  branches: null,    // data/branches.json
  cdcs: null,        // data/cdcs.json
  courses: [],       // normalised catalogue
  byCode: new Map(), // code -> course
  depts: [],
  hourOf: new Map(), // hour -> {start,end}
  ramadanHourOf: new Map(), // the same periods on the Ramadan clock
  dayIndex: new Map(),
  huels: new Set(),  // data/huels.json: the bulletin's humanities pool
  huelNote: '',
  dels: null,        // data/dels.json: discipline electives, per branch
  prereqs: null,     // data/prereqs.json: what a course asks you to have done
  reqs: null,        // data/requirements.json: how many electives a degree asks for
  minors: []         // data/minors.json: the minor programmes and their courses
};

/** The build id tools/stamp.py wrote into the page: the data is fetched under it too, so a
 *  cached page never pairs one build's code with another build's courses. */
const BUILD = document.querySelector('meta[name="build"]')?.content ?? '';

const json = async path => {
  /* With a build id the URL carries the version, and tools/stamp.py rebuilds that id
     from the bytes of every file under js, css and data -- so importing next
     semester's timetable gives these files new URLs and the browser has to fetch
     them afresh. That makes the year-long immutable cache in _headers exactly right:
     a student coming back spends no request on them at all. Without a build id --
     a source checkout nobody has stamped -- one copy of the file looks like the
     next, so there it still has to be checked on every load. */
  const res = BUILD
    ? await fetch(`${path}?v=${BUILD}`)
    : await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
};

export function slotKey(day, hour) { return `${day}-${hour}`; }

export function normaliseCode(code) {
  return String(code ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
}

function normaliseCourse(raw) {
  const sections = (raw.sections ?? []).map(s => {
    const slots = (s.slots ?? []).filter(x => x && x.day && x.hour);
    return {
      id: s.id,
      kind: (s.kind ?? s.id?.[0] ?? 'L').toUpperCase(),
      instructors: s.instructors ?? [],
      room: s.room ?? null,
      slots,
      cells: slots.map(x => slotKey(x.day, x.hour))
    };
  });
  const present = [...new Set(sections.map(s => s.kind))];
  const kinds = [...KIND_ORDER.filter(k => present.includes(k)),
                 ...present.filter(k => !KIND_ORDER.includes(k))];
  return {
    code: normaliseCode(raw.code),
    title: raw.title ?? '',
    dept: raw.dept ?? normaliseCode(raw.code).split(/[\s0-9]/)[0],
    units: raw.units ?? null,
    creditHours: raw.creditHours ?? null,
    ic: raw.ic ?? (sections[0]?.instructors?.[0] ?? ''),
    tags: raw.tags ?? [],
    requires: (raw.requires ?? []).map(normaliseCode),
    alongside: (raw.alongside ?? []).map(normaliseCode),
    unlocks: (raw.unlocks ?? []).map(normaliseCode),
    exams: raw.exams ?? {},
    sections,
    kinds
  };
}

export async function loadAll() {
  const [meta, branches, cdcs, cat, huels, dels, prereqs, reqs, minors] = await Promise.all([
    json('data/meta.json'), json('data/branches.json'),
    json('data/cdcs.json'), json('data/courses.json'), json('data/huels.json'),
    json('data/dels.json'), json('data/prereqs.json'), json('data/requirements.json'),
    json('data/minors.json')
  ]);

  db.meta = meta;
  db.branches = branches;
  db.cdcs = cdcs;
  // The humanities pool is the bulletin's, not the timetable's: a course carries the tag
  // whether or not this term's file happens to offer it.
  db.huels = new Set((huels.codes ?? []).map(normaliseCode));
  db.huelNote = huels.note ?? '';
  db.dels = dels;
  db.prereqs = prereqs;
  db.reqs = reqs;
  db.minors = minors?.minors ?? [];
  db.courses = (cat.courses ?? []).map(normaliseCourse).sort((a, b) => a.code.localeCompare(b.code));
  for (const c of db.courses) {
    if (db.huels.has(c.code) && !c.tags.includes('HUEL')) c.tags.push('HUEL');
  }
  db.byCode = new Map(db.courses.map(c => [c.code, c]));
  db.depts = [...new Set(db.courses.map(c => c.dept))].sort();
  db.hourOf = new Map(meta.hours.map(h => [h.hour, h]));
  db.ramadanHourOf = new Map((meta.ramadan?.hours ?? []).map(h => [h.hour, h]));
  db.dayIndex = new Map(meta.days.map((d, i) => [d.key, i]));
  return db;
}

export const course = code => db.byCode.get(normaliseCode(code)) ?? null;

/* When a period runs, on the day it runs.

   Ramadan shortens the periods from Monday to Thursday only: the notice gives Friday
   the same four times it already keeps, so Friday is answered from the usual list.
   That also covers the Friday periods the notice is silent about -- one course, HSS
   F101, teaches at periods 8 and 9 on a Friday -- which keep the times they have
   rather than being given invented ones or dropped off the grid. */
export function hourWindow(hour, day, ramadan = false) {
  if (ramadan && !(db.meta.ramadan?.sameAsUsual ?? []).includes(day)) {
    const own = db.ramadanHourOf.get(hour);
    if (own) return own;
  }
  return db.hourOf.get(hour);
}

export function unitsOf(c) { return Number(c?.units ?? 0) || 0; }

export function unitsLabel(c) {
  if (c?.units != null) return `${c.units} Units`;
  if (c?.creditHours != null) return `${c.creditHours} Credit Hours`;
  return '\u2014';
}

export const sectionsOfKind = (c, kind) => c.sections.filter(s => s.kind === kind);

export const sectionById = (c, id) => c.sections.find(s => s.id === id) ?? null;

/** Which semester of the programme a student is in: 1-2 in year one, 3-4 in year two, ... */
export function semesterOf(year) {
  const half = db.meta?.semesterInYear ?? 2;
  return (year - 1) * 2 + half;
}

/** CDC codes for a set of branch codes, for one semester of the programme. */
export function cdcsFor(branches, semester) {
  const table = db.cdcs?.bySemester ?? {};
  const key = String(semester);
  const combined = branches.join('');
  const pick = b => (table[b]?.[key] ?? []).map(normaliseCode);

  const list = table[combined]?.[key] ? pick(combined) : branches.flatMap(pick);
  return [...new Set(list)];
}

/** The discipline electives of these branches: a course that counts as a DEL for one
 *  branch is only an open elective for another, so this is never pooled across branches.
 *  Project courses count too, but only inside the student's own discipline. */
/* A thesis and Practice School are arranged with a department, not chosen from a list.
   They carry no sections, no hours and no exam, so they would never reach the timetable
   or the exam calendar, and one of them alone eats most of a semester's units: BITS F412
   is 20 of the 25, BITS C799T is 40. They stay in the catalogue, because a share link
   addresses a course by its place in it and dropping them would shift every index, but
   they are left out of what a student is offered.

   Matched on the title rather than a list of codes, so next semester's file brings its
   own theses and its Practice School I without an edit here. The word boundary is what
   keeps a course like "Organic Synthesis" out of it -- there is none this semester, but
   there is nothing stopping one arriving in the next file. */
const ARRANGED_NOT_CHOSEN = /\b(thesis|practice school)\b/i;
export const choosable = c => !!c && !ARRANGED_NOT_CHOSEN.test(c.title ?? '');

export function delsFor(branches) {
  const table = db.dels?.byBranch ?? {};
  const out = new Set();
  for (const b of branches) for (const code of table[b] ?? []) out.add(normaliseCode(code));

  const mine = new Set(branches.flatMap(b => db.dels?.depts?.[b] ?? []));
  for (const dept of mine) {
    for (const tail of db.dels?.projects ?? []) {
      const code = normaliseCode(`${dept} ${tail}`);
      if (db.byCode.has(code)) out.add(code);
    }
  }
  return out;
}


/** Groups of courses the bulletin prints as one OR the other, for one semester. */
export function choicesFor(branches, semester) {
  const table = db.cdcs?.choices ?? {};
  const key = String(semester);
  const groups = branches.flatMap(b => table[b]?.[key] ?? []);
  const seen = new Set();
  return groups.filter(g => {
    const id = g.map(normaliseCode).sort().join('|');
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map(g => g.map(normaliseCode));
}

export const missingCodes = codes => codes.filter(c => !db.byCode.has(normaliseCode(c)));

export function hourLabel(hour) {
  const h = db.hourOf.get(hour);
  return h ? `${h.start} - ${h.end}` : String(hour);
}

export function prettyDate(iso) {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(+d)) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function dayLabel(key) {
  return db.meta.days.find(d => d.key === key)?.label ?? key;
}

/** "1 L - 7 P" style summary of what a course meets as. */
export function structureLabel(c) {
  return c.kinds.map(k => `${sectionsOfKind(c, k).length} ${k}`).join(' \u00b7 ');
}

/** What the catalogue says a student must have done before this course, in the order
 *  it prints them. PRE must be cleared first; CO may be taken alongside. `any` marks
 *  one of a set of alternatives. Empty when the catalogue asks for nothing. */
export function prereqsOf(code) {
  const list = db.prereqs?.byCode?.[normaliseCode(code)] ?? [];
  return list.map(r => ({ ...r, code: normaliseCode(r.code), title: course(r.code)?.title ?? null }));
}

/** How many electives this student's degree asks for. A dual degree is two sets of
 *  discipline electives and one set of the rest, since the open and humanities totals
 *  are the institute's, not the branch's. Null when the bulletin lists no pattern for
 *  any of their branches, which is honest: better to say nothing than guess a number. */
export function requirementFor(branches) {
  const table = db.reqs?.byBranch ?? {};
  const known = branches.map(b => [b, table[b]]).filter(([, r]) => r);
  if (!known.length) return null;
  return {
    open: db.reqs.openElectives,
    humanities: db.reqs.humanitiesElectives,
    caution: db.reqs.caution ?? '',
    missing: branches.filter(b => !table[b]),
    branches: known.map(([code, r]) => ({ code, ...r }))
  };
}


/** The courses that count towards a minor, as the catalogue knows them.
 *
 *  A minor's pool spans the whole degree, so most of it is not running in any one
 *  semester. `offered` is what a student could actually pick up now; `listed` is the
 *  whole pool, which is what makes "nothing this semester" different from "we have no
 *  list for this one" -- the source PDF prints tables for only some of the minors.
 */
export function minorCourses(name) {
  const minor = db.minors.find(m => m.name === name);
  if (!minor) return null;
  // A table may print one course under several departments -- "EEE/ECE/INSTR F216"
  // is the same course whichever of them a student reads it as. The catalogue files
  // it under one of them, so each alternative is tried and the one it knows wins.
  const resolve = raw => {
    const code = normaliseCode(raw);
    if (course(code)) return code;
    const m = code.match(/^(.+?)\s+([A-Z]\d{3}[A-Z]?)$/);
    if (!m || !m[1].includes('/')) return code;
    return m[1].split('/').map(d => normaliseCode(`${d} ${m[2]}`)).find(course) ?? code;
  };

  const listed = minor.courses.map(c => resolve(c.code));
  const offered = listed.filter(code => {
    const c = course(code);
    return c && c.sections?.some(sec => sec.slots?.length);
  });
  return { name: minor.name, req: minor.req, listed, offered: new Set(offered) };
}
