/* Study Planner UI. All date and scheduling logic lives in engine.js. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
const { ymd, parse, addDays, mins, hm } = E;
const KEY = 'studyPlanner.v3', TABS = ['week', 'focus', 'tasks', 'settings'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const THEMES = [['opal', 'Opal Glass', '#0b0d17'], ['matcha', 'Matcha Calm', '#eef3e6'], ['sunset', 'Sunset Glow', '#fff1e8'], ['ocean', 'Ocean Drift', '#06182a'], ['lavender', 'Lavender Dusk', '#1b1430']];
const PRESETS = {
  school: { start: '15:30', end: '21:00', len: 30, gap: 10, max: 2.5, off: 3 },
  college: { start: '09:00', end: '22:00', len: 50, gap: 10, max: 4, off: 5 },
  finals: { start: '08:00', end: '22:00', len: 45, gap: 15, max: 5, off: 7 }
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => ymd(new Date());
const nowMin = () => new Date().getHours() * 60 + new Date().getMinutes();
const nice = t => { const m = mins(t), h = Math.floor(m / 60); return `${h % 12 || 12}${m % 60 ? ':' + String(m % 60).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`; };
const niceDate = s => parse(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const uid = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const hours = m => (m / 60).toFixed(1) + ' h';
const banner = t => { $('banner').textContent = t || ''; $('banner').hidden = !t; };

/* ---- safe storage ---- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
};
const json = (s, d) => { try { return JSON.parse(s) ?? d; } catch (e) { return d; } };

/* ---- state ---- */
const items = new Map();
let prefs = { ...E.DEF }, dead = {}, prefsAt = 0, school = null, theme = 'opal';
const all = () => [...items.values()];
const kind = k => all().filter(i => i.kind === k);
const ID = /^[\w-]{1,60}$/;
const PASSIVE = ['doc', 'program', 'profile']; // saved by the earlier version; preserved, not shown
function clean(o) {
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !ID.test(o.id)) return null;
  try { const n = E.normalize(o); return PASSIVE.includes(n.kind) || !E.validate(n) ? n : null; } catch (e) { return null; }
}
function cleanPrefs(p) {
  const n = { ...E.DEF, ...(p || {}) };
  const ok = E.isTime(n.start) && E.isTime(n.end) && mins(n.end) > mins(n.start) && ['len', 'gap', 'max', 'off'].every(k => Number.isFinite(n[k]) && n[k] >= 0 && n[k] <= 200) && n.len >= 15;
  return ok ? { start: n.start, end: n.end, len: n.len, gap: n.gap, max: n.max, off: n.off } : { ...E.DEF };
}
function apply(s) {
  items.clear();
  for (const o of s.items || []) { const n = clean(o); if (n) items.set(n.id, n); }
  prefs = cleanPrefs(s.prefs); dead = s.dead || {}; prefsAt = +s.prefsAt || 0;
  school = s.school || null; theme = THEMES.some(t => t[0] === s.theme) ? s.theme : 'opal';
}
const snapshot = () => ({ v: 3, items: all(), prefs, dead, prefsAt, school, theme });
function load() {
  const raw = store.get(KEY);
  if (raw) {
    const s = json(raw, null);
    if (s && Array.isArray(s.items)) return apply(s);
    store.set(KEY + '.corrupt', raw);
    banner('Your saved planner could not be read. A copy was kept in this browser. Restore a JSON backup in Settings.');
    return;
  }
  /* migration from the earlier version; its keys are left untouched as a backup */
  const old = json(store.get('planner'), null);
  if (old && Array.isArray(old.items)) {
    apply({ items: old.items, prefs: old.prefs, dead: json(store.get('planner_dead'), {}), prefsAt: json(store.get('planner_prefsAt'), 0) });
    save();
  }
}
let sendTimer = null;
function save() {
  if (!store.set(KEY, JSON.stringify(snapshot()))) banner('This browser would not save your change (private browsing or storage full). Export a backup in Settings.');
  clearTimeout(sendTimer); sendTimer = setTimeout(send, 600);
}
/* Every user change goes through commit(). Undo reverses only what that change touched,
   so items that arrived by Live Transfer in the meantime are left alone. */
const undos = [];
function commit(fn) {
  const before = new Map(items), was = { prefs, school };
  fn();
  const changed = [...new Set([...before.keys(), ...items.keys()])].filter(id => before.get(id) !== items.get(id)).map(id => [id, before.get(id)]);
  undos.push({ changed, prefs: was.prefs !== prefs ? was.prefs : null, school: was.school !== school ? { value: was.school } : null });
  if (undos.length > 30) undos.shift();
  save(); render();
}
function put(o) { const n = { ...o, id: o.id || uid(), u: Date.now() }; delete dead[n.id]; items.set(n.id, n); }
function del(id) { if (items.delete(id)) dead[id] = Date.now(); }
function undo() {
  const u = undos.pop();
  if (!u) return;
  for (const [id, old] of u.changed) if (old) put(old); else del(id);
  if (u.prefs) { prefs = u.prefs; prefsAt = Date.now(); }
  if (u.school) school = u.school.value;
  save(); render(); fillPrefs(); $('planNote').textContent = 'Undone.';
}

/* ---- tabs and theme ---- */
function show(t) {
  if (!TABS.includes(t)) t = 'week';
  for (const s of TABS) { $('tab-' + s).hidden = s !== t; $('t-' + s).setAttribute('aria-selected', String(s === t)); }
  if (t !== 'week') buddy(false);
  try { history.replaceState(null, '', '#' + t); } catch (e) {}
  if (t === 'settings') loadSchools();
  if (t === 'focus') { gallery(); drawChecks(); }
}
function setTheme() {
  document.documentElement.dataset.theme = theme;
  const t = THEMES.find(x => x[0] === theme);
  document.querySelector('meta[name=theme-color]').content = t[2];
  $('botName').textContent = t[1] + ' · follows set steps, no AI';
  $('themes').innerHTML = THEMES.map(([k, n]) => `<button type="button" data-skin="${k}" aria-pressed="${k === theme}"><span class="orb" data-theme="${k}"></span>${n}</button>`).join('');
}

