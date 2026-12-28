/* The elective assistant.

   Three questions, one at a time: how many humanities, discipline and open electives
   the student wants this semester. The answers are all it collects -- choosing the
   actual courses that fit is a separate job and is not wired up yet.

   It is a panel, not a dialog. The course screen behind it stays live and usable,
   which is why it does not go through openModal: a student should be able to look at
   the cards they already hold while deciding what to ask for. The one borrowed habit
   is Escape, and even that stands aside while a real dialog is on screen, so the
   topmost thing always closes first. */

import { el, $ } from '../dom.js';

/* Asked in this order, and the order matters: humanities and discipline come from
   pools the bulletin names, so they are the answerable ones. Open electives are
   whatever is left over, so that question reads more easily once the other two have
   been settled. */
const QUESTIONS = [
  { key: 'huel', ask: 'How many humanities electives do you want to take this semester?' },
  { key: 'del',  ask: 'How many discipline electives do you want to take this semester?' },
  { key: 'open', ask: 'How many open electives do you want to take this semester?' }
];

const CHIPS = [0, 1, 2, 3, 4];
/* A semester allows eight courses in all, so nothing above that can be meant. The
   chips stop at four because asking for five of one kind is already unusual; the
   typed box is there for the student who means it. */
const MOST = 8;

const WORD = { huel: 'humanities', del: 'discipline', open: 'open' };

let panel = null;      // the panel on screen, or null when it is closed
let step = 0;          // which question is being asked, 0-2, or 3 once done
let answers = {};      // key -> number, as they come in
let nudge = '';        // a correction to show under the current question, if any

const robot = (px, cls) => el('span', {
  class: cls,
  html: `<svg viewBox="0 0 24 24" width="${px}" height="${px}" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
           <circle cx="12" cy="2.7" r="1.15" fill="currentColor" stroke="none"/>
           <path d="M12 3.9v2.1"/>
           <rect x="4" y="6" width="16" height="13" rx="4.2"/>
           <path d="M2 11.2v2.6M22 11.2v2.6"/>
           <circle cx="9.2" cy="12.3" r="1.45" fill="currentColor" stroke="none"/>
           <circle cx="14.8" cy="12.3" r="1.45" fill="currentColor" stroke="none"/>
         </svg>`
});

const done = () => step >= QUESTIONS.length;

/** Take a number as the answer to the question standing, and move on. */
function answer(n) {
  if (done()) return;
  answers[QUESTIONS[step].key] = n;
  nudge = '';
  step += 1;
  draw();
}

/** What the typed box sends. Anything that is not a plain count is refused in place,
 *  with the reason, rather than silently doing nothing. */
function typed(raw) {
  const s = String(raw).trim();
  if (!s) return;
  if (!/^\d+$/.test(s)) {
    nudge = 'That needs to be a number — try one of the buttons above.';
  } else if (Number(s) > MOST) {
    nudge = `A semester allows ${MOST} courses in all, so ${s} cannot be right.`;
  } else {
    answer(Number(s));
    return;
  }
  draw();
}

function restart() {
  step = 0;
  answers = {};
  nudge = '';
  draw();
}

const LABEL = {
  huel: 'Humanities electives',
  del:  'Discipline electives',
  open: 'Open electives'
};

/* What the student asked for, read back as a table rather than a sentence. Three
   numbers in a row are easier to check at a glance than three numbers in prose, and
   checking is the whole point of showing them again before anything is chosen. */
const summaryCard = () => el('div', { class: 'bot__sum' },
  QUESTIONS.map(q => el('div', { class: 'bot__row' }, [
    el('span', { class: 'bot__rowname' }, LABEL[q.key]),
    el('span', { class: 'bot__rownum' }, String(answers[q.key]))
  ])));

/* Nothing is chosen yet. This is where the picker will hook in: it has the three
   counts in `answers` and the branch on hand, and everything else it needs -- the
   pools, what fits, the cap -- the app already knows. */
function choose() {
  /* deliberately empty until the picker exists */
}

