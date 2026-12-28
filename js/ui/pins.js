/* The gate in front of "Add More Courses".

   Until a core course is pinned to one lecture and one practical, its hours are not
   really taken: the solver is still free to move it, so every elective looks like it
   fits. Electives chosen against that are chosen against nothing. So the picker does
   not open while a core course still has a section to choose. */

import { el, openModal } from '../dom.js';
import { state, allowedFor } from '../state.js';
import { course as getCourse, sectionsOfKind, KIND_NAME } from '../data.js';

/** The section of this kind the student is committed to: the one they picked, or the
 *  only one on offer. Null while the choice is still open. */
function settled(c, kind) {
  const pool = sectionsOfKind(c, kind);
  const picked = allowedFor(c.code, kind);
  if (picked.length === 1) return pool.find(s => s.id === picked[0]) ?? null;
  return pool.length === 1 ? pool[0] : null;
}

/** Core courses still waiting on a choice, each with the kinds they are waiting for. */
export function unpinnedCores() {
  const out = [];
  for (const code of state.cdcs) {
    // Dropped: off the page, so it holds nothing up.
    if (state.dropped.includes(code)) continue;
    const c = getCourse(code);
    if (!c) continue;
    const open = c.kinds.filter(k => !settled(c, k));
    if (open.length) out.push({ code, title: c.title, kinds: open.map(k => KIND_NAME[k] ?? k) });
  }
  return out;
}

/**
 * Shows the dialog and refuses the picker while a core course is unpinned.
 * @returns {boolean} true when the student was stopped
 */
export function blockedByPins() {
  const waiting = unpinnedCores();
  if (!waiting.length) return false;

  openModal(close => el('div', {}, [
    el('h3', { class: 'clash__title' }, 'Pick your core sections first'),
    el('p', {}, 'Please select or pick up your lectures and practicals of these core '
      + 'courses. Then only we will be able to analyze the free slots, and we will be '
      + 'able to take the electives properly.'),
    el('div', { class: 'pins' }, waiting.map(w => el('div', { class: 'pins__row' }, [
      el('span', { class: 'pins__code' }, w.code),
      el('span', { class: 'pins__title' }, w.title),
      el('span', { class: 'pins__need' }, 'Needs ' + w.kinds.join(' and ').toLowerCase())
    ]))),
    el('div', { class: 'modal__foot' },
      el('button', { class: 'btn btn--primary', type: 'button', onclick: close },
        'Back to my courses'))
  ]));
  return true;
}