/* ---- render ---- */
let offset = 0, dayView = false;
try { dayView = matchMedia('(max-width:760px)').matches; } catch (e) {}
function render() {
  const t = today(), now = nowMin(), list = all();
  const hol = E.holidaysOn(list, t);
  $('todayLine').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
    + (hol.length ? ' · ' + hol.map(h => h.name).join(', ') : '') + (school && school.name ? ' · ' + school.name : '');
  $('undo').disabled = !undos.length;
  drawLoad(list, t, now); drawGrid(list, t, now); drawLists(list, t); drawStreak();
  $('example').checked = list.some(x => x.ex);
}
function weekCheck(list, t, now) {
  const soon = x => x.due && x.due <= addDays(t, 7);
  const tasks = list.filter(x => x.kind === 'task' && !x.done && soon(x));
  const need = tasks.reduce((s, x) => s + E.remaining(list, x), 0);
  const overdue = tasks.filter(x => x.due < t).length;
  const { short } = E.plan(list, prefs, t, now, soon);
  const planned = list.filter(b => b.kind === 'block' && !b.done && !E.isPast(b, t, now) && tasks.some(x => x.id === b.taskId && b.date <= x.due)).reduce((s, b) => s + E.length(b), 0);
  return { need, planned, overdue, short, missed: E.missed(list, t, now).length };
}
function drawLoad(list, t, now) {
  const el = $('load');
  if (!list.some(i => ['event', 'task', 'block', 'holiday'].includes(i.kind))) {
    el.className = 'card load';
    el.innerHTML = '<h3>Start here</h3><div>1. Pick your school and upload its calendar in <b>Settings</b>. 2. Add classes here and homework in <b>Tasks</b>. 3. Press <b>Build my study plan</b>.</div>';
    return;
  }
  const w = weekCheck(list, t, now);
  const bad = w.overdue || w.short.length;
  el.className = 'card load' + (bad ? ' bad' : '');
  el.innerHTML = `<h3>${w.overdue ? `${w.overdue} overdue` : w.short.length ? 'This week is overloaded' : 'Next 7 days look doable'}</h3><div>${hours(w.need)} of work due · ${hours(w.planned)} planned${w.missed ? ` · ${w.missed} missed session${w.missed > 1 ? 's' : ''}` : ''}</div>`;
}
function weekText() {
  const list = all(), t = today(), w = weekCheck(list, t, nowMin());
  if (!w.need) return 'No unfinished work is due in the next 7 days.';
  return (w.short.length ? 'Not everything fits: ' + w.short.map(x => `${x.t.title} (${hours(x.left)} short)`).join(', ') + '. Raise your limits, shorten an estimate or ask for an extension.'
    : `Yes. ${hours(w.need)} of work fits before the due dates.`) + (w.overdue ? ` ${w.overdue} task(s) are already overdue.` : '') + (w.missed ? ` ${w.missed} session(s) were missed.` : '');
}
function drawGrid(list, t, now) {
  const first = dayView ? addDays(t, offset) : addDays(addDays(t, -((E.dow(t) + 6) % 7)), offset * 7);
  const days = Array.from({ length: dayView ? 1 : 7 }, (_, i) => addDays(first, i));
  const every = days.flatMap(d => E.dayItems(list, d));
  const lo = Math.floor(Math.min(mins(prefs.start), ...every.map(x => mins(x.start))) / 60);
  const hi = Math.ceil(Math.max(mins(prefs.end), ...every.map(x => mins(x.end))) / 60);
  let h = '<div class="dh"></div>' + days.map(d => `<div class="dh ${d === t ? 'today' : ''}">${esc(niceDate(d))}`
    + E.holidaysOn(list, d).map(x => `<button type="button" class="chip" data-edit="${esc(x.id)}">${esc(x.name)}</button>`).join('')
    + list.filter(x => x.kind === 'task' && !x.done && x.due === d).map(x => `<button type="button" class="chip due" data-edit="${esc(x.id)}">Due: ${esc(x.title)}</button>`).join('') + '</div>').join('');
  h += '<div>' + Array.from({ length: hi - lo }, (_, i) => `<div class="hr">${nice(hm((lo + i) * 60))}</div>`).join('') + '</div>';
  for (const d of days) {
    const lanes = []; let group = [], gEnd = 0;
    const flush = () => { group.forEach(g => g.n = lanes.length); group = []; lanes.length = 0; };
    const pos = E.dayItems(list, d).map(x => {
      const s = mins(x.start), e = Math.max(mins(x.end), s + 20);
      if (s >= gEnd) flush();
      let l = lanes.findIndex(v => v <= s); if (l < 0) l = lanes.length;
      lanes[l] = e; gEnd = Math.max(gEnd, e);
      const p = { x, s, e, l }; group.push(p); return p;
    });
    flush();
    h += `<div class="col ${E.holidaysOn(list, d).length ? 'off' : ''}" style="height:${(hi - lo) * 48}px">` + pos.map(({ x, s, e, l, n }) => {
      const cls = x.kind === 'block' ? 'block' + (x.done ? ' done' : E.isPast(x, t, now) ? ' missed' : '') : x.where === 'school' ? 'school' : 'outside';
      return `<button type="button" class="ev ${cls}" data-edit="${esc(x.id)}" data-date="${d}" style="top:${(s - lo * 60) * .8}px;height:${Math.max(20, (e - s) * .8 - 2)}px;left:${l * 100 / n}%;width:${100 / n - 1}%">${esc(x.title)}<small>${nice(x.start)}–${nice(x.end)}${x.location ? ' · ' + esc(x.location) : ''}</small></button>`;
    }).join('') + '</div>';
  }
  $('grid').style.setProperty('--n', days.length);
  $('grid').innerHTML = h;
  $('view').textContent = dayView ? 'Week view' : 'Day view';
}
function repeatText(x) {
  const r = x.rec;
  if (r.freq === 'none') return niceDate(x.date);
  if (r.freq === 'daily') return 'Every day';
  if (r.freq === 'weekdays') return 'Weekdays';
  if (r.freq === 'everyN') return `Every ${r.n} days`;
  if (r.freq === 'nth') return `${['', '1st', '2nd', '3rd', '4th', '5th'][r.nth] || 'Last'} ${DOW[r.weekday]} monthly`;
  return r.days.map(d => DOW[d]).join(', ');
}
function drawLists(list, t) {
  const tasks = list.filter(x => x.kind === 'task').sort((a, b) => (!!a.done - !!b.done) || (a.due || '9999').localeCompare(b.due || '9999'));
  $('taskList').innerHTML = tasks.map(x => `<div class="item"><input type="checkbox" data-done="${esc(x.id)}" ${x.done ? 'checked' : ''} aria-label="Done: ${esc(x.title)}"><div><b>${esc(x.title)}</b>${x.course ? ' · ' + esc(x.course) : ''}<br><span class="${!x.done && x.due && x.due < t ? 'late' : 'sub'}">${x.due ? 'Due ' + esc(niceDate(x.due)) : 'No due date'} · ${hours(E.remaining(list, x))} left</span></div><button type="button" data-edit="${esc(x.id)}">Edit</button></div>`).join('') || '<p class="sub">No tasks yet.</p>';
  const other = [...list.filter(x => x.kind === 'event'), ...list.filter(x => x.kind === 'holiday').sort((a, b) => a.start.localeCompare(b.start))];
  $('otherList').innerHTML = other.map(x => `<div class="item"><div><b>${esc(x.title || x.name)}</b><br><span class="sub">${x.kind === 'event' ? esc(`${repeatText(x)} · ${nice(x.start)}–${nice(x.end)} · ${x.where === 'school' ? 'School' : 'Outside school'}`) : esc(niceDate(x.start) + (x.end !== x.start ? ' – ' + niceDate(x.end) : ''))}</span></div><button type="button" data-edit="${esc(x.id)}">Edit</button></div>`).join('') || '<p class="sub">Nothing added yet.</p>';
}

