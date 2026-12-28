/* Generating, drawing and exporting the timetable grid. */

import { $, el, toast, showScreen, openModal } from '../dom.js';
import { db, course as getCourse, unitsOf, dayLabel, hourLabel, hourWindow } from '../data.js';
import { state, takenCodes, removeCourse, restoreCourse, setShow, allowedFor,
         clearAllowed } from '../state.js';
import { generate, pinOverlap, withoutHours } from '../solver.js';
import { openExams } from './exams.js';
import { openSections } from './sections.js';
import { blockedByLimit } from './limit.js';

/* Bright, evenly lit hues: each one carries dark text at a readable contrast, and no two
   neighbours in the list look alike. */
const PALETTE = [
  '#4dabf7',  // blue
  '#ffd43b',  // yellow
  '#9775fa',  // violet
  '#69db7c',  // green
  '#ff922b',  // orange
  '#38d9a9',  // teal
  '#f783ac',  // pink
  '#a9e34b',  // lime
  '#748ffc',  // indigo
  '#ff8787',  // red
  '#3bc9db',  // cyan
  '#da77f2'   // grape
];

/* Colouring by what a class is, rather than by which course it belongs to: every
   lecture green, every tutorial blue, every practical violet. A student reading the
   week for "where am I at ten" wants the kind; one reading it for "when is compilers"
   wants the course. The menu lets them say which, and this is the first. */
const KIND_COLOUR = {
  L: '#69db7c',   // green  — lectures
  T: '#4dabf7',   // blue   — tutorials
  P: '#9775fa',   // violet — practicals
  Q: '#ffd43b',   // yellow
  S: '#38d9a9'    // teal
};

export const colourFor = (code, kind) =>
  (state.show.colour !== 'subject' && KIND_COLOUR[kind])
    || PALETTE[Math.max(0, takenCodes().indexOf(code)) % PALETTE.length];

/* Week or day-by-day. Until the student picks one the width decides, which is what
   the stylesheet does on its own, so 'auto' simply leaves it alone. */
export function applyView() {
  const screen = $('#screen-timetable');
  if (!screen) return;
  const v = state.show.view;
  screen.classList.toggle('view-week', v === 'week');
  screen.classList.toggle('view-list', v === 'list');
  /* 'auto' is week everywhere now, so that is what the switch shows for it. */
  const showing = v === 'list' ? 'list' : 'week';
  for (const b of document.querySelectorAll('.viewseg__btn')) {
    b.classList.toggle('is-on', b.dataset.view === showing);
    b.setAttribute('aria-pressed', String(b.dataset.view === showing));
  }
}

/** Chosen sections → [{day, start, end, code, kind, sectionId, room}] with consecutive hours merged. */
export function runsOf(assignment) {
  const runs = [];
  for (const [code, picks] of Object.entries(assignment ?? {})) {
    const c = getCourse(code);
    if (!c) continue;
    for (const [kind, id] of Object.entries(picks)) {
      const sec = c.sections.find(s => s.id === id);
      if (!sec) continue;
      const byDay = new Map();
      for (const slot of sec.slots) {
        (byDay.get(slot.day) ?? byDay.set(slot.day, []).get(slot.day)).push(slot.hour);
      }
      for (const [day, hours] of byDay) {
        hours.sort((a, b) => a - b);
        let start = hours[0], prev = hours[0];
        for (const h of hours.slice(1).concat(Infinity)) {
          if (h === prev + 1) { prev = h; continue; }
          runs.push({ day, start, end: prev + 1, code, kind, sectionId: id, room: sec.room, title: c.title, who: sec.instructors });
          start = prev = h;
        }
      }
    }
  }
  return runs;
}

/* The classes this timetable can actually place: on a day meta.json lists, at a
   period it knows. The grid, the day-by-day list and the column beside the grid all
   walk meta's own days and hours, so a class outside them has nowhere to go in any of
   the three. It is held back and named in the note under the grid, rather than being
   built and then put at column NaN or on a row below the last, where it is in the
   page and nowhere on the screen. */
