/* Per-course section picker: choose which L / T / P sections you would accept. */

import { el, openModal } from '../dom.js';
import { course as getCourse, sectionsOfKind, unitsLabel, db, KIND_NAME,
         prereqsOf } from '../data.js';
import { allowedFor, setAllowed, takenCodes } from '../state.js';

/** A section's hours the way the campus prints them: "T12 F12", "Th34", "M9 W1". */
export function slotLabel(section) {
  if (!section.slots.length) return 'No hours listed';

  const byDay = new Map();
  for (const slot of section.slots) {
    if (!byDay.has(slot.day)) byDay.set(slot.day, new Set());
    byDay.get(slot.day).add(slot.hour);
  }

  return [...byDay]
    .sort((a, b) => db.dayIndex.get(a[0]) - db.dayIndex.get(b[0]))
    .map(([day, hours]) => day + [...hours].sort((a, b) => a - b).join(''))
    .join(' ');
}


/* The singular of each kind, for a tab that has settled on one section ("Lecture L2")
   and for the line that asks for the next one ("Now pick your practical"). */
const KIND_ONE = { L: 'Lecture', T: 'Tutorial', P: 'Practical', Q: 'Q section', S: 'S section' };

/** The section of this kind the student will actually be in: the one they picked, or
 *  the only one on offer. Null while the choice is still open. Same rule the gate in
 *  front of "Add More Courses" uses, so a tab ticked here is a course that gate lets
 *  through. */
function settledId(c, code, k) {
  const picked = allowedFor(code, k);
  if (picked.length) return picked[0];
  const pool = sectionsOfKind(c, k);
  return pool.length === 1 ? pool[0].id : null;
}

/** The next kind still waiting on a choice, so picking a lecture can carry the student
 *  on to the practical instead of leaving them to notice the second tab. */
const nextOpen = (c, code, from) =>
  c.kinds.find(k => k !== from && !settledId(c, code, k)) ?? null;

export function openSections(code, { onDone } = {}) {
  let current = code;
  let kind = null;

  openModal(close => {
    const box = el('div');
    const draw = () => {
      box.replaceChildren(body(current, kind, {
        setKind: k => { kind = k; draw(); },
        go: next => { current = next; kind = null; draw(); },
        redraw: draw,
        close                              // openModal's onClose runs onDone
      }));
    };
    draw();
    return box;
  }, { onClose: () => onDone?.() });
}

