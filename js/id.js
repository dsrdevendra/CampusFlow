/* BITS ID parsing: 2024A7PSXXXXU, dual degree 2023B3A7PSXXXXU, higher degree 2024H103XXXXU.

   The digits are written as X on purpose, here and in the error a student sees. A
   worked example with real-looking digits is somebody's ID: printed on the landing
   screen it invites a stranger to type it in and read that person's timetable. The
   shape is what the message needs to teach, and X teaches it just as well. */

/* The last letter is the campus, and this timetable is Dubai's: U is required, not
   merely allowed. Letting P, G or H through opened another campus's student into a
   grid of courses their campus does not teach. The letter is also no longer optional,
   because an ID with none cannot be shown to belong to Dubai at all. */
const FIRST_DEGREE = /^(\d{4})((?:[A-Z][A-Z0-9]){1,2})(PS|TS|HS|RM|UB|IS|CS|RP)(\d{4})U$/;
const HIGHER       = /^(\d{4})(H\d)(\d{5,7})U$/;

/* The same shapes ending in another campus's letter. Nothing is parsed from this: it
   exists so a Pilani or Goa student is told what is actually wrong with their ID
   rather than being told it is malformed, which it is not. */
const OTHER_CAMPUS = /^\d{4}(?:(?:[A-Z][A-Z0-9]){1,2}(?:PS|TS|HS|RM|UB|IS|CS|RP)\d{3,5}|H\d\d{5,7})([PGH])$/;

export function normalise(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * @returns {{ok:true, id:string, admissionYear:number, branches:string[], campus:string|null, kind:string}}
 *        | {ok:false, error:string}
 */
export function parseId(raw) {
  const id = normalise(raw);
  if (!id) return { ok: false, error: 'Type your ID number to continue.' };

  let m = id.match(FIRST_DEGREE);
  if (m) {
    const [, year, codes] = m;
    const branches = codes.match(/[A-Z][A-Z0-9]/g) ?? [];
    return { ok: true, id, admissionYear: +year, branches, campus: 'U', kind: 'first' };
  }

  m = id.match(HIGHER);
  if (m) {
    const [, year, code] = m;
    return { ok: true, id, admissionYear: +year, branches: [code], campus: 'U', kind: 'higher' };
  }

  if (OTHER_CAMPUS.test(id)) {
    return { ok: false, error: 'That is another campus\u2019s ID. This timetable is for '
      + 'BITS Pilani, Dubai Campus, whose IDs end in U.' };
  }

  return { ok: false, error: "That doesn't look like a BITS ID \u2014 try one like 2024A7PSXXXXU." };
}

/** Year of study in a given academic year: a 2024 admit is in year 3 of 2026-27.
 *  Takes either the year itself (meta.cdcYearBase) or a label like "2026-27 Semester 2". */
export function yearOfStudy(admissionYear, academicYear) {
  const start = typeof academicYear === 'number'
    ? academicYear
    : Number(String(academicYear ?? '').match(/\d{4}/)?.[0]);
  if (!start || !admissionYear) return null;
  const y = start - admissionYear + 1;
  return y >= 1 && y <= 7 ? y : null;
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
