/* The timetable as a picture.

   A student who has built their grid wants to keep it and to send it on, and what
   travels in a chat is an image, not a page. The grid is redrawn here on a canvas
   rather than screenshotted out of the DOM: no library is pulled in for it, nothing
   depends on what the browser window happens to be showing, and a phone held in
   portrait gets the same wide picture a laptop does. The course name and the teacher
   are always written in, whatever the two switches under the grid are set to, because
   a picture leaves no switches to turn on later. */

import { db, course as getCourse, unitsOf, hourWindow } from '../data.js';
import { state } from '../state.js';
import { toast } from '../dom.js';
import { runsOf, colourFor } from './timetable.js';

export const BG = '#2e3142';
export const CELL = 'rgba(255,255,255,.045)';
export const LINE = 'rgba(255,255,255,.09)';
export const HEAD = '#d6dae8';
export const MUTED = '#9aa1b8';
export const ACCENT = '#f2df85';
export const INK = '#20242f';          // text on a block: the palette is lit for dark type

const PAD = 34, TIME_W = 92, HEAD_H = 46, ROW_H = 88, DAY_W = 232, GAP = 3;

/** One line of text, cut with an ellipsis rather than spilling out of its block. */
export function clip(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '\u2026').width > max) s = s.slice(0, -1);
  return s + '\u2026';
}

/** Breaks on spaces, up to `rows` lines, the last one clipped. */
export function wrap(ctx, text, max, rows) {
  const words = `${text}`.split(/\s+/).filter(Boolean);
  const out = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= max || !line) { line = next; continue; }
    out.push(line); line = w;
    if (out.length === rows - 1) break;
  }
  if (line && out.length < rows) out.push(line);
  if (!out.length) return [];
  out[out.length - 1] = clip(ctx, out[out.length - 1], max);
  return out;
}

export function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/* Grouped the way the grid groups them, so two courses sharing an hour sit side by
   side in the picture exactly as they do on screen. */
function clusters(runs) {
  const out = [], byDay = new Map();
  for (const r of runs) (byDay.get(r.day) ?? byDay.set(r.day, []).get(r.day)).push(r);
  for (const [day, list] of byDay) {
    list.sort((a, b) => a.start - b.start || a.end - b.end);
    let group = null;
    for (const r of list) {
      if (group && r.start < group.end) {
        group.runs.push(r);
        group.end = Math.max(group.end, r.end);
      } else out.push(group = { day, start: r.start, end: r.end, runs: [r] });
    }
  }
  return out;
}

