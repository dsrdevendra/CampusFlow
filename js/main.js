/* Wires the screens together. */

import { $, el, leaveTo, openModal, showScreen, startHistory, keepHistoryState, toast } from './dom.js';
import { loadAll, db, cdcsFor, semesterOf, missingCodes } from './data.js';
import { parseId, yearOfStudy, ordinal } from './id.js';
import { state, startSession, resetAll, lastId, persist } from './state.js';
import { renderCourses } from './ui/courses.js';
import { openPicker } from './ui/picker.js';
import { openExams } from './ui/exams.js';
import { viewLink, copyText, unpackSelection, unpackView, linkInAddress,
         viewInAddress, clearAddress } from './share.js';
import { wireMenu } from './ui/menu.js';
import { runGenerate, drawGrid, clashCellsOf, wireShowSwitches } from './ui/timetable.js';
import { downloadTimetableImage } from './ui/snapshot.js';
import { openBot } from './ui/bot.js';
import { maybeOpenGuide } from './ui/guide.js';

/** Which timetable file this is, said on every screen a student may screenshot. */
function showSemester() {
  const name = db.meta?.semester;
  if (!name) return;
  for (const id of ['#sem-landing', '#sem-timetable']) {
    const box = $(id);
    if (box) box.textContent = name;
  }
}


function enterCourses() {
  renderCourses();
  showScreen('courses');
  // After the screen, not before: the guide talks about the cards behind it, and a
  // dialog over an empty page gives a student nothing to match the words against.
  maybeOpenGuide();
}

function signIn(raw) {
  const err = $('#id-error');
  const parsed = parseId(raw);
  if (!parsed.ok) { err.textContent = parsed.error; err.hidden = false; return false; }

  const year = yearOfStudy(parsed.admissionYear, db.meta.cdcYearBase ?? db.meta.semester);
  if (!year) {
    err.textContent = `That ID is from ${parsed.admissionYear}, which is outside the years this timetable covers.`;
    err.hidden = false;
    return false;
  }

  const semester = semesterOf(year);
  const cdcs = cdcsFor(parsed.branches, semester);
  err.hidden = true;

  startSession({ ...parsed, year, semester, cdcs });
  enterCourses();

  if (cdcs.length) {
    const gaps = missingCodes(cdcs);
    if (gaps.length) toast(`Not in the timetable file: ${gaps.join(', ')}`, 4200);
  }
  return true;
}


/* Opening someone's link.

   Storage is kept per ID, so a friend's link lands beside the student's own work and
   cannot touch it. The one case that can cost them something is a link carrying their
   own ID -- their older selection, or one they sent themselves from another device --
   so there, and only there, they are asked first. */
function openShared(code) {
  const picks = unpackSelection(code);
  clearAddress();
  if (!picks) return false;

  if (!signIn(picks.id)) {
    toast('That link carries an ID this timetable does not cover.', 4200);
    return false;
  }

  const apply = () => {
    state.extra = picks.extra.filter(c => !state.cdcs.includes(c));
    state.allowed = picks.allowed;
    state.prefs = picks.prefs;
    persist();
    renderCourses();
    toast('Opened the shared selection.', 3200);
  };

  // Something of their own is already here under this very ID: ask before replacing it.
  // signIn has just loaded whatever was stored under this ID; that is what is at risk.
  const mine = state.extra;
  const same = mine.length === picks.extra.length && mine.every(c => picks.extra.includes(c));
  if (mine.length && !same) {
    openModal(close => el('div', {}, [
      el('h3', { class: 'clash__title' }, 'Open this shared selection?'),
      el('p', { class: 'req__intro' }, `This link is for ${picks.id}, the ID already in `
        + `use here, and it holds a different set of courses. Opening it replaces the `
        + `${mine.length} course${mine.length === 1 ? '' : 's'} you added and the sections `
        + `you picked.`),
      el('div', { class: 'modal__foot modal__foot--split' }, [
        el('button', { class: 'btn', type: 'button', onclick: close }, 'Keep mine'),
        el('button', {
          class: 'btn btn--primary', type: 'button',
          onclick: () => { close(); apply(); }
        }, 'Open the link')
      ])
    ]), { narrow: true });
    return true;
  }

  apply();
  return true;
}

