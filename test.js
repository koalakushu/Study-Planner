// Run: node test.js
const assert = require('assert');
const E = require('./engine.js');
const ev = (o) => E.normalize({ id: 'e', kind: 'event', title: 'x', date: '2027-01-04', start: '09:00', end: '10:00', where: 'school', ...o });
const days = (item, a, n) => Array.from({ length: n }, (_, i) => E.addDays(a, i)).filter(d => E.occursOn(item, d));

assert.strictEqual(E.addDays('2027-03-13', 1), '2027-03-14');            // DST start (US)
assert.strictEqual(E.addDays('2027-03-14', 1), '2027-03-15');
assert.strictEqual(E.diffDays('2027-03-01', '2027-04-01'), 31);
assert.deepStrictEqual(days(ev({ rec: { freq: 'everyN', n: 3 } }), '2027-01-01', 14), ['2027-01-04', '2027-01-07', '2027-01-10', '2027-01-13']);
assert.strictEqual(days(ev({ rec: { freq: 'weekdays' } }), '2027-01-04', 7).length, 5);
assert.deepStrictEqual(days(ev({ rec: { freq: 'nth', nth: 2, weekday: 2 } }), '2027-01-04', 60), ['2027-01-12', '2027-02-09']);
assert.deepStrictEqual(days(ev({ rec: { freq: 'nth', nth: -1, weekday: 5 } }), '2027-01-04', 60), ['2027-01-29', '2027-02-26']);
assert.deepStrictEqual(days(ev({ rec: { freq: 'daily', count: 3, except: ['2027-01-05'] } }), '2027-01-04', 10), ['2027-01-04', '2027-01-06']);
assert.deepStrictEqual(days(ev({ rec: { freq: 'weekly', days: [1], until: '2027-01-11' } }), '2027-01-04', 30), ['2027-01-04', '2027-01-11']);

// holidays hide School, keep Outside school
const hol = { id: 'h', kind: 'holiday', name: 'MLK', start: '2027-01-18', end: '2027-01-18', noClass: true };
const list = [ev({ rec: { freq: 'weekly', days: [1] } }), ev({ id: 'o', where: 'outside', rec: { freq: 'weekly', days: [1] } }), hol];
assert.deepStrictEqual(E.dayItems(list, '2027-01-18').map(x => x.id), ['o']);

// legacy "class" migrates to a weekly School event
const old = E.normalize({ id: 'c', kind: 'class', title: 'Math', days: [1, 3], start: '09:00', end: '10:00' });
assert.strictEqual(old.rec.freq, 'weekly'); assert.strictEqual(old.where, 'school'); assert.strictEqual(E.validate(old), '');

// planner: deterministic, no overlaps, respects limits and due dates
const task = { id: 't', kind: 'task', title: 'Essay', due: '2027-01-08', mins: 240, priority: 1 };
const work = [ev({ rec: { freq: 'weekdays' } }), task];
const a = E.plan(work, E.DEF, '2027-01-04', 420), b = E.plan(work, E.DEF, '2027-01-04', 420);
assert.deepStrictEqual(a.made, b.made);
assert.strictEqual(a.short.length, 0);
assert.strictEqual(a.made.reduce((s, x) => s + E.length(x), 0), 240);
for (const x of a.made) { assert(x.date < '2027-01-08'); assert.strictEqual(E.conflicts(work.concat(a.made), x.date, E.mins(x.start), E.mins(x.end), x.id).length, 0); }
assert.strictEqual(E.plan([{ ...task, mins: 6000 }], E.DEF, '2027-01-04', 420).short.length, 1);

const first = a.made[0], edited = { ...first, start: '19:00', end: '19:45', auto: false };
assert(E.plan(work.concat(edited), E.DEF, '2027-01-04', 420).made.every(x => x.id !== edited.id));

// missed + split
const miss = { id: 'b', kind: 'block', taskId: 't', title: 'Essay', date: '2027-01-04', start: '08:00', end: '09:30', auto: true };
const m = E.moveMissed([task, miss], E.DEF, '2027-01-05', 600);
assert.strictEqual(m.moved.length, 1); assert(m.moved[0].date >= '2027-01-05'); assert(E.mins(m.moved[0].start) >= 600);
const s = E.split([task, miss], E.DEF, [miss], '2027-01-04', 0);
assert.deepStrictEqual(s.add.map(E.length), [30, 30, 30]);

// calendars
const c = E.calendarDays('2026-2027 School Calendar\nAug 12 First day\nDec 21 - Jan 1 Winter Break\nFeb 15: Presidents Day Holiday\nMar 3 Early release', '2026-12-30');
assert.strictEqual(c[0].date, '2026-08-12'); assert.strictEqual(c[0].off, false);
assert.strictEqual(c.filter(x => x.label === 'Winter Break').length, 12);
assert(c.some(x => x.date === '2027-02-15' && x.off));
assert(c.some(x => x.date === '2027-03-03' && !x.off));
const ics = E.parseICS('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20270329\r\nDTEND;VALUE=DATE:20270403\r\nSUMMARY:Spring\r\n  Break\r\nEND:VEVENT\r\nEND:VCALENDAR');
assert.deepStrictEqual([ics.days.length, ics.days[0].date, ics.days[4].date, ics.days[0].label], [5, '2027-03-29', '2027-04-02', 'Spring Break']);
const out = E.toICS(list, '2027-01-04', '20270104T000000Z', 21);
assert(out.includes('DTSTART:20270104T090000')); assert(!out.includes('UID:e-20270118')); assert(out.includes('UID:o-20270118'));
assert.strictEqual(E.parseICS(out).days.length > 0, true);

// chatbot sentences
const r = E.fromSentence('Soccer practice Tuesdays 4 to 6pm', '2026-12-30').item;
assert.deepStrictEqual([r.title, r.where, r.rec.days, r.start, r.end], ['Soccer practice', 'outside', [2], '16:00', '18:00']);
assert.strictEqual(E.fromSentence('Math test Friday', '2026-12-30').item.due, '2027-01-01');
assert.strictEqual(E.validate(E.fromSentence('marathon 5 at 6pm tomorrow', '2026-12-30').item), '');
console.log('All engine tests passed');
