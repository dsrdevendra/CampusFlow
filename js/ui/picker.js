/* "Add More Courses": search the catalogue and add a course. */

import { el, openModal } from '../dom.js';
import { choosable, db, unitsLabel, delsFor, prereqsOf, minorCourses,
         KIND_NAME, KIND_ORDER, prettyDate } from '../data.js';
import { slotLabel } from './sections.js';
import { state, takenCodes, addCourse } from '../state.js';
import { fitOf, unpinned } from '../fit.js';
import { blockedByPins } from './pins.js';
import { blockedByRoom } from './limit.js';
import { dropdown } from './dropdown.js';

const TABS = [
  { key: 'all',  label: 'All Courses',          short: 'All',        match: () => true },
  { key: 'del',  label: 'Discipline Electives', short: 'Discipline', match: c => mine.has(c.code) },
  { key: 'huel', label: 'Humanities Electives', short: 'Humanities', match: c => c.tags.includes('HUEL') }
];

/** The signed-in student's discipline electives. Filled when the picker opens. */
let mine = new Set();



/** What the catalogue asks for, in a line a student can act on. */
/** Narrow enough for a sheet to come up from the bottom edge instead of a window
 *  opening in the middle. The ⓘ only reaches the sheet at this width. */
const onPhone = () => window.matchMedia('(max-width:640px)').matches;

/** What the course asks for first, without the sentence around it: the row it goes
 *  in is already labelled, so "Prerequisite:" would only say it twice. */
function prereqFacts(code) {
  const reqs = prereqsOf(code);
  if (!reqs.length) return null;
  const name = r => r.code + (r.title ? ` \u2014 ${r.title}` : '');
  const pre = reqs.filter(r => r.kind !== 'CO');
  const co = reqs.filter(r => r.kind === 'CO');
  const out = [];
  // The catalogue marks alternatives: any one of them clears the requirement.
  if (pre.length) out.push(pre.some(r => r.any)
    ? `Any one of: ${pre.map(name).join('; ')}`
    : pre.map(name).join('; '));
  if (co.length) out.push(`Alongside: ${co.map(name).join('; ')}`);
  return out.join('. ');
}

/** Everything a student weighs before adding a course, on one sheet: every section
 *  with its hours in the notation the campus prints (M12, Th89) and who takes it,
 *  what the course asks for first, and the two exam dates. Reached by the ⓘ on a
 *  card, and only on a phone -- a laptop card has the room to say it in place. */
function openFacts(c) {
  const none = what => el('span', { class: 'facts__none' }, what);
  /* The timetable sometimes crams two or three names into one string, and not
     always with a space after the comma. Split them apart and set every name out
     the same way, whichever it came in as. */
  const people = list => list.flatMap(x => (x ?? '').split(','))
    .map(x => x.trim()).filter(Boolean).join(', ');
  const row = (label, value) => el('div', { class: 'facts__row' }, [
    el('div', { class: 'facts__label' }, label),
    el('div', { class: 'facts__value' }, value)
  ]);

  openModal(() => {
    const rows = [];

    // Sections in the order the campus lists them -- lectures, then tutorials,
    // then practicals -- each with its id, since a course runs several.
    for (const kind of KIND_ORDER) {
      const secs = c.sections.filter(s => s.kind === kind);
      if (!secs.length) continue;
      rows.push(row(KIND_NAME[kind], secs.map(s => el('div', { class: 'facts__sec' }, [
        el('span', { class: 'facts__slot' }, `${s.id} \u00b7 ${slotLabel(s)}`),
        el('span', { class: 'facts__who' }, people(s.instructors) || 'Not listed')
      ]))));
    }
    // A project or a seminar carries no hours at all, and the sheet should say so
    // rather than leave the student wondering what it left out.
    if (!c.sections.length) rows.push(row('Classes', none('No classes scheduled')));

    rows.push(row('In charge', people([c.ic]) || none('Not listed')));
    rows.push(row('Prerequisites', prereqFacts(c.code) ?? none('None')));
    for (const [key, label] of [['midsem', 'Midsem'], ['compre', 'Compre']]) {
      const e = c.exams?.[key];
      rows.push(row(label, e?.date
        ? prettyDate(e.date) + (e.slot ? ` \u00b7 ${e.slot}` : '')
        : none('Not scheduled')));
    }

    return el('div', { class: 'facts' }, [
      // The bar a phone puts at the head of a sheet, saying which edge it came from.
      el('div', { class: 'facts__grip', 'aria-hidden': 'true' }),
      el('h3', { class: 'facts__code' }, c.code),
      el('p', { class: 'facts__name' }, `${c.title}, ${unitsLabel(c)}`),
      el('div', { class: 'facts__rows' }, rows)
    ]);
  });
}

