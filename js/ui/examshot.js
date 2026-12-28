/* The exam calendar as a picture.

   One image carries both sittings, midsem above compre, because a student saving
   their exam week wants the whole run of papers in the thing they keep, not the half
   that happened to be on screen when they pressed the button. The grids are redrawn
   on a canvas rather than screenshotted out of the page, for the same reasons the
   timetable is: no library, nothing that depends on the window's width, and a phone
   gets the same readable picture a laptop does -- which matters more here, since on a
   phone the calendar on screen is a list and the picture is still the full grid.

   Both calendars are drawn to one width, so their day columns line up down the image
   even though midsem spans fewer days than compre. */

import { state } from '../state.js';
import { db, prettyDate } from '../data.js';
import { toast } from '../dom.js';
import { examModel } from './exams.js';
import { BG, CELL, HEAD, MUTED, ACCENT, INK, clip, wrap, roundRect } from './snapshot.js';

const PAD = 34;               // margin round the whole picture
const SLOT_W = 132;           // the left column naming each half of the day
const HEAD_H = 44;            // the row of dates over each grid
const ROW_H = 78;             // a slot's row: a code pill and up to two lines of name
const GAP = 3;                // the hairline between cells
const TITLE_H = 54;           // "Exam calendar" and the semester
const SECT_H = 34;            // "Midsem · 30 Mar–2 Apr · 3 papers"
const STATUS_H = 32;          // the clash line under a grid
const SECT_GAP = 26;          // between the two calendars

const WARN = '#ff9a9a';
const OK = '#8fe3b0';

const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
const font = (weight, size) => `${weight} ${size}px ${FONT}`;

/* The largest of these at which the text still fits the width, so a cell holding two
   codes shrinks only as far as it must. Clipping a course code is worse than small
   type: "AN F3..." names a course that does not exist, while 10px is still read. */
function fitFont(ctx, text, max, weight, sizes) {
  for (const size of sizes) {
    ctx.font = font(weight, size);
    if (ctx.measureText(text).width <= max) return size;
  }
  return sizes[sizes.length - 1];
}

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
    `${a} and ${b} are back-to-back on ${prettyDate(date)}`);
  for (const [a, b, date] of model.sameDay) {
    if (model.backToBack.some(([x, y]) => x === a && y === b)) continue;
    out.push(`${a} and ${b} are both on ${prettyDate(date)}`);
  }
  return out;
}

/** How tall one calendar is, grid plus its heading and status line. */
const sectionHeight = model =>
  SECT_H + HEAD_H + model.slots.length * ROW_H + STATUS_H;

/* One calendar: the band naming it, the row of dates, a row per slot, and the line
   underneath saying whether anything collides. */