function wire() {
  wireShowSwitches();
  $('#id-form').addEventListener('submit', e => {
    e.preventDefault();
    signIn($('#id-input').value);
  });

  /* The message is about what was typed a moment ago, so it goes the moment that
     changes. Left up while the student corrects the ID, it sits under a perfectly
     good one and reads as a fresh rejection of it. Judging what is in the box is
     still the submit's job: flagging a half-typed ID on every keystroke would scold
     the student for not having finished yet. */
  $('#id-input').addEventListener('input', () => { $('#id-error').hidden = true; });

  /* A worked example, but only where the box is wide enough to finish the sentence.
     On a phone the field is about 200px across and the example runs past its end, so
     the short form stays there. The attribute in the markup is the short one, which is
     also what shows if this never runs. */
  const idBox = $('#id-input');
  const roomy = matchMedia('(min-width: 641px)');
  const fitPlaceholder = () => {
    idBox.placeholder = roomy.matches
      ? 'Enter your BITS ID, e.g. 2024A7PSXXXXU'
      : 'e.g. 2024A7PSXXXXU';
  };
  fitPlaceholder();
  roomy.addEventListener('change', fitPlaceholder);

  wireMenu();

  $('#reset-data').addEventListener('click', () => {
    resetAll();
    $('#id-input').value = '';
    toast('Saved data cleared.');
  });

  document.querySelectorAll('[data-nav]').forEach(b =>
    b.addEventListener('click', () => {
      const to = b.dataset.nav;
      if (to === 'courses') renderCourses();
      leaveTo(to);
    }));

  $('#btn-add').addEventListener('click', () => openPicker(renderCourses));
  // Same action, within thumb reach: the dock's copy, shown only on a phone.
  $('#btn-add-dock').addEventListener('click', () => openPicker(renderCourses));
  $('#btn-addcourse').addEventListener('click', () => openPicker(() => runGenerate({ bestEffort: true })));
  $('#btn-generate').addEventListener('click', () => runGenerate());
  // Asks what mix of electives the student wants. It only collects the three
  // numbers for now; acting on them is the next piece of work.
  $('#btn-bot').addEventListener('click', openBot);
  $('#btn-exams').addEventListener('click', () => openExams('midsem'));
  // The phone's copy, up in the corner where the counts used to be.
  $('#btn-exams-top').addEventListener('click', () => openExams('midsem'));
  $('#btn-exams-2').addEventListener('click', () => openExams('midsem'));

  $('#btn-save').addEventListener('click', () => {
    if (!state.result) return toast('Generate a timetable first.');
    downloadTimetableImage(state.result);
  });

  $('#btn-share').addEventListener('click', async () => {
    // What a friend wants is the timetable itself, so the link carries the grid as it
    // stands rather than the selection behind it. unpackSelection still reads the
    // older links already in circulation, which open the app for editing.
    // A run that ended in a clash leaves an empty assignment behind, and packing that
    // would hand over a link with no timetable in it at all.
    if (!Object.keys(state.result?.assignment ?? {}).length) {
      return toast('Generate your timetable first.');
    }
    const url = viewLink(state.result);
    // Where the browser offers the system share sheet -- a phone, which is where this
    // is wanted -- hand it over, so the student can send it straight to a friend.
    if (navigator.share) {
      try {
        await navigator.share({ title: 'My timetable', url });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return;   // they changed their mind; say nothing
      }
    }
    if (await copyText(url)) {
      toast('Link copied. It opens your timetable, nothing else.');
    } else {
      keepHistoryState(url);
      toast('Could not copy \u2014 the link is in the address bar.', 4200);
    }
  });


  document.addEventListener('courses:changed', renderCourses);
}

/* Opening a shared timetable.

   A reader gets the grid and nothing more: no sign-in, no buttons, and not one write
   to storage, so whatever the owner of this browser has saved is left exactly as it
   was. The course names and the instructors are shown, since a timetable sent to
   somebody else is no use as a wall of codes. */
function openView(code) {
  const held = unpackView(code);
  if (!held) return false;
  if (held.stale) {
    toast('That link was made from an older timetable file, so it cannot be opened.', 5200);
    return false;
  }
  const codes = Object.keys(held.assignment);
  if (!codes.length) return false;

  // In memory only. persist() is never called on this path.
  state.cdcs = [];
  state.extra = codes;
  state.show = { who: true, names: true };
  state.result = { ok: true, assignment: held.assignment,
                   cellOwners: new Map(), clashCells: clashCellsOf(held.assignment),
                   conflicts: [], dropSuggestions: [], selfClash: [] };

  document.body.classList.add('view-only');
  drawGrid(state.result);
  showScreen('timetable', { history: false });
  return true;
}


(async function boot() {
  try {
    await loadAll();
  } catch (e) {
    console.error(e);
    $('#id-error').textContent = 'Could not load the course data. Run the site from a web server, not a file:// path.';
    $('#id-error').hidden = false;
    return;
  }

  wire();
  showSemester();

  // Tapping a shared link while the app is already open changes the hash and nothing
  // else, so the browser loads no page and the timetable would never appear. Starting
  // over gives such a link the same clean open it gets from a cold tab. Everywhere the
  // app rewrites the address itself it uses replaceState, which raises no hashchange,
  // so this answers a real tap and never the app's own tidying.
  addEventListener('hashchange', () => {
    if (viewInAddress() || linkInAddress()) location.reload();
  });

  // Before startHistory: a shared timetable has no screens to move between, and a
  // popstate handler could only step it somewhere there is nothing to show.
  const seeing = viewInAddress();
  if (seeing && openView(seeing)) return;

  startHistory();

  const shared = linkInAddress();
  if (shared && openShared(shared)) return;

  const previous = lastId();
  if (previous) $('#id-input').value = previous;
  $('#id-input').focus({ preventScroll: true });
})();