function draw() {
  if (!panel) return;
  const log = panel.querySelector('.bot__log');
  const keepDown = true;

  /* The transcript: the opening, then every question asked so far with the answer
     under it, then whatever is being asked now. It is rebuilt rather than appended to,
     so going back to the start needs no unpicking. */
  const rows = [
    el('div', { class: 'bot__intro' }, [
      robot(26, 'bot__face'),
      el('p', { class: 'bot__title' }, "Let's plan your electives"),
      el('p', { class: 'bot__sub' }, '3 quick questions, one at a time')
    ])
  ];

  QUESTIONS.forEach((q, i) => {
    if (i > step) return;
    rows.push(el('p', { class: 'bot__ask' }, q.ask));
    if (i < step) rows.push(el('p', { class: 'bot__said' }, String(answers[q.key])));
  });

  if (done()) {
    rows.push(el('p', { class: 'bot__ask' }, "All set! Here's what you want this semester:"));
    rows.push(summaryCard());
  } else {
    if (nudge) rows.push(el('p', { class: 'bot__nudge' }, nudge));
    rows.push(el('div', { class: 'bot__chips' },
      CHIPS.map(n => el('button', {
        class: 'bot__chip', type: 'button', onclick: () => answer(n)
      }, String(n)))));
  }

  log.replaceChildren(...rows);
  if (keepDown) log.scrollTop = log.scrollHeight;

  // The header counts questions, and the bars under it fill as they are answered.
  panel.querySelector('.bot__step').textContent =
    done() ? 'All done' : `Question ${step + 1} of ${QUESTIONS.length}`;
  [...panel.querySelectorAll('.bot__bar')].forEach((b, i) =>
    b.classList.toggle('is-on', done() || i <= step));

  /* One or the other along the bottom: the box while there is a question standing,
     the two actions once there is not. */
  panel.querySelector('.bot__foot').hidden = done();
  panel.querySelector('.bot__acts').hidden = !done();
}

function onKey(e) {
  if (e.key !== 'Escape' || !panel) return;
  // A real dialog outranks this: whatever is on top should be what closes.
  if (document.querySelector('.modal')) return;
  e.preventDefault();
  closeBot();
}

export function closeBot() {
  if (!panel) return;
  panel.remove();
  panel = null;
  document.removeEventListener('keydown', onKey);
  const hint = $('#btn-bot');
  if (hint) { hint.hidden = false; hint.focus({ preventScroll: true }); }
}

/** Open the assistant, starting from the first question. */
export function openBot() {
  if (panel) return;
  step = 0;
  answers = {};
  nudge = '';

  const foot = el('form', {
    class: 'bot__foot',
    onsubmit: e => {
      e.preventDefault();
      const box = panel.querySelector('.bot__in');
      typed(box.value);
      box.value = '';
      box.focus();
    }
  }, [
    el('input', {
      class: 'bot__in', type: 'text', inputmode: 'numeric', autocomplete: 'off',
      placeholder: 'Or type a number', 'aria-label': 'Type a number'
    }),
    el('button', {
      class: 'bot__go', type: 'submit', 'aria-label': 'Send',
      html: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
                  stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
               <path d="M12 19V5M5 12l7-7 7 7"/>
             </svg>`
    })
  ]);

  panel = el('div', {
    class: 'bot', role: 'dialog', 'aria-label': 'Elective Assistant'
  }, [
    el('header', { class: 'bot__top' }, [
      robot(19, 'bot__badge'),
      el('div', { class: 'bot__id' }, [
        el('p', { class: 'bot__name' }, 'Elective Assistant'),
        el('p', { class: 'bot__step' }, 'Question 1 of 3')
      ]),
      el('button', {
        class: 'bot__x', type: 'button', 'aria-label': 'Close', onclick: closeBot,
        html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                    stroke-width="2" stroke-linecap="round" aria-hidden="true">
                 <path d="M6 6l12 12M18 6L6 18"/>
               </svg>`
      })
    ]),
    el('div', { class: 'bot__bars', 'aria-hidden': 'true' },
      QUESTIONS.map(() => el('span', { class: 'bot__bar' }))),
    el('div', { class: 'bot__log' }),
    foot,
    /* Change walks the three questions again from the start rather than stepping back
       one: there are only three, and re-answering them all is quicker than working out
       which one was wrong. */
    el('div', { class: 'bot__acts', hidden: true }, [
      el('button', { class: 'bot__change', type: 'button', onclick: restart }, 'Change'),
      el('button', { class: 'bot__pick', type: 'button', onclick: choose }, 'Choose my electives')
    ])
  ]);

  document.body.append(panel);
  // Its own corner is the one the button was in, so the button steps aside.
  const hint = $('#btn-bot');
  if (hint) hint.hidden = true;
  document.addEventListener('keydown', onKey);
  draw();
}