function placeRuns(assignment) {
  const hours = db.meta.hours;
  const first = hours[0].hour, last = hours[hours.length - 1].hour;
  const fits = r => db.dayIndex.has(r.day) && r.start >= first && r.end - 1 <= last;
  const runs = runsOf(assignment);
  return {
    placed: runs.filter(fits),
    offGrid: [...new Set(runs.filter(r => !fits(r)).map(r => r.code))]
  };
}

/** Hours where two chosen sections land on each other. */
export function clashCellsOf(assignment) {
  const seen = new Map();
  for (const r of runsOf(assignment)) {
    for (let h = r.start; h < r.end; h++) {
      const key = `${r.day}-${h}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
}

/** code -> the other courses sitting on the same hour as it. */
function clashPartners(assignment) {
  const byCell = new Map();
  for (const r of runsOf(assignment)) {
    for (let h = r.start; h < r.end; h++) {
      const key = `${r.day}-${h}`;
      if (!byCell.has(key)) byCell.set(key, new Set());
      byCell.get(key).add(r.code);
    }
  }
  const out = new Map();
  for (const codes of byCell.values()) {
    if (codes.size < 2) continue;
    for (const code of codes) {
      if (!out.has(code)) out.set(code, new Set());
      for (const other of codes) if (other !== code) out.get(code).add(other);
    }
  }
  return out;
}


function clusters(runs) {
  const out = [];
  const byDay = new Map();
  for (const r of runs) (byDay.get(r.day) ?? byDay.set(r.day, []).get(r.day)).push(r);
  for (const [day, list] of byDay) {
    list.sort((a, b) => a.start - b.start || a.end - b.end);
    let group = null;
    for (const r of list) {
      if (group && r.start < group.end) {
        group.runs.push(r);
        group.end = Math.max(group.end, r.end);
      } else {
        group = { day, start: r.start, end: r.end, runs: [r] };
        out.push(group);
      }
    }
  }
  return out;
}

/** The two switches under the grid: Show Instructors, Show Course Name. */
export function wireShowSwitches() {
  for (const b of document.querySelectorAll('.viewseg__btn')) {
    b.addEventListener('click', () => {
      setShow('view', b.dataset.view);
      applyView();
      if (state.result) drawGrid(state.result);
    });
  }

  for (const [what, id] of [['who', '#show-who'], ['names', '#show-names']]) {
    const box = $(id);
    if (!box) continue;
    box.checked = !!state.show[what];
    box.addEventListener('change', () => {
      setShow(what, box.checked);
      // Both views carry the switch: a phone shows the list, a laptop the grid.
      for (const id of ['#tt-grid', '#tt-list']) {
        $(id)?.classList.toggle(`tt--${what}`, box.checked);
      }
    });
  }

  /* Ramadan is not a matter of what the blocks spell out but of when the periods
     run, so this one cannot be a class on the grid: the times are drawn again. */
  const ram = $('#show-ramadan');
  if (ram) {
    ram.checked = !!state.show.ramadan;
    ram.addEventListener('change', () => {
      setShow('ramadan', ram.checked);
      if (state.result) drawGrid(state.result);
    });
  }
}


/* The week as a list, one day after another: what a phone can actually show. It is
   built from the same clusters the grid is built from, so the two always say the same
   thing, and it carries the course's own colour so a student moving between the grid on
   a laptop and the list on a phone recognises the same course. */
function drawList(result) {
  const box = $('#tt-list');
  if (!box) return;
  for (const what of ['who', 'names']) box.classList.toggle(`tt--${what}`, !!state.show[what]);

  const byDay = new Map();
  for (const group of clusters(placeRuns(result.assignment).placed)) {
    if (!byDay.has(group.day)) byDay.set(group.day, []);
    byDay.get(group.day).push(group);
  }

  const day = d => {
    const groups = (byDay.get(d.key) ?? []).sort((a, b) => a.start - b.start);
    const n = groups.reduce((sum, g) => sum + g.runs.length, 0);
    /* How long the student is on campus that day, first bell to last. The count beside
       it says the same thing in a narrower space, which is why the phone keeps that one
       and a laptop, with room for it, shows the span instead. */
    const span = groups.length
      ? `${hourWindow(groups[0].start, d.key, !!state.show.ramadan)?.start ?? ''} to `
        + `${hourWindow(groups[groups.length - 1].end - 1, d.key, !!state.show.ramadan)?.end ?? ''}`
      : 'No classes';
    return el('section', { class: 'ttday' + (groups.length ? '' : ' ttday--free') }, [
      el('h3', { class: 'ttday__name' }, [
        d.label,
        el('span', { class: 'ttday__count' }, n ? `${n} class${n === 1 ? '' : 'es'}` : 'free'),
        el('span', { class: 'ttday__span' }, span)
      ]),
      ...(groups.length ? groups.map(g => {
        const clash = g.runs.length > 1;
        const from = hourWindow(g.start, g.day, !!state.show.ramadan)?.start ?? '';
        const to = hourWindow(g.end - 1, g.day, !!state.show.ramadan)?.end ?? '';
        return el('div', { class: 'ttrow' + (clash ? ' ttrow--clash' : '') }, [
          el('div', { class: 'ttrow__when' }, [
            el('b', {}, from), el('span', {}, to)
          ]),
          el('div', { class: 'ttrow__what' }, g.runs.map(r => el('div', {
            class: 'ttrow__one',
            style: `--tint:${colourFor(r.code, r.kind)}`
          }, [
            el('div', { class: 'ttrow__head' }, [
              el('span', {
                class: 'ttrow__chip', style: `background:${colourFor(r.code, r.kind)}`
              }, r.sectionId),
              el('div', { class: 'ttrow__code' }, [
                clash ? el('span', { class: 'ttrow__warn', 'aria-hidden': 'true' }, '\u26a0 ') : null,
                r.code
              ])
            ]),
            el('div', { class: 'ttrow__title' }, r.title),
            el('div', { class: 'ttrow__meta' },
              `# ${r.sectionId}${r.room ? ' \u00b7 ' + r.room : ''}`),
            /* The teacher and the room read as one line where there is width for it.
               The wrapper is display:contents on a phone, so there they stay the two
               separate lines they have always been. */
            el('div', { class: 'ttrow__foot' }, [
              el('div', { class: 'ttrow__who' },
                r.who.filter(Boolean).join(', ') || 'Instructor not listed'),
              r.room ? el('div', { class: 'ttrow__room' }, r.room) : null
            ])
          ])))
        ]);
      }) : [el('p', { class: 'ttday__none' }, 'No classes.')])
    ]);
  };

  /* Two days to a column, so a laptop reads Monday above Tuesday, Wednesday above
     Thursday, and the rest of the week in the last column, instead of one long strip
     that runs off the bottom of the screen. The columns are real elements rather than
     a CSS column count, which would decide the split itself and could break a day in
     half; on a phone they are display:contents and the days stack as they always did. */
  const cols = [];
  for (let i = 0; i < db.meta.days.length; i += 2) {
    cols.push(el('div', { class: 'ttcol' }, db.meta.days.slice(i, i + 2).map(day)));
  }
  box.replaceChildren(...cols);
}


