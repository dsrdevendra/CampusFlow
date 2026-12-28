/* Picks one section per lecture / tutorial / practical so that nothing overlaps.

   Search: depth-first over courses (fewest options first) with the occupied
   hours as the only hard constraint, keeping the best-scoring full solution.
   If nothing fits, the same search runs again allowing overlaps and returns
   the arrangement with the fewest clashing hours. */

import { course as getCourse, sectionsOfKind, slotKey, db } from './data.js';
import { allowedFor } from './state.js';

const NODE_BUDGET = 120000;

/** Every workable combination of sections for one course. */
export function optionsFor(code) {
  const c = getCourse(code);
  if (!c || !c.kinds.length) return [{ pick: {}, cells: [], empty: true }];

  let combos = [{ pick: {}, cells: [], selfOverlap: false }];
  for (const kind of c.kinds) {
    const want = allowedFor(code, kind);
    let pool = sectionsOfKind(c, kind);
    if (!pool.length) continue;                  // a kind the file lists no section for
    if (want.length) {
      const filtered = pool.filter(s => want.includes(s.id));
      if (filtered.length) pool = filtered;      // ignore stale ids rather than lock the user out
    }

    // Combinations whose own sections keep off each other come first. When the
    // student's picks leave none -- CS F303's L1 and P2 both sit on Tuesday 3-4 --
    // the overlapping ones are kept rather than thrown away, so the course still
    // reaches the timetable and shows its clash instead of disappearing from it.
    const apart = [], over = [];
    for (const base of combos) {
      for (const sec of pool) {
        const hits = sec.cells.some(cell => base.cells.includes(cell));
        (hits ? over : apart).push({
          pick: { ...base.pick, [kind]: sec.id },
          cells: [...base.cells, ...sec.cells],
          selfOverlap: base.selfOverlap || hits
        });
      }
    }
    combos = apart.length ? apart : over;
    if (!combos.length) break;
  }
  // Only a course the file gives no section for reaches here empty.
  return combos.length ? combos : [{ pick: {}, cells: [], empty: true }];
}

/** Courses whose own picked sections overlap, however they are arranged. */
export function selfClashing(codes) {
  return codes.filter(code => {
    const opts = optionsFor(code);
    return opts.length > 0 && opts.every(o => o.selfOverlap);
  });
}

/** Selected courses the timetable file gives no hours for, so nothing can be drawn. */
export function withoutHours(codes) {
  return codes.filter(code => optionsFor(code).every(o => !o.cells.length));
}

/** The first pair of a course's own picked sections that sit on the same hours. */
export function pinOverlap(code) {
  const c = getCourse(code);
  if (!c) return null;
  const picked = (c.kinds ?? [])
    .flatMap(kind => allowedFor(code, kind))
    .map(id => c.sections.find(s => s.id === id))
    .filter(Boolean);

  for (let i = 0; i < picked.length; i++) {
    for (let j = i + 1; j < picked.length; j++) {
      const shared = picked[i].cells.filter(cell => picked[j].cells.includes(cell));
      if (shared.length) return { a: picked[i].id, b: picked[j].id, cells: shared };
    }
  }
  return null;
}

const firstHour = () => db.meta?.hours?.[0]?.hour ?? 1;

function scoreOf(cells, prefs) {
  const byDay = new Map();
  let score = 0;
  for (const cell of cells) {
    const i = cell.lastIndexOf('-');
    const day = cell.slice(0, i);
    const hour = +cell.slice(i + 1);
    (byDay.get(day) ?? byDay.set(day, []).get(day)).push(hour);
    if (prefs.avoidFirstHour && hour === firstHour()) score += 8;
    if (prefs.freeDay && day === prefs.freeDay) score += 50;
  }

  // A lunch break means one of the lunch periods is free, not that all of them are.
  if (prefs.avoidLunch) {
    const lunch = db.meta?.lunchHours ?? [];
    for (const hours of byDay.values()) {
      if (lunch.length && lunch.every(h => hours.includes(h))) score += 10;
    }
  }
  // Fewer days on campus is better for everyone, so this one is not optional.
  score += 4 * byDay.size;

  if (prefs.compact) {
    for (const hours of byDay.values()) {
      const span = Math.max(...hours) - Math.min(...hours) + 1;
      score += 2 * (span - new Set(hours).size);
    }
  }
  return score;
}

