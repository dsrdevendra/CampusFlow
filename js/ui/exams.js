/* Exam calendar: your midsem / compre papers laid out over the exam week. */

import { el, openModal } from '../dom.js';
import { downloadExamImage } from './examshot.js';
import { db, course as getCourse, prettyDate } from '../data.js';
import { takenCodes } from '../state.js';
import { examPairs } from '../solver.js';
import { blockedByLimit } from './limit.js';

const SLOT_ORDER = { FN1: 0, FN: 0, FN2: 1, AN1: 2, AN: 2, AN2: 3 };

/** yyyy-mm-dd in local time (toISOString would shift the day in +05:30). */
const isoLocal = d =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const datesBetween = (from, to) => {
  const out = [];
  const d = new Date(`${from}T00:00:00`), end = new Date(`${to}T00:00:00`);
  while (d <= end && out.length < 31) { out.push(isoLocal(d)); d.setDate(d.getDate() + 1); }
  return out;
};

/* Weekday over date, on two lines. On one they ran to "Mon 30 Mar", which set the
   column width for the whole grid and left a row of long headings over small cells. */
const partsOf = iso => {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(+d)) return { wk: '', dt: iso };
  return {
    wk: d.toLocaleDateString('en-GB', { weekday: 'short' }),
    dt: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  };
};
const headCell = iso => {
  const { wk, dt } = partsOf(iso);
  return el('th', {}, [
    el('span', { class: 'examwk' }, wk),
    el('span', { class: 'examdt' }, dt)
  ]);
};

/** "Morning" / "Afternoon", read off what the file says the slot is. */
const partOfDay = slot => {
  const when = `${slot.time ?? ''}`.toLowerCase();
  if (when.includes('morning')) return 'Morning';
  if (when.includes('afternoon')) return 'Afternoon';
  return slot.label ?? slot.key;
};

/* The hours this exam type keeps, with the half the row title already carries taken
   off: under a row headed "Morning (FN)", a line reading "90 min, morning" says
   morning twice. Compre names real clock times and keeps them whole. */
const slotHours = text => `${text ?? ''}`.replace(/,?\s*(morning|afternoon)\s*$/i, '').trim();

export function openExams(which = 'midsem') {
  if (blockedByLimit('see your exam calendar')) return;
  openModal(close => {
    /* Both sittings are drawn and stacked in one grid cell; the one not being read
       is only made invisible, so it still gives the cell its size. The dialog is
       therefore as tall as the longer sitting whichever tab is open, and switching
       between them cannot move anything -- which matters where a course sits one
       paper and not the other. */
    const box = el('div', { class: 'examswap' });
    const draw = type => box.replaceChildren(...['midsem', 'compre'].map(t =>
      el('div', { class: 'exampane' + (t === type ? ' is-on' : '') }, [body(t, draw, type)])));
    draw(which);
    return box;
  }, {
    wide: true,
    /* Beside the close button, where a student's thumb already is. It saves both
       sittings in one picture whichever tab is open, so it does not matter which one
       they happened to be reading when they decided to keep it. */
    beside: () => el('button', {
      class: 'modal__dl', type: 'button', title: 'Save as an image',
      'aria-label': 'Save the exam calendar as an image',
      onclick: downloadExamImage,
      html: '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#ico-download"/></svg>'
    })
  });
}

/* Everything the calendar is, worked out once: which days it spans, which slots it
   draws, whose papers fall where and what collides. The dialog and the picture both
   read it, so a rule about the span -- the trimming below, say -- cannot hold in one
   and not the other. */
export function examModel(which) {
  const taken = takenCodes();
  const win = db.meta.exams?.[which] ?? {};
  const mine = taken
    .map(code => ({ code, title: getCourse(code)?.title ?? '', ex: getCourse(code)?.exams?.[which] }))
    .filter(e => e.ex?.date);

  /* From the first paper to the last, and every day in between whether or not a paper
     falls on it: a free day between two exams is exactly what a student reads this for.
     What is cut is the run of empty days at each end, which belong to the campus
     window rather than to this student and say nothing about their week.

     With no papers at all there is nothing to bound, so the whole window stands. */
  const used = [...new Set(mine.map(e => e.ex.date))].sort();
  const full = win.from && win.to ? datesBetween(win.from, win.to) : used;
  const within = used.length
    ? full.filter(d => d >= used[0] && d <= used[used.length - 1])
    : full;
  /* Every day a paper actually falls on, whatever the campus window says. The window
     is trimmed to this student's own span above, but a paper dated outside it -- a
     make-up sitting, or simply a from/to in meta.json that next semester's file
     outgrows -- fell through that filter and vanished, while the header above went on
     counting it. Merging the days in use back in means a paper can never be counted
     in the total and then left out of the calendar. */
  const dates = [...new Set([...within, ...used])].sort();

  // Every slot the campus runs, whether or not this student sits one in it. A row
  // that disappears when it happens to be empty makes two timetables impossible to
  // compare, and hides the fact that a free half of the day was there all along.
  /* Any sitting the courses file uses that meta.json does not name gets a row of its
     own. Both the grid and the saved picture place a paper by matching its slot
     against this list, so a slot missing from here is a paper missing from both --
     silently, since the count above reads the papers and not the rows. */
  const extra = [...new Set(mine.map(e => e.ex.slot).filter(Boolean))]
    .filter(key => !db.meta.examSlots.some(s => (s.key ?? s.label) === key))
    .map(key => ({ key, label: key, time: '' }));
  const slots = [...db.meta.examSlots, ...extra]
    .sort((a, b) => (SLOT_ORDER[a.key] ?? 9) - (SLOT_ORDER[b.key] ?? 9))
    .map(base => ({ ...base, hours: slotHours(db.meta.exams?.[which]?.slots?.[base.key] ?? base.time) }));

  const { sameDay, backToBack } = examPairs(taken, which);
  const clashing = new Set(sameDay.flatMap(([a, b]) => [a, b]));

  /* The span the student is actually looking at. It used to print the campus window
     and add "only the exam week is shown", which stopped being true once the days
     outside their own first and last paper were dropped. */
  const span = dates.length
    ? `${prettyDate(dates[0])}\u2013${prettyDate(dates[dates.length - 1])}`
    : '';

  return { which, win, mine, dates, slots, sameDay, backToBack, clashing, span };
}

