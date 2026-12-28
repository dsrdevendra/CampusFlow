/* The course screen: CDC cards, added courses, counters and preferences. */

import { $, el, esc } from '../dom.js';
import { course as getCourse, sectionsOfKind, unitsOf, unitsLabel,
         choicesFor, db, KIND_NAME } from '../data.js';
import { state, takenCodes, addCourse, removeCourse, restoreCourse, setPref, allowedFor,
         LIMIT } from '../state.js';
import { sameDayExamCodes } from '../solver.js';
import { openSections } from './sections.js';

const firstHour = () => db.meta?.hours?.[0];
const lunchSpan = () => {
  const hours = (db.meta?.lunchHours ?? []).map(h => db.hourOf.get(h)).filter(Boolean);
  return hours.length ? `${hours[0].start} - ${hours.at(-1).end}` : '';
};

const PREFS = () => [
  ['warnCompre',     'Warn me about same-day and back-to-back exams'],
  ['avoidFirstHour', `Try to keep the first hour (${firstHour()?.start ?? ''}) free`],
  ['avoidLunch',     `Try to keep a lunch break free${lunchSpan() ? ` (${lunchSpan()})` : ''}`],
  ['compact',        'Pack classes together (fewer gaps)']
];

/** The section of this kind the student is committed to: the one they picked, or the
 *  only one on offer. Null while the choice is still open. */
function settled(c, kind) {
  const pool = sectionsOfKind(c, kind);
  const picked = allowedFor(c.code, kind);
  if (picked.length === 1) return pool.find(s => s.id === picked[0]) ?? null;
  return pool.length === 1 ? pool[0] : null;
}

/** Kinds still waiting on the student: "Lectures", "Practicals". */
function openKinds(code) {
  const c = getCourse(code);
  if (!c) return [];
  return c.kinds.filter(k => !settled(c, k)).map(k => KIND_NAME[k] ?? k);
}

function chosenLabel(code) {
  const c = getCourse(code);
  if (!c) return '';
  const parts = c.kinds.map(k => settled(c, k)?.id ?? null).filter(Boolean);
  return parts.length ? parts.join(' + ') : 'no section picked';
}

/* What a removed core course leaves behind. It holds the place the card had, because a
   core course is compulsory and the picker will not hand it back. */
