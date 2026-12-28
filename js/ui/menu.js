/* The three-dot menu in the top right, and the three things it opens.

   Everything here is a thing a student wants once in a while and never while choosing
   courses: what the app expects of them, what their degree expects of them, and a way
   out when the saved data is stale. Out of the way, but never more than two clicks. */

import { $, el, openModal, showScreen, toast } from '../dom.js';
import { db, requirementFor, delsFor } from '../data.js';
import { state, takenCodes, resetAll, setShow } from '../state.js';
import { applyView, drawGrid } from './timetable.js';

const row = (label, value, strong = false) =>
  el('div', { class: 'req__row' + (strong ? ' req__row--sum' : '') }, [
    el('span', { class: 'req__label' }, label),
    el('span', { class: 'req__value' }, value)
  ]);

/* ── Help ─────────────────────────────────────────────────────────────────── */

const STEPS = [
  ['Enter your ID', 'Your branch and year come out of the ID itself, so the compulsory '
    + 'courses for your semester load on their own.'],
  ['Pick your sections', 'Open a core course and choose one lecture and one practical. '
    + 'Until every core course is settled, its hours can still move, so there are no '
    + 'real gaps to fit an elective into \u2014 that is why the picker stays shut.'],
  ['Add electives', 'Add More Courses shows what is left. Anything that cannot fit your '
    + 'week sinks to the bottom of the list and says why when you point at it.'],
  ['Generate', 'The timetable is built clash-free. Where two classes truly cannot be '
    + 'separated, the grid marks the hour rather than quietly dropping one.']
];

/* The last two are the marks themselves, drawn exactly as the cards draw them, so a
   student recognises the thing rather than a description of it. */
const CARD = [
  ['4 L \u00b7 4 P', 'how many lectures and practicals the course runs', 'kbd'],
  ['L1 + P1', 'the sections you have picked', 'kbd'],
  ['i', 'Prerequisite \u2014 what the catalogue asks you to have done first', 'badge'],
  ['\u26a0', 'Exam clash, or a class timing clash', 'flag']
];

/* The letters a student meets on a card and in the grid. There are no tutorials in
   Dubai, so there is no T; Q is here because BITS F103 runs its hours that way and a
   first-year would otherwise meet a letter nothing explains.

   These stay colourless on purpose. In the timetable a colour marks the course, not the
   kind of hour, so a coloured L here would teach the wrong rule: a student would see a
   purple block and read "practical" when it is simply whichever course drew purple. */
const SECTIONS = [
  ['L1', 'Lecture'],
  ['P1', 'Practical'],
  ['Q1', 'Q section \u2014 on BITS F103 only']
];

const TAGS = [
  ['CDC', 'Compulsory for your branch'],
  ['DEL', 'Discipline elective'],
  ['HUEL', 'Humanities elective']
];

function openHelp() {
  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'Help and shortcuts'),

    el('h4', { class: 'help__head' }, 'Getting a timetable'),
    el('ol', { class: 'help__steps' }, STEPS.map(([title, body]) =>
      el('li', {}, [el('b', {}, title), ' \u2014 ', body]))),

    el('h4', { class: 'help__head' }, 'What a course card tells you'),
    el('div', { class: 'help__keys' }, CARD.flatMap(([mark, meaning, kind]) => [
      kind === 'kbd'
        ? el('kbd', { class: 'help__kbd' }, mark)
        : el('span', { class: `help__mark help__mark--${kind}` }, mark),
      el('span', {}, meaning)
    ])),

    el('h4', { class: 'help__head' }, 'What the letters mean'),
    el('div', { class: 'legend' }, [
      ...SECTIONS.map(([chip, meaning]) => el('div', { class: 'legend__row' }, [
        el('span', { class: 'legend__chip' }, chip),
        el('span', { class: 'legend__text' }, meaning)
      ])),
      el('p', { class: 'legend__note' }, 'In the timetable every course gets its own '
        + 'colour, so a colour tells you which course an hour belongs to \u2014 not '
        + 'whether it is a lecture or a practical.'),
      el('div', { class: 'legend__rule' }),
      ...TAGS.map(([tag, meaning]) => el('div', { class: 'legend__row' }, [
        el('span', { class: 'legend__tag' }, tag),
        el('span', { class: 'legend__text' }, meaning)
      ]))
    ]),

    el('div', { class: 'modal__foot' },
      el('button', { class: 'btn btn--primary', type: 'button', onclick: close }, 'Got it'))
  ]), { narrow: false });
}