/* ---- editor ---- */
const FIELDS = {
  event: [['title', 'Name', 'text'], ['where', 'Type', 'where'], ['freq', 'Repeats', 'freq'], ['date', 'Date, or first date of a repeat', 'date'], ['start', 'Starts', 'time'], ['end', 'Ends', 'time'], ['location', 'Place (optional)', 'text']],
  block: [['title', 'Study session', 'text'], ['date', 'Date', 'date'], ['start', 'Starts', 'time'], ['end', 'Ends', 'time'], ['done', 'I finished this session', 'check']],
  task: [['title', 'Task or test', 'text'], ['course', 'Class (optional)', 'text'], ['due', 'Due date', 'date'], ['mins', 'Effort estimate (minutes)', 'number'], ['priority', 'Priority', 'priority'], ['done', 'Done', 'check']],
  holiday: [['name', 'Holiday name', 'text'], ['start', 'First day', 'date'], ['end', 'Last day', 'date'], ['noClass', 'No school these days', 'check'], ['noStudy', 'No studying either', 'check']]
};
const opt = (value, label, current) => `<option value="${value}" ${String(value) === String(current) ? 'selected' : ''}>${label}</option>`;
const dayBoxes = days => DOW.map((d, i) => `<label class="chk"><input type="checkbox" name="days" value="${i}" ${days.includes(i) ? 'checked' : ''}>${d}</label>`).join('');
function control([k, label, type], o) {
  const v = o[k], r = o.rec || { freq: 'none' };
  if (type === 'check') return `<label class="chk"><input type="checkbox" name="${k}" ${v ? 'checked' : ''}>${label}</label>`;
  if (type === 'where') return `<label>${label}<select name="where">${opt('school', 'School (hidden on holidays)', v)}${opt('outside', 'Outside school (kept on holidays)', v)}</select></label>`;
  if (type === 'priority') return `<label>${label}<select name="priority">${opt(1, 'High', v || 2)}${opt(2, 'Normal', v || 2)}${opt(3, 'Low', v || 2)}</select></label>`;
  if (type === 'freq') return `<label>${label}<select name="freq">${[['none', 'Does not repeat'], ['daily', 'Daily'], ['weekdays', 'Weekdays'], ['everyN', 'Every N days'], ['weekly', 'On chosen days'], ['nth', 'Nth weekday of the month']].map(([a, b]) => opt(a, b, r.freq)).join('')}</select></label>
    <div data-rec="weekly" class="days">${dayBoxes(r.days || [])}</div>
    <label data-rec="everyN">Days between repeats<input type="number" name="n" min="1" value="${esc(r.n || 2)}"></label>
    <div data-rec="nth" class="row"><label>Which one<select name="nth">${[[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [5, '5th'], [-1, 'Last']].map(([a, b]) => opt(a, b, r.nth || 1)).join('')}</select></label><label>Weekday<select name="weekday">${DOW.map((d, i) => opt(i, d, r.weekday ?? 1)).join('')}</select></label></div>
    <div data-rec="any" class="stack"><label>Last date (optional)<input type="date" name="until" value="${esc(r.until || '')}"></label><label>Or stop after this many times (optional)<input type="number" name="count" min="0" value="${esc(r.count || '')}"></label><label>Skipped dates (optional)<input type="text" name="except" placeholder="2027-01-15, 2027-02-12" value="${esc((r.except || []).join(', '))}"></label></div>`;
  return `<label>${label}<input type="${type}" name="${k}" value="${esc(v ?? '')}" ${type === 'number' ? 'min="1"' : ''}></label>`;
}
function openDialog(html) { $('dform').onsubmit = e => e.preventDefault(); $('dform').innerHTML = html; if (!$('dlg').open) $('dlg').showModal(); }
const closeDialog = () => $('dlg').close();
function edit(o, occurrence) {
  const f = $('dform'), exists = items.has(o.id), repeats = o.kind === 'event' && o.rec.freq !== 'none';
  openDialog(`<h2>${exists ? 'Edit' : 'Add'} ${o.kind === 'block' ? 'study session' : o.kind}</h2>` + FIELDS[o.kind].map(x => control(x, o)).join('')
    + '<div id="derr" class="late" role="alert"></div><div class="row"><button type="submit" class="pri">Save</button><button type="button" data-close>Cancel</button><span class="sp"></span>'
    + (exists ? '<button type="button" id="ddel">Delete</button>' : '') + '</div><div class="row">'
    + (exists && repeats && occurrence ? `<button type="button" id="dskip">Skip ${esc(niceDate(occurrence))} only</button>` : '')
    + (exists && o.kind === 'block' && !o.done && E.length(o) > 30 ? '<button type="button" id="dsplit">Split into 30m chunks</button>' : '') + '</div>');
  const sync = () => { const v = f.elements.freq.value; f.querySelectorAll('[data-rec]').forEach(el => el.hidden = el.dataset.rec === 'any' ? v === 'none' : el.dataset.rec !== v); };
  if (f.elements.freq) { f.elements.freq.onchange = sync; sync(); }
  if ($('ddel')) $('ddel').onclick = e => {
    if (!e.target.dataset.sure) { e.target.dataset.sure = '1'; e.target.textContent = 'Tap again to delete'; return; }
    closeDialog(); commit(() => { del(o.id); if (o.kind === 'task') kind('block').filter(b => b.taskId === o.id).forEach(b => del(b.id)); });
  };
  if ($('dskip')) $('dskip').onclick = () => { closeDialog(); commit(() => put({ ...o, rec: { ...o.rec, except: [...(o.rec.except || []), occurrence] } })); };
  if ($('dsplit')) $('dsplit').onclick = () => { closeDialog(); runSplit([o]); };
  f.onsubmit = e => {
    e.preventDefault();
    const data = new FormData(f), n = { ...o };
    for (const [k, , type] of FIELDS[o.kind]) {
      if (type === 'freq') continue;
      n[k] = type === 'check' ? data.has(k) : type === 'number' || type === 'priority' ? +data.get(k) : String(data.get(k) || '').trim();
    }
    if (o.kind === 'event') n.rec = { freq: data.get('freq'), days: data.getAll('days').map(Number), n: +data.get('n'), nth: +data.get('nth'), weekday: +data.get('weekday'), until: data.get('until') || '', count: +data.get('count') || 0, except: String(data.get('except') || '').split(/[\s,]+/).filter(Boolean) };
    const err = E.validate(n);
    if (err) { $('derr').textContent = err; return; }
    if (o.kind === 'block') n.auto = false;
    closeDialog();
    commit(() => {
      put(n);
      if (n.kind === 'task') kind('block').filter(b => b.taskId === n.id).forEach(b => { if (n.done && !b.done && !E.isPast(b, today(), nowMin())) del(b.id); else if (b.title !== n.title) put({ ...b, title: n.title }); });
    });
  };
}
function fresh(what) {
  const t = today();
  if (what === 'task') return { kind: 'task', title: '', due: addDays(t, 7), mins: 60, priority: 2 };
  if (what === 'holiday') return { kind: 'holiday', name: '', start: t, end: t, noClass: true };
  return { kind: 'event', title: '', where: what === 'class' ? 'school' : 'outside', date: t, start: '16:00', end: '17:00', rec: { freq: 'weekly', days: [E.dow(t)], until: '', count: 0, except: [] } };
}

/* ---- drafts: nothing changes until approved ---- */
function review(title, note, blocks, onApply, replaced = []) {
  const rows = blocks.map((b, i) => `<div class="draft"><label class="chk"><input type="checkbox" data-row="${i}" checked>${esc(b.title)}</label><div class="row"><input type="date" data-f="date" data-i="${i}" value="${b.date}" aria-label="Date"><input type="time" data-f="start" data-i="${i}" value="${b.start}" aria-label="Start"><input type="time" data-f="end" data-i="${i}" value="${b.end}" aria-label="End"></div></div>`).join('');
  openDialog(`<h2>${esc(title)}</h2><div class="sub">${esc(note)}</div>${rows}<div id="derr" class="late" role="alert"></div><div class="row"><button type="submit" class="pri">Approve checked</button><button type="button" data-close>Cancel</button></div>`);
  let warned = false;
  $('dform').oninput = () => { warned = false; };
  $('dform').onsubmit = e => {
    e.preventDefault();
    const picked = [...$('dform').querySelectorAll('[data-row]:checked')].map(c => {
      const i = c.dataset.row, b = { ...blocks[i] };
      $('dform').querySelectorAll(`[data-i="${i}"]`).forEach(el => b[el.dataset.f] = el.value);
      return b;
    });
    if (!picked.length) { $('derr').textContent = 'Check at least one, or press Cancel.'; return; }
    const bad = picked.map(E.validate).find(Boolean);
    if (bad) { $('derr').textContent = bad; return; }
    const ids = new Set([...blocks, ...replaced].map(b => b.id));
    const others = all().filter(x => !ids.has(x.id));
    const clash = picked.find((b, i) => E.conflicts([...others, ...picked.filter((_, j) => j !== i)], b.date, mins(b.start), mins(b.end), b.id).length);
    if (clash && !warned) { warned = true; $('derr').textContent = `${clash.title} on ${niceDate(clash.date)} overlaps something. Fix it, or press Approve again to keep it.`; return; }
    closeDialog(); onApply(picked);
  };
}
function say2(text) { $('planNote').textContent = text; if (!$('buddy').hidden) bubble(text); }
function runPlan() {
  if (!kind('task').some(t => !t.done)) return say2('Add a task with a due date first.');
  const { made, drop, short } = E.plan(all(), prefs, today(), nowMin());
  const warn = short.length ? 'Not enough time for: ' + short.map(x => `${x.t.title} (${hours(x.left)} short)`).join(', ') + '.' : 'Everything fits before its due date.';
  if (!made.length) return say2(short.length ? warn : 'Nothing new to schedule.');
  review('Draft study plan', `${warn} Approving replaces earlier auto-planned upcoming sessions. Edit any time below.`, made, picked => {
    commit(() => { drop.forEach(b => del(b.id)); picked.forEach(put); });
    say2(`Added ${picked.length} study session(s). Press Undo to reverse.`);
  }, drop);
}
function runMove() {
  const { moved, stuck } = E.moveMissed(all(), prefs, today(), nowMin());
  if (!moved.length) return say2(stuck.length ? 'No open slot before the due date. Raise your limits or edit the session by hand.' : 'No missed sessions.');
  review('Move missed sessions', stuck.length ? `${stuck.length} could not be placed before the due date.` : 'Each one goes to the next open slot.', moved, picked => { commit(() => picked.forEach(put)); say2(`Moved ${picked.length} session(s).`); });
}
function runSplit(only) {
  const t = today(), now = nowMin();
  const blocks = only || kind('block').filter(b => !b.done && E.length(b) > 30);
  const { add, remove, stuck } = E.split(all(), prefs, blocks, t, now);
  if (!add.length) return say2(stuck.length ? 'No open time for the missed chunks.' : 'No unfinished sessions longer than 30 minutes.');
  const gone = new Set(remove.map(b => b.id));
  openDialog(`<h2>Split into 30m chunks</h2><div class="sub">${remove.length} session(s) become ${add.length}.${stuck.length ? ` ${stuck.length} could not be placed.` : ''}</div>${add.map(b => `<div class="draft">${esc(b.title)}: ${esc(niceDate(b.date))} ${nice(b.start)}–${nice(b.end)}</div>`).join('')}<div class="row"><button type="submit" class="pri">Approve</button><button type="button" data-close>Cancel</button></div>`);
  $('dform').onsubmit = e => { e.preventDefault(); closeDialog(); commit(() => { gone.forEach(del); add.forEach(put); }); say2('Sessions split.'); };
}
const RUN = { plan: runPlan, move: runMove, split: () => runSplit(), doable: () => say2(weekText()) };
function proposal(drafts, box) {
  const good = drafts.filter(o => !E.validate(o));
  if (!good.length) return;
  const div = document.createElement('div');
  div.className = 'prop';
  div.innerHTML = good.map((o, i) => `<label class="chk"><input type="checkbox" checked value="${i}"><span>${esc(o.kind === 'task' ? `Task: ${o.title}, due ${niceDate(o.due)}` : o.kind === 'holiday' ? `Holiday: ${o.name}, ${niceDate(o.start)}${o.end !== o.start ? ' to ' + niceDate(o.end) : ''}` : `${o.where === 'school' ? 'School' : 'Outside school'}: ${o.title}, ${repeatText(o)} ${nice(o.start)}–${nice(o.end)}`)}</span></label>`).join('') + '<button type="button" class="pri">Approve</button>';
  const btn = div.querySelector('button');
  btn.onclick = () => {
    const picked = [...div.querySelectorAll('input:checked')].map(c => good[c.value]);
    if (!picked.length) return;
    btn.disabled = true; btn.textContent = 'Added';
    commit(() => picked.forEach(o => put({ ...o })));
  };
  box.append(div);
}

