/* The exam calendar as a picture.

   One image carries both sittings, midsem above compre, because a student saving
   their exam week wants the whole run of papers in the thing they keep, not the half
   that happened to be on screen when they pressed the button. It is drawn on a canvas
   rather than screenshotted out of the page: no library, nothing that depends on the
   window's width, and a phone gets the same picture a laptop does.

   It is drawn as the dialog's list -- a row per day, the papers of that day beside it
   -- and not as the day-by-day grid it used to be. The grid put the days across the
   page, so the picture came out wide and short, and a student who opened it on the
   phone they saved it from had to pan sideways to read their own exam week. Down the
   page the whole run is read at a glance, and it says the same thing the student just
   saw on screen. */

import { state } from '../state.js';
import { db, prettyDate } from '../data.js';
import { toast } from '../dom.js';
import { examModel } from './exams.js';
import { BG, CELL, HEAD, MUTED, ACCENT, clip, roundRect } from './snapshot.js';

const W_IMG = 760;            // the whole picture, portrait rather than wide
const PAD = 34;               // margin round it
const TITLE_H = 58;           // "Exam calendar" and the semester
const SECT_H = 36;            // "Midsem · 30 Mar-7 Apr · 6 papers"
const DAY_W = 118;            // the date column down the left of each row
const PAPER_H = 46;           // one paper: its name over when it sits
const ROW_GAP = 10;           // between two days
const STATUS_H = 56;          // the bar under a sitting
const SECT_GAP = 30;          // between the two sittings

const OK = '#8fe3b0';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const font = (weight, size) => `${weight} ${size}px ${FONT}`;

/** Weekday over date, the two lines the grid's own headings use. */
const partsOf = iso => {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(+d)) return { wk: '', dt: iso };
  return {
    wk: d.toLocaleDateString('en-GB', { weekday: 'short' }),
    dt: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  };
};

const partOfDay = slot => {
  const when = `${slot.time ?? ''}`.toLowerCase();
  if (when.includes('morning')) return 'Morning';
  if (when.includes('afternoon')) return 'Afternoon';
  return slot.label ?? slot.key;
};

/* Clash lines in the same words the dialog uses, so the picture and the screen say
   the same thing about the same week. */
function clashLines(model) {
  const out = model.backToBack.map(([a, b, date]) =>
    `${a} and ${b} are back-to-back on ${prettyDate(date)}.`);
  for (const [a, b, date] of model.sameDay) {
    if (model.backToBack.some(([x, y]) => x === a && y === b)) continue;
    out.push(`${a} and ${b} are both on ${prettyDate(date)}.`);
  }
  return out;
}

/* The days that carry a paper, each with its papers, which is what the list shows:
   an empty day says nothing a student reads a calendar for. */
function daysOf(model) {
  const seen = [];
  for (const iso of model.dates) {
    const here = model.mine.filter(e => e.ex.date === iso);
    if (here.length) seen.push({ iso, here });
  }
  return seen;
}

const rowHeight = day => Math.max(74, day.here.length * PAPER_H + 26);

/** How tall one sitting is: its band, a row per day with papers, and the bar under it. */
function sectionHeight(model) {
  const days = daysOf(model);
  const rows = days.reduce((n, d) => n + rowHeight(d), 0)
    + Math.max(0, days.length - 1) * ROW_GAP;
  return SECT_H + (days.length ? rows : 46) + STATUS_H;
}

/* One sitting: the band naming it, a panel per day, and the line underneath saying
   whether anything collides. */
