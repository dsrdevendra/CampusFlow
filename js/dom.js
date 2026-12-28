/* Tiny DOM helpers shared by every screen. */

export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Escape text that goes into innerHTML. */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** el('div', {class:'x', onclick:fn}, 'text' | node | [...]) */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

const modalRoot = () => document.getElementById('modal-root');

/* ── Going back ──────────────────────────────────────────────────────────────
   The back button should step back through the app, not out of it: a phone has no
   other back, and on a laptop it is the first thing a hand reaches for.

   Only the screens own history entries. A dialog is closed by going back, but opening
   and closing one never pushes or pops anything -- the handler simply shuts the
   topmost dialog and puts the entry back. Keeping dialogs off the stack is what makes
   this safe: code that closes a dialog and moves screen in the same breath (the clash
   dialog generating a timetable, say) cannot then race a half-finished back. */

const dialogs = [];          // the dialogs on screen, newest last
let current = 'landing';     // the screen beneath them
let steppingBack = false;    // true while the back button is driving, so nothing pushes

function remember(replace = false) {
  // The address itself is left alone, so a shared link survives moving around.
  history[replace ? 'replaceState' : 'pushState']({ screen: current }, '', location.href);
}

/** Start the stack off. Called once, after the first screen is on show. */
export function startHistory() {
  remember(true);
  addEventListener('popstate', e => {
    steppingBack = true;
    if (dialogs.length) {
      // Back shuts the dialog rather than leaving the screen, and the entry it spent
      // is put straight back, so the screen behind stays exactly where it was.
      dialogs.pop()();
      remember();
    } else {
      const want = e.state?.screen ?? 'landing';
      if (want !== current) showScreen(want);
    }
    steppingBack = false;
  });
}

/**
 * The arrow on screen, going one step back.
 *
 * It spends a history entry instead of pushing a new one. Pushing would leave the two
 * disagreeing: after the arrow took you from the timetable to the courses, the browser's
 * back button would walk you forward onto the timetable again, which reads as broken.
 * If there turns out to be nothing behind us, we show the screen the ordinary way.
 */
export function leaveTo(name) {
  if (current === name) return;
  addEventListener('popstate', () => {}, { once: true });
  history.back();
  setTimeout(() => { if (current !== name) showScreen(name); }, 150);
}

/** The address changed under us (a shared link being tidied away): keep the state. */
export function keepHistoryState(url) {
  history.replaceState({ screen: current }, '', url);
}

let openCount = 0;

/**
 * Show a modal. `render(close)` returns the inner content.
 * Closes on the X, a backdrop click and Escape.
 */
export function openModal(render, { wide = false, narrow = false, onClose, beside = null } = {}) {
  const backdrop = el('div', { class: 'modal' });
  const box = el('div', {
    class: 'modal__box' + (wide ? ' modal__box--wide' : '') + (narrow ? ' modal__box--narrow' : ''),
    role: 'dialog', 'aria-modal': 'true'
  });

  const close = () => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (--openCount === 0) document.body.style.overflow = '';
    const at = dialogs.indexOf(close);
    if (at > -1) dialogs.splice(at, 1);
    onClose?.();
  };
  /* Every dialog listens on the document, so with one open over another a single
     Escape would reach both and shut the pair. Only the topmost answers it, which
     is also what the back button does a few lines up. With one dialog on screen --
     every case until a sheet began opening over the course list -- this is the
     test it has always made. */
  const onKey = e => {
    if (e.key === 'Escape' && dialogs[dialogs.length - 1] === close) close();
  };

  // The body is built first so that `beside` may be given as a function: the control
  // it hands back is usually made inside render, where the dialog's own state lives.
  const body = render(close);
  const corner = typeof beside === 'function' ? beside() : beside;

  // A control the dialog wants in its top corner, set in beside the close button
  // rather than taking a line of its own in the body. It goes in ahead of both, so
  // that where a narrow screen drops it back into the flow it lands above the body.
  if (corner) {
    corner.classList.add('modal__beside');
    box.append(corner);
  }
  box.append(el('button', { class: 'modal__x', type: 'button', 'aria-label': 'Close', onclick: close }, '\u2715'));
  box.append(body);
  backdrop.append(box);
  backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey);
  modalRoot().append(backdrop);
  if (openCount++ === 0) document.body.style.overflow = 'hidden';
  dialogs.push(close);
  /* A phone answers focus on a text field by throwing its keyboard up over half the
     screen, before the student has had sight of what the dialog holds -- so on a
     narrow screen a text field is passed over and the focus falls to the first
     control instead, which opens nothing. A laptop has no keyboard to get in the
     way and the focus saves a click, so there it is left exactly as it was. */
  const field = window.matchMedia('(max-width:640px)').matches
    ? null
    : box.querySelector('input[type=search],input[type=text]');
  const focusMe = field ?? box.querySelector('button:not(.modal__x),select');
  focusMe?.focus({ preventScroll: true });
  return close;
}

let toastTimer;
export function toast(msg, ms = 2400) {
  document.querySelector('.toast')?.remove();
  const t = el('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), ms);
}

export function showScreen(name, { history: keep = true } = {}) {
  const moved = name !== current;
  current = name;
  $$('.screen').forEach(s => s.classList.toggle('is-active', s.id === `screen-${name}`));
  window.scrollTo({ top: 0 });
  // A shared timetable is the only thing on its page, so it leaves no step to go back
  // to: it asks for no entry of its own, and back takes the reader where they came from.
  if (moved && keep && !steppingBack) remember();
}