/* ---- Study Buddy: scripted, no model, no key ---- */
const IDEAS = {
  study: ['Active recall: close the book, write what you remember, then check.', 'Spaced review: revisit after 1 day, 3 days and 1 week.', 'Pomodoro: 25 minutes of focus, then 5 off.', 'Teach it out loud as if to a classmate.', 'Do a timed practice test before the real one.'],
  Healthcare: ['Look for a HOSA club or ask a counselor about one.', 'Ask local clinics about teen volunteering and age limits.', 'Take a CPR and first aid course.'],
  Sports: ['Try out for a school team.', 'Join a community league.'], Arts: ['Join band, choir, theater or art club.', 'Start a small portfolio project.'],
  Tech: ['Join a robotics or coding club.', 'Build a small website or app.'], Leadership: ['Run for student council.', 'Organize a study group or donation drive.']
};
const MENU = ['Plan my schedule', 'Is my week doable?', 'Move missed', 'Split into 30m', 'Study ideas', 'Activity ideas', 'Today'];
function bubble(text, me) { const d = document.createElement('div'); d.className = 'msg' + (me ? ' me' : ''); d.textContent = text; $('chat').append(d); $('chat').scrollTop = 1e9; return d; }
function say(text, choices = []) {
  bubble(text);
  if (choices.length) {
    const row = document.createElement('div'); row.className = 'row';
    for (const c of choices) { const b = document.createElement('button'); b.type = 'button'; b.textContent = c; b.onclick = () => ask(c); row.append(b); }
    $('chat').append(row);
  }
  $('chat').scrollTop = 1e9;
}
function todayText() {
  const t = today();
  const sched = E.dayItems(all(), t).map(x => `${nice(x.start)} ${x.title}`);
  const tasks = kind('task').filter(x => !x.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.priority - b.priority).slice(0, 3);
  return (sched.length ? 'Today:\n' + sched.join('\n') : 'Nothing scheduled today.') + (tasks.length ? '\n\nWork on these first:\n' + tasks.map((x, i) => `${i + 1}. ${x.title}${x.due ? ' (due ' + niceDate(x.due) + ')' : ''}`).join('\n') : '');
}
function ask(q) {
  q = String(q).trim();
  if (!q) return;
  bubble(q, true); $('ask').value = '';
  try {
    if (/^(menu|help|cancel|stop)$/i.test(q)) return say('What next?', MENU);
    if (/^plan\b/i.test(q)) { say('Here is a draft. Nothing changes until you approve it.'); return runPlan(); }
    if (/doable|realistic|too much/i.test(q)) return say(weekText(), MENU);
    if (/^move|missed/i.test(q)) return runMove();
    if (/^split|chunks/i.test(q)) return runSplit();
    if (/study (idea|tip)|how (do|should) i study/i.test(q)) return say(IDEAS.study.join('\n\n'), MENU);
    if (/^activity ideas|extracurricular/i.test(q)) return say('What interests you?', ['Healthcare', 'Sports', 'Arts', 'Tech', 'Leadership']);
    if (Object.hasOwn(IDEAS, q) && q !== 'study') return say(IDEAS[q].join('\n\n') + '\n\nTo make time, type it like "Volunteering Saturdays 10am to 12pm".', MENU);
    if (/^today\b|what.*(today|first|next)/i.test(q)) return say(todayText(), MENU);
    if (/\d|today|tomorrow|day\b|days\b/i.test(q)) {
      const r = E.fromSentence(q, today());
      if (r.ask) { say(r.ask + ' Send the whole sentence again.'); $('ask').value = q; return; }
      say('Check this, then approve it:'); proposal([r.item], $('chat')); $('chat').scrollTop = 1e9; return;
    }
    say('I can plan, check your week, or add something like "Math test Friday".', MENU);
  } catch (e) { say('Something went wrong with that message. Try different wording.', MENU); }
}
let greeted = false;
function buddy(open) {
  $('buddy').hidden = !open; $('buddyOpen').setAttribute('aria-expanded', String(open));
  if (open && !greeted) { greeted = true; say('Hi! I am your study buddy. I follow set steps, so I cannot answer everything.', MENU); }
}

/* ---- settings: limits ---- */
function fillPrefs() { for (const k in E.DEF) $('p_' + k).value = prefs[k]; }
function setPrefs(n, msg) { commit(() => { prefs = n; prefsAt = Date.now(); }); fillPrefs(); $('prefNote').textContent = msg; }
on('prefs', 'submit', e => {
  e.preventDefault();
  const n = {};
  for (const k in E.DEF) n[k] = k === 'start' || k === 'end' ? $('p_' + k).value : +$('p_' + k).value;
  if (!(mins(n.end) > mins(n.start))) { $('prefNote').textContent = 'Latest time must be after earliest time.'; return; }
  setPrefs(n, 'Saved. Build your plan again to use them.');
});

