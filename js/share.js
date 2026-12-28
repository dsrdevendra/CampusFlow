/* A whole selection folded into one link.

   Two things a student actually needs. One, their picks live in this browser and
   nowhere else: clear the history, or pick the phone up instead of the laptop, and it
   is all gone. Two, they want to show a friend. A link does both, and it costs no
   server -- everything travels in the address itself.

   The compulsory courses are left out on purpose: they follow from the ID, so the link
   carries only what the student chose. That keeps it short enough to paste into a chat
   and means a link made this semester still opens correctly when the CDC list changes. */

import { db, course as getCourse, sectionById, normaliseCode } from './data.js';
import { state, DEFAULT_PREFS } from './state.js';

const VERSION = '1';
const FIELD = '~';   // between the parts
const ITEM = ';';    // between courses
const PICK = '+';    // between the sections of one course

/* Prefs, in a fixed order, so they cost one character each instead of their names. */
const PREF_KEYS = ['warnCompre', 'avoidFirstHour', 'avoidLunch', 'compact'];

/** base64url: survives a chat app, a QR code and a copy-paste out of an email. */
function toUrl64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromUrl64(code) {
  const padded = code.replace(/-/g, '+').replace(/_/g, '/')
    + '='.repeat((4 - code.length % 4) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** The student's own choices, as one short string. */
export function packSelection(from = state) {
  const extras = from.extra.join(ITEM);
  const pins = Object.entries(from.allowed ?? {})
    .map(([code, kinds]) => {
      const ids = Object.values(kinds ?? {}).map(list => list?.[0]).filter(Boolean);
      return ids.length ? `${code}=${ids.join(PICK)}` : null;
    })
    .filter(Boolean)
    .join(ITEM);
  const flags = PREF_KEYS.map(k => (from.prefs?.[k] ? '1' : '0')).join('')
    + (from.prefs?.freeDay || '-');
  return toUrl64([VERSION, from.id, extras, pins, flags].join(FIELD));
}

/** The link a student can send. Kept in the hash, which never reaches a server. */
export function shareLink(from = state) {
  return `${siteRoot()}#t=${packSelection(from)}`;
}

/** The address without the page name: the server serves index.html at / anyway, and
 *  those ten characters are ten a student has to paste into a message. */
function siteRoot() {
  return location.href.split('#')[0].split('?')[0].replace(/\/index\.html$/, '/');
}

/** Reads a packed selection. Returns null when there is nothing usable in it, so a
 *  mangled or truncated link opens the app as normal instead of breaking it. */
export function unpackSelection(code) {
  let text;
  try { text = fromUrl64(code); } catch { return null; }
  const [version, id, extras, pins, flags] = text.split(FIELD);
  if (version !== VERSION || !id) return null;

  const allowed = {};
  for (const entry of (pins || '').split(ITEM).filter(Boolean)) {
    const [rawCode, ids] = entry.split('=');
    const c = getCourse(normaliseCode(rawCode));
    if (!c || !ids) continue;
    for (const sectionId of ids.split(PICK)) {
      // The section says which kind it is, so the link need not carry that too. A
      // section that no longer exists is dropped rather than guessed at.
      const found = sectionById(c, sectionId);
      if (found) (allowed[c.code] ??= {})[found.kind] = [found.id];
    }
  }

  const prefs = { ...DEFAULT_PREFS };
  if (flags) {
    PREF_KEYS.forEach((k, i) => { prefs[k] = flags[i] === '1'; });
    const day = flags.slice(PREF_KEYS.length);
    prefs.freeDay = day && day !== '-' ? day : '';
  }

  return {
    id: id.toUpperCase(),
    extra: (extras || '').split(ITEM).filter(Boolean)
      .map(normaliseCode).filter(c => getCourse(c)),
    allowed,
    prefs
  };
}

/** The packed selection in the address, if this page was opened from a shared link. */
export function linkInAddress() {
  const hash = location.hash.startsWith('#t=') ? location.hash.slice(3) : '';
  const query = new URLSearchParams(location.search).get('t') ?? '';
  return hash || query || null;
}

/** Take the link out of the address once it has been used, so a reload does not undo
 *  whatever the student changed afterwards, and so the address stays tidy to re-share. */
export function clearAddress() {
  // replaceState, not a reload, and the screen on the entry is left as it is: the
  // back button reads that state, so wiping it would strand the first step back.
  history.replaceState(history.state, '', location.href.split('#')[0].split('?')[0]);
}

/** Copy, falling back to a selection when the clipboard is barred (an http:// page on a
 *  phone has no clipboard API, and that is exactly where this gets used). */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.cssText = 'position:fixed; top:0; left:0; opacity:0';
    document.body.append(box);
    box.select();
    box.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    box.remove();
    return ok;
  }
}


/* ---------------------------------------------------------------------------------
   A link that shows one finished timetable, and nothing else.

   The link above carries a whole selection, because the app has to rebuild the
   student's work from it. A link meant for a friend needs far less: the sections,
   already settled, with nothing to edit. So this one holds only what the grid draws.
   It opens a page with no controls, which also means nothing a reader clicks can
   reach the student's own saved work.

   Courses and sections travel as their positions in the timetable file rather than by
   name, which is where most of the saving comes from -- a course costs eleven bits
   instead of about seventy. Positions mean nothing against a different file, so a
   two-byte stamp of the one they were read from rides along: a link made before the
   next semester's import is refused outright, rather than opened against shifted
   positions and quietly showing somebody else's classes. */

