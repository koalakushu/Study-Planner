/* Study Planner engine: plain, deterministic JS. No DOM, no network, no storage.
   Dates are local "YYYY-MM-DD" strings; Date objects are built at noon so DST never shifts a day. */
(function (root) {
'use strict';
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
const dow = s => parse(s).getDay();
const mins = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const hm = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(parse(s)) === s;
const isTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const DEF = { start: '08:00', end: '21:00', len: 45, gap: 15, max: 3, off: 4 };
const FREQ = ['none', 'daily', 'weekdays', 'everyN', 'weekly', 'nth'];

/* ---- items ---- */
function normalize(o) {
  if (!o || typeof o !== 'object') return o;
  if (o.kind === 'class') {
    const { days, from, to, ...rest } = o;
    return { ...rest, kind: 'event', where: o.where === 'outside' ? 'outside' : 'school', date: from || '',
      rec: { freq: 'weekly', days: days || [], until: to || '', count: 0, except: [] } };
  }
  if (o.kind === 'event' && !o.rec) return { ...o, where: o.where || 'outside', rec: { freq: 'none' } };
  return o;
}
function validate(o) {
  if (!o || typeof o !== 'object') return 'Unknown item.';
  if (o.kind === 'day') return /^day-\d{4}-\d\d-\d\d$/.test(o.id) ? '' : 'Bad streak day.';
  if (o.kind === 'holiday') {
    if (!o.name) return 'Give it a name.';
    return isDate(o.start) && isDate(o.end) && o.end >= o.start ? '' : 'The last day must be on or after the first day.';
  }
  if (!['event', 'block', 'task'].includes(o.kind)) return 'Unknown item type.';
  if (!o.title) return 'Give it a name.';
  if (o.kind === 'task') {
    if (o.due && !isDate(o.due)) return 'Due date is not valid.';
    return Number.isFinite(+o.mins) && +o.mins > 0 && +o.mins <= 6000 ? '' : 'Estimate the time needed (1 to 6000 minutes).';
  }
  if (!(isTime(o.start) && isTime(o.end) && mins(o.end) > mins(o.start))) return 'The end time must be after the start time.';
  if (o.kind === 'block') return isDate(o.date) ? '' : 'Pick a date.';
  const r = o.rec || { freq: 'none' };
  if (!FREQ.includes(r.freq)) return 'Unknown repeat type.';
  if (o.date && !isDate(o.date)) return 'Start date is not valid.';
  if (['none', 'everyN'].includes(r.freq) && !o.date) return 'Pick a date.';
  if (r.freq === 'weekly' && !(Array.isArray(r.days) && r.days.length)) return 'Pick at least one day.';
  if (r.freq === 'everyN' && !(+r.n >= 1)) return 'Enter how many days between repeats.';
  if (r.until && !isDate(r.until)) return 'End date is not valid.';
  if (r.until && o.date && r.until < o.date) return 'End date is before the start date.';
  if (+r.count > 0 && !o.date) return 'A repeat count needs a start date.';
  if (r.except && !(Array.isArray(r.except) && r.except.every(isDate))) return 'Skipped dates must look like 2027-01-15.';
  return '';
}

/* ---- recurrence ---- */
function matches(o, d) {
  const r = o.rec, w = dow(d);
  switch (r.freq) {
    case 'daily': return true;
    case 'weekdays': return w >= 1 && w <= 5;
    case 'everyN': return diffDays(o.date, d) % Math.max(1, +r.n || 1) === 0;
    case 'weekly': return (r.days || []).includes(w);
    case 'nth': {
      if (w !== +r.weekday) return false;
      const x = parse(d), day = x.getDate();
      if (+r.nth === -1) return day + 7 > new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
      return Math.ceil(day / 7) === +r.nth;
    }
    default: return d === o.date;
  }
}
/* "count" counts rule occurrences, including skipped dates (same as calendar apps). */
function occursOn(o, d) {
  const r = o.rec || { freq: 'none' };
  if (r.freq === 'none') return o.date === d;
  if (o.date && d < o.date) return false;
  if (r.until && d > r.until) return false;
  if (!matches(o, d) || (r.except || []).includes(d)) return false;
  if (+r.count > 0 && o.date) {
    if (diffDays(o.date, d) > 3700) return false;
    let n = 0;
    for (let x = o.date; x <= d; x = addDays(x, 1)) if (matches(o, x) && ++n > +r.count) return false;
  }
  return true;
}
const list = (items, kind) => items.filter(i => i.kind === kind);
const holidaysOn = (items, d) => items.filter(h => h.kind === 'holiday' && h.start <= d && d <= (h.end || h.start));
function dayItems(items, d) {
  const off = holidaysOn(items, d).some(h => h.noClass !== false);
  return items.filter(x => x.kind === 'block' ? x.date === d
    : x.kind === 'event' && !(off && x.where === 'school') && occursOn(x, d))
    .sort((a, b) => mins(a.start) - mins(b.start) || String(a.id).localeCompare(String(b.id)));
}
function conflicts(items, d, s, e, ignoreId) {
  return dayItems(items, d).filter(x => x.id !== ignoreId && mins(x.start) < e && mins(x.end) > s);
}

/* ---- placement ---- */
const isPast = (b, today, now) => b.date < today || (b.date === today && mins(b.end) <= now);
const length = b => mins(b.end) - mins(b.start);
function remaining(items, t) {
  return Math.max(0, (+t.mins || 60) - list(items, 'block').filter(b => b.taskId === t.id && b.done).reduce((s, b) => s + length(b), 0));
}
/* Work must land before the due date (same day only if due today); overdue or undated work may use 4 weeks. */
const lastDay = (due, today) => !due || due < today ? addDays(today, 27) : due === today ? today : addDays(due, -1);
const capFor = (items, prefs, d) => ((holidaysOn(items, d).length || dow(d) === 0 || dow(d) === 6) ? +prefs.off : +prefs.max) * 60;

/* First open slot of `dur` minutes on day d, or null. */
function slotOnDay(items, prefs, d, dur, notBefore) {
  if (holidaysOn(items, d).some(h => h.noStudy)) return null;
  const day = dayItems(items, d);
  const used = day.filter(x => x.kind === 'block').reduce((s, b) => s + length(b), 0);
  if (used + dur > capFor(items, prefs, d)) return null;
  const gap = +prefs.gap;
  let at = Math.max(mins(prefs.start), notBefore || 0);
  for (const x of day) {
    const s = mins(x.start), e = mins(x.end);
    if (at < e + gap && at + dur + gap > s) at = e + gap;
  }
  return at + dur <= mins(prefs.end) ? { date: d, start: hm(at), end: hm(at + dur) } : null;
}
function freeSlot(items, prefs, { dur, today, now, until }) {
  const last = until || addDays(today, 27);
  for (let d = today, i = 0; d <= last && i < 60; d = addDays(d, 1), i++) {
    const s = slotOnDay(items, prefs, d, dur, d === today ? Math.ceil((now + 10) / 15) * 15 : 0);
    if (s) return s;
  }
  return null;
}

/* Deterministic auto-scheduler: earliest due date, then priority, then id. Returns a draft only. */
function plan(items, prefs, today, now, only) {
  const keep = b => b.done || !b.auto || isPast(b, today, now);
  const drop = list(items, 'block').filter(b => !keep(b));
  const work = items.filter(x => !drop.includes(x));
  const tasks = list(items, 'task').filter(t => !t.done && (!only || only(t))).map(t => ({
    t, left: remaining(items, t) - list(work, 'block').filter(b => b.taskId === t.id && !b.done && !isPast(b, today, now)).reduce((s, b) => s + length(b), 0)
  })).sort((a, b) => (a.t.due || '9999').localeCompare(b.t.due || '9999') || (+a.t.priority || 2) - (+b.t.priority || 2) || String(a.t.id).localeCompare(String(b.t.id)));
  const made = [];
  for (let n = 0; n < 28; n++) {
    const d = addDays(today, n);
    let prev = null;
    for (let guard = 0; guard < 40; guard++) {
      const open = tasks.filter(x => x.left > 0 && d <= lastDay(x.t.due, today));
      if (!open.length) break;
      const urgent = open[0].t.due && open[0].t.due <= addDays(d, 2);
      const first = urgent ? open[0] : (open.find(x => x !== prev) || open[0]);
      const used = list(work, 'block').filter(b => b.date === d).reduce((s, b) => s + length(b), 0);
      const room = capFor(work, prefs, d) - used;
      const dur = Math.min(+prefs.len, first.left, room);
      if (dur < Math.min(10, first.left)) break;
      const slot = slotOnDay(work, prefs, d, dur, n === 0 ? Math.ceil((now + 10) / 15) * 15 : 0);
      if (!slot) break;
      const stem = `p-${first.t.id}-${d}-${slot.start.replace(':', '')}`.slice(-56);
      let id = stem;
      for (let k = 2; work.some(x => x.id === id); k++) id = `${stem}-${k}`;
      const block = { id, kind: 'block', taskId: first.t.id, title: first.t.title, ...slot, auto: true, done: false };
      made.push(block); work.push(block); first.left -= dur; prev = first;
    }
  }
  return { made, drop, short: tasks.filter(x => x.left > 0) };
}

function missed(items, today, now) {
  const open = new Set(list(items, 'task').filter(t => !t.done).map(t => t.id));
  return list(items, 'block').filter(b => !b.done && isPast(b, today, now) && (!b.taskId || open.has(b.taskId)))
    .sort((a, b) => a.date.localeCompare(b.date) || mins(a.start) - mins(b.start));
}
function moveMissed(items, prefs, today, now) {
  let work = items.slice();
  const moved = [], stuck = [];
  for (const b of missed(items, today, now)) {
    const t = items.find(x => x.id === b.taskId);
    work = work.filter(x => x.id !== b.id);
    const slot = freeSlot(work, prefs, { dur: length(b), today, now, until: lastDay(t && t.due, today) });
    if (slot) { const n = { ...b, ...slot, auto: false }; moved.push(n); work.push(n); }
    else stuck.push(b);
  }
  return { moved, stuck };
}
/* Split sessions into pieces of 30 minutes. Upcoming ones stay in place; missed ones go to open slots. */
function split(items, prefs, blocks, today, now) {
  let work = items.slice();
  const add = [], remove = [], stuck = [];
  for (const b of blocks) {
    const total = length(b);
    if (total <= 30) continue;
    const sizes = [];
    for (let left = total; left > 0; left -= 30) sizes.push(Math.min(30, left));
    if (sizes.length > 1 && sizes[sizes.length - 1] < 10) sizes[sizes.length - 2] += sizes.pop();
    const past = isPast(b, today, now), t = items.find(x => x.id === b.taskId), made = [];
    let at = mins(b.start), trial = work.filter(x => x.id !== b.id);
    for (let i = 0; i < sizes.length; i++) {
      const slot = past ? freeSlot(trial, prefs, { dur: sizes[i], today, now, until: lastDay(t && t.due, today) })
        : { date: b.date, start: hm(at), end: hm(at + sizes[i]) };
      if (!slot) break;
      at += sizes[i];
      const n = { ...b, ...slot, id: `${b.id}-${i + 1}`.slice(-60), auto: false, done: false };
      made.push(n); trial.push(n);
    }
    if (made.length === sizes.length) { add.push(...made); remove.push(b); work = trial; } else stuck.push(b);
  }
  return { add, remove, stuck };
}

/* ---- reading dates and times ---- */
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MRE = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])\\.?';
const WD = '(?:sun|mon|tue(?:s)?|wed(?:nes)?|thu(?:rs?)?|fri|satur|sat)(?:day)?s?';
const OFF = /no school|holiday|break\b|recess|vacation|day off|student[- ]free|non[- ]?student|no students|staff development|in[- ]service|no class/i;
const NOT_OFF = /early release|minimum day|early dismissal/i;
/* `sy` = first year of a "2026-2027" school calendar: Aug-Dec use sy, Jan-Jul use sy+1. */
function makeDate(m, d, y, today, sy) {
  let year = y ? (+y < 100 ? 2000 + +y : +y) : sy ? (m >= 7 ? sy : sy + 1) : parse(today).getFullYear();
  let x = new Date(year, m, d, 12);
  if (m < 0 || x.getMonth() !== m || x.getDate() !== d) return '';
  if (!y && !sy && ymd(x) < addDays(today, -60)) x = new Date(year + 1, m, d, 12);
  return ymd(x);
}
function findDates(text, today, sy) {
  let rest = String(text).replace(new RegExp('\\b(' + MRE + ')\\s+' + WD + '\\b,?\\s+(\\d{1,2})', 'gi'), '$1 $2');
  const dates = [];
  const take = (re, fn) => { rest = rest.replace(re, (...a) => { const got = fn(a).filter(Boolean); if (!got.length) return a[0]; dates.push(...got); return ' '; }); };
  take(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, a => [isDate(a[0]) ? a[0] : '']);
  take(new RegExp('\\b(' + MRE + ')\\s*(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:,?\\s*(20\\d\\d))?(?:\\s*(?:-|–|—|to|through)\\s*(?:(' + MRE + ')\\s*)?(\\d{1,2})(?!\\d|:|\\s*[ap]\\.?m)(?:st|nd|rd|th)?(?:,?\\s*(20\\d\\d))?)?(?!\\d|:\\d)', 'gi'), a => {
    const m = MON.indexOf(a[1].slice(0, 3).toLowerCase()), first = makeDate(m, +a[2], a[3] || a[6], today, sy);
    if (!a[5]) return [first];
    const m2 = a[4] ? MON.indexOf(a[4].slice(0, 3).toLowerCase()) : m;
    let last = makeDate(m2, +a[5], a[6] || a[3], today, sy);
    if (first && last && last < first) last = makeDate(m2, +a[5], parse(first).getFullYear() + 1, today);
    return [first, last];
  });
  take(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|20\d\d))?\b/g, a => [makeDate(+a[1] - 1, +a[2], a[3], today, sy)]);
  take(/\b(today|tonight|tomorrow)\b/gi, a => [addDays(today, /tomorrow/i.test(a[1]) ? 1 : 0)]);
  return { dates, rest };
}
function findTimes(text) {
  const T = '(\\d{1,2})(?::(\\d\\d))?\\s*([ap])?\\.?(?:m\\b\\.?)?';
  const to24 = (h, m, ap) => { h = +h; m = +(m || 0); if (h > 23 || m > 59) return null; if (ap) h = h % 12 + (ap.toLowerCase() === 'p' ? 12 : 0); else if (h >= 1 && h <= 6) h += 12; return h * 60 + m; };
  let r = text.match(new RegExp('\\b' + T + '\\s*(?:-|–|to|until|till)\\s*' + T + '(?![\\d/])(?!\\s*(?:hours?|hrs?|min|pages?|questions?))', 'i'));
  if (r) {
    const s = to24(r[1], r[2], r[3] || (r[6] && +r[1] <= +r[4] && +r[4] !== 12 ? r[6] : ''));
    let e = to24(r[4], r[5], r[6]);
    if (s !== null && e !== null) { if (e <= s && e + 720 < 1440) e += 720; if (e > s) return { start: hm(s), end: hm(e), rest: text.replace(r[0], ' ') }; }
  }
  r = text.match(/(?:\bat\b|@)\s*(\d{1,2})(?::(\d\d))?\s*([ap])?\.?(?:m\b\.?)?/i) || text.match(/\b(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b\.?/i);
  if (r) { const s = to24(r[1], r[2], r[3]); if (s !== null) return { start: hm(s), end: hm(Math.min(s + 60, 1439)), rest: text.replace(r[0], ' ') }; }
  return { start: '', end: '', rest: text };
}
const tidy = s => { const t = String(s).replace(/\b(i have|i've got|i got|add|please|put|schedule|there'?s|is due|due|on|at|from|by|a|an|the|my|for|next|this|and|to)\b/gi, ' ').replace(/[,;:.!?()|\-–—]+/g, ' ').replace(/\s+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : ''; };
function readSentence(text, today) {
  const d = findDates(text, today), t = findTimes(d.rest);
  let rest = t.rest, days = [], every = /\bevery\b|\bweekly\b/i.test(text), next = false, minutes = 0;
  if (/\b(every ?day|daily)\b/i.test(rest)) days = [0, 1, 2, 3, 4, 5, 6];
  if (/\bweekdays?\b/i.test(rest)) days = [1, 2, 3, 4, 5];
  if (/\bMWF\b/.test(rest)) days = [1, 3, 5];
  rest = rest.replace(/\b(every ?day|daily|weekdays?|MWF|weekly|every)\b/gi, ' ');
  rest = rest.replace(new RegExp('\\b(next\\s+)?(' + WD + ')\\b', 'gi'), (a, n, w) => {
    if (w === 'sat' || w === 'sun') return a;
    days.push(['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'].indexOf(w.slice(0, 2).toLowerCase()));
    if (/days$|s$/i.test(w) && !/^(tues|thurs)$/i.test(w)) every = true;
    if (n) next = true;
    return ' ';
  });
  days = [...new Set(days)].sort();
  rest = rest.replace(/\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)\b/gi, (a, n, u) => { minutes += Math.round(u[0].toLowerCase() === 'h' ? n * 60 : +n); return ' '; });
  const dates = d.dates;
  if (!dates.length && days.length === 1 && !every) { let x = (days[0] - dow(today) + 7) % 7; if (x === 0 && next) x = 7; dates.push(addDays(today, x)); }
  return { dates, days, every: every || days.length > 1, start: t.start, end: t.end, mins: minutes, rest };
}
/* Turns one sentence into a draft item, or a follow-up question. */
function fromSentence(text, today) {
  const p = readSentence(text, today), title = tidy(p.rest) || 'Untitled';
  const outside = /\b(practice|club|work|job|shift|lesson|soccer|football|basketball|band|dance|gym|volunteer\w*|outside)\b/i.test(text);
  if (OFF.test(text)) return p.dates.length ? { item: { kind: 'holiday', name: title, start: p.dates[0], end: p.dates[1] || p.dates[0], noClass: true, noStudy: false } } : { ask: 'Which date or dates is the day off?' };
  if (/\b(due|homework|essay|assignment|test|exam|quiz|project|worksheet|report|study for|finish|turn in)\b/i.test(text)) return p.dates[0] ? { item: { kind: 'task', title, due: p.dates[0], mins: p.mins || 60, priority: 2, done: false } } : { ask: 'When is it due? Include a day or date, like "Friday" or "Jan 15".' };
  if (!p.start) return { ask: 'What time is it? For example, "4 to 6pm".' };
  const where = outside || !/\b(class|period)\b/i.test(text) ? 'outside' : 'school';
  if (p.every || /\b(class|period)\b/i.test(text)) {
    const days = p.days.length ? p.days : p.dates.length ? [dow(p.dates[0])] : [];
    return days.length ? { item: { kind: 'event', title, where, date: today, start: p.start, end: p.end, rec: { freq: 'weekly', days, until: '', count: 0, except: [] } } } : { ask: 'Which days of the week is it on?' };
  }
  return p.dates.length ? { item: { kind: 'event', title, where, date: p.dates[0], start: p.start, end: p.end, rec: { freq: 'none' } } } : { ask: 'What day or date is it?' };
}

/* ---- holiday calendars: every result is a candidate the user reviews ---- */
function spread(out, start, end, label, off) {
  for (let d = start, i = 0; d <= end && i < 100; d = addDays(d, 1), i++) out.push({ date: d, label, off });
}
function calendarDays(text, today) {
  const syMatch = String(text).match(/\b(20\d\d)\s*[-–\/]\s*(?:20)?(\d\d)\b(?![-\/])/);
  const sy = syMatch && +syMatch[2] === (+syMatch[1] + 1) % 100 ? +syMatch[1] : 0;
  const out = [];
  let month = '', year = '';
  for (let line of String(text).split(/\r?\n+/)) {
    const head = line.match(new RegExp('^\\W*(' + MRE + ')\\s*(20\\d\\d)?\\W*$', 'i'));
    if (head) { month = head[1]; year = head[2] || ''; continue; }
    const lead = line.match(/^\W*(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*[:.\-–]?\s+([A-Za-z].*)$/);
    if (month && lead && OFF.test(lead[3])) line = `${month} ${lead[1]}${lead[2] ? '-' + lead[2] : ''} ${year} ${lead[3]}`;
    const f = findDates(line, today, sy);
    if (!f.dates.length) continue;
    const label = tidy(f.rest.replace(new RegExp('\\b' + WD + '\\b', 'gi'), ' ').replace(/\ball day\b/i, ' ')).slice(0, 60) || 'No school';
    spread(out, f.dates[0], f.dates[1] || f.dates[0], label, OFF.test(line) && !NOT_OFF.test(line));
  }
  return out;
}
function icsDate(v) {
  const m = v.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?/);
  if (!m) return '';
  if (m[7]) return ymd(new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5])));
  return `${m[1]}-${m[2]}-${m[3]}`;
}
function parseICS(text) {
  const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null, repeating = 0;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT' && ev) {
      const start = icsDate(ev.DTSTART || '');
      if (isDate(start)) {
        let end = icsDate(ev.DTEND || '');
        if (!isDate(end)) end = start;
        else if (!/T/.test(ev.DTEND) && end > start) end = addDays(end, -1);
        const label = (ev.SUMMARY || 'No school').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').slice(0, 60);
        if (ev.RRULE) repeating++;
        spread(out, start, end < start ? start : end, label, OFF.test(label) && !NOT_OFF.test(label));
      }
      ev = null;
    } else if (ev) {
      const m = line.match(/^([A-Z-]+)(?:;[^:]*)?:(.*)$/);
      if (m) ev[m[1]] = m[2];
    }
  }
  return { days: out, repeating };
}
/* Export: occurrences are written one by one, so holidays and skipped dates stay correct. Times are floating local. */
function toICS(items, today, stamp, span = 180) {
  const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const fold = l => { let o = ''; let n = 0; for (const c of l) { const size = c.codePointAt(0) < 128 ? 1 : c.codePointAt(0) < 2048 ? 2 : c.codePointAt(0) < 65536 ? 3 : 4; if (n + size > 73) { o += '\r\n '; n = 1; } o += c; n += size; } return o; };
  const D = d => d.replace(/-/g, ''), out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Study Planner//EN', 'CALSCALE:GREGORIAN'];
  const add = (uid, title, a, b) => out.push('BEGIN:VEVENT', `UID:${uid}@study-planner`, `DTSTAMP:${stamp}`, a, b, `SUMMARY:${esc(title)}`, 'END:VEVENT');
  for (let i = -7; i < span; i++) {
    const d = addDays(today, i);
    for (const x of dayItems(items, d)) add(`${x.id}-${D(d)}`, x.title, `DTSTART:${D(d)}T${x.start.replace(':', '')}00`, `DTEND:${D(d)}T${x.end.replace(':', '')}00`);
  }
  for (const h of list(items, 'holiday')) add(h.id, h.name, `DTSTART;VALUE=DATE:${D(h.start)}`, `DTEND;VALUE=DATE:${D(addDays(h.end || h.start, 1))}`);
  for (const t of list(items, 'task')) if (t.due && !t.done) add(t.id, 'Due: ' + t.title, `DTSTART;VALUE=DATE:${D(t.due)}`, `DTEND;VALUE=DATE:${D(addDays(t.due, 1))}`);
  out.push('END:VCALENDAR');
  return out.map(fold).join('\r\n') + '\r\n';
}

const E = { DEF, ymd, parse, addDays, diffDays, dow, mins, hm, isDate, isTime, normalize, validate, occursOn, holidaysOn, dayItems, conflicts,
  isPast, length, remaining, lastDay, capFor, freeSlot, plan, missed, moveMissed, split, findDates, findTimes, tidy, fromSentence, calendarDays, parseICS, toICS, OFF };
if (typeof module !== 'undefined' && module.exports) module.exports = E; else root.E = E;
})(this);