/* What a core course leaves behind on the list when it is taken off the week. It is
   compulsory, so it is set aside rather than dropped: out of the count, out of the
   units and off the grid, but still in its own place here with the way back on it.
   A student who removed one by a mis-click should not have to go looking for it. */
function goneRow(code) {
  const c = getCourse(code);
  return el('div', { class: 'ttcourse ttcourse--gone' }, [
    el('div', { class: 'ttcourse__gonename' }, c?.title ?? code),
    el('div', { class: 'ttcourse__gonecode' }, code),
    el('button', {
      class: 'ttcourse__restore', type: 'button',
      title: `Put ${code} back`, 'aria-label': `Put ${code} back on this timetable`,
      onclick: () => {
        restoreCourse(code);
        document.dispatchEvent(new CustomEvent('courses:changed'));
        runGenerate({ bestEffort: true });
      }
    }, [
      el('span', { class: 'ttcourse__undo', 'aria-hidden': 'true', html:
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" '
        + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M3 8h11a5 5 0 010 10h-6"/><path d="M6 4L2.5 8 6 12"/></svg>' }),
      'Restore'
    ])
  ]);
}

/* Taking a course off the week from the panel beside it. Removing the last one would
   leave a grid of a student with nothing on it and a Generate that refuses to run, so
   that case goes back to the courses screen instead of redrawing nothing. */
function dropFromPanel(code) {
  removeCourse(code);
  document.dispatchEvent(new CustomEvent('courses:changed'));
  if (!takenCodes().length) { showScreen('courses'); return; }
  runGenerate({ bestEffort: true });
}

/* The column beside the grid. It names every course on the week, the sections that
   were actually drawn for it, and marks the ones caught in a clash. A row is a way
   back into that course's sections, which is where a student goes to fix one. */
function drawSideList(result) {
  const box = $('#tt-courselist');
  if (!box) return;
  const runs = placeRuns(result.assignment).placed;
  const clashed = new Set();
  for (const group of clusters(runs)) {
    if (group.runs.length > 1) for (const r of group.runs) clashed.add(r.code);
  }
  const drawn = new Map();
  for (const r of runs) {
    if (!drawn.has(r.code)) drawn.set(r.code, new Map());
    drawn.get(r.code).set(r.sectionId, r.kind);
  }
  // Taken, not just drawn: a course with no hours in the file still belongs on the
  // list, or a student would think it had been dropped. Set-aside core courses are
  // walked too -- they are not in takenCodes, but they keep their place here, which
  // is why this reads the whole holding rather than what is being counted.
  box.replaceChildren(...[...state.cdcs, ...state.extra].map(code => {
    if (state.dropped.includes(code)) return goneRow(code);
    const c = getCourse(code);
    const ids = [...(drawn.get(code) ?? new Map())].sort((x, y) => x[0] < y[0] ? -1 : 1);
    return el('div', { class: 'ttcourse' }, [
      el('button', {
        class: 'ttcourse__open', type: 'button',
        onclick: () => openSections(code, { onDone: () => runGenerate({ bestEffort: true }) })
      }, [
        el('div', { class: 'ttcourse__top' }, [
          el('span', { class: 'ttcourse__code' }, code),
          ...ids.map(([id, kind]) => el('span', {
            class: 'ttcourse__chip', style: `background:${colourFor(code, kind)}`
          }, id))
        ]),
        el('div', { class: 'ttcourse__name' }, [
          clashed.has(code)
            ? el('span', { class: 'ttcourse__warn', 'aria-hidden': 'true' }, '\u26a0')
            : null,
          el('span', {}, c?.title ?? code)
        ])
      ]),
      /* Dropping a course from here is the same act as dropping it on the courses
         screen, so it goes through the same removeCourse: a core course is set aside
         and keeps its card, an elective goes. The week is then generated again, which
         is what lets the student watch a clash clear as they drop the course causing it. */
      el('button', {
        class: 'ttcourse__x', type: 'button',
        title: `Remove ${code}`, 'aria-label': `Remove ${code} from this timetable`,
        onclick: () => dropFromPanel(code)
      }, '\u00d7')
    ]);
  }));
}

export function drawGrid(result) {
  const grid = $('#tt-grid');
  const days = db.meta.days;
  const hours = db.meta.hours;
  const ramadan = !!state.show.ramadan;
  const usual = db.meta.ramadan?.sameAsUsual ?? [];
  // The switches are bound once at start-up; here they catch up with the student we loaded.
  for (const [what, id] of [['who', '#show-who'], ['names', '#show-names']]) {
    grid.classList.toggle(`tt--${what}`, !!state.show[what]);
    const box = $(id);
    if (box) box.checked = !!state.show[what];
  }
  const ramBox = $('#show-ramadan');
  if (ramBox) ramBox.checked = ramadan;
  // Name the courses that cannot be drawn rather than leaving a note that makes the
  // student hunt for which one is missing. Silence when every course is on the grid.
  /* Held back above, named here: without this the note stayed silent about them,
     since a course with a class the grid cannot place does still have hours. */
  const { placed, offGrid } = placeRuns(result.assignment);

  const missNote = $('#tt-note');
  if (missNote) {
    // Taken from what was generated, not from the current selection: a saved or
    // shared timetable can be drawn while the selection has moved on.
    const shown = Object.keys(result.assignment ?? {});
    const bare = withoutHours(shown.length ? shown : takenCodes());
    // Absent from the file and listed-but-without-hours are different faults, and a
    // student chasing a missing course deserves to be told which one it is.
    const absent = bare.filter(code => !getCourse(code));
    const noHours = bare.filter(code => getCourse(code));

    const says = [];
    if (offGrid.length) {
      says.push(`${offGrid.join(', ')} ${offGrid.length === 1 ? 'has a class' : 'have classes'} `
        + 'on a day or at a period this timetable does not cover, so '
        + `${offGrid.length === 1 ? 'it is' : 'they are'} not shown.`);
    }
    if (noHours.length) {
      says.push(`${noHours.join(', ')} ${noHours.length === 1 ? 'is' : 'are'} not on the `
        + `grid \u2014 ${noHours.length === 1 ? 'its' : 'their'} hours and days were empty `
        + 'in the timetable we were given.');
    }
    if (absent.length) {
      says.push(`${absent.join(', ')} ${absent.length === 1 ? 'is' : 'are'} not in the `
        + 'timetable file we were given at all.');
    }
    missNote.hidden = !says.length;
    if (says.length) missNote.replaceChildren(el('b', {}, 'NOTE: '), says.join(' '));
  }

  const ramNote = $('#tt-ramadan');
  if (ramNote) {
    ramNote.hidden = !ramadan;
    if (ramadan) {
      const kept = usual.map(k => dayLabel(k));
      ramNote.replaceChildren(
        el('b', {}, 'Ramadan timings. '),
        `${db.meta.ramadan?.note ?? ''}`
        + (kept.length ? ` ${kept.join(' and ')} keeps its usual times.` : ''));
    }
  }

  grid.style.setProperty('--cols', days.length);
  grid.style.gridTemplateRows = `auto repeat(${hours.length}, minmax(30px, 1fr))`;
  grid.replaceChildren();

  grid.append(el('div', { class: 'tt__cell tt__head', style: 'grid-row:1; grid-column:1' }, ''));
  days.forEach((d, i) =>
    grid.append(el('div', { class: 'tt__cell tt__head', style: `grid-row:1; grid-column:${i + 2}` },
      ramadan && usual.includes(d.key)
        ? [d.label, el('span', { class: 'tt__head-note' }, 'usual times')]
        : d.label)));

  // One column of times for five days: it carries the Monday-to-Thursday clock,
  // and any day that keeps the usual one is marked in its own heading instead.
  hours.forEach((h, r) => {
    const when = hourWindow(h.hour, '', ramadan) ?? h;
    grid.append(el('div', { class: 'tt__cell tt__time', style: `grid-row:${r + 2}; grid-column:1` }, [
      el('span', { class: 'tt__when' }, [
        el('span', { class: 'tt__from' }, when.start),
        el('span', { class: 'tt__dash' }, ' - '),
        el('span', { class: 'tt__to' }, when.end)
      ])
    ]));
    days.forEach((d, i) =>
      grid.append(el('div', { class: 'tt__cell', style: `grid-row:${r + 2}; grid-column:${i + 2}` })));
  });

  const firstHour = hours[0].hour;
  const clashNotes = [];
  for (const group of clusters(placed)) {
    const col = db.dayIndex.get(group.day) + 2;
    const row = group.start - firstHour + 2;
    const span = Math.max(1, group.end - group.start);
    const clash = group.runs.length > 1;

    const wrap = el('div', {
      class: 'tt__stack' + (clash ? ' tt__stack--clash' : ''),
      style: `grid-row:${row} / span ${span}; grid-column:${col}`
    });

    for (const r of group.runs) {
      // The name and the teacher of this very section are always written in; the two
      // checkboxes under the grid decide whether they are shown.
      const who = r.who.filter(Boolean).join(', ');
      wrap.append(el('div', {
        class: 'block' + (clash ? ' block--clash' : '') + (span === 1 ? ' block--tight' : ' block--tall'),
        'data-code': r.code,
        style: `position:relative; inset:auto; flex:1 1 0; min-width:0; background:${colourFor(r.code, r.kind)}`
      }, [
        el('div', { class: 'block__top' }, [
          el('div', { class: 'block__code' }, [
            clash ? el('span', { class: 'block__warn', 'aria-hidden': 'true' }, '\u26a0') : null,
            el('span', { class: 'block__codetext' }, r.code)
          ]),
          el('span', { class: 'block__sect' }, r.sectionId)
        ]),
        el('div', { class: 'block__title' }, r.title),
        el('div', { class: 'block__who' }, who || 'Instructor not listed'),
        /* No switch guards the room: it is the one thing a student reads the grid
           for while walking to the class. 38 of 523 sections have none in the file. */
        r.room ? el('div', { class: 'block__room' }, r.room) : null
      ]));
    }
    if (clash) {
      wrap.append(el('span', { class: 'tt__clashmark' }, '\u26a0'));
      const day = db.meta.days.find(d => d.key === group.day)?.label ?? group.day;
      const from = hourWindow(group.start, group.day, ramadan)?.start ?? '';
      const to = hourWindow(group.end - 1, group.day, ramadan)?.end ?? '';
      clashNotes.push(`${[...new Set(group.runs.map(r => r.code))].join(' \u00d7 ')} \u2014 ${day.slice(0, 3)} ${from}-${to}`);
    }
    grid.append(wrap);
  }

  applyView();
  drawList(result);

  const codes = takenCodes();
  const units = codes.reduce((n, c) => n + unitsOf(getCourse(c)), 0);
  $('#tt-units').textContent = String(units);
  const nCourses = $('#tt-courses');
  if (nCourses) nCourses.textContent = String(codes.length);
  drawSideList(result);

  const note = $('#tt-clashnote');
  note.hidden = !clashNotes.length;
  if (clashNotes.length) {
    const hours2 = result.clashCells?.length ?? 0;
    note.replaceChildren(
      el('b', {}, `\u26a0 ${hours2} hour${hours2 === 1 ? '' : 's'} clash`),
      el('span', { class: 'tt__clashwhere' }, clashNotes.join('    \u00b7    ')));
  }
}


/** Generate from the current selection and show the result (or the clash dialog). */
export function runGenerate({ bestEffort = false } = {}) {
  const codes = takenCodes();
  if (!codes.length) return toast('Add a course first.');
  if (blockedByLimit('generate your timetable')) return;

  const result = generate(codes, state.prefs, { bestEffort });
  state.result = result;

  if (!result.ok && !bestEffort) { showClashDialog(result); return; }

  drawGrid(result);
  showScreen('timetable');
}

/** "Tuesday 09:20 - 10:10" for a grid cell. */
function whenLabel(cell) {
  const i = cell.lastIndexOf('-');
  return `${dayLabel(cell.slice(0, i))} ${hourLabel(+cell.slice(i + 1))}`;
}

/* One course against itself: the sections the student picked for it share an hour,
   so no arrangement of the rest can help. Said on its own, because the usual "these
   courses can't coexist" would point at the wrong thing. */
function showSelfClashDialog(result, close) {
  const lines = result.selfClash.map(code => {
    const hit = pinOverlap(code);
    return el('p', { class: 'clash__pinned' }, hit
      ? `${code}: you picked ${hit.a} and ${hit.b}, and both are on `
        + `${hit.cells.map(whenLabel).join(' and ')}.`
      : `${code}: the sections you picked for it cannot run together.`);
  });

  return el('div', {}, [
    el('h3', { class: 'clash__title' }, result.selfClash.length === 1
      ? `${result.selfClash[0]} cannot be placed`
      : 'Some courses cannot be placed'),
    el('p', {}, 'Your own picks for it overlap, so no timetable can hold them both.'),
    ...lines,
    el('p', {}, 'Free it up to let the generator choose, or keep your picks and see '
      + 'them on the timetable with the clash marked.'),
    el('div', { class: 'clash__drop' }, result.selfClash.map(code =>
      el('button', {
        class: 'btn btn--ghost', type: 'button',
        onclick: () => {
          clearAllowed(code);
          close();
          document.dispatchEvent(new CustomEvent('courses:changed'));
          runGenerate();
        }
      }, `Free up ${code}`))),
    el('div', { class: 'modal__foot' }, [
      el('button', {
        class: 'btn btn--primary', type: 'button',
        onclick: () => { close(); runGenerate({ bestEffort: true }); }
      }, 'Generate Timetable with least clashes'),
      el('button', { class: 'btn btn--ghost', type: 'button', onclick: close }, 'Back')
    ])
  ]);
}

function showClashDialog(result) {
  if (result.selfClash?.length) {
    openModal(close => showSelfClashDialog(result, close));
    return;
  }

  // A pinned section is a hard constraint, so say so before offering to drop a whole course.
  const pinned = result.conflicts
    .map(code => {
      const c = getCourse(code);
      const picks = (c?.kinds ?? []).flatMap(k => allowedFor(code, k));
      return picks.length ? { code, picks } : null;
    })
    .filter(Boolean);

  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'No clash-free timetable'),
    el('p', {}, "These courses can't coexist."),
    el('p', { class: 'clash__list' }, result.conflicts.join(', ')),
    pinned.length
      ? el('div', { class: 'clash__pinned' }, [
          el('p', {}, pinned.length === 1
            ? `You picked a section yourself: ${pinned[0].code} is fixed to ${pinned[0].picks.join(' + ')}.`
            : `You picked sections yourself: ${pinned.map(p => `${p.code} to ${p.picks.join(' + ')}`).join(', ')}.`),
          el('div', { class: 'clash__drop' }, pinned.map(p =>
            el('button', {
              class: 'btn btn--ghost', type: 'button',
              onclick: () => {
                clearAllowed(p.code);
                close();
                document.dispatchEvent(new CustomEvent('courses:changed'));
                runGenerate();
              }
            }, `Free up ${p.code}`)))
        ])
      : null,
    result.dropSuggestions.length
      ? el('div', {}, [
          el('p', {}, 'Dropping any one of these fixes it:'),
          el('div', { class: 'clash__drop' }, result.dropSuggestions.map(code =>
            el('button', {
              class: 'btn btn--ghost', type: 'button',
              onclick: () => {
                removeCourse(code);
                close();
                document.dispatchEvent(new CustomEvent('courses:changed'));
              }
            }, `Drop ${code}`)))
        ])
      : el('p', {}, 'None of these courses can be dropped on its own to fix this.'),
    el('div', { class: 'modal__foot' },
      el('button', {
        class: 'btn btn--primary', type: 'button',
        onclick: () => { close(); runGenerate({ bestEffort: true }); }
      }, 'Generate Timetable with least clashes')),
    el('div', { class: 'modal__foot' },
      el('button', { class: 'linkish', type: 'button', onclick: close }, '\u2190 Back to courses'))
  ]), { narrow: true });
}

export { openExams };