const VIEW_BITS = 2;    // positions, packed into bits
const VIEW_TEXT = 3;    // names written out, for a file too big for the bit fields

const COURSE_BITS = 9;  // 512 courses; the file holds 197
const COUNT_BITS = 2;   // at most three kinds on one course
const SECTION_BITS = 6; // 64 sections on one course; the busiest has 28

/** Writes whole numbers into a run of bits. */
function bitWriter() {
  const out = [];
  let cur = 0, used = 0;
  return {
    push(value, width) {
      if (!Number.isInteger(value) || value < 0 || value >= 2 ** width) {
        throw new RangeError('does not fit the link');
      }
      for (let i = width - 1; i >= 0; i--) {
        cur = (cur << 1) | ((value >> i) & 1);
        if (++used === 8) { out.push(cur); cur = 0; used = 0; }
      }
    },
    bytes: () => (used ? [...out, cur << (8 - used)] : out)
  };
}

function bitReader(bytes) {
  let at = 0;
  return {
    take(width) {
      let v = 0;
      for (let i = 0; i < width; i++) {
        v = (v << 1) | (((bytes[at >> 3] ?? 0) >> (7 - (at & 7))) & 1);
        at++;
      }
      return v;
    }
  };
}

function bytesToUrl64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function url64ToBytes(code) {
  const padded = code.replace(/-/g, '+').replace(/_/g, '/')
    + '='.repeat((4 - code.length % 4) % 4);
  return [...atob(padded)].map(c => c.charCodeAt(0));
}

/** A cheap 16-bit fingerprint of the timetable file a link was built against. */
export function dataStamp() {
  let h = 0x811c;
  const eat = text => {
    for (let i = 0; i < text.length; i++) h = ((h ^ text.charCodeAt(i)) * 0x0193) & 0xffff;
  };
  for (const c of db.courses) {
    eat(c.code);
    for (const sec of c.sections) eat(sec.id);
  }
  return h;
}

/** One generated timetable, as the shortest string that can rebuild its grid. */
export function packView(assignment) {
  const entries = [];
  for (const [code, picks] of Object.entries(assignment ?? {})) {
    const at = db.courses.findIndex(c => c.code === code);
    if (at < 0) continue;
    const spots = Object.values(picks ?? {}).filter(Boolean)
      .map(id => db.courses[at].sections.findIndex(sec => sec.id === id))
      .filter(i => i >= 0)
      .slice(0, 2 ** COUNT_BITS - 1);
    if (spots.length) entries.push({ at, spots, code, picks });
  }
  const stamp = dataStamp();

  try {
    const w = bitWriter();
    w.push(VIEW_BITS, 8);
    w.push(stamp, 16);
    w.push(entries.length, 5);           // the cap is eight courses; 31 is room enough
    for (const e of entries) {
      w.push(e.at, COURSE_BITS);
      w.push(e.spots.length, COUNT_BITS);
      for (const i of e.spots) w.push(i, SECTION_BITS);
    }
    return bytesToUrl64(w.bytes());
  } catch {
    // A file outgrew the fields. Rare enough to be worth no cleverness: write the
    // names out instead, which costs length but cannot go wrong.
    const text = entries
      .map(e => `${e.code}=${Object.values(e.picks).filter(Boolean).join(PICK)}`)
      .join(ITEM);
    const head = [VIEW_TEXT, (stamp >> 8) & 0xff, stamp & 0xff];
    return bytesToUrl64([...head, ...new TextEncoder().encode(text)]);
  }
}

/** The link that shows a finished timetable. */
export function viewLink(result) {
  return `${siteRoot()}#v=${packView(result?.assignment)}`;
}

/** @returns {{assignment:object}|{stale:true}|null} */
export function unpackView(code) {
  let bytes;
  try { bytes = url64ToBytes(code); } catch { return null; }
  if (bytes.length < 4) return null;

  const version = bytes[0];
  if (version !== VIEW_BITS && version !== VIEW_TEXT) return null;
  // Built against another timetable file: the positions inside would land on the
  // wrong courses, so the link is turned away instead of half-read.
  if (((bytes[1] << 8) | bytes[2]) !== dataStamp()) return { stale: true };

  const assignment = {};
  if (version === VIEW_TEXT) {
    const text = new TextDecoder().decode(Uint8Array.from(bytes.slice(3)));
    for (const entry of text.split(ITEM).filter(Boolean)) {
      const [rawCode, ids] = entry.split('=');
      const c = getCourse(normaliseCode(rawCode));
      if (!c || !ids) continue;
      for (const id of ids.split(PICK)) {
        const found = sectionById(c, id);
        if (found) (assignment[c.code] ??= {})[found.kind] = found.id;
      }
    }
    return { assignment };
  }

  const r = bitReader(bytes.slice(3));
  const count = r.take(5);
  for (let n = 0; n < count; n++) {
    const c = db.courses[r.take(COURSE_BITS)];
    const picks = {};
    const kinds = r.take(COUNT_BITS);
    for (let i = 0; i < kinds; i++) {
      const sec = c?.sections?.[r.take(SECTION_BITS)];
      if (sec) picks[sec.kind] = sec.id;
    }
    if (c && Object.keys(picks).length) assignment[c.code] = picks;
  }
  return { assignment };
}

/** The packed timetable in the address, if this page was opened from a view link. */
export function viewInAddress() {
  const hash = location.hash.startsWith('#v=') ? location.hash.slice(3) : '';
  return hash || new URLSearchParams(location.search).get('v') || null;
}