function body(code, kind, actions) {
  const c = getCourse(code);
  const order = takenCodes();
  const i = order.indexOf(code);
  if (!kind || !c.kinds.includes(kind)) kind = c.kinds[0] ?? null;

  const head = el('div', { class: 'secthead' }, [
    el('button', {
      class: 'nav', type: 'button', title: 'Previous course', disabled: i <= 0,
      onclick: () => actions.go(order[i - 1])
    }, '\u2039'),
    el('span', {}, c.code),
    el('button', {
      class: 'nav', type: 'button', title: 'Next course', disabled: i < 0 || i >= order.length - 1,
      onclick: () => actions.go(order[i + 1])
    }, '\u203a')
  ]);

  const sub = el('p', { class: 'sectsub' }, `${c.title} \u00b7 ${unitsLabel(c)}`);

  /* The two sit in one frame, so they read as a pair of places to be rather than two
     loose buttons -- which is what a student skipped past when they picked a lecture
     and left. Once a kind is settled its tab says which section, with a tick, leaving
     the one still wanting an answer as the only tab without one. */
  const tabs = el('div', { class: 'kindtabs' },
    c.kinds.map(k => {
      const id = settledId(c, code, k);
      return el('button', {
        class: 'kindtab' + (k === kind ? ' is-on' : '') + (id ? ' is-set' : ''),
        type: 'button',
        onclick: () => actions.setKind(k)
      }, id
        ? [el('span', { class: 'kindtab__tick', 'aria-hidden': 'true' }, '\u2713'),
           `${KIND_ONE[k] ?? k} ${id}`]
        : KIND_NAME[k] ?? k);
    }));

  const pool = kind ? sectionsOfKind(c, kind) : [];
  const picked = kind ? allowedFor(code, kind) : [];
  const onlyOne = pool.length === 1;

  const grid = el('div', { class: 'sections' }, pool.map(s => {
    const on = picked.includes(s.id) || (picked.length === 0 && onlyOne);
    return el('button', {
      class: 'sect' + (on ? ' is-on' : ''), type: 'button',
      onclick: () => {
        if (onlyOne) return;
        // One per kind: this section replaces the last pick, or clears it if it was already picked.
        const taking = !picked.includes(s.id);
        setAllowed(code, kind, taking ? [s.id] : []);
        /* Having just settled one kind, move to the one still open rather than sitting
           on the answered tab. Only on taking a section -- letting one go means they
           are still working on this kind. */
        const on = taking ? nextOpen(c, code, kind) : null;
        if (on) actions.setKind(on); else actions.redraw();
      }
    }, [
      el('div', { class: 'sect__id' }, [
        el('span', { class: 'sect__pick', 'aria-hidden': 'true' }),
        s.id
      ]),
      s.instructors.length ? el('div', { class: 'sect__who' }, s.instructors.join(', ')) : null,
      /* "T34 Th2 · Room 226". The number alone sat in a row of other numbers and read
         as more hours; the word says which one it is. Every room in the file suits it,
         the seven lettered ones (MG1, 219A) included. The word is its own span because
         the phone hides it: the cards are two across there and the line is full. */
      el('div', { class: 'sect__when' }, [
        slotLabel(s),
        s.room ? el('span', {}, [
          ' \u00b7 ', el('span', { class: 'sect__roomw' }, 'Room '), s.room
        ]) : null
      ])
    ]);
  }));

  /* Said once, in the footer, about the course rather than the open tab: what is
     settled so far and what is still wanted. A line that only described the tab in
     front of you was no help to someone who did not know the other tab was there. */
  const chose = [], forced = [], waiting = [];
  for (const k of c.kinds) {
    const mine = allowedFor(code, k);
    const pool = sectionsOfKind(c, k);
    if (mine.length) chose.push(mine[0]);
    else if (pool.length === 1) forced.push(pool[0].id);   // settled, but not by them
    else waiting.push(k);
  }
  const hit = t => el('span', { class: 'sectsay__hit' }, t);
  const next = () => ` Now pick your ${(KIND_ONE[waiting[0]] ?? waiting[0]).toLowerCase()}.`;
  /* "Picked" is only said of a section the student chose. A course with one section on
     offer settles without them, and telling them they picked it would be untrue of the
     one case where they did nothing at all. */
  /* Only said once there is something to say. Before a single section is chosen the
     footer stays empty: the tabs already show nothing is settled, and a standing line
     about what the generator would do was noise in front of that. */
  const say = !c.kinds.length ? ['No sections listed for this course.']
    : chose.length && waiting.length ? [hit(`${chose.join(' and ')} picked.`), next()]
    : chose.length ? [hit(`${chose.join(' and ')} picked.`), ' You are all set.']
    : forced.length && !waiting.length ? ['Only one section runs, so this is the one you get.']
    : null;

  /* From the bulletin, not the timetable file. The timetable file carries no
     prerequisites at all -- requires, alongside and unlocks are empty on all 197
     courses -- so reading it meant every course in this dialog claimed to have none,
     Compiler Construction and Computer Networks included. prereqsOf reads the
     catalogue the picker's \u24d8 already reads, so the two now agree. */
  const reqs = prereqsOf(code);
  const pre = reqs.filter(r => r.kind !== 'CO');
  const co = reqs.filter(r => r.kind === 'CO');

  /* Codes alone, so a row of them stays on one line. The name rides along as the
     chip's tooltip where the course runs this semester and therefore has one; the
     picker's \u24d8 sheet spells them out in full for anyone who wants that. */
  const named = list => list.map(r => el('span', {
    class: 'tagcode' + (takenCodes().includes(r.code) ? ' tagcode--ok' : ''),
    ...(r.title ? { title: r.title } : {})
  }, r.code));

  const row = (k, v) => el('div', { class: 'rel__row' }, [el('span', { class: 'rel__k' }, k), el('span', {}, v)]);
  /* Stated even when there is none, because "None." is the answer a student opened this
     to get. The catalogue marks alternatives, where any one of them clears the way. */
  const rel = el('div', { class: 'rel' }, [
    /* The catalogue flags alternatives one entry at a time; the picker reads a single
       flagged entry as making the whole list a choice, and this says the same, so a
       course cannot read "Any one of" on the picker's sheet and "Prerequisite" here. */
    row(pre.some(r => r.any) ? 'Any one of' : 'Prerequisite',
        pre.length ? named(pre) : 'None.'),
    co.length ? row('Alongside', named(co)) : null
  ]);

  /* No "Clear my picks": tapping a chosen section lets it go again, which is where a
     student's hand already is, and the link sat under the sections claiming a place of
     its own for something they rarely want. */
  const foot = el('div', { class: 'sectfoot' }, [
    say ? el('p', { class: 'sectsay' }, say) : null,
    el('button', { class: 'btn btn--primary', type: 'button', onclick: actions.close }, 'Done')
  ]);

  /* Tabs and the course's relations share the top line, which is what puts the two
     tabs beside something rather than alone above a grid, and gives the panel a place
     that does not push the sections down the dialog. */
  /* The wrapper is named so a phone can reorder these. There the prerequisite drops
     below the sections: on a narrow screen it sat between the tabs and the cards, so
     every tap on Practicals pushed what you came to read further down the page. */
  return el('div', { class: 'sectwrap' },
    [head, sub, el('div', { class: 'secttop' }, [tabs, rel]), grid, foot]);
}
