/* A dropdown the page draws itself, so that one click is enough to move between two.
 *
 * A native <select> cannot do this. While its list is showing, the browser treats the
 * next click anywhere as "dismiss", and that click never reaches the page -- so going
 * from one open dropdown to another costs two clicks, one to shut the first and one
 * to open the second. These are ordinary elements, so the page decides: a click on a
 * trigger closes whatever is open and opens that one, in the same click.
 */
import { el } from '../dom.js';

// The close() of the one dropdown showing its list, page-wide. Only ever one.
let openNow = null;

function closeOpen() {
  const shut = openNow;
  openNow = null;
  shut?.();
}

// A single listener for every dropdown: a click that is not on a trigger or inside a
// list closes what is open. Triggers stop the click, which is what lets them hand over.
addEventListener('click', closeOpen);
addEventListener('keydown', e => { if (e.key === 'Escape') closeOpen(); });

/** A labelled chooser. `options` are {value, label}; the first is the "any" entry. */
export function dropdown({ ariaLabel, options, value = '', onPick }) {
  let chosen = value;

  const label = el('span', { class: 'dd__label' });
  const btn = el('button', {
    class: 'dd__btn', type: 'button', 'aria-haspopup': 'listbox',
    'aria-expanded': 'false', 'aria-label': ariaLabel
  }, [label, el('span', { class: 'dd__arrow', 'aria-hidden': 'true' })]);

  const list = el('div', {
    class: 'dd__list', role: 'listbox', 'aria-label': ariaLabel, hidden: true
  });
  const wrap = el('div', { class: 'dd' }, [btn, list]);

  const paint = () => {
    const hit = options.find(o => o.value === chosen) ?? options[0];
    label.textContent = hit.label;
    btn.title = hit.label;                       // the button truncates; the tip does not
    wrap.classList.toggle('dd--set', chosen !== '');
    for (const opt of list.children) {
      opt.setAttribute('aria-selected', String(opt.dataset.value === chosen));
    }
  };

  const close = ({ refocus = false } = {}) => {
    list.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus();
  };

  const open = () => {
    closeOpen();                                 // whatever else was showing gives way
    list.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    openNow = close;
    const at = list.querySelector('[aria-selected="true"]') ?? list.firstElementChild;
    at?.scrollIntoView({ block: 'nearest' });
  };

  const pick = opt => {
    chosen = opt.dataset.value;
    paint();
    closeOpen();
    btn.focus();
    onPick?.(chosen);
  };

  const move = (from, step) => {
    const all = [...list.children];
    const next = all[Math.max(0, Math.min(all.length - 1, all.indexOf(from) + step))];
    next?.focus();
  };

  for (const o of options) {
    list.append(el('div', {
      class: 'dd__opt', role: 'option', tabindex: '-1', dataset: { value: o.value },
      onclick: e => { e.stopPropagation(); pick(e.currentTarget); },
      onkeydown: e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); move(e.currentTarget, 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(e.currentTarget, -1); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e.currentTarget); }
        else if (e.key === 'Escape' || e.key === 'Tab') close({ refocus: e.key === 'Escape' });
      }
    }, o.label));
  }

  btn.addEventListener('click', e => {
    e.stopPropagation();                         // or the page listener would undo it
    if (list.hidden) open(); else closeOpen();
  });
  btn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (list.hidden) open();
      (list.querySelector('[aria-selected="true"]') ?? list.firstElementChild)?.focus();
    }
  });
  // A click on the list's own padding should not count as clicking away.
  list.addEventListener('click', e => e.stopPropagation());

  paint();
  return wrap;
}
