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

/* Each step twice: the full account, and a line for a phone. Nobody reads three
   paragraphs on a 375px screen before they have seen the app do anything, and this
   window stands between them and it. The short one is not a summary of the long one
   -- it is the instruction with everything explanatory taken out, because on a phone
   the student will find out why by doing it. */
const STEPS = [
  ['Pick your sections first',
   'Tap one of your core courses and choose its lecture, and its practical where it '
   + 'has one \u2014 the same sections ERP has allotted you. Do this for every core course.',
   'Choose the sections ERP allotted you, for every core course.'],
  ['Then add what you want',
   'Add More Courses opens once your core is settled. It shows the electives that '
   + 'still fit your week, and sinks the ones that cannot to the bottom.',
   'Add More Courses opens once your core is settled.'],
  ['Generate your timetable',
   'The grid is built without clashes. Where two classes truly cannot be separated, '
   + 'the hour is marked rather than one of them quietly dropped.',
   'The grid comes out clash-free.']
];

export function openGuide() {
  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'How this works'),
    el('p', { class: 'guide__lead' }, 'Three steps, and they have to happen in this order.'),

    /* Both are in the page and CSS picks one, rather than JS reading the width: this
       window opens once, at startup, and a width measured then would be wrong for
       anyone who turns the phone before pressing OK. */
    el('ol', { class: 'guide__steps' }, STEPS.map(([title, body, brief], i) =>
      el('li', { class: 'guide__step' }, [
        el('span', { class: 'guide__num' }, String(i + 1)),
        el('div', {}, [
          el('b', { class: 'guide__title' }, title),
          el('span', { class: 'guide__body' }, body),
          el('span', { class: 'guide__body guide__body--brief' }, brief)
        ])
      ]))),

    el('p', { class: 'guide__note' }, [
      el('span', { class: 'guide__body' },
        'You can read this again at any time under Help and shortcuts.'),
      el('span', { class: 'guide__body guide__body--brief' },
        'It is under Help any time.')
    ]),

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