function prereqLine(code) {
  const reqs = prereqsOf(code);
  if (!reqs.length) return null;
  const name = r => r.code + (r.title ? ` \u2014 ${r.title}` : '');
  const pre = reqs.filter(r => r.kind !== 'CO');
  const co = reqs.filter(r => r.kind === 'CO');
  const out = [];
  if (pre.length) {
    // The catalogue marks alternatives: any one of them clears the requirement.
    const choice = pre.some(r => r.any);
    out.push(pre.length === 1
      ? `Prerequisite: ${name(pre[0])}.`
      : (choice ? `Prerequisites, any one of: ${pre.map(name).join('; ')}.`
                : `Prerequisites: ${pre.map(name).join('; ')}.`));
  }
  if (co.length) {
    out.push(co.length === 1
      ? `Can be taken alongside ${name(co[0])}.`
      : `Can be taken alongside: ${co.map(name).join('; ')}.`);
  }
  return out.join(' ');
}

/** The reason floats over the card and grows downwards. Near the foot of the list that
 *  would run past the edge of the scrolling band, so there it opens upwards instead. */
function placeWhy(card, band, sel = '.result__why') {
  const panel = card.querySelector(sel);
  if (!panel) return;
  card.classList.remove('is-up');
  const room = band.getBoundingClientRect();
  if (panel.getBoundingClientRect().bottom > room.bottom - 4) card.classList.add('is-up');
}

