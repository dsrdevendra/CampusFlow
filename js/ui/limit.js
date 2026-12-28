/* The one gate that holds a student to what a semester allows.

   Courses can get past the cap the honest way -- a list saved before the rule existed,
   or core courses that alone come to more -- so the check is made again at the moment
   it matters: nothing is generated and no exam calendar opens while the registration
   is over 8 courses or 25 units. */

import { el, openModal } from '../dom.js';
import { limitBreach, LIMIT, takenCodes, unitsTaken } from '../state.js';
import { course as getCourse } from '../data.js';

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

/* The other end of the same rule. blockedByLimit catches a registration that is already
   over the cap, which can only happen from outside -- a saved list, or core courses that
   come to more by themselves. This catches the ordinary way a student meets it: they are
   exactly at 8 courses or 25 units and reach for another. Nothing in the file costs less
   than a unit, so at either figure there is no course left that could be added, and the
   picker would open on a list where everything is refused.
   @returns {boolean} true when the student was stopped */
export function blockedByRoom() {
  const courses = takenCodes().filter(c => getCourse(c)).length;
  const units = unitsTaken();
  const fullCourses = courses >= LIMIT.courses;
  const fullUnits = units >= LIMIT.units;
  if (!fullCourses && !fullUnits) return false;

  const at = [];
  if (fullCourses) at.push(`${courses} courses`);
  if (fullUnits) at.push(`${units} units`);

  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'Your semester is full'),
    el('p', {}, `You cannot take more than ${LIMIT.courses} courses and ${LIMIT.units} `
      + `units in a semester, and you are at ${at.join(' and ')}. Remove a course you do `
      + 'not need and you can add another in its place.'),
    el('div', { class: 'limit__rows' }, [
      row('Courses', courses, LIMIT.courses, fullCourses),
      row('Units', units, LIMIT.units, fullUnits)
    ]),
    el('div', { class: 'modal__foot' },
      el('button', { class: 'btn btn--primary', type: 'button', onclick: close }, 'OK'))
  ]));
  return true;
}

/* hit marks the figure that is holding things up. It defaults to being over the cap, as
   blockedByLimit wants, and is passed in when sitting exactly on the cap is the point. */
function row(name, have, cap, hit = have > cap) {
  return el('div', { class: 'limit__row' + (hit ? ' limit__row--over' : '') }, [
    el('span', { class: 'limit__k' }, name),
    el('span', { class: 'limit__v' }, `${have}`),
    el('span', { class: 'limit__cap' }, `limit ${cap}`)
  ]);
}
