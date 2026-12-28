/* The one thing a student meets once, right after their ID.

   The order this app wants is not the order a student expects. Most arrive meaning to
   add their electives first, tap Add More Courses, and find it shut: the picker cannot
   say which electives fit until the core courses have stopped moving. That rule is
   sound, but met cold it reads as the app being broken. So the one sentence that heads
   it off is said before it is enforced, and nothing else is: a window in front of an
   app a student has not seen yet is read at a glance or not at all.

   Shown once per browser rather than at every visit: it is an introduction, and a
   student who already knows the order should not have to dismiss it each time they
   come back during registration. Resetting saved data brings it back, since that is
   the one moment someone is deliberately starting over. Help carries its own fuller
   account under "Getting a timetable", for anyone who wants it again. */

import { el, openModal } from '../dom.js';

/* Kept under the app's own namespace so that Reset saved data clears it along with
   everything else, rather than leaving one stray key behind. */
const SEEN = 'ttgen:v1:guided';

/* One line on both layouts. It had a longer twin for the laptop, but a sentence this
   short says the same thing on any screen, and two versions of one instruction is two
   things to keep in step. */
const LINE = 'Choose the ERP-allotted sections of your core courses first.';

function openGuide() {
  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'How this works'),
    el('p', { class: 'guide__line' }, LINE),
    el('div', { class: 'modal__foot' },
      el('button', { class: 'btn btn--primary', type: 'button', onclick: close }, 'OK'))
  ]));
}

/** The guide on a student's first time here, and not again after that. */
export function maybeOpenGuide() {
  try {
    if (localStorage.getItem(SEEN)) return;
    localStorage.setItem(SEEN, '1');
  } catch {
    /* Private browsing refuses to remember: better to show the guide every visit than
       to swallow it, since a student who has never seen it is the one who needs it. */
  }
  openGuide();
}