function paintSection(ctx, model, x, y, w) {
  const label = `${model.win.label ?? model.which}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.font = font(800, 17);
  ctx.fillStyle = ACCENT;
  ctx.fillText(label, x, y + 18);
  const tail = [model.span, model.mine.length
    ? `${model.mine.length} paper${model.mine.length === 1 ? '' : 's'}`
    : 'no papers'].filter(Boolean).join(' \u00b7 ');
  ctx.font = font(600, 13.5);
  ctx.fillStyle = MUTED;
  ctx.fillText(tail, x + ctx.measureText(label).width + 52, y + 18);

  const days = daysOf(model);
  let ry = y + SECT_H;

  for (const day of days) {
    const h = rowHeight(day);
    ctx.fillStyle = CELL;
    roundRect(ctx, x, ry, w, h, 14);
    ctx.fill();

    // the day, down the left: weekday over the date
    const { wk, dt } = partsOf(day.iso);
    ctx.font = font(700, 12);
    ctx.fillStyle = MUTED;
    ctx.fillText(wk, x + 18, ry + h / 2 - 7);
    ctx.font = font(800, 18);
    ctx.fillStyle = ACCENT;
    ctx.fillText(dt, x + 18, ry + h / 2 + 15);

    // its papers, stacked beside it
    const px = x + DAY_W;
    const pw = w - DAY_W - 22;
    let py = ry + (h - day.here.length * PAPER_H) / 2 + 17;
    for (const e of day.here) {
      const clash = model.clashing.has(e.code);
      ctx.font = font(700, 15.5);
      ctx.fillStyle = clash ? ACCENT : HEAD;
      ctx.fillText(clip(ctx, e.title || e.code, pw), px, py);

      const slot = model.slots.find(sl => (sl.key ?? sl.label) === e.ex.slot);
      const when = slot
        ? `${partOfDay(slot)}${slot.hours ? ` \u00b7 ${slot.hours}` : ''}`
        : `${e.ex.slot ?? ''}`;
      ctx.font = font(600, 13);
      ctx.fillStyle = MUTED;
      ctx.fillText(clip(ctx, when, pw), px, py + 19);
      py += PAPER_H;
    }
    ry += h + ROW_GAP;
  }

  if (!days.length) {
    ctx.font = font(600, 13.5);
    ctx.fillStyle = MUTED;
    ctx.fillText('No paper of yours is dated in this window yet.', x, ry + 20);
    ry += 46;
  } else {
    ry -= ROW_GAP;
  }

  /* The bar underneath, in the dialog's own two colourways: gold when papers collide,
     green when none do. It says so either way, because a student who finds no warning
     cannot otherwise tell whether it checked and found nothing or never checked. */
  const lines = clashLines(model);
  const barY = ry + 14;
  const barH = 38;
  const warn = lines.length > 0;
  ctx.fillStyle = !model.mine.length ? 'rgba(255,255,255,.05)'
    : warn ? 'rgba(242,223,133,.1)' : 'rgba(127,209,166,.09)';
  roundRect(ctx, x, barY, w, barH, 11);
  ctx.fill();
  ctx.font = font(700, 13.5);
  if (!model.mine.length) {
    ctx.fillStyle = MUTED;
    ctx.fillText('No paper of yours is dated in this window yet.', x + 18, barY + 24);
  } else if (warn) {
    ctx.fillStyle = ACCENT;
    ctx.fillText(clip(ctx, lines.join('  \u00b7  '), w - 36), x + 18, barY + 24);
  } else {
    ctx.fillStyle = OK;
    ctx.fillText('No two exams on the same day', x + 18, barY + 24);
  }
}

/** Both sittings on one canvas. `scale` is for a sharp picture on a dense screen. */
export function paintExams(scale = 2) {
  const models = ['midsem', 'compre'].map(examModel);

  const W = W_IMG;
  const H = PAD * 2 + TITLE_H
    + models.reduce((sum, m) => sum + sectionHeight(m), 0)
    + SECT_GAP;

  const cv = document.createElement('canvas');
  cv.width = W * scale;
  cv.height = H * scale;
  const ctx = cv.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  ctx.font = font(800, 24);
  ctx.fillStyle = HEAD;
  ctx.fillText('Exam calendar', PAD, PAD + 24);
  ctx.font = font(700, 14);
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'right';
  ctx.fillText(db.meta.semester ?? '', W - PAD, PAD + 23);
  ctx.textAlign = 'left';

  let y = PAD + TITLE_H;
  for (const m of models) {
    paintSection(ctx, m, PAD, y, W - PAD * 2);
    y += sectionHeight(m) + SECT_GAP;
  }

  return cv;
}

export function downloadExamImage() {
  const cv = paintExams();
  cv.toBlob(blob => {
    if (!blob) return toast('Could not make the image.');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `exam-calendar-${state.id ?? 'me'}.png`;
    document.body.append(a); a.click(); a.remove();
    // Freed on a later turn of the loop: revoking it at once can beat the download
    // off the mark in some browsers and save an empty file.
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('Exam calendar saved to your downloads.');
  }, 'image/png');
}