/* ---- schools: loaded only when Settings opens, cached, custom entry always works ---- */
let schools = null, schoolsLoading = false;
async function getJSON(url) { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }
const usable = d => d && d.states && typeof d.states === 'object';
async function loadSchools() {
  if (schools || schoolsLoading) return;
  schoolsLoading = true;
  const cached = json(store.get('studyPlanner.schools'), null);
  if (usable(cached)) { schools = cached; fillStates(); }
  try {
    let file = './schools-v2.json';
    try { const m = await getJSON('./schools-manifest-v2.json'); if (typeof m.primaryFile === 'string' && /^\.\/[\w-]+\.json$/.test(m.primaryFile)) file = m.primaryFile; } catch (e) {}
    const d = await getJSON(file);
    if (!usable(d)) throw new Error('bad file');
    const changed = JSON.stringify(d) !== JSON.stringify(schools);
    schools = d; store.set('studyPlanner.schools', JSON.stringify(d));
    if (changed) fillStates();
  } catch (e) {
    if (!schools) { $('sState').innerHTML = '<option value="">List unavailable</option>'; $('schoolNote').textContent = 'The school list could not load. Type your school instead.'; }
  }
  schoolsLoading = false;
}
const options = (arr, cur, blank) => `<option value="">${blank}</option>` + arr.map(v => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
const district = () => schools?.states?.[$('sState').value]?.[$('sDistrict').value];
function fillStates() { $('sState').innerHTML = options(Object.keys(schools.states), school?.state, 'Choose a state'); fillDistricts(); $('sCustom').value = school?.custom ? school.name : ''; }
function fillDistricts() { $('sDistrict').innerHTML = options(Object.keys(schools?.states?.[$('sState').value] || {}), school?.district, 'Choose a district'); fillSchools(); }
function fillSchools() { $('sSchool').innerHTML = options(district()?.schools || [], school?.name, 'Choose a school'); }
on('sState', 'change', fillDistricts);
on('sDistrict', 'change', fillSchools);
on('sSave', 'click', () => {
  const custom = $('sCustom').value.trim(), name = custom || $('sSchool').value;
  if (!name) { $('schoolNote').textContent = 'Choose a school or type one.'; return; }
  commit(() => { school = { name, custom: !!custom, state: $('sState').value, district: $('sDistrict').value }; });
  $('schoolNote').textContent = `Saved ${name}. Upload your official calendar below for complete holidays.`;
});
on('sHols', 'click', () => {
  const d = district();
  if (!d?.holidays?.length) { $('schoolNote').textContent = 'Choose a listed district first, or upload your calendar.'; return; }
  openReview(d.holidays.filter(h => E.isDate(h.date)).map(h => ({ date: h.date, label: String(h.label), off: true })), 'Starter dates only, and incomplete (whole breaks are not listed). Compare with your official calendar and tap the missing days.');
});

/* ---- holiday review ---- */
const picked = new Map();
let pickMonth = today().slice(0, 7);
function openReview(days, status) {
  picked.clear();
  for (const d of days) if (d.off) picked.set(d.date, d.label);
  const first = [...picked.keys()].filter(d => d >= today()).sort()[0] || [...picked.keys()].sort()[0] || today();
  pickMonth = first.slice(0, 7);
  const skipped = days.length - days.filter(d => d.off).length;
  $('calStatus').textContent = status + (skipped ? ` ${skipped} dated day(s) did not look like days off, so they are not selected.` : '');
  $('review').hidden = false; drawPick();
  $('review').scrollIntoView({ block: 'nearest' });
}
function drawPick() {
  const first = parse(pickMonth + '-01'), n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  $('mName').textContent = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  $('pick').innerHTML = DOW.map(d => `<span class="sub">${d[0]}</span>`).join('') + '<span></span>'.repeat(first.getDay())
    + Array.from({ length: n }, (_, i) => { const d = pickMonth + '-' + String(i + 1).padStart(2, '0'), sel = picked.has(d); return `<button type="button" data-day="${d}" class="${sel ? 'on' : ''}" aria-pressed="${sel}" aria-label="${esc(niceDate(d))}">${i + 1}</button>`; }).join('');
  const rs = runs();
  $('pickList').innerHTML = rs.map(r => `<label>${esc(niceDate(r.start))}${r.end !== r.start ? ' – ' + esc(niceDate(r.end)) : ''}, ${r.start.slice(0, 4)}<input type="text" data-label="${r.start}|${r.end}" value="${esc(r.name)}" maxlength="60"></label>`).join('') || '<p class="sub">No days selected.</p>';
  $('revSave').textContent = `Save ${picked.size} day(s) off`;
  $('revSave').disabled = !picked.size;
}
function runs() {
  const out = [];
  for (const d of [...picked.keys()].sort()) {
    const last = out[out.length - 1], name = picked.get(d);
    if (last && last.name === name && addDays(last.end, 1) === d) last.end = d; else out.push({ name, start: d, end: d });
  }
  return out;
}
on('pick', 'click', e => { const d = e.target.dataset.day; if (!d) return; if (picked.has(d)) picked.delete(d); else picked.set(d, 'No school'); drawPick(); });
on('pickList', 'change', e => {
  const k = e.target.dataset.label; if (!k) return;
  const [a, b] = k.split('|');
  for (let d = a; d <= b; d = addDays(d, 1)) if (picked.has(d)) picked.set(d, e.target.value.trim() || 'No school');
  drawPick();
});
const shiftMonth = n => { const d = parse(pickMonth + '-01'); d.setMonth(d.getMonth() + n); pickMonth = ymd(d).slice(0, 7); drawPick(); };
on('mPrev', 'click', () => shiftMonth(-1));
on('mNext', 'click', () => shiftMonth(1));
const endReview = msg => { picked.clear(); $('review').hidden = true; $('calPreview').textContent = ''; $('calStatus').textContent = msg; };
on('revCancel', 'click', () => endReview('Nothing was saved.'));
on('revSave', 'click', () => {
  const rs = runs();
  commit(() => {
    for (const r of rs) {
      const same = kind('holiday').find(h => h.start === r.start && h.end === r.end);
      put({ ...(same || {}), kind: 'holiday', name: r.name, start: r.start, end: r.end, noClass: true, noStudy: same?.noStudy || false, src: 'school' });
    }
  });
  endReview(`Saved ${rs.length} holiday(s). School items are hidden on those days. Undo is on the Scheduler tab.`);
});

/* ---- file readers (downloaded only when used) ---- */
const loaded = {};
function script(src) {
  return loaded[src] || (loaded[src] = new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.crossOrigin = 'anonymous'; s.onload = ok;
    s.onerror = () => { delete loaded[src]; s.remove(); no(new Error('Could not download the reader. Check your internet, or paste the text.')); };
    document.head.append(s);
  }));
}
const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/';
async function openPdf(f) {
  await script(CDN + 'pdf.js/3.11.174/pdf.min.js');
  await script(CDN + 'pdf.js/3.11.174/pdf.worker.min.js');
  return pdfjsLib.getDocument({ data: await f.arrayBuffer(), isEvalSupported: false }).promise;
}
async function pdfText(pdf) {
  let text = '';
  for (let i = 1; i <= Math.min(pdf.numPages, 20); i++) {
    const c = await (await pdf.getPage(i)).getTextContent();
    text += c.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('') + '\n';
  }
  return text;
}
async function ocr(source) {
  await script('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
  return (await Tesseract.recognize(source, 'eng')).data.text;
}
async function fileText(f) {
  const n = f.name.toLowerCase();
  if (f.size > 25e6) throw new Error('That file is larger than 25 MB.');
  if (n.endsWith('.docx')) { await script(CDN + 'mammoth/1.6.0/mammoth.browser.min.js'); return (await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value; }
  if (n.endsWith('.pdf')) return pdfText(await openPdf(f));
  if (/\.(txt|md|csv|ics)$/.test(n) || f.type.startsWith('text/')) return f.text();
  throw new Error('Use a calendar (.ics), PDF, Word, text or image file.');
}
let reading = false;
async function readCalendar(f) {
  if (reading) return;
  reading = true;
  const st = $('calStatus'), pre = $('calPreview');
  pre.textContent = ''; $('review').hidden = true; st.textContent = 'Reading…';
  try {
    const n = f ? f.name.toLowerCase() : '';
    let days = [], msg = 'Check these against your official calendar.';
    if (!f) days = E.calendarDays($('calPaste').value, today());
    else if (n.endsWith('.ics') || f.type === 'text/calendar') {
      const r = E.parseICS(await f.text()); days = r.days;
      if (r.repeating) msg += ` ${r.repeating} repeating event(s) show their first date only.`;
    } else if (f.type.startsWith('image/')) {
      const img = new Image(), url = URL.createObjectURL(f);
      img.alt = 'Your calendar'; img.onload = () => URL.revokeObjectURL(url); img.src = url; pre.append(img);
      openReview([], 'Reading the picture. The first time downloads the reader, so it can take a minute…');
      try { days = E.calendarDays(await ocr(f), today()); msg = 'Picture reading makes mistakes and cannot see shading. Check every date and tap missing days.'; }
      catch (e) { msg = 'The picture reader could not run. Tap your days off on the month below.'; }
    } else if (n.endsWith('.pdf')) {
      const pdf = await openPdf(f);
      const pages = [];
      for (let i = 1; i <= Math.min(pdf.numPages, 3); i++) {
        const p = await pdf.getPage(i), v = p.getViewport({ scale: 1.8 }), c = document.createElement('canvas');
        c.width = v.width; c.height = v.height;
        await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
        pages.push(c); pre.append(c);
      }
      days = E.calendarDays(await pdfText(pdf), today());
      if (!days.some(d => d.off)) {
        st.textContent = 'No text holidays found, so reading the page images…';
        try { let text = ''; for (const c of pages) text += await ocr(c) + '\n'; days = days.concat(E.calendarDays(text, today())); msg = 'Read from page images, which makes mistakes. Check every date.'; }
        catch (e) { msg = 'The page images could not be read. Tap your days off on the month below.'; }
      }
    } else days = E.calendarDays(await fileText(f), today());
    openReview(days, days.some(d => d.off) ? msg : 'No days off were recognised. Tap them on the month below. ' + msg);
  } catch (e) { st.textContent = e.message || 'Could not read that file.'; }
  reading = false;
}
on('calFile', 'change', async e => { const f = e.target.files[0]; if (f) await readCalendar(f); e.target.value = ''; });
on('calReadPaste', 'click', () => { if ($('calPaste').value.trim()) readCalendar(null); else $('calStatus').textContent = 'Paste some dates first.'; });
on('calBlank', 'click', () => { $('calPreview').textContent = ''; openReview([], 'Tap each day you have no school.'); });

async function readSheet(f) {
  const st = $('upStatus'), box = $('upProposal');
  box.textContent = ''; st.textContent = 'Reading…';
  try {
    const text = f ? await fileText(f) : $('paste').value;
    const drafts = [];
    for (const line of String(text).split(/\n+/)) {
      const d = E.findDates(line, today());
      const title = E.tidy(d.rest).slice(0, 80);
      if (d.dates.length && title && d.dates[0] >= today() && !E.OFF.test(line)) drafts.push({ kind: 'task', title, due: d.dates[0], mins: 60, priority: 2, done: false });
    }
    st.textContent = drafts.length ? 'Check each line against your sheet, then approve.' : 'No upcoming dated work found. Scanned pages cannot be read here; paste the text instead.';
    proposal(drafts.slice(0, 60), box);
  } catch (e) { st.textContent = e.message || 'Could not read that file.'; }
}
on('file', 'change', async e => { const f = e.target.files[0]; if (f) await readSheet(f); e.target.value = ''; });
on('readPaste', 'click', () => readSheet(null));

/* ---- export, import, example data ---- */
function download(name, blob) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
on('expJson', 'click', () => download(`study-planner-${today()}.json`, new Blob([JSON.stringify({ app: 'study-planner', ...snapshot(), dead: undefined }, null, 2)], { type: 'application/json' })));
on('expIcs', 'click', () => download('study-planner.ics', new Blob([E.toICS(all(), today(), new Date().toISOString().replace(/[-:]|\.\d+/g, ''))], { type: 'text/calendar' })));
on('impJson', 'change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.items)) throw new Error();
    const good = d.items.map(clean).filter(Boolean);
    if (d.items.length && !good.length) throw new Error();
    commit(() => {
      const keep = new Set(good.map(o => o.id));
      [...items.keys()].filter(id => !keep.has(id)).forEach(del);
      good.forEach(put);
      prefs = cleanPrefs(d.prefs); prefsAt = Date.now(); school = d.school || school;
    });
    if (THEMES.some(t => t[0] === d.theme)) { theme = d.theme; save(); setTheme(); }
    fillPrefs();
    $('dataNote').textContent = `Restored ${good.length} item(s)${good.length < d.items.length ? `, skipped ${d.items.length - good.length} invalid` : ''}. Undo is on the Scheduler tab.`;
  } catch (x) { $('dataNote').textContent = 'That is not a Study Planner backup.'; }
  e.target.value = '';
});
on('example', 'change', e => {
  const t = today();
  if (e.target.checked) commit(() => [
    { id: 'ex-math', kind: 'event', where: 'school', title: 'Math (example)', date: t, start: '09:00', end: '10:00', location: 'Room 12', rec: { freq: 'weekly', days: [1, 3, 5], except: [] } },
    { id: 'ex-club', kind: 'event', where: 'outside', title: 'Soccer (example)', date: t, start: '16:00', end: '17:30', rec: { freq: 'weekly', days: [2, 4], except: [] } },
    { id: 'ex-essay', kind: 'task', title: 'Essay draft (example)', course: 'English', due: addDays(t, 6), mins: 180, priority: 1 },
    { id: 'ex-test', kind: 'task', title: 'Unit test review (example)', course: 'Math', due: addDays(t, 4), mins: 90, priority: 2 }
  ].forEach(o => put({ ...o, ex: true })));
  else commit(() => {
    const ex = new Set(all().filter(x => x.ex).map(x => x.id));
    all().filter(x => x.ex || ex.has(x.taskId)).forEach(x => del(x.id));
  });
});

