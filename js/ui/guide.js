/* The walkthrough a student meets once, right after their ID.

   The order this app wants is not the order a student expects. Most arrive meaning to
   add their electives first, tap Add More Courses, and find it shut: the picker cannot
   say which electives fit until the core courses have stopped moving. That rule is
   sound, but met cold it reads as the app being broken. So it is explained before it
   is enforced, in three steps, in the order they happen.

   Shown once per browser rather than at every visit: it is an introduction, and a
   student who already knows the order should not have to dismiss it each time they
   come back during registration. Resetting saved data brings it back, since that is
   the one moment someone is deliberately starting over. The same three steps also live
   in Help, under "Getting a timetable", for anyone who wants them again. */

import { el, openModal } from '../dom.js';

/* Kept under the app's own namespace so that Reset saved data clears it along with
   everything else, rather than leaving one stray key behind. */
const SEEN = 'ttgen:v1:guided';

const STEPS = [
  ['Pick your sections first',
   'Tap one of your core courses and choose its lecture, and its practical where it '
   + 'has one. Do this for every core course.'],
  ['Then add what you want',
   'Add More Courses opens once your core is settled. It shows the electives that '
   + 'still fit your week, and sinks the ones that cannot to the bottom.'],
  ['Generate your timetable',
   'The grid is built without clashes. Where two classes truly cannot be separated, '
   + 'the hour is marked rather than one of them quietly dropped.']
];

export function openGuide() {
  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'How this works'),
    el('p', { class: 'guide__lead' }, 'Three steps, and they have to happen in this order.'),

    el('ol', { class: 'guide__steps' }, STEPS.map(([title, body], i) =>
      el('li', { class: 'guide__step' }, [
        el('span', { class: 'guide__num' }, String(i + 1)),
        el('div', {}, [
          el('b', { class: 'guide__title' }, title),
          el('span', { class: 'guide__body' }, body)
        ])
      ]))),

    el('p', { class: 'guide__note' },
      'You can read this again at any time under Help and shortcuts.'),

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
