/* The one gate that holds a student to what a semester allows.

   Courses can get past the cap the honest way -- a list saved before the rule existed,
   or core courses that alone come to more -- so the check is made again at the moment
   it matters: nothing is generated and no exam calendar opens while the registration
   is over 8 courses or 25 units. */

import { el, openModal } from '../dom.js';
import { limitBreach, LIMIT } from '../state.js';

/**
 * @param {string} doing what the student was trying to do, e.g. "generate a timetable"
 * @returns {boolean} true when they are over the cap and the dialog has been shown
 */
export function blockedByLimit(doing) {
  const over = limitBreach();
  if (!over) return false;

  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'Over the semester limit'),
    el('p', {}, over.text),
    el('div', { class: 'limit__rows' }, [
      row('Courses', over.courses, LIMIT.courses),
      row('Units', over.units, LIMIT.units)
    ]),
    el('p', { class: 'clash__list' },
      `Drop what you do not need and you can ${doing} straight away.`),
    el('div', { class: 'modal__foot' },
      el('button', { class: 'btn btn--primary', type: 'button', onclick: close },
        'Back to my courses'))
  ]));
  return true;
}

function row(name, have, cap) {
  return el('div', { class: 'limit__row' + (have > cap ? ' limit__row--over' : '') }, [
    el('span', { class: 'limit__k' }, name),
    el('span', { class: 'limit__v' }, `${have}`),
    el('span', { class: 'limit__cap' }, `limit ${cap}`)
  ]);
}
