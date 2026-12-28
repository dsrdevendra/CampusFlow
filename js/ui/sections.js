/* Per-course section picker: choose which L / T / P sections you would accept. */

import { el, openModal } from '../dom.js';
import { course as getCourse, sectionsOfKind, unitsLabel, db, KIND_NAME } from '../data.js';
import { allowedFor, setAllowed, clearAllowed, takenCodes } from '../state.js';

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

  const tabs = el('div', { class: 'kindtabs' }, [
    ...c.kinds.map(k => el('button', {
      class: 'kindtab' + (k === kind ? ' is-on' : ''), type: 'button',
      onclick: () => actions.setKind(k)
    }, KIND_NAME[k] ?? k)),
    el('span', { class: 'kindhint' },
      'Pick one. Pick none and the generator chooses the one that fits.')
  ]);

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
        setAllowed(code, kind, picked.includes(s.id) ? [] : [s.id]);
        actions.redraw();
      }
    }, [
      el('div', { class: 'sect__id' }, [
        el('span', { class: 'sect__pick', 'aria-hidden': 'true' }),
        s.id
      ]),
      s.instructors.length ? el('div', { class: 'sect__who' }, s.instructors.join(', ')) : null,
      el('div', { class: 'sect__when' }, slotLabel(s) + (s.room ? ` \u00b7 ${s.room}` : '')),
      el('div', { class: 'sect__days' }, db.meta.days.map(d =>
        el('span', { class: 'day' + (s.slots.some(x => x.day === d.key) ? ' is-on' : '') }, d.key)))
    ]);
  }));

  const msg = el('p', { class: 'sectmsg' },
    !pool.length ? 'No sections listed for this course.'
      : onlyOne ? 'Only one section runs, so this is the one you get.'
      : picked.length ? `You are in ${picked[0]}. Tap it again to let the generator choose instead.`
      : `Nothing picked, so the generator will put you in whichever of the ${pool.length} fits best.`);

  const codes = list => list.length
    ? list.map(x => el('span', { class: 'tagcode' + (takenCodes().includes(x) ? ' tagcode--ok' : '') }, x))
    : 'None.';

  const rel = el('div', { class: 'rel' }, [
    el('div', { class: 'rel__row' }, [el('span', { class: 'rel__k' }, 'Requires'), el('span', {}, codes(c.requires))]),
    el('div', { class: 'rel__row' }, [el('span', { class: 'rel__k' }, 'Alongside'), el('span', {}, codes(c.alongside))]),
    el('div', { class: 'rel__row' }, [el('span', { class: 'rel__k' }, 'Unlocks'),
      el('span', {}, c.unlocks.length ? codes(c.unlocks) : 'Nothing in the catalogue.')]),
    c.requires.length ? el('p', { class: 'rel__note' }, 'As printed in the bulletin: ' + c.requires.join(', ')) : null
  ]);

  const foot = el('div', { class: 'sectfoot' }, [
    el('button', {
      class: 'linkish', type: 'button',
      onclick: () => { clearAllowed(code); actions.redraw(); }
    }, 'Clear my picks'),
    el('button', { class: 'btn btn--primary', type: 'button', onclick: actions.close }, 'Done')
  ]);

  return el('div', {}, [head, sub, tabs, grid, msg, rel, foot]);
}