/* ── What the degree asks for ─────────────────────────────────────────────── */

/** Of the courses they hold now, how many fall in each pool. Counted off the same
 *  lists the picker tabs use, so the two can never disagree. */
function heldNow() {
  const taken = takenCodes();
  const mine = delsFor(state.branches);
  return {
    del: taken.filter(c => mine.has(c)).length,
    huel: taken.filter(c => db.huels.has(c)).length
  };
}

function openRequirement() {
  const req = requirementFor(state.branches);

  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'Your course requirement'),

    req ? el('div', {}, [
      el('p', { class: 'req__intro' }, 'What your degree asks you to finish before you '
        + 'graduate \u2014 over all four years, not this semester.'),

      ...req.branches.map(b => {
        const held = heldNow();
        const span = b.delMax && b.delMax !== b.del;
        const del = span ? `${b.del} to ${b.delMax}` : String(b.del);
        const total = b.del + req.open + req.humanities;
        return el('div', { class: 'req__card' }, [
          el('div', { class: 'req__name' }, [b.name, el('span', { class: 'req__code' }, b.code)]),
          row('Discipline electives', `${del}${b.delIsMin ? ' (at least)' : ''}`
            + `  \u00b7  ${b.delUnits} units`),
          row('Open electives', String(req.open)),
          row('Humanities electives', String(req.humanities)),
          row('In all', `${span ? `${total} to ${total + b.delMax - b.del}` : total} courses`, true),
          el('p', { class: 'req__held' }, `Right now you hold ${held.del} discipline `
            + `elective${held.del === 1 ? '' : 's'} and ${held.huel} humanities `
            + `elective${held.huel === 1 ? '' : 's'} from your current picks.`),
          b.delIsMin ? el('p', { class: 'req__note' }, 'The bulletin prints this as a '
            + 'minimum: the unit total is what binds, so three-unit courses mean one more '
            + 'than the course count suggests.') : null,
          b.bulletin?.length > 1 ? el('p', { class: 'req__note' }, 'Your ID code covers '
            + `more than one stream (${b.bulletin.join('; ')}), and they differ. Check `
            + 'which one you are on.') : null
        ]);
      }),

      req.missing.length ? el('p', { class: 'req__note' }, 'The bulletin lists no pattern '
        + `for ${req.missing.join(', ')}, so nothing is shown for it.`) : null,

      el('p', { class: 'req__source' }, req.caution)
    ]) : el('p', { class: 'req__intro' }, 'The bulletin lists no course pattern for your '
      + 'branch, so there is nothing reliable to show here. Your department office will '
      + 'have the figures.'),

    el('div', { class: 'modal__foot' },
      el('button', { class: 'btn btn--primary', type: 'button', onclick: close }, 'Close'))
  ]));
}

/* ── Reset ────────────────────────────────────────────────────────────────── */

function openReset() {
  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'Reset saved data'),
    el('p', { class: 'req__intro' }, 'This clears every course you have added and every '
      + 'section you have picked, for every ID used on this browser. The course '
      + 'catalogue itself is untouched, and it cannot be undone.'),
    el('div', { class: 'modal__foot modal__foot--split' }, [
      el('button', { class: 'btn', type: 'button', onclick: close }, 'Keep my data'),
      el('button', {
        class: 'btn btn--danger', type: 'button',
        onclick: () => { resetAll(); close(); showScreen('landing'); toast('Saved data cleared.'); }
      }, 'Reset everything')
    ])
  ]), { narrow: true });
}