export function openPicker(onAdded) {
  // Asked before the pins gate: a full semester is the whole answer, while that gate
  // asks for work that would only lead back here to be refused.
  if (blockedByRoom()) return;

  // Electives are chosen against the gaps the core courses leave. While a core
  // course can still move, there are no gaps to choose against.
  if (blockedByPins()) return;

  let tab = 'all', query = '', dept = '', fitOnly = false, minor = '';
  let fit;                 // the clash switch, which the dialog keeps in its corner
  mine = delsFor(state.branches ?? []);

  openModal(close => {
    const results = el('div', { class: 'results' });
    const note = el('p', { class: 'pickernote', hidden: true });
    const open = unpinned();
    const first = open.length ? el('p', { class: 'pickerwarn' },
      `Pick your sections for ${open.join(', ')} first \u2014 until you do, their hours are not `
      + 'held, and a course shown as free here may clash once they are set.') : null;

    const draw = () => {
      // Dropped core courses are not on offer here: their own card restores them, and
      // adding one as an elective would put a compulsory course among the electives.
      const taken = new Set([...takenCodes(), ...state.dropped]);
      const q = query.trim().toLowerCase();
      const tabDef = TABS.find(t => t.key === tab);

      // The tabs no longer explain themselves: a student picking from Discipline or
      // Humanities already knows which pool they asked for, and the counts and the
      // bulletin's caveats were a paragraph to read past on every visit. The line is
      // kept for the minor, which does say something they cannot see otherwise.
      note.hidden = true;

      // A minor narrows the list to its own pool. Only what is running can be
      // picked, so the filter is the offered set, and the note says how much of the
      // pool that is -- "3 of 16" reads very differently from a bare "3".
      const pool = minor ? minorCourses(minor) : null;
      let minorNote = '';
      if (pool) {
        note.hidden = false;
        const req = pool.req
          ? ` The minor asks for ${pool.req.courses} courses and ${pool.req.units} units.`
          : '';
        minorNote = !pool.listed.length
          ? `We do not have the course list for Minor in ${pool.name} \u2014 the pages for `
            + 'it are missing from the minor programme document we were given.'
          : pool.offered.size
            ? `Minor in ${pool.name}: ${pool.offered.size} of its ${pool.listed.length} `
              + `courses run this semester.${req}`
            : `None of the ${pool.listed.length} courses for Minor in ${pool.name} run this `
              + `semester.${req}`;
      }

      let list = db.courses.filter(c =>
        choosable(c) &&
        tabDef.match(c) &&
        (!pool || pool.offered.has(c.code)) &&
        (!dept || c.dept === dept) &&
        (!q || c.code.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)));

      // What they can actually take leads the list; a course their week rules out sinks
      // to the end, where it still shows so they know it exists. Within each of those,
      // discipline first: what counts towards their own degree comes before the rest.
      // 0 free to add, 1 already theirs, 2 ruled out by the week.
      const open = c => (fitOf(c.code).ok ? (taken.has(c.code) ? 1 : 0) : 2);
      list = [...list].sort((a, b) =>
        open(a) - open(b) ||
        (mine.has(b.code) ? 1 : 0) - (mine.has(a.code) ? 1 : 0) ||
        a.code.localeCompare(b.code));

      // The tab, the department and the search sit on top of the minor, so a count of
      // what the minor offers can stand beside an empty list. Say what is really shown.
      if (pool) {
        const narrowed = pool.offered.size && list.length !== pool.offered.size;
        note.textContent = minorNote
          + (narrowed ? ` ${list.length ? `Showing ${list.length}` : 'None'} with the `
                        + 'other filters on.' : '');
      }

      if (fitOnly) list = list.filter(c => taken.has(c.code) || fitOf(c.code).ok);

      // One open at a time, and placed so the list's edge never cuts it off.
      const showPre = card => {
        const opening = !card.classList.contains('is-pre');
        for (const other of results.querySelectorAll('.result.is-pre')) {
          other.classList.remove('is-pre', 'is-up');
        }
        if (!opening) return;
        card.classList.add('is-pre');
        placeWhy(card, results, '.result__pre');
      };

      // The courses a student can still take come first, then a rule that says the
      // rest are out and why they are still shown. Folding it away is remembered on
      // the grid itself, so switching tab does not quietly unfold it again.
      const splitLine = () => {
        const head = el('button', {
          class: 'splitline', type: 'button',
          'aria-expanded': String(!results.classList.contains('results--folded')),
          onclick: () => {
            const folded = results.classList.toggle('results--folded');
            head.setAttribute('aria-expanded', String(!folded));
          }
        }, [
          el('span', { class: 'splitline__arrow', 'aria-hidden': 'true' }),
          el('span', {}, "Don't fit in your timetable"),
          el('span', { class: 'splitline__rule', 'aria-hidden': 'true' })
        ]);
        return head;
      };

      const cards = list.slice(0, 400).map(c => {
        const already = taken.has(c.code);
        const fit = already ? { ok: true } : fitOf(c.code);
        const notes = [fit.why, fit.note,
          c.requires.length ? `Needs ${c.requires.join(', ')}.` : null].filter(Boolean);
        // The prerequisites belong to a course they can still take. On one that is
        // ruled out, the reason is what matters, so the badge stays off.
        const pre = already || !fit.ok ? null : prereqLine(c.code);

        // A course the student cannot be in two places for is shown, never chosen.
        // Pointing at it says which class of theirs is in the way; a tap does the same,
        // since a finger cannot hover.
        const card = el('button', {
          class: 'result' + (already ? ' is-taken' : '') + (fit.ok ? '' : ' is-blocked'),
          type: 'button', disabled: already,
          'aria-disabled': fit.ok ? null : 'true',
          onmouseenter: notes.length ? () => placeWhy(card, results) : null,
          onclick: () => {
            if (!fit.ok) { card.classList.toggle('is-open'); return; }
            if (addCourse(c.code)) { onAdded?.(); close(); }
          }
        }, [
          el('div', { class: 'result__code' }, [
            c.code,
            mine.has(c.code)
              ? el('span', { class: 'result__del', title: 'Discipline elective for your branch' }, 'DEL')
              : null,
            already ? el('span', { class: 'result__got' }, 'Added') : null
          ]),
          el('div', { class: 'result__title' }, c.title),
          el('div', { class: 'result__units' }, unitsLabel(c)),
          notes.length ? el('span', { class: 'result__why' }, notes.join(' ')) : null,
          /* On a phone the ⓘ sits on every card and opens the whole sheet of facts.
             A laptop keeps what it had: the mark appears only where there is a
             prerequisite to tell, and tells it over the card. The --plain ones are
             built either way and hidden by the stylesheet at that width. */
          el('span', {
            class: 'result__i' + (pre ? '' : ' result__i--plain'),
            role: 'button', tabindex: '0',
            title: pre ? 'What this course asks for' : 'Course details',
            onclick: e => { e.stopPropagation(); onPhone() ? openFacts(c) : showPre(card); },
            onkeydown: e => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault(); e.stopPropagation();
              onPhone() ? openFacts(c) : showPre(card);
            }
          }, 'i'),
          pre ? el('span', { class: 'result__pre' }, pre) : null
        ]);
        return card;
      });

      const firstOut = cards.findIndex(n => n.classList.contains('is-blocked'));
      results.replaceChildren(...(firstOut < 0
        ? cards
        : [...cards.slice(0, firstOut), splitLine(), ...cards.slice(firstOut)]));

      if (!list.length) {
        results.replaceChildren(el('p', { class: 'empty' },
          fitOnly ? 'Nothing here fits around what you have already.' : 'No course matches that.'));
      }
    };

    // Tags come from the imported file; a tab nobody can fill is only a dead end.
    const usable = TABS.filter(t =>
      t.key === 'all' || db.courses.some(c => choosable(c) && t.match(c)));
    const tabRow = el('div', { class: 'tabs' }, (usable.length > 1 ? usable : []).map(t =>
      el('button', {
        class: 'tab' + (t.key === tab ? ' is-on' : ''), type: 'button',
        onclick: e => {
          tab = t.key;
          const hit = e.currentTarget;
          [...hit.parentNode.children].forEach(b => b.classList.toggle('is-on', b === hit));
          draw();
        }
      }, [
        el('span', { class: 'tab__long' }, t.label),
        el('span', { class: 'tab__short' }, t.short)
      ])));

    const search = el('div', { class: 'search' }, [
      el('span', { 'aria-hidden': 'true' }, '\u2315'),
      el('input', {
        type: 'search', placeholder: 'Search by code or name', 'aria-label': 'Search courses',
        oninput: e => { query = e.target.value; draw(); }
      })
    ]);

    const deptSel = dropdown({
      ariaLabel: 'Department',
      options: [{ value: '', label: 'Department' },
                ...db.depts.map(d => ({ value: d, label: d }))],
      onPick: v => { dept = v; draw(); }
    });

    const minorSel = dropdown({
      ariaLabel: 'Minor',
      options: [{ value: '', label: 'Minor' },
                ...db.minors.map(m => ({ value: m.name, label: `Minor in ${m.name}` }))],
      onPick: v => { minor = v; draw(); }
    });

    // This one rides in the dialog's top corner beside the close button, so the
    // filter line below is left to the three things that narrow the list.
    fit = el('label', { class: 'checkline' }, [
      el('input', { type: 'checkbox', onchange: e => { fitOnly = e.target.checked; draw(); } }),
      'Hide what clashes'
    ]);

    draw();
    return el('div', { class: 'picker' }, [
      tabRow,
      el('div', { class: 'filters' }, [search, deptSel, minorSel]),
      first,
      note,
      results,
      el('div', { class: 'modal__foot' },
        el('button', { class: 'btn btn--primary', type: 'button', onclick: close }, 'Done'))
    ]);
  }, { wide: true, beside: () => fit });
}