export function paintTimetable(result, scale = 2) {
  const days = db.meta.days, hours = db.meta.hours;
  // The picture is saved on whichever clock the student is reading.
  const ramadan = !!state.show.ramadan;
  const usual = db.meta.ramadan?.sameAsUsual ?? [];
  const title = 84;
  const W = PAD * 2 + TIME_W + days.length * DAY_W;
  const gridTop = PAD + title;
  const gridH = HEAD_H + hours.length * ROW_H;
  const H = gridTop + gridH + PAD + 26;

  const cv = document.createElement('canvas');
  cv.width = W * scale; cv.height = H * scale;
  const ctx = cv.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);

  // header
  const drawn = Object.keys(result.assignment ?? {});
  const units = drawn.reduce((n, c) => n + unitsOf(getCourse(c)), 0);
  let hx = PAD;
  const pair = (num, word) => {
    ctx.font = '700 29px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = '#eef1f8';
    ctx.fillText(String(num), hx, PAD + 4);
    hx += ctx.measureText(String(num)).width + 7;
    ctx.font = '600 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = MUTED;
    ctx.fillText(word, hx, PAD + 4);
    hx += ctx.measureText(word).width + 18;
  };
  pair(drawn.length, 'Courses');
  pair(units, 'Units');
  ctx.font = '500 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillStyle = MUTED;
  ctx.fillText(db.meta.semester ?? '', PAD, PAD + 44);

  // day headings
  ctx.textAlign = 'center';
  ctx.font = '700 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillStyle = HEAD;
  days.forEach((d, i) => {
    const mid = PAD + TIME_W + i * DAY_W + DAY_W / 2;
    const marked = ramadan && usual.includes(d.key);
    ctx.font = '700 17px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = HEAD;
    ctx.fillText(d.label, mid, gridTop + (marked ? 6 : 14));
    if (marked) {
      ctx.font = '600 11.5px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = MUTED;
      ctx.fillText('usual times', mid, gridTop + 26);
    }
  });

  // empty cells and the hour column
  ctx.textAlign = 'right';
  hours.forEach((h, r) => {
    const y = gridTop + HEAD_H + r * ROW_H;
    const when = hourWindow(h.hour, '', ramadan) ?? h;
    ctx.font = '600 13px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = MUTED;
    ctx.fillText(when.start, PAD + TIME_W - 16, y + ROW_H / 2 - 17);
    ctx.fillStyle = 'rgba(154,161,184,.72)';
    ctx.fillText(when.end, PAD + TIME_W - 16, y + ROW_H / 2 + 2);
    days.forEach((d, i) => {
      ctx.fillStyle = CELL;
      roundRect(ctx, PAD + TIME_W + i * DAY_W + GAP, y + GAP, DAY_W - GAP * 2, ROW_H - GAP * 2, 9);
      ctx.fill();
    });
  });

  // the line under the day headings
  ctx.strokeStyle = LINE; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAD, gridTop + HEAD_H - 5);
  ctx.lineTo(W - PAD, gridTop + HEAD_H - 5);
  ctx.stroke();

  // the classes
  ctx.textAlign = 'left';
  const firstHour = hours[0].hour;
  // Counted in hours, the same unit the note under the grid uses. Counting the
  // groups instead made the picture say "1 hour clash" where the app said 2.
  let clashes = 0;
  const lastHour = hours[hours.length - 1].hour;
  for (const group of clusters(runsOf(result.assignment))) {
    const col = db.dayIndex.get(group.day);
    /* The same rule the grid on screen keeps: a day this picture has no column for,
       or a period past its last row, is left out rather than painted off the edge of
       the canvas. Counting its hours as a clash would also make the picture disagree
       with the app about how many hours clash. */
    if (col === undefined || group.start < firstHour || group.end - 1 > lastHour) continue;
    const span = Math.max(1, group.end - group.start);
    const x0 = PAD + TIME_W + col * DAY_W + GAP;
    const y0 = gridTop + HEAD_H + (group.start - firstHour) * ROW_H + GAP;
    const boxW = DAY_W - GAP * 2, boxH = span * ROW_H - GAP * 2;
    const clash = group.runs.length > 1;
    if (clash) clashes += span;

    const each = (boxW - (group.runs.length - 1) * 4) / group.runs.length;
    group.runs.forEach((r, n) => {
      const x = x0 + n * (each + 4);
      ctx.fillStyle = colourFor(r.code, r.kind);
      roundRect(ctx, x, y0, each, boxH, 9); ctx.fill();
      if (clash) {
        ctx.strokeStyle = '#d8232a'; ctx.lineWidth = 2.5;
        roundRect(ctx, x + 1.25, y0 + 1.25, each - 2.5, boxH - 2.5, 9); ctx.stroke();
      }

      const padL = 10, inner = each - padL * 2;
      const bottom = y0 + boxH - 8;
      let y = y0 + 9;

      /* The same four lines the screen draws, in the same order: the section opposite
         the code, then the name, the teacher and the room. A picture that is read
         beside the real grid should not arrange itself differently. */
      const sect = r.sectionId;
      ctx.font = '700 12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      const sectW = ctx.measureText(sect).width;
      ctx.fillStyle = INK;
      ctx.font = '800 16px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(clip(ctx, (clash ? '\u26a0 ' : '') + r.code, inner - sectW - 6), x + padL, y);
      ctx.font = '700 12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = 'rgba(32,36,47,.82)';
      ctx.fillText(sect, x + each - padL - sectW, y + 1);
      y += 20;

      /* The teacher and the room are set aside first and the course name takes what is
         left over: two lines in a tall block, one in a short one. Letting the name wrap
         freely pushed both of them off the bottom of a single-hour class. */
      const who = r.who.filter(Boolean).join(', ') || 'Instructor not listed';
      const room = r.room || '';
      const spare = (bottom - y) - (15 + (room ? 15 : 0));
      const rows = spare >= 30 ? 2 : spare >= 15 ? 1 : 0;

      ctx.fillStyle = INK;
      ctx.font = '600 12.5px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      if (rows) for (const line of wrap(ctx, r.title ?? '', inner, rows)) {
        ctx.fillText(line, x + padL, y); y += 15;
      }
      ctx.font = '600 12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = 'rgba(32,36,47,.82)';
      if (bottom - y >= 15) { ctx.fillText(clip(ctx, who, inner), x + padL, y); y += 15; }
      if (room && bottom - y >= 15) ctx.fillText(clip(ctx, room, inner), x + padL, y);
    });
  }

  // footer: a clash count when there is one, and otherwise nothing at all. The band
  // it sits in is kept either way, since the Ramadan note below shares it.
  const hoursClashing = result.clashCells?.length ?? clashes;
  if (hoursClashing) {
    ctx.font = '600 13px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = '#ff9a9a';
    ctx.fillText(`\u26a0 ${hoursClashing} hour${hoursClashing === 1 ? '' : 's'} clash`,
      PAD, gridTop + gridH + 14);
  }

  if (ramadan) {
    ctx.textAlign = 'right';
    ctx.font = '700 13px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = ACCENT;
    ctx.fillText('Ramadan timings', W - PAD, gridTop + gridH + 14);
    ctx.textAlign = 'left';
  }

  return cv;
}

export function downloadTimetableImage(result) {
  if (!Object.keys(result?.assignment ?? {}).length) {
    return toast('Generate your timetable first.');
  }
  const cv = paintTimetable(result);
  cv.toBlob(blob => {
    if (!blob) return toast('Could not make the image.');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `timetable-${state.id ?? 'me'}.png`;
    document.body.append(a); a.click(); a.remove();
    // Freed on the next turn of the loop: revoking it straight away can beat the
    // download off the mark in some browsers and save an empty file.
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('Timetable saved to your downloads.');
  }, 'image/png');
}