function body(which, draw, active = which) {
  const { win, mine, dates, slots, sameDay, backToBack, clashing, span } = examModel(which);

  const header = el('div', { class: 'tabs tabs--seg' }, [
    el('button', { class: 'tab' + (active === 'midsem' ? ' is-on' : ''), type: 'button', onclick: () => draw('midsem') }, 'Midsem'),
    el('button', { class: 'tab' + (active === 'compre' ? ' is-on' : ''), type: 'button', onclick: () => draw('compre') }, 'Compre')
  ]);

  const note = el('p', { class: 'examnote' },
    [win.label ?? which, span, mine.length ? `${mine.length} paper${mine.length === 1 ? '' : 's'}` : null]
      .filter(Boolean).join(' \u00b7 '));

  const table = el('table', { class: 'examgrid' });
  const thead = el('thead', {}, el('tr', {}, [
    el('th', { class: 'slot' }, ''),
    ...dates.map(headCell)
  ]));
  const tbody = el('tbody', {}, slots.map(slot => el('tr', {}, [
    el('td', { class: 'slot' }, [
      el('b', {}, `${partOfDay(slot)} (${slot.key})`),
      slot.hours ? el('span', {}, slot.hours) : null
    ]),
    ...dates.map(date => {
      const here = mine.filter(e => e.ex.date === date && e.ex.slot === (slot.key ?? slot.label));
      const clash = here.some(e => clashing.has(e.code));
      return el('td', { class: here.length ? (clash ? 'has-exam has-clash' : 'has-exam') : '' },
        here.map(e => el('div', { class: 'examcell' }, [
          el('span', { class: 'exampill' + (clashing.has(e.code) ? ' exampill--clash' : '') }, e.code),
          /* The code says which paper; the name says what it is. Two lines at most,
             since a title like Fundamentals of Finance and Accounting would otherwise
             set the height of every row in the grid. */
          e.title ? el('span', { class: 'examname', title: e.title }, e.title) : null
        ])));
    })
  ])));
  table.append(thead, tbody);

  /* A clean run is worth saying out loud. A student who reads a calendar for exam
     clashes and finds no warning cannot tell whether it checked and found nothing or
     never checked, so the bar reports either way and only changes colour. */
  const warn = (a, b, tail) => el('div', {}, [
    el('span', { class: 'excode' }, `${a} and ${b}`),
    el('span', { class: 'exname' },
      `${getCourse(a)?.title || a} and ${getCourse(b)?.title || b}`),
    ` ${tail}`
  ]);
  const lines = [
    ...backToBack.map(([a, b, date]) =>
      warn(a, b, `are back-to-back on ${prettyDate(date)}.`)),
    ...sameDay
      .filter(([a, b]) => !backToBack.some(([x, y]) => x === a && y === b))
      .map(([a, b, date]) => warn(a, b, `are both on ${prettyDate(date)}.`))
  ];
  const status = mine.length
    ? el('div', { class: `examstatus examstatus--${lines.length ? 'warn' : 'ok'}` },
        lines.length ? lines : 'No two exams on the same day')
    : null;

  /* A phone cannot hold a week of columns: eight days ran to twice the dialog's width,
     so the student swiped sideways to find out when their papers were. The same days as
     a list of the ones that carry a paper, which is what they came to read. The dates
     still show the gaps between them. */
  const rows = dates.flatMap(date => {
    const here = mine.filter(e => e.ex.date === date);
    if (!here.length) return [];
    const { wk, dt } = partsOf(date);
    return [el('div', { class: 'examrow' }, [
      el('div', { class: 'examrow__day' }, [
        el('span', { class: 'examwk' }, wk),
        el('span', { class: 'examdt' }, dt)
      ]),
      el('div', { class: 'examrow__papers' }, here.map(e => {
        const slot = slots.find(sl => (sl.key ?? sl.label) === e.ex.slot);
        return el('div', { class: 'examrow__paper' }, [
          el('span', { class: 'examrow__name'
            + (clashing.has(e.code) ? ' examrow__name--clash' : '') }, e.title || e.code),
          el('span', { class: 'examrow__slot' },
            slot ? `${partOfDay(slot)}${slot.hours ? ` \u00b7 ${slot.hours}` : ''}` : e.ex.slot)
        ]);
      }))
    ])];
  });

  return el('div', {}, [
    el('h3', { class: 'modal__title' }, 'Exam calendar'),
    header, note,
    el('div', { class: 'examscroll' }, table),
    rows.length ? el('div', { class: 'examlist' }, rows) : null,
    status,
    mine.length ? null : el('p', { class: 'empty' }, 'None of your courses has an exam date in the file yet.')
  ]);
}