/* ---- focus timer ---- */
let phase = 'focus', left = 25 * 60000, ends = 0, tick = null, wake = null, lastTick = 0;
const full = () => Math.min(180, Math.max(1, +$(phase === 'focus' ? 'fMin' : 'bMin').value || 1)) * 60000;
function drawClock() {
  const s = Math.ceil(left / 1000);
  $('clock').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  $('tStart').textContent = tick ? 'Pause' : left < full() ? 'Resume' : 'Start';
  $('ring').style.setProperty('--p', Math.max(0, 100 - left / full() * 100));
}
function stopTick() { clearInterval(tick); tick = null; if (wake) { Promise.resolve(wake.release()).catch(() => {}); wake = null; } }
function pause(note, at) {
  if (!tick) return;
  left = Math.max(0, ends - (at || Date.now())); stopTick();
  $('timerNote').textContent = note || 'Paused.'; drawClock();
}
async function startTimer() {
  if (tick || document.hidden) return;
  ends = Date.now() + left; lastTick = Date.now();
  tick = setInterval(() => {
    const t = Date.now();
    if (t - lastTick > 5000) return pause('Paused because the device went to sleep. Press Resume.', lastTick);
    lastTick = t; left = Math.max(0, ends - t);
    if (!left) {
      stopTick();
      const was = phase, minutes = full() / 60000;
      phase = was === 'focus' ? 'break' : 'focus'; left = full();
      $('timerNote').textContent = was === 'focus' ? 'Focus done. Take your break.' : 'Break over. Ready for another round?';
      if (was === 'focus' && minutes >= 10) markDay();
      try { navigator.vibrate?.(300); } catch (e) {}
    }
    drawClock();
  }, 250);
  $('timerNote').textContent = phase === 'focus' ? 'Locked in.' : 'On a break.'; drawClock();
  try { const w = await navigator.wakeLock?.request('screen'); if (tick) wake = w; else await w?.release(); } catch (e) {}
}
on('tStart', 'click', () => tick ? pause() : startTimer());
on('tReset', 'click', () => { if (tick) stopTick(); phase = 'focus'; left = full(); $('timerNote').textContent = 'Ready when you are.'; drawClock(); });
for (const id of ['fMin', 'bMin']) on(id, 'change', () => { if (!tick) { left = full(); drawClock(); } });
const leftPage = () => pause('Paused because you left the page. Press Resume.');
document.addEventListener('visibilitychange', () => { if (document.hidden) leftPage(); else render(); });
addEventListener('pagehide', leftPage);