function search(codes, prefs, { allowClashes }) {
  const options = new Map(codes.map(c => [c, optionsFor(c)]));
  const order = [...codes].sort((a, b) => options.get(a).length - options.get(b).length);

  const occupied = new Map();   // cell -> count
  const chosen = new Map();     // code -> option
  let best = null;
  let nodes = 0;

  const place = (opt, delta) => {
    let added = 0;
    for (const cell of opt.cells) {
      const n = (occupied.get(cell) ?? 0) + delta;
      if (delta > 0 && n > 1) added++;
      if (delta < 0 && n >= 1) added++;
      if (n <= 0) occupied.delete(cell); else occupied.set(cell, n);
    }
    return added;              // number of clashing placements created/removed
  };

  const step = (i, clashes) => {
    if (nodes++ > NODE_BUDGET) return;
    if (best && clashes > best.clashes) return;

    if (i === order.length) {
      const cells = [...chosen.values()].flatMap(o => o.cells);
      const score = scoreOf(cells, prefs);
      if (!best || clashes < best.clashes || (clashes === best.clashes && score < best.score)) {
        best = { clashes, score, pick: new Map(chosen) };
      }
      return;
    }

    const code = order[i];
    for (const opt of options.get(code)) {
      const made = place(opt, +1);
      if (made === 0 || allowClashes) {
        chosen.set(code, opt);
        step(i + 1, clashes + made);
        chosen.delete(code);
      }
      place(opt, -1);
      if (best && best.clashes === 0 && best.score === 0) break;   // perfect, stop early
    }
  };

  step(0, 0);
  return best;
}

function assemble(best, codes) {
  const assignment = {};
  const cellOwners = new Map();     // cell -> [{code, kind, sectionId}]
  for (const code of codes) {
    const opt = best.pick.get(code);
    assignment[code] = opt ? { ...opt.pick } : {};
    const c = getCourse(code);
    for (const [kind, id] of Object.entries(assignment[code])) {
      const sec = c.sections.find(s => s.id === id);
      for (const slot of sec?.slots ?? []) {
        const key = slotKey(slot.day, slot.hour);
        (cellOwners.get(key) ?? cellOwners.set(key, []).get(key))
          .push({ code, kind, sectionId: id, room: sec.room });
      }
    }
  }
  const clashCells = [...cellOwners.entries()].filter(([, v]) => v.length > 1).map(([k]) => k);
  return { assignment, cellOwners, clashCells };
}

/** Can these courses coexist with no overlap at all? */
export function feasible(codes, prefs = {}) {
  const best = search(codes, prefs, { allowClashes: false });
  return !!best && best.clashes === 0;
}

/**
 * @returns {{ok:boolean, assignment, cellOwners, clashCells, conflicts:string[], dropSuggestions:string[]}}
 */
export function generate(codes, prefs, { bestEffort = false } = {}) {
  // Reported so the dialog can name the picks that fight each other, but never a
  // reason to stop: best effort still has to put every one of these on the grid.
  const selfClash = selfClashing(codes);

  const clean = search(codes, prefs, { allowClashes: false });
  if (clean) return { ok: true, ...assemble(clean, codes), conflicts: [], dropSuggestions: [], selfClash: [] };

  const conflicts = minimalConflict(codes, prefs);
  const dropSuggestions = codes.filter(c => feasible(codes.filter(x => x !== c), prefs));

  if (!bestEffort) return { ok: false, assignment: {}, cellOwners: new Map(), clashCells: [], conflicts, dropSuggestions, selfClash };

  const messy = search(codes, prefs, { allowClashes: true })
    ?? { clashes: 0, score: 0, pick: new Map(codes.map(c => [c, optionsFor(c)[0]])) };
  return { ok: false, ...assemble(messy, codes), conflicts, dropSuggestions, selfClash };
}

/** Smallest subset of courses that still cannot coexist, for the error message. */
export function minimalConflict(codes, prefs) {
  let core = [...codes];
  for (const code of codes) {
    const without = core.filter(c => c !== code);
    if (without.length > 1 && !feasible(without, prefs)) core = without;
  }
  return core;
}

/* ───────── exams ───────── */

const SLOT_ORDER = { FN1: 0, FN2: 1, AN1: 2, AN2: 3, FN: 0, AN: 2 };

export function examPairs(codes, which) {
  const entries = codes
    .map(code => ({ code, ex: getCourse(code)?.exams?.[which] }))
    .filter(e => e.ex?.date);

  const sameDay = [], backToBack = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j];
      if (a.ex.date !== b.ex.date) continue;
      sameDay.push([a.code, b.code, a.ex.date]);
      const d = Math.abs((SLOT_ORDER[a.ex.slot] ?? 0) - (SLOT_ORDER[b.ex.slot] ?? 0));
      if (d === 1) backToBack.push([a.code, b.code, a.ex.date]);
    }
  }
  return { sameDay, backToBack };
}

/** Codes that share an exam day with another chosen course. */
/** Which other courses each one shares an exam day with, rather than only that it
 *  shares with something. A course can collide with a different course at midsem than
 *  at compre, so this is asked once per exam and the two answers are kept apart. */
export function sameDayExamPartners(codes, which) {
  const met = new Map();
  const add = (x, y) => met.set(x, [...(met.get(x) ?? []), y]);
  for (const [a, b] of examPairs(codes, which).sameDay) { add(a, b); add(b, a); }
  return met;
}