function restoreCard(code) {
  const c = getCourse(code);
  return el('div', { class: 'card card--gone' }, [
    el('div', { class: 'card__title' }, c?.title ?? code),
    el('div', { class: 'card__row' }, el('span', { class: 'card__code' }, c?.code ?? code)),
    el('button', {
      class: 'card__restore', type: 'button',
      onclick: () => { restoreCourse(code); renderCourses(); }
    }, [
      el('span', { class: 'card__undo', 'aria-hidden': 'true', html:
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" '
        + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M3 8h11a5 5 0 010 10h-6"/><path d="M6 4L2.5 8 6 12"/></svg>' }),
      'Restore'
    ])
  ]);
}

function card(code, { cdc, flagged }) {
  const c = getCourse(code);

  if (!c) {
    return el('div', { class: 'card card--plain' }, [
      el('div', { class: 'card__top' }, el('div', { class: 'card__title' }, code)),
      el('div', { class: 'card__sections' }, 'Not in the timetable file \u2014 no sections to schedule.'),
      el('button', {
        class: 'card__x', type: 'button', title: 'Remove',
        onclick: e => { e.stopPropagation(); removeCourse(code); renderCourses(); }
      }, '\u2715')
    ]);
  }

  /* One pill, two jobs. While a kind is unsettled it asks for the choice; once every
     kind is settled it shows what was chosen, so the card still answers "which section
     am I in?" without the extra lines the old card carried. */
  const open = openKinds(code);

  const node = el('button', {
    class: 'card ' + (cdc ? 'card--cdc' : 'card--plain'),
    type: 'button',
    onclick: () => openSections(code, { onDone: renderCourses })
  }, [
    el('div', { class: 'card__title' }, c.title),
    el('div', { class: 'card__row' }, [
      el('span', { class: 'card__code' }, c.code),
      /* Projects, theses and seminars have no sections at all. Saying "no section picked"
         on one read as a step left undone, when there is nothing there to pick. */
      c.kinds.length
        ? el('span', { class: 'card__flag' + (open.length ? ' card__flag--pick' : ' card__flag--set') },
            open.length ? 'Pick your ' + open.join(' and ').toLowerCase() : chosenLabel(code))
        : null,
      flagged && el('span', { class: 'card__flag card__flag--warn' }, '\u26a0 Same-day exam'),
      el('span', { class: 'card__units' }, unitsLabel(c))
    ]),
    c.requires.length ? el('div', { class: 'card__needs' }, 'needs ' + c.requires.join(', ')) : null
  ]);

  node.append(el('button', {
    class: 'card__x', type: 'button', title: 'Remove this course',
    onclick: e => { e.stopPropagation(); removeCourse(code); renderCourses(); }
  }, '\u2715'));

  return node;
}

/** Courses the bulletin offers as "one or the other": the student picks, we never pick for them. */
function renderChoices() {
  const box = $('#cdc-choices');
  if (!box) return;
  const taken = takenCodes();
  const named = code => {
    const c = getCourse(code);
    return c ? `${c.title} (${code})` : code;
  };

  box.replaceChildren(...choicesFor(state.branches, state.semester).map(group => {
    const have = group.find(code => taken.includes(code));
    if (have) {
      return el('p', { class: 'choice choice--done' },
        `\u2713 ${named(have)} covers the ${group.join(' / ')} choice.`);
    }
    const offered = group.filter(code => getCourse(code));
    return el('div', { class: 'choice' }, [
      el('p', { class: 'choice__text', html:
        `<b>One of these two, your pick:</b> ${group.map(c => esc(named(c))).join(' or ')}. ` +
        'Both are core, but you take only one, so neither is added for you.' }),
      offered.length
        ? el('div', { class: 'choice__btns' }, offered.map(code =>
            el('button', {
              class: 'btn btn--ghost btn--sm', type: 'button',
              onclick: () => { if (addCourse(code)) renderCourses(); }
            }, `Add ${code}`)))
        : el('p', { class: 'choice__text choice__text--muted' },
            'Neither is in this semester\u2019s timetable.')
    ]);
  }));
}

function renderPrefs() {
  const body = $('#prefs-body');
  body.replaceChildren();

  for (const [key, label] of PREFS()) {
    body.append(el('div', { class: 'pref' },
      el('label', {}, [
        el('input', {
          type: 'checkbox', checked: !!state.prefs[key],
          onchange: e => { setPref(key, e.target.checked); renderPrefs(); }
        }),
        label
      ])));
  }

  const sel = el('select', {
    onchange: e => { setPref('freeDay', e.target.value); renderPrefs(); }
  }, [el('option', { value: '' }, 'no preference'),
      ...db.meta.days.map(d => el('option', { value: d.key, selected: state.prefs.freeDay === d.key }, d.label))]);

  body.append(el('div', { class: 'pref' }, [el('span', {}, 'Try to keep a day free:'), sel]));
  body.append(el('p', { class: 'pref__hint' },
    'These are soft wishes \u2014 a clash-free timetable always wins over a preference.'));

  const chips = $('#prefs-chips');
  chips.replaceChildren();
  if (state.prefs.warnCompre) chips.append(el('span', { class: 'chip' }, 'Warns exams'));
  if (state.prefs.freeDay) chips.append(el('span', { class: 'chip' }, 'Free ' + state.prefs.freeDay));
  if (state.prefs.avoidFirstHour) chips.append(el('span', { class: 'chip' },
    `No ${firstHour()?.start ?? 'first hour'}`));
  if (state.prefs.avoidLunch) chips.append(el('span', { class: 'chip' }, 'Lunch break'));
}

export function renderCourses() {
  const taken = takenCodes();
  const flagged = state.prefs.warnCompre
    ? new Set([...sameDayExamCodes(taken, 'midsem'), ...sameDayExamCodes(taken, 'compre')])
    : new Set();

  // Core courses are already filtered to this semester, so one the timetable file does not
  // list is a gap in the file itself, not a course from the other half of the year.
  const running = state.cdcs.filter(c => getCourse(c));
  const notRunning = state.cdcs.filter(c => !getCourse(c));

  const cdcBox = $('#cdc-cards');
  cdcBox.replaceChildren(...running.map(c => state.dropped.includes(c)
    ? restoreCard(c)
    : card(c, { cdc: true, flagged: flagged.has(c) })));
  /* Nothing of this student's is compulsory this semester, so the heading, the
     either-or choice and the line all collapse to the one statement of fact. The
     choice stays in the code and in the picker: it is theirs to add. */
  const noCore = running.length === 0 && notRunning.length === 0;
  $('#cdc-empty').hidden = !noCore;
  $('#cdc-head').hidden = noCore;
  $('#cdc-choices').hidden = noCore;

  const note = $('#cdc-missing');
  note.hidden = notRunning.length === 0;
  note.innerHTML = notRunning.length
    ? `<b>${notRunning.length} core course${notRunning.length === 1 ? ' is' : 's are'} missing from `
      + `the timetable file:</b> ${esc(notRunning.join(', '))}. `
      + `The bulletin lists ${notRunning.length === 1 ? 'it' : 'them'} for your semester, but the `
      + 'imported timetable has no hours for ' + (notRunning.length === 1 ? 'it' : 'them')
      + ', so check with your department.'
    : '';

  /* The add box is a grid item like the cards, so it sits at the end of the row rather
     than on a line of its own. Moving the existing node keeps the listener bound to it. */
  const extraBox = $('#extra-cards');
  const addBox = $('#btn-add');
  extraBox.replaceChildren(
    ...state.extra.map(c => card(c, { cdc: false, flagged: flagged.has(c) })),
    addBox
  );

  // Plain counts; the line under them carries the rule, and turns when it is broken.
  const real = taken.filter(c => getCourse(c));
  const units = real.reduce((n, c) => n + unitsOf(getCourse(c)), 0);
  $('#count-courses').textContent = real.length;
  $('#count-units').textContent = units;
  $('#count-courses').classList.toggle('dock__num--full', real.length > LIMIT.courses);
  $('#count-units').classList.toggle('dock__num--full', units > LIMIT.units);
  /* Worked out once above and written twice, so the phone's copy cannot drift from
     the footer's -- including the turn gold once a cap is passed. */
  $('#top-courses').textContent = real.length;
  $('#top-units').textContent = units;
  $('#top-courses').classList.toggle('topcount__num--full', real.length > LIMIT.courses);
  $('#top-units').classList.toggle('topcount__num--full', units > LIMIT.units);
  $('#btn-generate').disabled = real.length === 0;

  // Which timetable file this is: a student must never pick courses from last term's.
  $('#updated-on').textContent = db.meta.semester ?? '';

  renderChoices();
  renderPrefs();
}