function paintSection(ctx, model, x, y, dayW, cols) {
  const label = `${model.win.label ?? model.which}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // the band: which sitting this is, over what span, and how many papers
  ctx.font = font(800, 17);
  ctx.fillStyle = ACCENT;
  ctx.fillText(label, x, y + 18);
  const tail = [model.span, model.mine.length
    ? `${model.mine.length} paper${model.mine.length === 1 ? '' : 's'}`
    : 'no papers'].filter(Boolean).join(' \u00b7 ');
  ctx.font = font(600, 13.5);
  ctx.fillStyle = MUTED;
  ctx.fillText(tail, x + ctx.measureText(label).width + 52, y + 18);

  const gridTop = y + SECT_H;
  const gridW = SLOT_W + cols * dayW;

  // the dates across the top
  ctx.textAlign = 'center';
  model.dates.forEach((iso, i) => {
    const cx = x + SLOT_W + i * dayW + dayW / 2;
    const { wk, dt } = partsOf(iso);
    ctx.font = font(700, 12);
    ctx.fillStyle = MUTED;
    ctx.fillText(wk, cx, gridTop + 17);
    ctx.font = font(800, 14);
    ctx.fillStyle = HEAD;
    ctx.fillText(dt, cx, gridTop + 34);
  });
  ctx.textAlign = 'left';

  // a row for every slot the campus runs, empty or not
  model.slots.forEach((slot, r) => {
    const top = gridTop + HEAD_H + r * ROW_H;

    ctx.font = font(800, 13.5);
    ctx.fillStyle = HEAD;
    ctx.fillText(clip(ctx, `${partOfDay(slot)} (${slot.key})`, SLOT_W - 14), x, top + ROW_H / 2 - 3);
    if (slot.hours) {
      ctx.font = font(600, 12);
      ctx.fillStyle = MUTED;
      ctx.fillText(clip(ctx, slot.hours, SLOT_W - 14), x, top + ROW_H / 2 + 14);
    }

    model.dates.forEach((iso, i) => {
      const cx = x + SLOT_W + i * dayW;
      const here = model.mine.filter(e =>
        e.ex.date === iso && e.ex.slot === (slot.key ?? slot.label));
      const clash = here.some(e => model.clashing.has(e.code));

      ctx.fillStyle = CELL;
      roundRect(ctx, cx + GAP, top + GAP, dayW - GAP * 2, ROW_H - GAP * 2, 9);
      ctx.fill();
      if (!here.length) return;

      // a paper sits on a lit tile, red when it shares its day with another
      ctx.fillStyle = clash ? 'rgba(255,154,154,.22)' : ACCENT;
      roundRect(ctx, cx + GAP, top + GAP, dayW - GAP * 2, ROW_H - GAP * 2, 9);
      ctx.fill();
      if (clash) {
        ctx.strokeStyle = WARN;
        ctx.lineWidth = 1.5;
        roundRect(ctx, cx + GAP, top + GAP, dayW - GAP * 2, ROW_H - GAP * 2, 9);
        ctx.stroke();
      }

      const inner = dayW - GAP * 2 - 20;
      const many = here.length > 1;
      const codes = here.map(e => e.code).join(', ');
      let ty = top + 26;
      // Sized to hold every code whole; one paper never needs less than its 14px.
      ctx.font = font(800, fitFont(ctx, codes, inner, 800, [14, 12.5, 11.5, 10.5, 9.5]));
      ctx.fillStyle = clash ? WARN : INK;
      ctx.fillText(clip(ctx, codes, inner), cx + GAP + 10, ty);
      ty += 17;
      ctx.font = font(600, many ? 10.5 : 11.5);
      ctx.fillStyle = clash ? 'rgba(255,154,154,.85)' : 'rgba(32,36,47,.78)';
      for (const line of wrap(ctx, here.map(e => e.title).filter(Boolean).join(', '),
                              inner, 2)) {
        ctx.fillText(line, cx + GAP + 10, ty);
        ty += many ? 12 : 14;
      }
    });
  });

  // the line underneath: what collides, or that nothing does
  const lines = clashLines(model);
  const sy = gridTop + HEAD_H + model.slots.length * ROW_H + 20;
  ctx.font = font(700, 13);
  if (!model.mine.length) {
    ctx.fillStyle = MUTED;
    ctx.fillText('No paper of yours is dated in this window yet.', x, sy);
  } else if (lines.length) {
    ctx.fillStyle = WARN;
    ctx.fillText(clip(ctx, `\u26a0 ${lines.join('  \u00b7  ')}`, gridW), x, sy);
  } else {
    ctx.fillStyle = OK;
    ctx.fillText('No two exams on the same day', x, sy);
  }
}

/** Both calendars on one canvas. `scale` is for a sharp picture on a dense screen. */
export function paintExams(scale = 2) {
  const models = ['midsem', 'compre'].map(examModel);

  /* One width for both grids, set by whichever spans more days, so a column means the
     same thing in each. Past ten days the columns narrow instead of the picture
     growing without end. */
  const cols = Math.max(1, ...models.map(m => m.dates.length));
  const dayW = cols > 10 ? Math.max(96, Math.round(1500 / cols)) : 150;

  const W = PAD * 2 + SLOT_W + cols * dayW;
  const H = PAD * 2 + TITLE_H
    + models.reduce((sum, m) => sum + sectionHeight(m), 0)
    + SECT_GAP + 22;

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
    paintSection(ctx, m, PAD, y, dayW, cols);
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