/* ── The menu itself ──────────────────────────────────────────────────────── */

const ITEMS = [
  ['Help and shortcuts', 'ico-help', openHelp],
  ['Your course requirement', 'ico-card', openRequirement],
  ['Reset saved data', 'ico-trash', openReset]
];

/* Two settings that only mean anything once a week is on screen, so they are offered
   from the timetable's own menu and nowhere else. 'auto' is not an option a student
   picks: it is where the view starts, following the width of the screen, and it stops
   being the answer the moment they choose for themselves. */
const SEGMENTS = [
  { key: 'view', label: 'View', icon: 'ico-eye',
    options: [['week', 'Week'], ['list', 'Day by day']],
    current: () => state.show.view === 'auto' ? 'week' : state.show.view },
  { key: 'colour', label: 'Colour by', icon: 'ico-palette',
    options: [['type', 'Type'], ['subject', 'Subject']],
    current: () => state.show.colour }
];

function segmentRow(seg, redraw) {
  const pills = seg.options.map(([value, label]) => el('button', {
    class: 'seg__btn' + (seg.current() === value ? ' is-on' : ''),
    type: 'button', 'data-value': value,
    onclick: e => {
      setShow(seg.key, value);
      // The row restyles itself rather than closing the menu: picking a colour and
      // seeing it is one motion, and a student may want to try both.
      for (const b of e.currentTarget.parentElement.children) {
        b.classList.toggle('is-on', b.dataset.value === value);
      }
      redraw();
    }
  }, label));
  return el('div', { class: 'menu__seg' }, [
    el('span', { class: 'menu__ico', 'aria-hidden': 'true',
      html: `<svg viewBox="0 0 24 24"><use href="#${seg.icon}"/></svg>` }),
    el('span', { class: 'menu__label' }, seg.label),
    el('div', { class: 'seg', role: 'group', 'aria-label': seg.label }, pills)
  ]);
}

export function wireMenu() {
  // One on the courses screen, one on the timetable screen. Each keeps its own sheet,
  // which it hangs beside itself, so the two never fight over a single open menu.
  for (const button of document.querySelectorAll('.dots')) wireOne(button);
}

function wireOne(button) {
  if (!button) return;
  let sheet = null;

  const shut = () => {
    if (!sheet) return;
    sheet.remove();
    sheet = null;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('mousedown', onOutside);
  };
  const onKey = e => {
    if (e.key === 'Escape') { shut(); button.focus(); }
  };
  const onOutside = e => {
    if (!sheet?.contains(e.target) && e.target !== button && !button.contains(e.target)) shut();
  };

  const open = () => {
    const full = button.dataset.controls === 'timetable';
    const redraw = () => { applyView(); if (state.result) drawGrid(state.result); };
    sheet = el('div', { class: 'menu' + (full ? ' menu--full' : ''), role: 'menu' }, [
      ...(full ? [...SEGMENTS.map(seg => segmentRow(seg, redraw)),
                  el('div', { class: 'menu__rule' })] : []),
      ...ITEMS.map(([label, icon, run]) =>
      el('button', {
        class: 'menu__item', type: 'button', role: 'menuitem',
        onclick: () => { shut(); run(); }
      }, [
        el('span', {
          class: 'menu__ico', 'aria-hidden': 'true',
          html: `<svg viewBox="0 0 24 24"><use href="#${icon}"/></svg>`
        }),
        el('span', { class: 'menu__label' }, label)
      ]))
    ]);
    button.insertAdjacentElement('afterend', sheet);
    button.setAttribute('aria-expanded', 'true');
    sheet.querySelector('.menu__item')?.focus();
    // Listened for after this click has finished, or it would shut at once.
    setTimeout(() => {
      document.addEventListener('keydown', onKey);
      document.addEventListener('mousedown', onOutside);
    });
  };

  button.addEventListener('click', () => (sheet ? shut() : open()));
}