/* ---- distraction checklist ---- */
const CHECKS = [
  ['focus', 'iPhone: Settings → Focus, turn on Do Not Disturb or a Study focus. Android: Digital Wellbeing → Focus mode or Do Not Disturb.'],
  ['limits', 'iPhone: Settings → Screen Time → App Limits or Downtime. Android: Digital Wellbeing → App timers.'],
  ['away', 'Put your phone face down or in another room if you study on a computer.'],
  ['tabs', 'Close tabs and apps you do not need.']
];
function drawChecks() {
  const c = json(store.get('studyPlanner.checks'), {});
  const done = c.date === today() ? c.done || [] : [];
  $('checks').innerHTML = CHECKS.map(([k, t]) => `<label class="chk"><input type="checkbox" data-check="${k}" ${done.includes(k) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('');
}
on('checks', 'change', () => store.set('studyPlanner.checks', JSON.stringify({ date: today(), done: [...$('checks').querySelectorAll(':checked')].map(x => x.dataset.check) })));

/* ---- streak and share card ---- */
const has = d => items.has('day-' + d);
function streakCount() { const t = today(); let d = has(t) ? t : addDays(t, -1), n = 0; while (has(d)) { n++; d = addDays(d, -1); } return n; }
function markDay() { const id = 'day-' + today(); if (!items.has(id)) { put({ id, kind: 'day' }); save(); render(); } }
function drawStreak() {
  const t = today(), n = streakCount();
  $('streakNum').textContent = n;
  $('streakNote').textContent = has(t) ? 'Today counts.' : 'Finish a focus round of 10 minutes or more, or save a time-lapse, to count today.';
  $('dots').innerHTML = Array.from({ length: 7 }, (_, i) => { const d = addDays(t, i - 6); return `<span class="${has(d) ? 'on' : ''}" title="${esc(niceDate(d))}${has(d) ? ': done' : ''}">${DOW[E.dow(d)][0]}</span>`; }).join('');
}
on('cardMake', 'click', () => {
  const c = $('card'), g = c.getContext('2d'), n = streakCount(), t = today();
  if (!g) return;
  const css = getComputedStyle(document.documentElement), v = k => css.getPropertyValue(k).trim();
  g.fillStyle = v('--bg'); g.fillRect(0, 0, 1080, 1350);
  const grad = g.createRadialGradient(540, 520, 40, 540, 520, 620);
  grad.addColorStop(0, v('--accent')); grad.addColorStop(1, v('--bg'));
  g.globalAlpha = .35; g.fillStyle = grad; g.fillRect(0, 0, 1080, 1350); g.globalAlpha = 1;
  g.fillStyle = v('--ink'); g.textAlign = 'center';
  g.font = '700 400px system-ui, sans-serif'; g.fillText(String(n), 540, 680);
  g.font = '600 72px system-ui, sans-serif'; g.fillText('day study streak', 540, 820);
  for (let i = 0; i < 7; i++) { g.beginPath(); g.arc(180 + i * 120, 1010, 40, 0, Math.PI * 2); g.fillStyle = has(addDays(t, i - 6)) ? v('--accent') : v('--mute'); g.globalAlpha = has(addDays(t, i - 6)) ? 1 : .3; g.fill(); }
  g.globalAlpha = 1; g.fillStyle = v('--mute'); g.font = '500 40px system-ui, sans-serif'; g.fillText('Study Planner', 540, 1240);
  c.hidden = false; $('cardShare').hidden = false;
});
async function shareOrSave(blob, name) {
  try {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  download(name, blob);
}
on('cardShare', 'click', () => $('card').toBlob(b => { if (b) shareOrSave(b, 'study-streak.png'); }, 'image/png'));

/* ---- time-lapse ---- */
function videoDB() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('planner-videos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('v', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function vop(mode, fn) {
  const db = await videoDB();
  return new Promise((ok, no) => {
    const t = db.transaction('v', mode), q = fn(t.objectStore('v'));
    t.oncomplete = () => { db.close(); ok(q.result); };
    t.onerror = t.onabort = () => { db.close(); no(t.error); };
  });
}
const ext = type => type.includes('mp4') ? 'mp4' : type.includes('quicktime') ? 'mov' : 'webm';
const mb = b => (b / 1048576).toFixed(1) + ' MB';
let urls = [];
async function meter(videoBytes) {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    $('meter').value = quota ? usage / quota : 0;
    $('meterNote').textContent = `Videos: ${mb(videoBytes)}. This site uses ${mb(usage)} of about ${mb(quota)} allowed.`;
  } catch (e) { $('meter').value = 0; $('meterNote').textContent = `Videos: ${mb(videoBytes)}.`; }
}
async function gallery() {
  let list;
  try { list = await vop('readonly', s => s.getAll()); } catch (e) { $('recNote').textContent = 'This browser cannot store videos (private browsing blocks it). You can still download them.'; return; }
  urls.forEach(URL.revokeObjectURL); urls = [];
  const box = $('vids'); box.textContent = '';
  for (const v of list.sort((a, b) => b.at - a.at)) {
    const u = URL.createObjectURL(v.blob); urls.push(u);
    const div = document.createElement('div');
    div.innerHTML = `<video controls playsinline preload="metadata" src="${u}"></video><div class="row"><span class="sub">${esc(niceDate(v.date))} · ${mb(v.blob.size)}</span><button type="button">Save / share</button><button type="button">Delete</button></div>`;
    const [save_, delete_] = div.querySelectorAll('button');
    save_.onclick = () => shareOrSave(v.blob, `study-${v.date}.${ext(v.blob.type)}`);
    delete_.onclick = async () => {
      if (!delete_.dataset.sure) { delete_.dataset.sure = '1'; delete_.textContent = 'Tap again'; return; }
      try { await vop('readwrite', s => s.delete(v.id)); } catch (e) {}
      gallery();
    };
    box.append(div);
  }
  meter(list.reduce((s, v) => s + v.blob.size, 0));
}
async function keepVideo(blob) {
  try { await vop('readwrite', s => s.put({ id: uid(), at: Date.now(), date: today(), blob })); }
  catch (e) { $('recNote').textContent = 'Could not store the video. Storage may be full; download it instead.'; return false; }
  try { await navigator.storage?.persist?.(); } catch (e) {}
  markDay(); gallery(); return true;
}
on('vidFile', 'change', async e => {
  const f = e.target.files[0]; if (!f) return;
  if (!f.type.startsWith('video/')) $('recNote').textContent = 'Choose a video file.';
  else if (await keepVideo(f)) $('recNote').textContent = 'Video added.';
  e.target.value = '';
});
let cam = null, frames = [], bytes = 0, grab = null, facing = 'user', busy = false;
const stopTracks = () => cam?.getTracks().forEach(t => t.stop());
async function openCam() {
  stopTracks();
  cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: +$('capRes').value } }, audio: false });
  $('live').srcObject = cam; $('live').hidden = false;
  await $('live').play();
}
function closeCam() { clearInterval(grab); grab = null; stopTracks(); cam = null; $('live').srcObject = null; $('live').hidden = true; }
function snap() {
  const v = $('live');
  if (document.hidden || !v.videoWidth) return;
  const c = document.createElement('canvas');
  c.width = +$('capRes').value; c.height = Math.round(c.width * v.videoHeight / v.videoWidth / 2) * 2;
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  c.toBlob(b => {
    if (!b || !grab) return;
    frames.push(b); bytes += b.size;
    $('recNote').textContent = `Recording: ${frames.length} pictures, ${mb(bytes)}.`;
    if (frames.length >= +$('capMin').value * 30 || bytes > 150 * 1048576) finish('Limit reached. ');
  }, 'image/jpeg', .7);
}
on('recStart', 'click', async () => {
  if (busy || grab) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream || !navigator.mediaDevices?.getUserMedia) { $('recNote').textContent = 'This browser cannot record. Add a video from your camera app instead.'; return; }
  busy = true;
  try { await openCam(); frames = []; bytes = 0; grab = setInterval(snap, 2000); $('recStart').hidden = true; $('recStop').hidden = false; $('recNote').textContent = 'Recording. Keep this page open.'; }
  catch (e) { closeCam(); $('recNote').textContent = 'Camera blocked or unavailable. Allow camera access for this site, then try again.'; }
  busy = false;
});
on('recFlip', 'click', async () => {
  facing = facing === 'user' ? 'environment' : 'user';
  if (cam) try { await openCam(); } catch (e) { $('recNote').textContent = 'That camera is not available.'; }
});
async function encode(list) {
  const first = await createImageBitmap(list[0]), c = document.createElement('canvas');
  c.width = first.width; c.height = first.height;
  const g = c.getContext('2d'); g.drawImage(first, 0, 0); first.close();
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(c.captureStream(30), type ? { mimeType: type } : {}), parts = [];
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  const done = new Promise((ok, no) => { rec.onstop = ok; rec.onerror = no; });
  rec.start(500);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  for (const b of list) {
    if (document.hidden) { rec.pause(); while (document.hidden) await wait(500); rec.resume(); }
    const im = await createImageBitmap(b); g.drawImage(im, 0, 0, c.width, c.height); im.close();
    await wait(80);
  }
  await wait(200); rec.stop(); await done;
  return new Blob(parts, { type: (rec.mimeType || type || 'video/webm').split(';')[0] });
}
async function finish(prefix = '') {
  if (!grab) return;
  closeCam(); $('recStop').hidden = true;
  if (frames.length < 15) { $('recNote').textContent = 'Too short. Record at least 30 seconds.'; frames = []; $('recStart').hidden = false; return; }
  busy = true;
  $('recNote').textContent = `${prefix}Making your video (about ${Math.ceil(frames.length * .09)} seconds). Keep this page open.`;
  try {
    const blob = await encode(frames);
    $('recNote').textContent = 'Video ready. ';
    for (const [label, fn] of [['Keep on this device', async b => { if (await keepVideo(blob)) { $('recNote').textContent = 'Kept. Today counts toward your streak.'; } else b.disabled = false; }],
      ['Download / share', async b => { await shareOrSave(blob, `study-${today()}.${ext(blob.type)}`); markDay(); b.disabled = false; }],
      ['Discard', () => { $('recNote').textContent = 'Discarded.'; }]]) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.onclick = () => { b.disabled = true; fn(b); };
      $('recNote').append(b, ' ');
    }
  } catch (e) { $('recNote').textContent = 'Could not make the video on this device.'; }
  frames = []; busy = false; $('recStart').hidden = false;
}
on('recStop', 'click', () => finish());

/* ---- Live Transfer: direct connection between your own devices (PeerJS) ---- */
let peer = null, link = null;
const note = t => { $('pairNote').textContent = t; };
const state = () => ({ items: all().filter(x => !PASSIVE.includes(x.kind)), dead, prefs, prefsAt });
function send() { if (link?.open) try { link.send(state()); } catch (e) {} }
function merge(s) {
  if (!s || !Array.isArray(s.items)) return false;
  let changed = false;
  for (const [id, at] of Object.entries(s.dead || {})) {
    if (!ID.test(id) || !Number.isFinite(at) || at <= (dead[id] || 0)) continue;
    dead[id] = at; changed = true;
    const mine = items.get(id); if (mine && (mine.u || 0) <= at) items.delete(id);
  }
  for (const raw of s.items.slice(0, 5000)) {
    const o = clean(raw); if (!o || PASSIVE.includes(o.kind)) continue;
    const mine = items.get(o.id);
    if (dead[o.id] && dead[o.id] >= (o.u || 0)) continue;
    if (!mine || (o.u || 0) > (mine.u || 0)) { items.set(o.id, o); changed = true; }
  }
  if (s.prefsAt > prefsAt) { prefs = cleanPrefs(s.prefs); prefsAt = s.prefsAt; changed = true; fillPrefs(); }
  if (changed) { save(); render(); }
  return changed;
}
const connected = 'Connected. Keep both devices open while they sync.';
async function newPeer(id) {
  await script('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js');
  peer?.destroy(); link = null;
  peer = id ? new Peer(id) : new Peer();
  await new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error('timeout')), 15000);
    peer.on('open', () => { clearTimeout(timer); ok(); });
    peer.on('error', e => {
      clearTimeout(timer);
      note(e.type === 'peer-unavailable' ? 'No device is showing that code. Check it and keep that page open.' : 'Could not connect. Some school networks block this; use JSON export instead.');
      no(e);
    });
  });
}
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
on('showCode', 'click', async () => {
  note('Making a code…');
  let code;
  try {
    code = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => ABC[n % 32]).join('');
    await newPeer('studyplan-' + code);
  } catch (e) { note('Could not start Live Transfer. Check your internet or use JSON export.'); return; }
  $('myCode').textContent = code.slice(0, 4) + '-' + code.slice(4); note('Type this code on your other device.');
  peer.on('connection', c => {
    const box = $('pairAsk');
    box.innerHTML = '<b>A device wants to connect. Is it yours?</b> <button type="button" class="pri">Allow</button><button type="button">Deny</button>';
    const [yes, no] = box.querySelectorAll('button');
    yes.onclick = () => {
      box.textContent = ''; $('myCode').textContent = ''; link?.close(); link = c;
      const ready = () => { note(connected); send(); };
      c.on('data', d => { if (c === link && merge(d)) send(); });
      c.on('close', () => { if (c === link) note('Disconnected.'); });
      if (c.open) ready(); else c.on('open', ready);
    };
    no.onclick = () => { box.textContent = ''; c.close(); };
  });
});
on('joinCode', 'click', async () => {
  const code = $('theirCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 8) { note('The code has 8 letters and numbers.'); return; }
  note('Connecting…');
  try {
    await newPeer();
    /* our data is only sent after the other device allows, by replying with its own */
    const c = peer.connect('studyplan-' + code, { reliable: true }); link = c;
    let sent = false;
    c.on('open', () => note('Now press Allow on the other device.'));
    c.on('data', d => { if (c !== link) return; if (merge(d) || !sent) send(); sent = true; note(connected); });
    c.on('close', () => { if (c === link) note(sent ? 'Disconnected.' : 'The other device declined or closed.'); });
  } catch (e) { note('Could not connect. Check the code and internet, or use JSON export.'); }
});

/* ---- global events ---- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-edit],[data-add],[data-tab],[data-run],[data-preset],[data-skin],[data-close]');
  if (!el) return;
  const d = el.dataset;
  if (d.close !== undefined) closeDialog();
  else if (d.edit) { const o = items.get(d.edit); if (o) edit(o, d.date); }
  else if (d.add) edit(fresh(d.add));
  else if (d.tab) show(d.tab);
  else if (d.run) RUN[d.run]();
  else if (d.preset) setPrefs({ ...PRESETS[d.preset] }, 'Preset applied. Adjust anything, then build your plan.');
  else if (d.skin) { theme = d.skin; setTheme(); save(); }
});
on('taskList', 'change', e => {
  const t = items.get(e.target.dataset.done); if (!t) return;
  commit(() => {
    put({ ...t, done: e.target.checked });
    if (e.target.checked) kind('block').filter(b => b.taskId === t.id && !b.done && !E.isPast(b, today(), nowMin())).forEach(b => del(b.id));
  });
});
on('prev', 'click', () => { offset--; render(); });
on('next', 'click', () => { offset++; render(); });
on('now', 'click', () => { offset = 0; render(); });
on('view', 'click', () => { dayView = !dayView; offset = 0; render(); });
on('undo', 'click', undo);
on('buddyOpen', 'click', () => buddy($('buddy').hidden));
on('buddyClose', 'click', () => buddy(false));
on('askForm', 'submit', e => { e.preventDefault(); ask($('ask').value); });
on('ask', 'keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask($('ask').value); } });
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('dlg').open) buddy(false); });
addEventListener('storage', e => { if (e.key === KEY && e.newValue) { const s = json(e.newValue, null); if (s) { apply(s); undos.length = 0; setTheme(); fillPrefs(); render(); } } });
addEventListener('hashchange', () => show(location.hash.slice(1)));

/* ---- boot ---- */
load(); setTheme(); fillPrefs(); render(); drawClock(); show(location.hash.slice(1));
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
