/* Jot-It! — a calm pixel helper for forgetful brains.
   Everything is saved on this device (localStorage). In the iPhone app, reminders are scheduled by iOS
   itself (jotitNotify bridge), so they fire with the app closed. */
(() => {
'use strict';

/* ---------------- storage ---------------- */
const KEY = 'jotit.v1';
const DEFAULTS = {
  jots: [], items: [], events: [], routines: [], runs: [], week: [], planLib: [], doneKeys: {}, seeded: '', canvas: { connected: false, items: [], fetched: 0, done: [] }, places: [], eta: {}, wall: { spots: [], iw: 0, ih: 0 },
  leave: { list: ['Keys', 'Wallet', 'Charger', 'ID card', 'Headphones'], day: '', checked: [] },
  dismissed: [], restUntil: 0, run: null, focus: null, notifyAsked: false,
  settings: { startNotAt: true, showFree: true, suggestGaps: true, waitingCheck: true, showRealTime: false,
    buffer: 10, headsUp: 10, nudgeEvery: 3, quiet: true, quietStart: '23:30', quietEnd: '07:00',
    ink: '#b4b4b4', accent: '#ffd23f', haptics: true, brain: 'auto', shake: true, calm: true, noClock: false, travelMode: 'drive' }
};
const load = () => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && typeof s === 'object') return { ...structuredClone(DEFAULTS), ...s, settings: { ...DEFAULTS.settings, ...(s.settings || {}) }, leave: { ...DEFAULTS.leave, ...(s.leave || {}) } };
  } catch (e) {}
  return structuredClone(DEFAULTS);
};
const S = load();
let saveT = 0;
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
  clearTimeout(saveT); saveT = setTimeout(syncReminders, 300);
}
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

/* ---------------- time helpers ---------------- */
const MIN = 60000;
const now = () => Date.now();
const dayKey = (t = now()) => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
const at = (hhmm, base = now()) => { const [h, m] = String(hhmm).split(':').map(Number); const d = new Date(base); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); };
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const clock = t => { const d = new Date(t); let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + ap; };
const clockShort = t => clock(t).replace(' AM', 'a').replace(' PM', 'p');
const dur = ms => { const m = Math.max(0, Math.round(ms / MIN)); if (m < 60) return m + ' MIN'; const h = Math.floor(m / 60), r = m % 60; return h + 'H' + (r ? ' ' + r + 'M' : ''); };
const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const median = a => { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const dayName = t => ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date(t).getDay()];
const inQuiet = t => {
  if (!S.settings.quiet) return false;
  const m = new Date(t).getHours() * 60 + new Date(t).getMinutes();
  const [a, b] = [S.settings.quietStart, S.settings.quietEnd].map(x => { const [h, mm] = x.split(':').map(Number); return h * 60 + mm; });
  return a > b ? (m >= a || m < b) : (m >= a && m < b);
};

/* ---------------- native bridge ---------------- */
const MH = window.webkit?.messageHandlers;
const NATIVE = !!MH?.jotitNotify;
const brainCall = (op, body = {}) => { try { return Promise.resolve(MH.jotitBrain.postMessage({ op, ...body })); } catch (e) { return Promise.resolve(null); } };
const canvasCall = (op, body = {}) => { try { return Promise.resolve(MH.jotitCanvas.postMessage({ op, ...body })); } catch (e) { return Promise.resolve(null); } };
const placesCall = (op, body = {}) => { try { return Promise.resolve(MH.jotitPlaces.postMessage({ op, ...body })); } catch (e) { return Promise.resolve(null); } };
const native = (op, body = {}) => { try { return Promise.resolve(MH.jotitNotify.postMessage({ op, ...body })); } catch (e) { return Promise.resolve(null); } };
function haptic(kind = 'selection') {
  if (!S.settings.haptics) return;
  try { MH?.jotitHaptics?.postMessage(kind); } catch (e) {}
  try { if (!MH) navigator.vibrate?.(kind === 'selection' ? 6 : 14); } catch (e) {}
}

/* ---------------- routines: effective start, gradual shifting ---------------- */
// A routine may be shifting slowly from one time to another: 15 min every N days.
function routineTime(r, day = now()) {
  const own = r.at?.[new Date(day).getDay()];   // a different start on some days (e.g. early class)
  if (own) return own;
  if (!r.shift) return r.time;
  const { from, to, step = 15, every = 4, since } = r.shift;
  const days = Math.max(0, Math.floor((at('12:00', day) - at('12:00', since)) / 864e5));
  let f = at(from, day), tt = at(to, day);
  // treat times after midnight as late night (e.g. 1:30 AM belongs to the evening before)
  if (f - tt > 12 * 36e5) tt += 864e5; else if (tt - f > 12 * 36e5) f += 864e5;
  const n = Math.floor(days / every), dir = Math.sign(tt - f), moved = Math.min(Math.abs(tt - f), n * step * MIN);
  return hhmm(f + dir * moved);
}
const shiftStep = r => {
  if (!r.shift) return null;
  const { from, to, step = 15, every = 4, since } = r.shift;
  let f = at(from), tt = at(to); if (Math.abs(f - tt) > 12 * 36e5) { if (f > tt) tt += 864e5; else f += 864e5; }
  const total = Math.max(1, Math.ceil(Math.abs(tt - f) / (step * MIN)));
  const days = Math.max(0, Math.floor((at('12:00') - at('12:00', since)) / 864e5));
  return { i: Math.min(total, Math.floor(days / every) + 1), total, done: Math.floor(days / every) >= total };
};
const routineToday = (r, day = now()) => (r.days || [0, 1, 2, 3, 4, 5, 6]).includes(new Date(day).getDay());
const routineMins = r => r.steps.reduce((a, s) => a + (+s.mins || 0), 0);
const ranToday = r => S.runs.some(x => x.rid === r.id && x.day === dayKey() && x.finished);

/* ---------------- live travel time (Apple Maps, in the iPhone app) ---------------- */
const placeOf = id => S.places.find(p => p.id === id) || null;
const etaKey = (from, to) => (from || 'here') + '>' + to + ':' + (S.settings.travelMode || 'drive');
function liveMins(from, to) {
  if (!to || !placeOf(to)) return null;
  const e = S.eta[etaKey(from, to)]; if (!e || e.mins == null) return null;
  if (now() - e.t > (from ? 6 * 36e5 : 20 * MIN)) return null;
  return Math.ceil(e.mins) + (S.settings.travelMode === 'drive' ? 3 : 0);   // a few minutes to park / get in
}
let etaRunning = false, etaLast = 0;
async function updateEtas(force) {
  if (!MH?.jotitPlaces || etaRunning || (!force && now() - etaLast < 4 * MIN)) return;
  etaRunning = true; etaLast = now(); let changed = false;
  try {
    const want = starts().filter(x => x.place && placeOf(x.place) && x.startBy < now() + 8 * 36e5).slice(0, 4);
    for (const x of want) {
      const key = etaKey(x.fromPlace, x.place), old = S.eta[key];
      if (!force && old && now() - old.t < (x.fromPlace ? 6 * 36e5 : 10 * MIN)) continue;
      const to = placeOf(x.place), from = x.fromPlace ? placeOf(x.fromPlace) : null;
      const r = await placesCall('eta', { to: { lat: to.lat, lng: to.lng }, from: from ? { lat: from.lat, lng: from.lng } : null, mode: S.settings.travelMode || 'drive' });
      if (r && r.mins != null) { S.eta[key] = { mins: r.mins, t: now() }; changed = true; }
    }
  } finally { etaRunning = false; }
  if (changed) { save(); if (['today', 'home'].includes(top().s)) render(); }
}

/* ---------------- your day: fixed week + plug-in plans + one-offs ---------------- */
// Everything with a time on a given day, as dated items. Plug-in plans can hang off the end of something
// ("after work"): you leave when that ends, so there's no separate getting-ready time.
function dayItems(day) {
  const dow = new Date(day).getDay(), dk = dayKey(day), out = [];
  const tr = (from, to, fallback) => { const m = liveMins(from, to); return m == null ? [+fallback || 0, false] : [m, true]; };
  for (const w of S.week) if ((w.days || []).includes(dow)) {
    const [travel, live] = tr('', w.place, w.travel);
    out.push({ kind: 'week', id: w.id, key: 'wk:' + w.id + ':' + dk, name: w.name, type: w.type, at: at(w.start, day), end: at(w.end, day), prep: +w.prep || 0, travel, live, place: w.place || '' });
  }
  // plug-ins: ones that follow a fixed thing first, then ones that follow "my last thing" (e.g. Go home)
  for (const p of [...S.planLib.filter(x => x.after !== 'last'), ...S.planLib.filter(x => x.after === 'last')]) {
    if (!((p.on && (p.days || []).includes(dow)) || (p.plugged || []).includes(dk))) continue;
    let t = at(p.time || '12:00', day), after = null;
    if (p.after === 'last') { after = out.filter(x => x.kind !== 'event').reduce((a, x) => (!a || x.end > a.end ? x : a), null); if (!after) continue; }
    else if (p.after) { after = out.find(x => x.kind === 'week' && x.id === p.after); if (!after) continue; }
    const fromPlace = after?.place || '', [travel, live] = tr(fromPlace, p.place, p.travel);
    if (after) t = after.end + travel * MIN;
    out.push({ kind: 'plan', id: p.id, key: 'pl:' + p.id + ':' + dk, name: p.name, at: t, end: t + (+p.mins || 30) * MIN, prep: after ? 0 : +p.prep || 0, travel, live, place: p.place || '', fromPlace, after: after ? after.name : '' });
  }
  for (const e of S.events) if (!e.readied && dayKey(e.at) === dk) {
    const [travel, live] = tr('', e.place, e.travel);
    out.push({ kind: 'event', id: e.id, key: 'ev:' + e.id + ':' + dk, name: e.name, at: e.at, end: e.at + (+e.mins || 60) * MIN, prep: +e.prep || 0, travel, live, place: e.place || '' });
  }
  return out.filter(x => !S.doneKeys[x.key]).sort((a, b) => a.at - b.at);
}
const lower = n => String(n || '').toLowerCase();
const busyNow = (t = now()) => dayItems(t).find(x => x.at <= t && t < x.end) || null;
function starts(from = now()) {
  const out = [], buf = +S.settings.buffer || 0;
  for (const d of [0, 1]) {
    const day = from + d * 864e5;
    for (const x of dayItems(day)) {
      if (x.at <= from - 30 * MIN) continue;
      const lead = x.after ? x.travel : x.prep + x.travel + buf, startBy = x.at - lead * MIN;
      const label = x.after ? 'head out to ' + lower(x.name).replace(/^(go |head )/, '') : x.prep ? 'get ready for ' + lower(x.name) : x.travel ? 'head out to ' + lower(x.name) : 'start ' + lower(x.name);
      out.push({ ...x, label, startBy, leaveBy: x.at - (x.travel + (x.after ? 0 : buf)) * MIN, buf });
    }
    for (const r of S.routines) {
      if (!routineToday(r, day) || (d === 0 && ranToday(r))) continue;
      const t = at(routineTime(r, day), day);
      if (t < from - 60 * MIN) continue;
      out.push({ kind: 'routine', id: r.id, key: 'rt:' + r.id + ':' + dayKey(day), label: 'start ' + lower(r.name) + ' routine', name: r.name, startBy: t, at: r.doneBy ? at(r.doneBy, day) : t + routineMins(r) * MIN });
    }
  }
  return out.sort((a, b) => a.startBy - b.startBy);
}
const nextStart = () => starts().find(s => s.startBy > now() - 15 * MIN) || null;
const dueSoon = (days = 7) => (S.canvas.items || []).filter(i => !i.submitted && !S.canvas.done.includes(i.id) && i.due > now() - 2 * 864e5 && i.due < now() + days * 864e5).sort((a, b) => a.due - b.due);
const dueText = t => { const d = Math.floor((at('00:00', t) - at('00:00')) / 864e5); return (d < 0 ? 'was due ' : d === 0 ? 'due today ' : d === 1 ? 'due tomorrow ' : 'due ' + dayName(t) + ' ') + clockShort(t); };
const dueJots = () => S.jots.filter(j => !j.done && j.remindAt && j.remindAt <= now()).sort((a, b) => a.remindAt - b.remindAt);
const openTodos = () => S.jots.filter(j => !j.done && j.kind !== 'idea');
function suggestion(freeMs, skip = 0) {
  const work = dueSoon(4).filter(i => 30 * MIN <= freeMs - 5 * MIN).map(i => ({ id: 'cv:' + i.id, text: 'Work on ' + i.title, est: 30, remindAt: i.due, cv: i }));
  const fits = [...work, ...openTodos().filter(j => (+j.est || 15) * MIN <= freeMs - 5 * MIN).sort((a, b) => (a.remindAt || a.created) - (b.remindAt || b.created))];
  return fits.length ? fits[skip % fits.length] : null;
}

/* ---------------- reminders: rebuilt from scratch on every change ---------------- */
function buildSchedule() {
  const out = [], set = S.settings, t0 = now(), horizon = t0 + 36 * 36e5, every = Math.max(1, +set.nudgeEvery || 3);
  const add = (n) => { if (n.at > t0 + 5000 && n.at < horizon && !(n.soft && inQuiet(n.at))) out.push(n); };
  const repeats = (base, count) => { for (let k = 1; k <= count; k++) add({ ...base, id: base.group + ':' + k, at: base.at + k * every * MIN, firm: k >= 2, body: base.again || base.body }); };
  for (const s of starts(t0)) {
    const timed = s.kind !== 'routine';
    const when = timed ? s.name + (set.showRealTime || !set.startNotAt ? ' at ' + clock(s.at) : '') : s.name;
    const group = s.key;
    const head = s.label.charAt(0).toUpperCase() + s.label.slice(1);
    if (set.headsUp > 0) add({ id: group + ':h', group, at: s.startBy - set.headsUp * MIN, title: 'In ' + set.headsUp + ' min: ' + s.label,
      body: timed ? (set.startNotAt && !set.showRealTime ? 'For ' + s.name + '. You don’t need to watch the clock.' : 'For ' + when + '.') : 'Routine · ' + s.name });
    const base = { id: group + ':0', group, at: s.startBy, title: head + ' now', actions: true,
      body: timed ? (s.prep + s.travel ? (s.prep + s.travel) + ' min until ' + (s.travel ? 'you leave.' : 'it starts.') : when) : routineFirst(s.id),
      again: timed ? 'Still need to ' + s.label + '. Tap Done once you have.' : 'Still going? Tap Done when you’ve started.' };
    add(base); repeats(base, 4);
  }
  for (const j of S.jots) {
    if (j.done || !j.remindAt) continue;
    const base = { id: 'jot:' + j.id + ':0', group: 'jot:' + j.id, at: j.remindAt, title: j.text.slice(0, 60), body: 'From your jots. Done, or snooze?', actions: true, soft: true, again: 'Still on your list: tap Done or Snooze.' };
    add(base); repeats(base, 2);
  }
  for (const i of dueSoon(3)) {
    const g = 'cv:' + i.id, course = i.course ? i.course + ' · ' : '';
    add({ id: g + ':d', group: g, at: i.due - 24 * 36e5, title: 'Due tomorrow: ' + i.title.slice(0, 50), body: course + 'Due ' + clock(i.due) + '. Plug it into some free time today?', actions: true });
    add({ id: g + ':3', group: g, at: i.due - 3 * 36e5, title: 'Due in 3 hours: ' + i.title.slice(0, 50), body: course + 'Due ' + clock(i.due) + '.', actions: true, firm: true });
  }
  // "Still waiting?" check-ins during free time before the next start
  const nx = nextStart();
  if (set.suggestGaps && set.waitingCheck && nx && S.restUntil < t0) {
    for (let k = 1; k <= 3; k++) {
      const t = t0 + k * 20 * MIN;
      if (t > nx.startBy - (set.headsUp + 5) * MIN) break;
      if (busyNow(t)) continue;
      const free = nx.startBy - t, fit = suggestion(free);
      add({ id: 'wait:' + k, group: 'wait', at: t, soft: true, title: 'Still waiting? ' + dur(free).toLowerCase() + ' free',
        body: fit ? '“' + fit.text.slice(0, 40) + '” fits. Or rest on purpose.' : 'Rest on purpose, or one small thing.' });
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 60);
}
function routineFirst(id) { const r = S.routines.find(x => x.id === id); return r?.steps[0] ? 'First: ' + r.steps[0].name : 'Routine'; }
let lastSig = '', lastWidget = '';
// the widgets get what's coming up; they work out the minute-by-minute "free for…" themselves
function widgetSnapshot() {
  const t0 = now(), items = [...dayItems(t0), ...dayItems(t0 + 864e5)];
  return { made: t0, accent: S.settings.accent, ink: S.settings.ink,
    starts: starts(t0).slice(0, 40).map(x => ({ label: x.label, name: x.name, startBy: x.startBy, leaveBy: x.leaveBy ?? x.startBy, at: x.at, kind: x.kind })),
    items: items.map(x => ({ name: x.name, type: x.type || x.kind, at: x.at, end: x.end })),
    due: dueSoon(7).slice(0, 5).map(i => ({ title: i.title, course: i.course || '', due: i.due })) };
}
function syncWidget(force) {
  if (!NATIVE) return;
  const snap = widgetSnapshot(), sig = JSON.stringify({ ...snap, made: 0 });
  if (!force && sig === lastWidget) return; lastWidget = sig;
  native('widget', { data: snap });
}
function syncReminders() {
  syncWidget();
  if (!NATIVE) return;
  const list = buildSchedule(), sig = JSON.stringify(list);
  if (sig === lastSig) return; lastSig = sig;
  native('schedule', { items: list });
}
// done/snooze tapped on a notification (while the app was closed or open)
function applyAction(group, action) {
  if (!group) return;
  const [kind, id] = group.split(':');
  if (kind === 'cv' && action !== 'snooze') { if (!S.canvas.done.includes(id)) S.canvas.done.push(id); }
  if (kind === 'jot') { const j = S.jots.find(x => x.id === id); if (j) { if (action === 'snooze') j.remindAt = now() + 10 * MIN; else j.done = now(); } }
  if (['ev', 'wk', 'pl'].includes(kind) && action !== 'snooze') S.doneKeys[group] = now();
  if (kind === 'rt' && action !== 'snooze') { const r = S.routines.find(x => x.id === id); if (r && !S.run) startRun(r, false); }
  save(); render();
}
window.jotitAction = (group, action) => applyAction(group, action);

/* ---------------- views ---------------- */
const view = document.getElementById('view'), titleEl = document.getElementById('title'), toastEl = document.getElementById('toast');
const stack = [{ s: 'home' }];
const top = () => stack[stack.length - 1];
function go(s, p = {}) { stack.push({ s, ...p }); haptic('selection'); render(true); }
function back() { if (stack.length > 1) { stack.pop(); render(true); } }
function home() { stack.length = 1; stack[0].focus = 0; render(true); }
function toast(t) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.classList.remove('on'), 1900); }

const win = (title, body, right = '') => `<div class="win"><div class="wh"><span>${title}</span>${right ? `<span class="r">${right}</span>` : ''}</div><div class="wb">${body}</div></div>`;
const btn = (label, act, arg = '', cls = '') => `<button class="btn ${cls}" data-f data-act="${act}" data-arg="${esc(arg)}">${label}</button>`;

const SCREENS = {};
const ACT = {};

/* pixel icons: 8x8 art drawn as crisp squares in the text colour */
const ART = {
  clock: ['..####..', '.#....#.', '#..#...#', '#..#...#', '#..###.#', '#......#', '.#....#.', '..####..'],
  plus: ['...##...', '...##...', '...##...', '########', '########', '...##...', '...##...', '...##...'],
  list: ['##.#####', '........', '##.#####', '........', '##.#####', '........', '##.#####', '........'],
  find: ['.####...', '#....#..', '#....#..', '#....#..', '.####...', '....##..', '.....##.', '......##'],
  cal: ['.#....#.', '########', '#......#', '########', '#.#.#.##', '#......#', '#.#.#..#', '########'],
  gear: ['...##...', '.#.##.#.', '..####..', '###..###', '###..###', '..####..', '.#.##.#.', '...##...'],
  back: ['....#...', '...##...', '..###...', '.####...', '..###...', '...##...', '....#...', '........'],
  next: ['...#....', '...##...', '...###..', '...####.', '...###..', '...##...', '...#....', '........'],
  check: ['........', '.......#', '......##', '#....##.', '##..##..', '.####...', '..##....', '........']
};
const icon = (n, cls = 'ico') => `<svg class="${cls}" viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true" fill="currentColor">${ART[n].map((row, y) => [...row].map((c, x) => c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '').join('')).join('')}</svg>`;

/* HOME */
const APPS = [['TODAY', 'clock', 'today'], ['JOT', 'plus', 'jot'], ['ROUTINES', 'list', 'routines'], ['FIND IT', 'find', 'find'], ['PLANS', 'cal', 'plans'], ['SETTINGS', 'gear', 'settings']];
/* HOME FEED (calm): one button to get things out of your head, then today as a retro feed, top to bottom:
   free time as 10-minute blocks, then what's next with the moment to START, then the next free stretch…
   It stops at the end of today, so the day has an ending. */
// a long bar = 1 hour, a small square = 10 minutes
// kind: '' free (yellow), 'go' getting ready / travel (striped), 'do' the activity itself (black)
const blockBits = (ms, kind = '') => { if (ms < MIN) return ''; const m = Math.ceil(ms / MIN / 10) * 10, h = Math.floor(m / 60), sm = (m % 60) / 10, hs = Math.min(h, 8);
  return `<i class="hr ${kind}"></i>`.repeat(hs) + (h > 8 ? `<b>+${h - 8}H</b>` : '') + `<i class="${kind}"></i>`.repeat(sm); };
const blockRow = (ms, kind = '') => `<div class="blocks">${blockBits(ms, kind)}</div>`;
function dayFeed(t0 = now()) {
  const end = at('23:59', t0), rows = [], busy = busyNow(t0);
  let cur = t0;
  if (busy) { rows.push({ type: 'busy', label: busyLabel(busy), name: busy.name, from: busy.at, to: busy.end }); cur = busy.end; }
  const seen = new Set(busy ? [busy.key] : []);
  for (const x of starts(t0)) {
    if (seen.has(x.key) || x.startBy > end) continue; seen.add(x.key);
    const actAt = x.kind === 'routine' ? x.startBy : x.at, actEnd = x.kind === 'routine' ? x.at : x.end;
    if (actEnd <= t0) continue;
    const gap = x.startBy - cur;
    if (gap >= 5 * MIN) rows.push({ type: 'free', from: cur, to: x.startBy, now: cur <= t0 + MIN });
    rows.push({ type: 'item', x, start: x.startBy, at: actAt, end: actEnd, now: x.startBy <= t0 });
    cur = Math.max(cur, actEnd);
  }
  if (cur < end) rows.push({ type: 'rest', from: cur });
  return rows;
}
function feedHTML() {
  const rows = dayFeed(), set = S.settings;
  const verb = x => x.kind === 'routine' ? 'START' : x.after || (!x.prep && x.travel) ? 'HEAD OUT' : x.prep ? 'GET READY' : 'START';
  return rows.map(rw => {
    if (rw.type === 'busy') return `<button class="feed now busy" data-f data-act="open" data-arg="today"><span class="ft">NOW</span><span class="fb"><span class="fl">${esc(rw.label)}</span><span class="fh">${esc(rw.name)}</span><span class="fs">${noClock() ? '' : 'until ' + clock(rw.to) + ' · '}${dur(rw.to - now())} left</span>${blockRow(rw.to - now(), 'do')}</span></button>`;
    if (rw.type === 'free') return `<button class="feed free${rw.now ? ' now' : ''}" data-f data-act="open" data-arg="today"><span class="ft">${rw.now ? 'NOW' : noClock() ? '' : clockShort(rw.from)}</span><span class="fb"><span class="fl">${rw.now ? 'YOU’RE FREE FOR' : 'FREE'}</span><span class="fh">${dur(rw.to - Math.max(rw.from, now()))}</span>${blockRow(rw.to - Math.max(rw.from, now()))}</span></button>`;
    if (rw.type === 'item') { const x = rw.x;
      const sub = noClock() ? (x.after ? 'after ' + esc(lower(x.after)) + ' · ' : '') + dur(rw.end - rw.at) : x.kind === 'routine' ? (routineMins(S.routines.find(r => r.id === x.id) || { steps: [] }) || '') + ' min' : (x.leaveBy && x.leaveBy > rw.start + MIN ? 'leave ' + clockShort(x.leaveBy) + ' · ' : '') + (x.after ? 'after ' + esc(lower(x.after)) + ' · ' + clockShort(rw.at) + '–' + clockShort(rw.end) : set.showRealTime || !set.startNotAt ? esc(lower(x.name)) + ' ' + clockShort(rw.at) + '–' + clockShort(rw.end) : 'until ' + clockShort(rw.end));
      return `<button class="feed item${rw.now ? ' now' : ''}" data-f data-act="open" data-arg="today"><span class="ft">${rw.now ? 'NOW' : noClock() ? '' : clockShort(rw.start)}</span><span class="fb"><span class="fl">${verb(x)}</span><span class="fh">${esc(x.name)}${x.kind === 'routine' ? ' routine' : ''}</span><span class="fs">${sub}</span><div class="blocks">${blockBits(Math.max(0, rw.at - Math.max(rw.start, now())), 'go')}${blockBits(rw.end - Math.max(rw.at, now()), 'do')}</div></span></button>`; }
    return `<button class="feed end" data-f data-act="open" data-arg="today"><span class="ft">${noClock() ? '' : clockShort(rw.from)}</span><span class="fb"><span class="fl">THAT’S IT FOR TODAY</span><span class="fs">free from here on</span></span></button>`;
  }).join('');
}
SCREENS.menu = () => ({ title: '< MENU', html: `<div class="tiles">${APPS.map(([n, g, s]) => `<button class="tile" data-f data-act="open" data-arg="${s}">${icon(g, '')}<b>${n}</b></button>`).join('')}</div>` });
SCREENS.home = () => {
  if (calm()) {
    const due = dueJots()[0];
    return { title: 'JOT-IT!', html: `
    ${due ? `<div class="feed remind"><span class="ft">!</span><span class="fb"><span class="fl">REMINDER</span><span class="fh">${esc(due.text)}</span><span class="links">${btn2('DONE', 'doneJot', due.id)}${btn2('LATER', 'snoozeJot', due.id)}</span></span></div>` : ''}
    <div class="feedwrap"><span class="fday">${DAYNAMES[new Date().getDay()].toUpperCase()}</span>${feedHTML()}</div>
    <div class="legend"><span><i></i>free</span><span><i class="go"></i>getting there</span><span><i class="do"></i>doing it</span></div>
    <div class="quiet">${btn2('MENU', 'open', 'menu')}</div>
    <button class="dumpbar dock" data-f data-act="open" data-arg="dump">${icon('plus', '')}<b>JOT IT DOWN</b><span>dump anything, I’ll sort it</span></button>` };
  }
  const due = dueJots()[0], nx = nextStart();
  let label = 'NOW', text = 'Nothing scheduled. You’re free.';
  const busy = busyNow();
  if (S.run) { label = 'IN PROGRESS'; text = runRoutine()?.name + ' routine'; }
  else if (busy) { label = busyLabel(busy); text = busy.name + (noClock() ? ' · ' + dur(busy.end - now()) + ' left' : ' until ' + clock(busy.end)); }
  else if (due) { label = 'REMINDER'; text = due.text; }
  else if (nx && nx.startBy > now()) { label = 'FREE FOR ' + dur(nx.startBy - now()); text = 'then ' + nx.label + ' at ' + clock(nx.startBy); }
  else if (nx) { label = 'NOW'; text = nx.label.charAt(0).toUpperCase() + nx.label.slice(1); }
  return { title: 'JOT-IT!', html: `
    <button class="win wb" style="border:0;text-align:left;cursor:pointer" data-f data-act="open" data-arg="today"><span class="lab">${esc(label)}</span><span class="h1">${esc(text)}</span></button>
    <button class="dumpbar" data-f data-act="open" data-arg="dump">${icon('plus', '')}<b>BRAIN DUMP</b><span>say everything, I’ll sort it</span></button>
    <div class="tiles">${(calm() ? APPS.filter(a => a[2] !== 'settings' && a[2] !== 'find') : APPS).map(([n, g, s]) => `<button class="tile${s === 'jot' && !calm() ? ' y' : ''}" data-f data-act="open" data-arg="${s}">${icon(g, '')}<b>${n}</b></button>`).join('')}</div>
    ${calm() ? `<div class="quiet">${btn2('FIND IT', 'open', 'find')}${btn2('SETTINGS', 'open', 'settings')}</div>` : ''}
    ${S.jots.filter(j => !j.done && !j.remindAt).length ? `<div class="note">${S.jots.filter(j => !j.done && !j.remindAt).length} jots in your inbox</div>` : ''}` };
};
ACT.open = s => { if (s === 'settings' && MH?.jotitBrain) brainStatus(); go(s); };

/* TODAY: free time shown forwards */
const busyLabel = b => b.type === 'work' ? 'AT WORK' : b.type === 'class' ? 'IN CLASS' : 'NOW';
SCREENS.today = (v) => {
  const set = S.settings, nx = nextStart(), due = dueJots(), busy = busyNow();
  let out = '';
  if (busy && !(nx && nx.startBy <= now())) {
    const after = starts().find(x => x.startBy >= busy.end - 5 * MIN && x.key !== busy.key);
    out += win(busyLabel(busy), `<span class="h1">${esc(busy.name)}</span><span class="t">${noClock() ? `<span class="hl">${dur(busy.end - now())}</span> left` : `until <span class="hl">${clock(busy.end)}</span>`}</span>${after ? `<span class="s">then ${esc(after.label)}${noClock() ? '' : ' at ' + clock(after.startBy)}</span>` : '<span class="s">then you\u2019re free</span>'}`);
  }
  if (S.run) { const r = runRoutine(); out += win('IN PROGRESS', `<span class="h1">${esc(r?.name || 'Routine')}</span><div class="btns wide">${btn('CONTINUE', 'open', 'run', 'go')}</div>`); }
  for (const j of due.slice(0, 2)) out += win('NOW', `<span class="h1">${esc(j.text)}</span><span class="s">Reminder from ${clock(j.remindAt)}</span><div class="btns">${btn('SNOOZE 10', 'snoozeJot', j.id)}${btn('DONE', 'doneJot', j.id, 'y')}</div>`);
  if (nx && nx.startBy <= now()) {
    out += win('NOW', `<span class="h1">${esc(nx.label.charAt(0).toUpperCase() + nx.label.slice(1))}</span>
      <span class="t">${nx.kind !== 'routine' ? (nx.travel ? 'Leave by ' + clock(nx.leaveBy) : 'Starts ' + clock(nx.at)) + (set.showRealTime ? '' : '') : 'Be done by ' + clock(nx.at)}</span>
      <div class="btns">${nx.kind === 'routine' ? btn('START', 'startRoutine', nx.id, 'go') : btn('DONE', 'readied', nx.key, 'y')}</div>`);
  } else if (nx && !busy) {
    const free = nx.startBy - now();
    const blocks = Math.ceil(free / (10 * MIN)), shown = Math.min(12, blocks);
    out += win('YOU’RE FREE FOR' + (nx.live ? '' : ''), `<span class="big">${dur(free)}</span><span class="t">then ${esc(nx.label)}${noClock() ? '' : ` at <span class="hl">${clock(nx.startBy)}</span>`}${set.showRealTime || !set.startNotAt ? ' <span class="dim">(' + esc(nx.name) + ' ' + clock(nx.at) + ')</span>' : ''}</span>
      ${set.showFree ? `<div class="blocks" role="img" aria-label="${blocks} blocks of 10 minutes free">${Array.from({ length: shown }, (_, k) => `<i class="${k === shown - 1 && free % (10 * MIN) && free % (10 * MIN) < 5 * MIN ? 'half' : ''}"></i>`).join('')}${blocks > 12 ? `<b>+${blocks - 12}</b>` : ''}</div>${calm() ? '' : '<span class="lab">EACH BLOCK = 10 MIN OF DOING</span>'}` : ''}${nx.live ? `<span class="s">Travel ~${nx.travel} min right now (Apple Maps)</span>` : ''}`);
    if (nx.kind !== 'routine' && !nx.after && !calm()) {        // calm: the blocks already say this
      const total = nx.at - now(), seg = (a, b, c, l) => b > a ? `<div class="${c}" style="flex:${Math.max(1, b - a)}">${l}</div>` : '';
      const part = new Date(nx.at).getHours() < 12 ? 'MORNING' : new Date(nx.at).getHours() < 17 ? 'AFTERNOON' : 'EVENING';
      out += win('THE REST OF YOUR ' + part, `<div class="tl" role="img" aria-label="Free until ${clock(nx.startBy)}, then get ready, then go">${seg(now(), nx.startBy, 'f', 'FREE')}${seg(nx.startBy, nx.leaveBy, 'r', 'READY')}${seg(nx.leaveBy, nx.at, 'g', 'GO')}</div>
        <div class="row s"><span>now</span><span>${clockShort(nx.startBy)}</span>${nx.leaveBy < nx.at ? `<span>${clockShort(nx.leaveBy)}</span>` : ''}<span>${esc(nx.name.toLowerCase())}${set.showRealTime || !set.startNotAt ? ' ' + clockShort(nx.at) : ''}</span></div>`);
      void total;
    }
    if (set.suggestGaps && free >= 15 * MIN) {
      if (S.restUntil > now()) out += win('RESTING ON PURPOSE', `<span class="t">Enjoy it. I’ll ping you at ${clock(Math.min(S.restUntil, nx.startBy - set.headsUp * MIN))}.</span><div class="btns">${btn('STOP RESTING', 'unrest')}</div>`);
      else {
        const fit = suggestion(free, v.skip || 0);
        if (fit || !calm()) out += win('THIS FITS IN YOUR FREE TIME', fit
          ? `<div class="row"><span class="h1">${esc(fit.text)}</span><span class="s">~${+fit.est || 15} min</span></div><div class="btns wide">${btn('START IT NOW', 'startFocus', fit.id, 'go')}</div><div class="links">${btn2('OTHER IDEA', 'otherIdea')}${btn2('JUST REST', 'rest')}${btn2('FOCUS 25', 'focus25')}</div>`
          : `<span class="t">Nothing on your list fits. Rest on purpose, or jot something down.</span><div class="links">${btn2('JOT SOMETHING', 'open', 'jot')}${btn2('JUST REST', 'rest')}${btn2('FOCUS 25', 'focus25')}</div>`);
      }
    }
  } else if (!S.run && !due.length && !busy) {
    out += win('NOW', `<span class="h1">Nothing scheduled.</span><span class="t">Add a plan and I’ll do the timing for you.</span><div class="btns">${btn('ADD A PLAN', 'newPlan', '', 'y')}</div>`);
  }
  // calm: one thing at a time. The rest of the day waits behind one button (before-you-leave shows when it's time).
  const leaving = nx && !busy && nx.leaveBy - now() <= 20 * MIN && nx.kind !== 'routine';
  if (calm() && !v.more) {
    if (leaving) out += leaveWin();
    return { title: '< TODAY', html: out + `<button class="more" data-f data-act="todayMore">SHOW THE REST OF MY DAY</button>` };
  }
  out += lineup();
  const due7 = dueSoon();
  if (due7.length) out += win('DUE SOON', `<div class="list">${due7.slice(0, 5).map(i => `<button class="li" data-f data-act="openDue" data-arg="${esc(i.id)}"><span>${esc(i.title)}<span class="sub">${esc(i.course)}${i.missing ? ' · MISSING' : ''}</span></span><span class="r">${dueText(i.due)}</span></button>`).join('')}</div>`, due7.length > 5 ? '+' + (due7.length - 5) : 'CANVAS');
  out += leaveWin();
  if (calm()) return { title: '< TODAY', html: out + `<button class="more" data-f data-act="todayMore">SHOW LESS</button>` };
  if (nx && nx.startBy > now() && !busy) out += `<div class="note">I’ll tell you when to ${esc(nx.label)}. You don’t have to watch the clock.</div>`;
  return { title: '< TODAY', html: out };
};
const calm = () => S.settings.calm !== false;
const noClock = () => !!S.settings.noClock;   // blocks and durations only, no clock times
ACT.todayMore = () => { const v = top(); v.more = !v.more; render(); };
const btn2 = (label, act, arg = '') => `<button class="link" data-f data-act="${act}" data-arg="${esc(arg)}">${label}</button>`;
function leaveWin() {
  const L = S.leave; if (L.day !== dayKey()) { L.day = dayKey(); L.checked = []; }
  const n = L.list.filter(x => L.checked.includes(x)).length;
  return win('BEFORE YOU LEAVE', `<div class="list">${L.list.map(x => `<button class="li" data-f data-act="toggleLeave" data-arg="${esc(x)}"><span>${L.checked.includes(x) ? '[X]' : '[ ]'}</span><span>${esc(x)}</span></button>`).join('')}</div>`, n + '/' + L.list.length);
}
ACT.toggleLeave = x => { const c = S.leave.checked; S.leave.checked = c.includes(x) ? c.filter(y => y !== x) : [...c, x]; haptic(c.includes(x) ? 'selection' : 'confirm'); save(); render(); };
ACT.doneJot = id => { const j = S.jots.find(x => x.id === id); if (j) { j.done = now(); haptic('success'); toast('DONE. NICE.'); save(); render(); } };
ACT.snoozeJot = id => { const j = S.jots.find(x => x.id === id); if (j) { j.remindAt = now() + 10 * MIN; toast('ASKING AGAIN AT ' + clock(j.remindAt)); save(); render(); } };
ACT.readied = key => { S.doneKeys[key] = now(); native('done', { group: key }); haptic('success'); toast('ON YOUR WAY'); save(); render(); };
// the whole day at a glance, so nothing sneaks up on you
function lineup() {
  const items = dayItems(now()); if (!items.length) return '';
  return win('TODAY\u2019S LINEUP', `<div class="list">${items.map(x => { const past = x.end <= now(), cur = x.at <= now() && now() < x.end;
    return `<div class="li"${past ? ' style="color:#888"' : ''}><span>${cur ? icon('next') + ' ' : ''}${esc(x.name)}${x.after ? `<span class="sub">after ${esc(lower(x.after))}</span>` : ''}</span><span class="r">${noClock() ? dur(x.end - x.at) : clockShort(x.at) + '\u2013' + clockShort(x.end)}</span></div>`; }).join('')}</div>`, dayName(now()));
}
ACT.otherIdea = () => { top().skip = (top().skip || 0) + 1; render(); };
ACT.rest = () => { const nx = nextStart(); S.restUntil = nx ? nx.startBy - S.settings.headsUp * MIN : now() + 30 * MIN; toast('REST ON PURPOSE'); save(); render(); };
ACT.unrest = () => { S.restUntil = 0; save(); render(); };
ACT.startFocus = id => {
  if (String(id).startsWith('cv:')) { const i = S.canvas.items.find(x => 'cv:' + x.id === id); S.focus = { start: now(), mins: 30, text: 'Work on ' + (i?.title || 'it'), url: i?.url }; save(); go('focus'); return; }
  const j = S.jots.find(x => x.id === id); S.focus = { jid: id, start: now(), mins: +j?.est || 15, text: j?.text || 'Focus' }; save(); go('focus'); };
ACT.focus25 = () => { S.focus = { start: now(), mins: 25, text: 'Focus block' }; save(); go('focus'); };

ACT.openDue = id => go('due', { id });
SCREENS.due = v => {
  const i = S.canvas.items.find(x => x.id === v.id); if (!i) return { title: '< DUE', html: '<div class="empty">Gone.</div>' };
  return { title: '< DUE', html: `
    ${win(esc(i.course || 'CANVAS'), `<span class="h1">${esc(i.title)}</span><span class="t">${dueText(i.due)}${i.missing ? ' · <span class="hl">MISSING</span>' : ''}</span>`)}
    <div class="btns wide">${btn('WORK ON IT 30', 'startFocus', 'cv:' + i.id, 'go')}</div>
    <div class="btns wide">${i.url ? btn('OPEN IN CANVAS', 'openCanvas', i.url) : ''}${btn('I DID IT', 'cvDone', i.id, 'y')}</div>` };
};
ACT.openCanvas = u => canvasCall('open', { url: u });
ACT.cvDone = id => { if (!S.canvas.done.includes(id)) S.canvas.done.push(id); native('done', { group: 'cv:' + id }); haptic('success'); toast('NICE. CROSSED OFF.'); save(); back(); };

/* BRAIN DUMP: type or dictate everything at once. An AI (Apple's on-device model for quick dumps, Claude for
   long or messy ones) splits it into cards — a one-time plan, a to-do, a routine, a plug-in plan or a jot.
   Jot-It! then snaps each card into your week itself: it checks for clashes and finds free time, so the AI
   never decides where things go. Nothing is saved until you tap SNAP. */
const DUMP_KINDS = [['event', 'ONE-TIME', 'cal'], ['todo', 'TO-DO', 'check'], ['routine', 'ROUTINE', 'list'], ['plan', 'PLUG-IN', 'cal'], ['jot', 'JOT', 'plus']];
const DOW3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ymd = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fromYmd = (s, hhmm = '12:00') => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); if (!m) return 0; return at(hhmm, new Date(+m[1], +m[2] - 1, +m[3], 12).getTime()); };
const okTime = t => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t || '') ? t.padStart(5, '0') : '';
const dumpDay = t => { const d = dayKey(t); return d === dayKey() ? 'today' : d === dayKey(now() + 864e5) ? 'tomorrow' : DOW3[new Date(t).getDay()]; };
const BRAIN_RULES = `You sort a messy brain dump from someone with ADHD into separate items for their planner app.
Split the dump into one item per thing. Keep each title short, in their words (2-6 words, no dates or times in the title).
kind:
- "event": a one-time thing at a specific day (dentist Thursday 3pm). date = YYYY-MM-DD, time = HH:MM 24h if said (3ish = 15:00; "morning" = 09:00, "afternoon" = 14:00, "evening"/"tonight" = 19:00).
- "todo": something to get done, maybe by a deadline (buy her gift before Saturday). due = YYYY-MM-DD of the deadline if said ("before Saturday" = the Friday before; "by Saturday" = that Saturday).
- "routine": a new repeating habit (start going to the gym mon wed fri mornings). days = 0-6 (0 = Sunday), time if said, steps = the parts if they listed any.
- "plan": something that repeats but hangs off their fixed schedule (pick up X after work on Mondays). after = the name of the fixed thing from their schedule, or "last" for "when I'm done for the day" (go home), days = 0-6.
- "jot": anything else: ideas, notes, things to remember, calls with no time.
minutes = how long it takes if said or obvious (dentist 60, gym 60, call 15), else 0. place = where, if said, else "".
Resolve weekdays to the NEXT matching date from today (if today is that weekday and the time hasn't passed, use today). Never invent things they didn't say.`;
function dumpContext() {
  const t = now(), lines = ['Today is ' + DAYNAMES[new Date(t).getDay()] + ' ' + ymd(t) + ', time ' + String(new Date(t).getHours()).padStart(2, '0') + ':' + String(new Date(t).getMinutes()).padStart(2, '0') + '.'];
  lines.push('Next 8 days: ' + [...Array(8)].map((_, i) => DOW3[new Date(t + i * 864e5).getDay()] + ' ' + ymd(t + i * 864e5)).join(', ') + '.');
  lines.push('Their fixed weekly schedule:');
  for (let d = 1; d <= 7; d++) { const dow = d % 7, w = S.week.filter(x => (x.days || []).includes(dow)).sort((a, b) => a.start.localeCompare(b.start));
    lines.push('  ' + DOW3[dow] + ': ' + (w.length ? w.map(x => x.name + ' ' + x.start + '-' + x.end).join(', ') : 'free')); }
  if (S.planLib.length) lines.push('Plug-in plans: ' + S.planLib.map(p => p.name + (p.after ? ' after ' + (p.after === 'last' ? 'their last thing of the day' : S.week.find(w => w.id === p.after)?.name || '') : ' at ' + p.time)).join('; ') + '.');
  if (S.routines.length) lines.push('Routines: ' + S.routines.map(x => x.name + ' at ' + x.time).join('; ') + '.');
  if (S.places?.length) lines.push('Saved places: ' + S.places.map(x => x.name).join(', ') + '.');
  return lines.join('\n');
}
/* No AI available (or it failed): a simple local sorter, so a dump is never lost. */
const WD = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
function localSort(text) {
  const parts = text.split(/\n|;|,|\.\s|\band then\b|\balso\b/i).map(x => x.trim()).filter(x => x.length > 1);
  const nextDow = (dow, t = now()) => { let d = (dow - new Date(t).getDay() + 7) % 7; return t + d * 864e5; };
  return parts.map(raw => {
    const low = raw.toLowerCase(), it = { kind: 'jot', title: raw, date: '', time: '', minutes: 0, days: [], due: '', place: '', after: '', steps: [] };
    const tm = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p|ish)?\b/.exec(low.replace(/\b(mon|tue|wed|thu|fri|sat|sun)\w*/g, ''));
    if (tm && (tm[3] || tm[2])) { let h = +tm[1]; const ap = tm[3] || ''; if (/^p/.test(ap) && h < 12) h += 12; if ((ap === 'ish' || !ap) && h >= 1 && h <= 7) h += 12; if (h < 24) it.time = String(h).padStart(2, '0') + ':' + (tm[2] || '00'); }
    else if (/\bmorning/.test(low)) it.time = '09:00'; else if (/\b(tonight|evening)/.test(low)) it.time = '19:00'; else if (/\bafternoon/.test(low)) it.time = '14:00';
    const days = [...new Set([...low.matchAll(/\b(sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)(?:day|nesday|sday|rsday|urday)?s?\b/g)].map(m => WD[m[1]]))];
    const rep = /\bevery\b|\b(mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b|\bdaily\b|\bstart (going|doing)\b|\bhabit\b/.test(low);
    if (rep) { it.kind = /\bafter (work|class)\b/.test(low) ? 'plan' : 'routine'; it.days = days.length ? days : [0, 1, 2, 3, 4, 5, 6]; if (it.kind === 'plan') it.after = /after work/.test(low) ? 'Work' : 'Class'; }
    else if (/\b(before|by)\b/.test(low) && (days.length || /tomorrow|today/.test(low))) { it.kind = 'todo'; const base = /tomorrow/.test(low) ? now() + 864e5 : /today/.test(low) ? now() : nextDow(days[0], now() + 864e5); it.due = ymd(/\bbefore\b/.test(low) ? base - 864e5 : base); }
    else if (days.length || /\b(today|tomorrow|tonight)\b/.test(low)) { it.kind = 'event'; const base = /tomorrow/.test(low) ? now() + 864e5 : /today|tonight/.test(low) ? now() : nextDow(days[0]); it.date = ymd(base); if (!it.time) it.kind = 'todo', it.due = it.date, it.date = ''; }
    else if (/\b(buy|get|finish|send|email|pay|book|clean|do|study|submit|pick up|return)\b/.test(low)) it.kind = 'todo';
    it.title = raw.replace(/\b(on |at |by |before |every )?(sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)\w*\b/gi, '').replace(/\b(at )?\d{1,2}(:\d{2})?\s*(am|pm|ish)?\b/gi, '').replace(/\b(today|tomorrow|tonight|morning|mornings)\b/gi, '').replace(/\s{2,}/g, ' ').replace(/[\s,-]+$/, '').trim() || raw;
    return it;
  });
}
/* Free time: the first gap of `mins` from `from`, between 8am and 10pm, before `until`. Counts your fixed week,
   plans, one-offs (with getting ready + travel) and routines. */
function busyBlocks(day) {
  const out = dayItems(day).map(x => [x.at - ((+x.prep || 0) + (+x.travel || 0)) * MIN, x.end, x.name, x.at]);
  for (const r of S.routines) if ((r.days || []).includes(new Date(day).getDay())) { const t = at(routineTime(r, day), day); out.push([t, t + routineMins(r) * MIN, r.name + ' routine', t]); }
  return out.sort((a, b) => a[0] - b[0]);
}
function freeSlot(from, mins, until = from + 8 * 864e5, dayStart = '08:00', dayEnd = '22:00') {
  const q = t => Math.ceil(t / (15 * MIN)) * 15 * MIN;
  for (let d = 0; d < 9; d++) {
    const day = at('12:00', from + d * 864e5), lo = Math.max(at(dayStart, day), from), hi = Math.min(at(dayEnd, day), until);
    let t = q(lo);
    for (const [a, b] of busyBlocks(day)) { if (t + mins * MIN <= a) break; if (b > t) t = q(b); }
    if (t + mins * MIN <= hi) return t;
    if (at(dayStart, day) > until) return 0;
  }
  return 0;
}
const clashAt = (t, mins) => busyBlocks(t).find(([a, b]) => t < b && t + mins * MIN > a);
/* Turn one AI item into a card: where it lands, and anything to watch out for. */
function snapCard(it) {
  const c = { kind: DUMP_KINDS.some(k => k[0] === it.kind) ? it.kind : 'jot', title: String(it.title || '').trim().slice(0, 80), mins: Math.max(0, Math.min(600, +it.minutes || 0)),
    date: it.date || '', time: okTime(it.time), days: [...new Set((it.days || []).map(Number).filter(d => d >= 0 && d <= 6))].sort(), due: it.due || '', place: String(it.place || ''), after: String(it.after || ''),
    steps: (it.steps || []).map(x => String(x).trim()).filter(Boolean).slice(0, 12), on: true, warn: '', fix: null, when: '' };
  if (!c.title) c.title = 'Untitled';
  if (c.kind === 'event' && !(fromYmd(c.date) && c.time)) { c.kind = 'todo'; c.due ||= c.date; }       // no clear time → a to-do
  if (c.kind === 'plan' && c.after !== 'last' && !S.week.some(w => lower(w.name) === lower(c.after))) { c.kind = c.time ? 'routine' : 'todo'; if (c.kind === 'routine' && !c.days.length) c.days = [0, 1, 2, 3, 4, 5, 6]; }
  if (c.kind === 'event') {
    c.mins ||= 60; c.t = fromYmd(c.date, c.time);
    const hit = clashAt(c.t, c.mins);
    c.when = dumpDay(c.t) + ' ' + clock(c.t);
    if (c.t < now()) c.warn = 'That time has passed';
    else if (hit) { const alt = freeSlot(Math.max(now(), at(c.time, c.t) - 3 * 36e5), c.mins); c.warn = 'Clashes with ' + hit[2] + ' (' + clockShort(hit[3]) + '–' + clockShort(hit[1]) + ')'; if (alt) c.fix = { t: alt, label: 'MOVE TO ' + dumpDay(alt).toUpperCase() + ' ' + clock(alt) }; }
  } else if (c.kind === 'todo') {
    c.mins ||= 30; const dueT = c.due ? fromYmd(c.due, '22:00') : 0;
    c.t = freeSlot(now() + 30 * MIN, c.mins, dueT || undefined) || (dueT ? Math.max(now() + 60 * MIN, dueT - 864e5) : 0);
    c.when = (c.t ? 'remind ' + dumpDay(c.t) + ' ' + clock(c.t) + ' (free)' : 'in your inbox') + (dueT ? ' · due ' + dumpDay(dueT) : '');
    if (dueT && dueT < now()) c.warn = 'The deadline has passed';
  } else if (c.kind === 'routine') {
    if (!c.days.length) c.days = [0, 1, 2, 3, 4, 5, 6];
    if (!c.steps.length) c.steps = [c.title];
    c.mins ||= 30; const per = Math.max(1, Math.round(c.mins / c.steps.length));
    c.stepObjs = c.steps.map(n => ({ name: n, mins: per }));
    c.time ||= '08:00'; c.at = {};
    const dup = S.routines.find(x => lower(x.name) === lower(c.title));
    const clashes = [];
    for (const dow of c.days) {
      const day = at('12:00', now() + ((dow - new Date().getDay() + 7) % 7 || 7) * 864e5), t = at(c.time, day), hit = clashAt(t, c.mins);
      if (hit) { const alt = freeSlot(at('06:00', day), c.mins, at('22:00', day), '06:00'); if (alt) c.at[dow] = ymdTime(alt); clashes.push(DOW3[dow] + ' (' + hit[2] + ')'); }
    }
    c.when = dayList(c.days) + ' · ' + clock(at(c.time));
    if (dup) c.warn = 'You already have a ' + dup.name + ' routine';
    else if (clashes.length) { c.warn = 'Clashes on ' + clashes.join(', '); if (Object.keys(c.at).length) c.fix = { at: c.at, label: 'USE FREE TIMES THOSE DAYS: ' + Object.entries(c.at).map(([d, t]) => DOW3[d] + ' ' + clockShort(at(t))).join(', ') }; }
    c.at = {};
  } else if (c.kind === 'plan') {
    const w = c.after === 'last' ? null : S.week.find(x => lower(x.name) === lower(c.after) && (!c.days.length || c.days.some(d => (x.days || []).includes(d))));
    c.afterId = c.after === 'last' ? 'last' : w?.id || S.week.find(x => lower(x.name) === lower(c.after)).id;
    if (c.after === 'last' && !c.days.length) c.days = [0, 1, 2, 3, 4, 5, 6];
    if (!c.days.length) c.days = (w || {}).days || [];
    c.mins ||= 30; c.when = 'after ' + (c.after === 'last' ? 'your last thing' : c.after) + ' · ' + dayList(c.days);
  } else c.when = 'in your inbox';
  return c;
}
const ymdTime = t => String(new Date(t).getHours()).padStart(2, '0') + ':' + String(new Date(t).getMinutes()).padStart(2, '0');

SCREENS.dump = v => {
  if (v.cards) {
    const n = v.cards.filter(c => c.on).length;
    return { title: '< BRAIN DUMP', html: `
      <div class="note">${v.engine === 'claude' ? 'Sorted by Claude.' : v.engine === 'device' ? 'Sorted on your iPhone.' : 'Sorted offline (no AI).'} Check the cards, then snap.</div>
      ${v.cards.map((c, i) => `<div class="win dcard${c.on ? '' : ' off'}"><div class="wh"><span>${DUMP_KINDS.find(k => k[0] === c.kind)[1]}</span><span class="r"><button class="link" data-f data-act="dumpOn" data-arg="${i}">${c.on ? 'SKIP' : 'KEEP'}</button></span></div><div class="wb">
        <span class="h2">${esc(c.title)}</span><span class="s">${esc(c.when)}</span>
        ${c.kind === 'routine' ? `<span class="s">${c.stepObjs.map(x => esc(x.name)).join(' › ')}</span>` : ''}
        ${c.warn ? `<span class="warn">! ${esc(c.warn)}</span>` : ''}
        ${c.fix && c.on ? `<div class="chips"><button class="chip${c.useFix ? ' on' : ''}" data-f data-act="dumpFix" data-arg="${i}">${esc(c.fix.label)}</button></div>` : ''}
        ${c.on ? `<div class="chips">${DUMP_KINDS.map(([k, l]) => `<button class="chip${c.kind === k ? ' on' : ''}" data-f data-act="dumpKind" data-arg="${i}:${k}">${l}</button>`).join('')}</div>` : ''}
      </div></div>`).join('')}
      <div class="btns wide">${btn('START OVER', 'dumpRedo')}${btn(n ? 'SNAP ' + n + ' INTO MY WEEK' : 'NOTHING TO SNAP', 'dumpSnap', '', 'go')}</div>` };
  }
  return { title: '< BRAIN DUMP', html: `
    ${win('EMPTY YOUR HEAD', `<textarea class="in dumpin" id="dumpText" data-f placeholder="dentist thurs 3ish, buy her gift before sat, start gym mon wed fri mornings, call mom…" aria-label="Brain dump">${esc(v.draft || '')}</textarea>
      <span class="s">Type or use the mic on the keyboard. Messy is fine, I’ll sort it.${MH?.jotitBrain && S.settings.shake ? ' Shake again to sort.' : ''}</span>
      <div class="btns wide">${btn(v.busy ? 'SORTING…' : 'SORT IT', 'dumpSort', '', 'go')}</div>`)}` };
};
ACT.dumpSort = async () => {
  const v = top(); if (v.busy) return;
  const text = (document.getElementById('dumpText')?.value || '').trim(); v.draft = text;
  if (!text) { toast('DUMP SOMETHING FIRST'); return; }
  v.busy = true; render();
  let items = null, engine = 'local';
  if (MH?.jotitBrain) {
    const r = await brainCall('sort', { text, context: dumpContext(), rules: BRAIN_RULES, prefer: S.settings.brain || 'auto' });
    if (r?.items?.length) { items = r.items; engine = r.engine; } else if (r?.error && r.error !== 'no-ai') toast(String(r.error).toUpperCase().slice(0, 40));
  }
  if (!items) items = localSort(text);
  if (top() !== v) return;
  v.busy = false; v.engine = engine; v.cards = items.slice(0, 20).map(snapCard); haptic('success'); render();
};
ACT.dumpOn = i => { const c = top().cards[+i]; c.on = !c.on; render(); };
ACT.dumpFix = i => { const c = top().cards[+i]; c.useFix = !c.useFix; render(); };
ACT.dumpKind = a => { const [i, k] = a.split(':'), v = top(), c = v.cards[+i]; v.cards[+i] = snapCard({ ...c, kind: k, minutes: c.mins, date: c.date || (c.t ? ymd(c.t) : ''), time: c.time || (c.t ? ymdTime(c.t) : ''), due: c.due || (c.kind === 'event' ? c.date : ''), after: c.after || (k === 'plan' ? 'Work' : ''), steps: c.kind === 'routine' ? c.steps : [] }); render(); };
ACT.dumpRedo = () => { const v = top(); v.cards = null; render(); };
ACT.dumpSnap = () => {
  const v = top(), cards = v.cards.filter(c => c.on); if (!cards.length) { back(); return; }
  for (const c of cards) {
    if (c.kind === 'event') { const t = c.useFix && c.fix ? c.fix.t : c.t; S.events.push({ id: uid(), name: c.title, at: t, mins: c.mins, prep: 10, travel: c.place ? 15 : 0, place: '', readied: false }); }
    else if (c.kind === 'todo') S.jots.push({ id: uid(), text: c.title, kind: 'todo', created: now(), remindAt: c.t || 0, due: c.due ? fromYmd(c.due, '22:00') : 0, est: c.mins, done: 0 });
    else if (c.kind === 'routine') S.routines.push({ id: uid(), created: now(), name: c.title, time: c.time, at: c.useFix && c.fix ? { ...c.fix.at } : {}, doneBy: '', days: c.days, steps: c.stepObjs, shift: null });
    else if (c.kind === 'plan') S.planLib.push({ id: uid(), name: c.title, after: c.afterId, time: '12:00', days: c.days, on: true, plugged: [], travel: 15, prep: 0, mins: c.mins });
    else S.jots.push({ id: uid(), text: c.title, kind: 'unsure', created: now(), remindAt: 0, est: 15, done: 0 });
  }
  haptic('success'); toast('SNAPPED ' + cards.length + ' INTO YOUR WEEK'); save(); back();
};
/* Shake the phone anywhere in the app: opens a fresh brain dump. Shake again with words in it: sorts it. */
window.jotitShake = () => {
  if (!S.settings.shake) return;
  const v = top();
  if (v.s === 'dump' && !v.cards && !v.busy) {
    const t = document.getElementById('dumpText');
    if (t && t.value.trim()) { haptic('confirm'); ACT.dumpSort(); return; }
    t?.focus(); return;
  }
  if (v.s === 'dump') return;                                    // reviewing cards: leave them be
  document.activeElement?.blur?.();
  haptic('success'); go('dump');
  requestAnimationFrame(() => document.getElementById('dumpText')?.focus());
};
/* settings: which brain sorts the dump */
function brainSettings() {
  const st = S.brainStatus || {}, pick = S.settings.brain || 'auto';
  if (!MH?.jotitBrain) return '<span class="t">Open Jot-It! on your iPhone to use AI sorting. Here it sorts with simple rules.</span>';
  return `<span class="t">On-device: ${st.device === 'available' ? 'ready' : st.device === 'off' ? 'turn on Apple Intelligence in Settings' : st.device === 'unsupported' ? 'needs iPhone 15 Pro or newer + iOS 26' : st.device === 'loading' ? 'getting ready…' : 'checking…'}</span>
    <span class="t">Claude: ${st.claude ? 'connected (key in your Keychain)' : 'not connected'}</span>
    <div class="row" style="align-items:center"><span class="t" style="flex:1">Shake the phone to brain dump</span><button class="tog${S.settings.shake ? ' on' : ''}" data-f data-act="tog" data-arg="shake" aria-pressed="${!!S.settings.shake}">${S.settings.shake ? 'ON' : 'OFF'}</button></div>
    <span class="lab">SORT WITH</span><div class="chips">${[['auto', 'AUTO'], ['device', 'ON-DEVICE'], ['claude', 'CLAUDE']].map(([k, l]) => `<button class="chip${pick === k ? ' on' : ''}" data-f data-act="brainPick" data-arg="${k}">${l}</button>`).join('')}</div>
    <span class="s">Auto uses your iPhone for quick dumps and Claude for long or messy ones, or when the iPhone can’t.</span>
    <div class="btns">${st.claude ? btn('DISCONNECT CLAUDE', 'brainDisconnect') : btn('CONNECT CLAUDE', 'brainConnect', '', 'y')}</div>`;
}
const brainStatus = () => brainCall('status').then(r => { if (r) { S.brainStatus = r; if (stack.at(-1)?.s === 'settings') render(); } });
ACT.brainPick = k => { S.settings.brain = k; save(); render(); };
ACT.brainConnect = () => brainCall('connect').then(r => { if (r?.claude) toast('CLAUDE CONNECTED'); else if (r?.error) toast(String(r.error).toUpperCase().slice(0, 40)); brainStatus(); });
ACT.brainDisconnect = () => brainCall('disconnect').then(brainStatus);

/* WIDGETS: match your wallpaper. Screenshot an empty Home Screen page, drag a box where each widget sits,
   then pick that spot on the widget (long-press › Edit Widget). The app cuts the slices; widgets draw them behind. */
const ASPECT = { small: 1, medium: 338 / 158, large: 338 / 354 };      // widget width ÷ height
const DEFAULT_W = { small: 0.40, medium: 0.86, large: 0.86 };         // share of the screen width
let wallImg = (() => { try { return localStorage.getItem('jotit.wall') || ''; } catch (e) { return ''; } })();
const spotH = sp => sp.w * S.wall.iw / ASPECT[sp.size] / S.wall.ih;
SCREENS.wall = v => {
  v.cur ??= S.wall.spots[0]?.n || 0;
  const cur = S.wall.spots.find(x => x.n === v.cur);
  const boxes = S.wall.spots.map(sp => `<div class="spotbox${sp.n === v.cur ? ' cur' : ''}" data-spot="${sp.n}" style="left:${sp.x * 100}%;top:${sp.y * 100}%;width:${sp.w * 100}%;height:${spotH(sp) * 100}%"><b>${sp.n}</b></div>`).join('');
  return { title: '< WIDGETS', html: `
    ${win('1 · YOUR HOME SCREEN', `<span class="s">Long-press your Home Screen until the icons jiggle, swipe to an empty page, and take a screenshot. Then pick it here.</span>
      <input type="file" id="wallFile" accept="image/*" hidden><div class="btns">${btn(wallImg ? 'PICK A NEW ONE' : 'PICK SCREENSHOT', 'pickWall', '', wallImg ? '' : 'go')}</div>`)}
    ${wallImg ? win('2 · WHERE EACH WIDGET SITS', `
      <div class="wallwrap" id="wallWrap" style="aspect-ratio:${S.wall.iw || 9} / ${S.wall.ih || 19.5}"><img src="${wallImg}" alt="Your Home Screen" draggable="false">${boxes}</div>
      ${cur ? `<span class="lab">SPOT ${cur.n}: SIZE</span><div class="chips">${['small', 'medium', 'large'].map(z => `<button class="chip${cur.size === z ? ' on' : ''}" data-f data-act="spotSize" data-arg="${z}">${z.toUpperCase()}</button>`).join('')}</div>
        <span class="lab">DRAG THE BOX, OR NUDGE IT</span>
        <div class="chips">${[['up', 'UP'], ['down', 'DOWN'], ['left', 'LEFT'], ['right', 'RIGHT'], ['bigger', 'BIGGER'], ['smaller', 'SMALLER']].map(([d, l]) => `<button class="chip" data-f data-act="spotNudge" data-arg="${d}">${l}</button>`).join('')}</div>` : '<span class="s">Add a spot for each widget you want see-through.</span>'}
      <div class="chips">${S.wall.spots.map(sp => `<button class="chip${sp.n === v.cur ? ' on' : ''}" data-f data-act="spotPick" data-arg="${sp.n}">SPOT ${sp.n}</button>`).join('')}${S.wall.spots.length < 6 ? `<button class="chip" data-f data-act="spotAdd">+ ADD SPOT</button>` : ''}${cur ? `<button class="chip" data-f data-act="spotDel">REMOVE ${cur.n}</button>` : ''}</div>
      <div class="btns wide">${btn('SAVE TO WIDGETS', 'saveWall', '', 'go')}</div>`) : ''}
    ${S.wall.spots.length ? `<div class="note">Then long-press each widget › Edit Widget › Wallpaper spot › pick its number.</div>` : ''}` };
};
ACT.pickWall = () => document.getElementById('wallFile')?.click();
view.addEventListener('change', e => {
  if (e.target.id !== 'wallFile' || !e.target.files?.[0]) return;
  const fr = new FileReader();
  fr.onload = () => { const img = new Image(); img.onload = () => {
    // keep it sharp but small enough to save: at most 1290 px wide
    const k = Math.min(1, 1290 / img.naturalWidth), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    wallImg = c.toDataURL('image/jpeg', 0.9); try { localStorage.setItem('jotit.wall', wallImg); } catch (err) {}
    S.wall.iw = c.width; S.wall.ih = c.height;
    if (!S.wall.spots.length) { S.wall.spots.push({ n: 1, size: 'small', x: 0.07, y: 0.075, w: DEFAULT_W.small }); top().cur = 1; }
    save(); render();
  }; img.src = fr.result; };
  fr.readAsDataURL(e.target.files[0]);
});
const curSpot = () => S.wall.spots.find(x => x.n === top().cur);
const clampSpot = sp => { sp.w = Math.max(0.15, Math.min(0.98, sp.w)); sp.x = Math.max(0, Math.min(1 - sp.w, sp.x)); sp.y = Math.max(0, Math.min(1 - spotH(sp), sp.y)); };
ACT.spotAdd = () => { const n = [1, 2, 3, 4, 5, 6].find(k => !S.wall.spots.some(x => x.n === k)); if (!n) return; const last = S.wall.spots[S.wall.spots.length - 1];
  const sp = { n, size: 'small', x: 0.07, y: last ? Math.min(0.8, last.y + spotH(last) + 0.03) : 0.075, w: DEFAULT_W.small }; clampSpot(sp); S.wall.spots.push(sp); top().cur = n; save(); render(); };
ACT.spotPick = n => { top().cur = +n; render(); };
ACT.spotDel = () => { S.wall.spots = S.wall.spots.filter(x => x.n !== top().cur); top().cur = S.wall.spots[0]?.n || 0; save(); render(); };
ACT.spotSize = z => { const sp = curSpot(); if (!sp) return; sp.size = z; sp.w = DEFAULT_W[z]; clampSpot(sp); save(); render(); };
ACT.spotNudge = d => { const sp = curSpot(); if (!sp) return; const px = 2 / S.wall.iw, py = 2 / S.wall.ih;
  if (d === 'up') sp.y -= py; if (d === 'down') sp.y += py; if (d === 'left') sp.x -= px; if (d === 'right') sp.x += px;
  if (d === 'bigger') sp.w += px * 2; if (d === 'smaller') sp.w -= px * 2; clampSpot(sp); save(); render(); };
// drag a box with your finger
view.addEventListener('pointerdown', e => {
  const box = e.target.closest('.spotbox'); if (!box) return;
  e.preventDefault(); top().cur = +box.dataset.spot;
  const wrap = document.getElementById('wallWrap').getBoundingClientRect(), sp = curSpot(), sx = e.clientX, sy = e.clientY, ox = sp.x, oy = sp.y;
  view.querySelectorAll('.spotbox').forEach(b => b.classList.toggle('cur', b === box));
  const mv = ev => { sp.x = ox + (ev.clientX - sx) / wrap.width; sp.y = oy + (ev.clientY - sy) / wrap.height; clampSpot(sp); box.style.left = sp.x * 100 + '%'; box.style.top = sp.y * 100 + '%'; };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); save(); render(); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
});
ACT.saveWall = () => {
  if (!wallImg || !S.wall.spots.length) { toast('ADD A SPOT FIRST'); return; }
  if (!NATIVE) { toast('WIDGETS NEED THE IPHONE APP'); return; }
  toast('SAVING…');
  native('wallpaper', { image: wallImg, spots: S.wall.spots.map(sp => ({ n: sp.n, x: sp.x, y: sp.y, w: sp.w, h: spotH(sp) })) })
    .then(r => { haptic('success'); toast('SAVED ' + (r?.saved ?? S.wall.spots.length) + ' SPOTS · NOW EDIT EACH WIDGET'); });
};

/* FOCUS: one thing, a timer, nothing else */
SCREENS.focus = () => {
  const f = S.focus; if (!f) return { title: '< FOCUS', html: '<div class="empty">Nothing running.</div>' };
  const left = f.start + f.mins * MIN - now(), pct = Math.min(100, Math.max(0, 100 - left / (f.mins * MIN) * 100));
  return { title: '< FOCUS', tick: 1000, html: `
    <div class="pie" style="background:conic-gradient(#000 0 ${pct}%,#fff ${pct}% 100%)" role="img" aria-label="${mmss(left)} left"><div><b>${left > 0 ? mmss(left) : '0:00'}</b><span class="s">${left > 0 ? 'left' : 'time!'}</span></div></div>
    <div class="win wb" style="text-align:center"><span class="h1">${esc(f.text)}</span><span class="s">Just this. Everything else can wait.</span></div>
    <div class="btns wide">${btn('STOP', 'stopFocus')}${btn('DONE', 'doneFocus', '', 'go')}</div>` };
};
ACT.stopFocus = () => { S.focus = null; save(); back(); };
ACT.doneFocus = () => { const f = S.focus; if (f?.jid) { const j = S.jots.find(x => x.id === f.jid); if (j) j.done = now(); } S.focus = null; haptic('success'); toast('DONE. NICE.'); save(); back(); };

/* JOT: get it out of your head */
const KINDS = [['todo', 'TO-DO'], ['idea', 'IDEA'], ['errand', 'ERRAND'], ['unsure', 'NOT SURE']];
const WHENS = [['', 'NO REMINDER'], ['1h', 'IN 1 HOUR'], ['tonight', 'TONIGHT'], ['tomorrow', 'TOMORROW']];
SCREENS.jot = (v) => {
  v.kind ??= 'todo'; v.when ??= '';
  const inbox = S.jots.filter(j => !j.done).sort((a, b) => b.created - a.created);
  return { title: '< JOT', html: `
    ${win('GET IT OUT OF YOUR HEAD', `<textarea class="in" id="jotText" data-f placeholder="call dentist about thursday…" aria-label="Your jot">${esc(v.draft || '')}</textarea>
      <span class="lab">WHAT IS IT?</span><div class="chips">${KINDS.map(([k, l]) => `<button class="chip${v.kind === k ? ' on' : ''}" data-f data-act="jotKind" data-arg="${k}">${l}</button>`).join('')}</div>
      <span class="lab">REMIND ME</span><div class="chips">${WHENS.map(([k, l]) => `<button class="chip${v.when === k ? ' on' : ''}" data-f data-act="jotWhen" data-arg="${k}">${l}</button>`).join('')}</div>
      <div class="btns wide">${btn('SAVE', 'saveJot', '', 'go')}</div>`)}
    ${win('INBOX', inbox.length ? `<div class="list">${inbox.map(j => `<button class="li" data-f data-act="openJot" data-arg="${j.id}"><span>${esc(j.text)}<span class="sub">${j.kind === 'unsure' ? 'not sure' : j.kind}${j.remindAt ? ' · ' + clock(j.remindAt) : ''}</span></span><span class="r">${icon('next')}</span></button>`).join('')}</div>` : '<div class="empty">Empty. Nice and clear.</div>', inbox.length)}` };
};
const keepDraft = () => { const t = document.getElementById('jotText'); if (t) top().draft = t.value; };
ACT.jotKind = k => { keepDraft(); top().kind = k; render(); };
ACT.jotWhen = k => { keepDraft(); top().when = top().when === k ? '' : k; render(); };
ACT.saveJot = () => {
  keepDraft(); const v = top(), text = (v.draft || '').trim();
  if (!text) { toast('TYPE SOMETHING FIRST'); document.getElementById('jotText')?.focus(); return; }
  const remindAt = v.when === '1h' ? now() + 60 * MIN : v.when === 'tonight' ? Math.max(at('20:00'), now() + 30 * MIN) : v.when === 'tomorrow' ? at('09:00', now() + 864e5) : 0;
  S.jots.push({ id: uid(), text, kind: v.kind, created: now(), remindAt, est: 15, done: 0 });
  v.draft = ''; v.when = ''; haptic('success'); toast(remindAt ? 'SAVED · REMINDING ' + clock(remindAt) : 'SAVED TO INBOX'); save(); render();
};
ACT.openJot = id => go('jotItem', { id });
SCREENS.jotItem = (v) => {
  const j = S.jots.find(x => x.id === v.id); if (!j) return { title: '< JOT', html: '<div class="empty">Gone.</div>' };
  return { title: '< JOT', html: `
    ${win(j.kind === 'unsure' ? 'NOT SURE' : j.kind.toUpperCase(), `<span class="h1">${esc(j.text)}</span><span class="s">Jotted ${dumpDay(j.created)} ${clock(j.created)}${j.remindAt ? ' · reminder ' + clock(j.remindAt) : ''}</span>`)}
    ${win('ABOUT HOW LONG?', `<div class="chips">${[5, 15, 30, 60].map(m => `<button class="chip${(+j.est || 15) === m ? ' on' : ''}" data-f data-act="jotEst" data-arg="${m}">${m} MIN</button>`).join('')}</div><span class="s">Helps me suggest it when it fits your free time.</span>`)}
    <div class="btns wide">${btn('DELETE', 'delJot', j.id)}${btn('REMIND 1H', 'jotLater', j.id)}${btn('DONE', 'doneJotBack', j.id, 'go')}</div>` };
};
ACT.jotEst = m => { const j = S.jots.find(x => x.id === top().id); if (j) { j.est = +m; save(); render(); } };
ACT.delJot = id => { S.jots = S.jots.filter(x => x.id !== id); toast('DELETED'); save(); back(); };
ACT.jotLater = id => { const j = S.jots.find(x => x.id === id); if (j) { j.remindAt = now() + 60 * MIN; toast('REMINDING ' + clock(j.remindAt)); save(); back(); } };
ACT.doneJotBack = id => { ACT.doneJot(id); back(); };

/* FIND IT */
SCREENS.find = (v) => {
  const q = (v.q || '').toLowerCase(), items = S.items.filter(i => !q || (i.name + ' ' + i.where).toLowerCase().includes(q)).sort((a, b) => b.at - a.at);
  return { title: '< FIND IT', html: `
    ${win('WHERE DID I PUT…', `<input class="in" id="findQ" data-f type="search" value="${esc(v.q || '')}" placeholder="keys" aria-label="Search">
      <div class="list">${items.length ? items.map(i => `<button class="li" data-f data-act="editItem" data-arg="${i.id}"><span>${esc(i.name)}<span class="sub">${esc(i.where)}</span></span><span class="r">${ago(i.at)}</span></button>`).join('') : `<div class="empty">${S.items.length ? 'Nothing matches.' : 'Nothing noted yet. Next time you put something down, tell me where.'}</div>`}</div>`)}
    <div class="btns wide">${btn('I JUST PUT SOMETHING DOWN', 'newItem', '', 'go')}</div>` };
};
const ago = t => { const m = (now() - t) / MIN; return m < 2 ? 'just now' : m < 60 ? Math.round(m) + ' min ago' : m < 1440 ? 'today' : m < 2880 ? 'yesterday' : Math.round(m / 1440) + ' days ago'; };
ACT.newItem = () => go('itemEdit', {});
ACT.editItem = id => go('itemEdit', { id });
SCREENS.itemEdit = (v) => {
  const i = S.items.find(x => x.id === v.id) || {};
  return { title: '< FIND IT', html: `
    ${win(v.id ? 'MOVED IT?' : 'PUT SOMETHING DOWN', `<label class="field"><span class="lab">WHAT</span><input class="in" id="itName" data-f value="${esc(i.name || '')}" placeholder="Keys"></label>
      <label class="field"><span class="lab">WHERE</span><input class="in" id="itWhere" data-f value="${esc(i.where || '')}" placeholder="Hook by the front door"></label>
      <div class="btns wide">${v.id ? btn('DELETE', 'delItem', v.id) : ''}${btn('SAVE', 'saveItem', '', 'go')}</div>`)}` };
};
ACT.saveItem = () => {
  const name = document.getElementById('itName').value.trim(), where = document.getElementById('itWhere').value.trim();
  if (!name || !where) { toast('WHAT + WHERE, PLEASE'); return; }
  const id = top().id, same = S.items.find(x => x.id === id) || S.items.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (same) Object.assign(same, { name, where, at: now() }); else S.items.push({ id: uid(), name, where, at: now() });
  haptic('success'); toast('GOT IT: ' + name.toUpperCase()); save(); back();
};
ACT.delItem = id => { S.items = S.items.filter(x => x.id !== id); save(); back(); };

/* PLANS: your fixed week (work, classes), plug-in plans you switch on and off, and one-time plans.
   You say when things start; Jot-It! works out when you need to start getting ready. */
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'], DAYNAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayList = ds => ds.length === 7 ? 'EVERY DAY' : ds.slice().sort().map(d => ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d]).join(' ');
const span = (a, b) => clockShort(at(a)) + '–' + clockShort(at(b));
SCREENS.plans = () => {
  const once = S.events.filter(e => e.at > now() - 30 * MIN && !e.readied).sort((a, b) => a.at - b.at), dk = dayKey();
  const anchor = p => p.after === 'last' ? { name: 'my last thing' } : S.week.find(w => w.id === p.after);
  return { title: '< PLANS', html: `
    ${win('MY WEEK', S.week.length ? `<div class="list">${S.week.slice().sort((a, b) => a.days[0] - b.days[0] || a.start.localeCompare(b.start)).map(w => `<button class="li" data-f data-act="editWeek" data-arg="${w.id}"><span>${esc(w.name)}<span class="sub">${dayList(w.days)}</span></span><span class="r">${span(w.start, w.end)}</span></button>`).join('')}</div>` : '<div class="empty">Add work, classes, anything that repeats every week.</div>', 'REPEATS')}
    <div class="btns wide">${btn('ADD TO MY WEEK', 'editWeek', '')}</div>
    ${win('PLUG-IN PLANS', S.planLib.length ? `<div class="list">${S.planLib.map(p => `<div class="row" style="align-items:center;gap:8px"><button class="li" style="flex:1" data-f data-act="editPlug" data-arg="${p.id}"><span>${esc(p.name)}<span class="sub">${p.after && anchor(p) ? 'after ' + esc(lower(anchor(p).name)) : clock(at(p.time || '12:00'))} · ${p.on && p.days.length ? dayList(p.days) : 'not repeating'}${(p.plugged || []).includes(dk) ? ' · TODAY' : ''}</span></span></button><button class="tog${p.on ? ' on' : ''}" data-f data-act="togPlug" data-arg="${p.id}" aria-pressed="${!!p.on}">${p.on ? 'ON' : 'OFF'}</button></div>`).join('')}</div><span class="s">Switch one off for a week, or plug it into just today.</span>` : '<div class="empty">Things you do sometimes, like picking someone up. Plug them in when you need them.</div>')}
    <div class="btns wide">${btn('NEW PLUG-IN', 'editPlug', '')}</div>
    ${win('ONE-TIME', once.length ? `<div class="list">${once.map(e => `<button class="li" data-f data-act="editPlan" data-arg="${e.id}"><span>${esc(e.name)}<span class="sub">${dumpDay(e.at)}</span></span><span class="r">${clock(e.at)}</span></button>`).join('')}</div>` : '<div class="empty">Nothing one-off coming up.</div>')}
    <div class="btns wide">${btn('ADD ONE-TIME PLAN', 'newPlan', '', 'go')}</div>` };
};
const placeChips = v => S.places.length ? `<span class="lab">WHERE</span><div class="chips"><button class="chip${!v.place ? ' on' : ''}" data-f data-act="formOpt" data-arg="place:">NOT SET</button>${S.places.map(p => `<button class="chip${v.place === p.id ? ' on' : ''}" data-f data-act="formOpt" data-arg="place:${p.id}">${esc(p.name.toUpperCase())}</button>`).join('')}</div><span class="s">With a place, travel time comes live from Apple Maps.</span>` : '';
const chipRow = (k, vals, v, unit = ' MIN') => `<div class="chips">${vals.map(m => `<button class="chip${+v[k] === m ? ' on' : ''}" data-f data-act="formOpt" data-arg="${k}:${m}">${m ? m + unit : 'NONE'}</button>`).join('')}</div>`;
const dayChips = v => `<div class="chips">${DAYS.map((l, i) => `<button class="chip${v.days.includes(i) ? ' on' : ''}" data-f data-act="formDay" data-arg="${i}" aria-label="${DAYNAMES[i]}">${l}</button>`).join('')}</div>`;
// keep typed values when a chip re-renders the form
const readForm = () => { const v = top(); view.querySelectorAll('[data-k]').forEach(el => { v[el.dataset.k] = el.value; }); };
ACT.formOpt = a => { readForm(); const [k, m] = a.split(':'); top()[k] = isNaN(+m) ? m : +m; render(); };
ACT.formDay = d => { readForm(); const v = top(); d = +d; v.days = v.days.includes(d) ? v.days.filter(x => x !== d) : [...v.days, d].sort(); render(); };

/* a repeating thing in your week */
ACT.editWeek = id => { const w = S.week.find(x => x.id === id) || { name: '', type: 'work', days: [1], start: '09:00', end: '17:00', prep: 20, travel: 15 }; go('weekEdit', { ...structuredClone(w), wid: id || '' }); };
SCREENS.weekEdit = v => ({ title: '< MY WEEK', html: `
  ${win(v.wid ? 'EDIT' : 'ADD TO MY WEEK', `<label class="field"><span class="lab">WHAT</span><input class="in" data-k="name" data-f value="${esc(v.name)}" placeholder="Work"></label>
    <span class="lab">KIND</span><div class="chips">${['work', 'class', 'other'].map(t => `<button class="chip${v.type === t ? ' on' : ''}" data-f data-act="formOpt" data-arg="type:${t}">${t.toUpperCase()}</button>`).join('')}</div>
    <span class="lab">DAYS</span>${dayChips(v)}
    <div class="row"><label class="field" style="flex:1"><span class="lab">STARTS</span><input class="in" data-k="start" data-f type="time" value="${v.start}"></label><label class="field" style="flex:1"><span class="lab">ENDS</span><input class="in" data-k="end" data-f type="time" value="${v.end}"></label></div>
    <span class="lab">GETTING READY TAKES</span>${chipRow('prep', [0, 10, 20, 30, 45], v)}
    ${placeChips(v)}
    <span class="lab">${v.place ? 'TRAVEL IF MAPS CAN\u2019T TELL' : 'TRAVEL'}</span>${chipRow('travel', [0, 10, 15, 20, 30, 45], v)}
    <div class="btns wide">${v.wid ? btn('DELETE', 'delWeek', v.wid) : ''}${btn('SAVE', 'saveWeek', '', 'go')}</div>`)}` });
ACT.saveWeek = () => {
  readForm(); const v = top();
  if (!v.name.trim() || !v.days.length || !v.start || !v.end) { toast('NAME, DAYS + TIMES, PLEASE'); return; }
  const data = { name: v.name.trim(), type: v.type, days: v.days, start: v.start, end: v.end, prep: +v.prep || 0, travel: +v.travel || 0, place: v.place || '' };
  const w = S.week.find(x => x.id === v.wid); if (w) Object.assign(w, data); else S.week.push({ id: uid(), ...data });
  haptic('success'); toast('SAVED'); save(); back();
};
ACT.delWeek = id => { S.week = S.week.filter(x => x.id !== id); S.planLib.forEach(p => { if (p.after === id) p.after = ''; }); save(); back(); };

/* plug-in plans */
ACT.editPlug = id => { const p = S.planLib.find(x => x.id === id) || { name: '', after: '', time: '19:00', days: [], on: true, travel: 15, prep: 0, mins: 30 }; go('plugEdit', { ...structuredClone(p), pid: id || '' }); };
SCREENS.plugEdit = v => {
  const opts = S.week.map(w => [w.id, 'AFTER ' + w.name.toUpperCase() + ' (' + dayList(w.days) + ')']);
  return { title: '< PLUG-IN', html: `
  ${win(v.pid ? 'EDIT PLUG-IN' : 'NEW PLUG-IN', `<label class="field"><span class="lab">WHAT</span><input class="in" data-k="name" data-f value="${esc(v.name)}" placeholder="Pick up my girl"></label>
    <span class="lab">WHEN</span><div class="chips"><button class="chip${!v.after ? ' on' : ''}" data-f data-act="formOpt" data-arg="after:">AT A TIME</button><button class="chip${v.after === 'last' ? ' on' : ''}" data-f data-act="formOpt" data-arg="after:last">AFTER MY LAST THING</button>${opts.map(([id, l]) => `<button class="chip${v.after === id ? ' on' : ''}" data-f data-act="formOpt" data-arg="after:${id}">${esc(l)}</button>`).join('')}</div>
    ${v.after === 'last' ? '<span class="s">Every day, right after whatever ends last: work, class, or another plug-in. Days with nothing on are skipped.</span>' : v.after ? '<span class="s">You leave right when that ends.</span>' : `<label class="field"><span class="lab">TIME</span><input class="in" data-k="time" data-f type="time" value="${v.time || '12:00'}"></label><span class="lab">GETTING READY TAKES</span>${chipRow('prep', [0, 10, 20, 30], v)}`}
    ${placeChips(v)}
    <span class="lab">TRAVEL</span>${chipRow('travel', [0, 10, 15, 20, 30, 45], v)}
    <span class="lab">REPEAT ON</span>${dayChips(v)}
    <div class="btns wide">${v.pid ? btn('DELETE', 'delPlug', v.pid) : ''}${v.pid ? btn('PLUG INTO TODAY', 'plugToday', v.pid, 'y') : ''}${btn('SAVE', 'savePlug', '', 'go')}</div>`)}` };
};
ACT.savePlug = () => {
  readForm(); const v = top();
  if (!v.name.trim()) { toast('NAME IT, PLEASE'); return; }
  const data = { name: v.name.trim(), after: v.after || '', time: v.time || '12:00', days: v.days, on: v.on !== false, travel: +v.travel || 0, prep: +v.prep || 0, mins: +v.mins || 30, place: v.place || '' };
  const p = S.planLib.find(x => x.id === v.pid); if (p) Object.assign(p, data); else S.planLib.push({ id: uid(), plugged: [], ...data });
  haptic('success'); toast('SAVED'); save(); back();
};
ACT.togPlug = id => { const p = S.planLib.find(x => x.id === id); if (p) { p.on = !p.on; haptic('confirm'); save(); render(); } };
ACT.plugToday = id => { const p = S.planLib.find(x => x.id === id); if (p) { const dk = dayKey(); p.plugged = [...new Set([...(p.plugged || []).slice(-30), dk])]; haptic('success'); toast('PLUGGED INTO TODAY'); save(); back(); } };
ACT.delPlug = id => { S.planLib = S.planLib.filter(x => x.id !== id); save(); back(); };

/* one-time plans */
ACT.newPlan = () => go('planEdit', {});
ACT.editPlan = id => go('planEdit', { id });
const localInput = t => { const d = new Date(t - new Date(t).getTimezoneOffset() * MIN); return d.toISOString().slice(0, 16); };
SCREENS.planEdit = (v) => {
  const e = S.events.find(x => x.id === v.id) || { name: '', at: Math.ceil((now() + 2 * 36e5) / (15 * MIN)) * 15 * MIN, prep: 20, travel: 15 };
  v.prep ??= e.prep; v.travel ??= e.travel; v.place ??= e.place || '';
  return { title: '< ONE-TIME PLAN', html: `
    ${win(v.id ? 'EDIT PLAN' : 'NEW PLAN', `<label class="field"><span class="lab">WHAT</span><input class="in" id="plName" data-k="name" data-f value="${esc(v.name ?? e.name)}" placeholder="Dentist"></label>
      <label class="field"><span class="lab">WHEN IT STARTS</span><input class="in" id="plAt" data-k="atText" data-f type="datetime-local" value="${v.atText ?? localInput(e.at)}"></label>
      <span class="lab">GETTING READY TAKES</span>${chipRow('prep', [0, 10, 20, 30, 45], v)}
      ${placeChips(v)}
      <span class="lab">TRAVEL</span>${chipRow('travel', [0, 10, 15, 30, 45], v)}
      <div class="btns wide">${v.id ? btn('DELETE', 'delPlan', v.id) : ''}${btn('SAVE', 'savePlan', '', 'go')}</div>`)}
    <div class="note">I’ll tell you when to start. You won’t need to watch the clock.</div>` };
};
ACT.savePlan = () => {
  readForm(); const v = top(), name = (v.name || '').trim(), t = new Date(v.atText || document.getElementById('plAt').value).getTime();
  if (!name || !t) { toast('NAME + TIME, PLEASE'); return; }
  const e = S.events.find(x => x.id === v.id);
  const data = { name, at: t, prep: +v.prep || 0, travel: +v.travel || 0, place: v.place || '', readied: false };
  if (e) Object.assign(e, data); else S.events.push({ id: uid(), ...data });
  const st = starts().find(x => x.name === name && Math.abs(x.at - t) < 1000);
  haptic('success'); toast(st ? 'START AT ' + clock(st.startBy) : 'SAVED'); save(); back();
};
ACT.delPlan = id => { S.events = S.events.filter(x => x.id !== id); save(); back(); };

/* ROUTINES */
const TEMPLATES = {
  MORNING: { name: 'Morning', time: '07:30', doneBy: '08:15', steps: [['Meds + water', 2], ['Shower', 10], ['Brush teeth', 3], ['Get dressed', 6], ['Breakfast', 12], ['Pack bag', 4]] },
  NIGHT: { name: 'Night', time: '22:30', doneBy: '23:15', steps: [['Phone on charger', 1], ['Set out clothes', 5], ['Brush teeth', 3], ['Meds', 1], ['Lights out', 1]] },
  LEAVING: { name: 'Leaving', time: '08:30', doneBy: '08:45', steps: [['Bag packed', 3], ['Keys, wallet, phone', 2], ['Shoes + jacket', 4], ['Lock up', 1]] },
  MEDS: { name: 'Meds', time: '09:00', doneBy: '09:05', steps: [['Take meds + water', 2]] },
  BLANK: { name: 'My routine', time: '09:00', doneBy: '', steps: [['First step', 5]] }
};
SCREENS.routines = () => ({ title: '< ROUTINES', html: `
  ${win('YOUR ROUTINES', S.routines.length ? `<div class="list">${S.routines.map(r => `<button class="li" data-f data-act="openRoutine" data-arg="${r.id}"><span>${esc(r.name)}<span class="sub">${clock(at(routineTime(r)))}${r.at ? Object.entries(r.at).map(([d, t]) => ' · ' + ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d] + ' ' + clockShort(at(t))).join('') : ''} · ${routineMins(r)} min${ranToday(r) ? ' · done today' : ''}${suggestionsFor(r).length ? ' · NEW TIP' : ''}</span></span><span class="r">${icon('next')}</span></button>`).join('')}</div>` : '<div class="empty">None yet. Start with a template, it takes 30 seconds.</div>')}
  <div class="btns wide">${btn('NEW ROUTINE', 'newRoutine', '', 'go')}</div>` });
ACT.newRoutine = () => go('routineEdit', { tpl: 'MORNING' });
ACT.openRoutine = id => go('routine', { id });
SCREENS.routineEdit = (v) => {
  if (!v.draft) {
    const r = S.routines.find(x => x.id === v.id), t = TEMPLATES[v.tpl] || TEMPLATES.MORNING;
    v.draft = r ? structuredClone(r) : { name: t.name, time: t.time, doneBy: t.doneBy, days: [0, 1, 2, 3, 4, 5, 6], steps: t.steps.map(([name, mins]) => ({ name, mins })), shift: null };
  }
  const d = v.draft;
  return { title: '< ' + (v.id ? 'EDIT' : 'NEW') + ' ROUTINE', html: `
    ${v.id ? '' : win('1 · START FROM', `<div class="chips">${Object.keys(TEMPLATES).map(k => `<button class="chip${v.tpl === k ? ' on' : ''}" data-f data-act="rtTpl" data-arg="${k}">${k}</button>`).join('')}</div>`)}
    ${win((v.id ? '' : '2 · ') + 'WHEN', `<label class="field"><span class="lab">NAME</span><input class="in" id="rtName" data-f value="${esc(d.name)}"></label>
      <div class="row"><label class="field" style="flex:1"><span class="lab">START AT</span><input class="in" id="rtTime" data-f type="time" value="${d.time}"></label><label class="field" style="flex:1"><span class="lab">DONE BY</span><input class="in" id="rtDone" data-f type="time" value="${d.doneBy || ''}"></label></div>
      <span class="lab">DAYS</span><div class="chips">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((l, i) => `<button class="chip${d.days.includes(i) ? ' on' : ''}" data-f data-act="rtDay" data-arg="${i}" aria-label="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}">${l}</button>`).join('')}</div>`)}
    ${win((v.id ? '' : '3 · ') + 'STEPS', `${d.steps.map((s, i) => `<div class="row"><input class="in" data-f data-step="${i}" value="${esc(s.name)}" aria-label="Step ${i + 1}" style="flex:1"><button class="chip" data-f data-act="rtMins" data-arg="${i}" style="width:66px">${s.mins} MIN</button><button class="chip" data-f data-act="rtDel" data-arg="${i}" aria-label="Remove step">X</button></div>`).join('')}
      <button class="link" data-f data-act="rtAdd">+ ADD STEP</button>`, routineMins(d) + ' MIN')}
    ${win('WANT TO CHANGE THIS TIME?', d.shift
      ? `<span class="t">Moving slowly from <b style="font-weight:400" class="hl">${clock(at(d.shift.from))}</b> to <b style="font-weight:400" class="hl">${clock(at(d.shift.to))}</b>, 15 min every 4 days.</span><div class="btns">${btn('STOP SHIFTING', 'rtShiftOff')}</div>`
      : `<span class="s">Set START AT to where you are now, then pick where you want to be. I’ll move it 15 min every 4 days.</span><div class="row"><input class="in" id="rtGoal" data-f type="time" value="" aria-label="Goal time" style="flex:1"><button class="btn" data-f data-act="rtShift">SHIFT SLOWLY</button></div>`)}
    <div class="btns wide">${v.id ? btn('DELETE', 'delRoutine', v.id) : ''}${btn(v.id ? 'SAVE' : 'START TOMORROW', 'saveRoutine', '', 'go')}</div>
    <div class="note">Times are a first guess. Jot-It! learns your real timing.</div>` };
};
const readRoutineForm = () => {
  const d = top().draft; if (!d) return;
  d.name = document.getElementById('rtName')?.value || d.name; d.time = document.getElementById('rtTime')?.value || d.time; d.doneBy = document.getElementById('rtDone')?.value ?? d.doneBy;
  document.querySelectorAll('[data-step]').forEach(el => { const s = d.steps[+el.dataset.step]; if (s) s.name = el.value; });
};
ACT.rtTpl = k => { const v = top(); v.tpl = k; v.draft = null; render(); };
ACT.rtDay = i => { readRoutineForm(); const d = top().draft; i = +i; d.days = d.days.includes(i) ? d.days.filter(x => x !== i) : [...d.days, i].sort(); render(); };
ACT.rtMins = i => { readRoutineForm(); const s = top().draft.steps[+i], opts = [1, 2, 3, 5, 10, 15, 20, 30]; s.mins = opts[(opts.indexOf(+s.mins) + 1) % opts.length]; render(); };
ACT.rtDel = i => { readRoutineForm(); const d = top().draft; if (d.steps.length > 1) d.steps.splice(+i, 1); render(); };
ACT.rtAdd = () => { readRoutineForm(); top().draft.steps.push({ name: 'New step', mins: 5 }); render(); };
ACT.rtShift = () => { readRoutineForm(); const g = document.getElementById('rtGoal').value, d = top().draft; if (!g) { toast('PICK A GOAL TIME'); return; } d.shift = { from: d.time, to: g, step: 15, every: 4, since: now() }; render(); };
ACT.rtShiftOff = () => { readRoutineForm(); const d = top().draft; d.time = routineTime(d); d.shift = null; render(); };
ACT.saveRoutine = () => {
  readRoutineForm(); const v = top(), d = v.draft;
  if (!d.name.trim() || !d.steps.length) { toast('NAME + A STEP, PLEASE'); return; }
  d.steps = d.steps.filter(s => s.name.trim());
  if (v.id) Object.assign(S.routines.find(x => x.id === v.id), d); else S.routines.push({ ...d, id: uid(), created: now() });
  haptic('success'); toast('SAVED'); save(); back();
};
ACT.delRoutine = id => { S.routines = S.routines.filter(x => x.id !== id); save(); stack.length = 2; render(true); };

/* learning: compare what you set with what you actually do */
function suggestionsFor(r) {
  const runs = S.runs.filter(x => x.rid === r.id && x.finished).slice(-14), out = [];
  if (runs.length < 3) return out;
  if (!r.shift) {
    const lates = runs.map(x => (x.start - at(r.time, x.start)) / MIN).filter(m => Math.abs(m) < 180), m = median(lates);
    if (Math.abs(m) >= 8) { const t = hhmm(at(r.time) + Math.round((m - 5) / 5) * 5 * MIN); out.push({ key: r.id + ':time:' + t, text: `You usually start around ${clock(at(r.time) + m * MIN)}, not ${clock(at(r.time))}. Move it to ${clock(at(t))}?`, apply: () => { r.time = t; } }); }
  }
  r.steps.forEach((s, i) => {
    const took = runs.map(x => x.took?.[i]).filter(x => x > 0).map(x => x / MIN), m = median(took);
    if (took.length >= 3 && Math.abs(m - s.mins) >= 2 && Math.abs(m - s.mins) / Math.max(1, s.mins) >= .4) {
      const nm = Math.max(1, Math.round(m)); out.push({ key: r.id + ':step:' + i + ':' + nm, text: `${s.name} takes you ~${nm} min, not ${s.mins}. Update it so your "done by" stays real?`, apply: () => { s.mins = nm; } });
    }
    const byDay = {}; runs.forEach(x => { if (x.skipped?.includes(i)) byDay[new Date(x.start).getDay()] = (byDay[new Date(x.start).getDay()] || 0) + 1; });
    for (const [dd, n] of Object.entries(byDay)) if (n >= 2) out.push({ key: r.id + ':skip:' + i + ':' + dd, text: `You skip ${s.name} on ${['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][dd]}. Leave it off those days?`, apply: () => { s.off = [...(s.off || []), +dd]; } });
  });
  return out.filter(x => !S.dismissed.includes(x.key));
}
SCREENS.routine = (v) => {
  const r = S.routines.find(x => x.id === v.id); if (!r) return { title: '< ROUTINES', html: '<div class="empty">Gone.</div>' };
  const tips = suggestionsFor(r), st = shiftStep(r), runs = S.runs.filter(x => x.rid === r.id && x.finished).length;
  v.tips = tips;
  return { title: '< ' + r.name.toUpperCase(), html: `
    ${win('TODAY', `<div class="row"><span class="h1">${clock(at(routineTime(r)))}</span><span class="t">${routineMins(r)} min${r.doneBy ? ' · done by ' + clock(at(r.doneBy)) : ''}</span></div>
      <div class="btns wide">${btn('EDIT', 'editRoutine', r.id)}${btn(S.run?.rid === r.id ? 'CONTINUE' : 'START NOW', 'startRoutine', r.id, 'go')}</div>`, ranToday(r) ? 'DONE TODAY' : '')}
    ${st ? win('SHIFTING SLOWLY', `<span class="t">${clock(at(r.shift.from))} &gt;&gt; ${clock(at(r.shift.to))}</span><div style="display:flex;align-items:flex-end;gap:4px;height:60px">${Array.from({ length: st.total }, (_, k) => `<div style="flex:1;height:${10 + 50 * (k + 1) / st.total}px;background:${k + 1 < st.i ? '#000' : k + 1 === st.i ? 'var(--accent)' : '#fff'};box-shadow:inset 0 0 0 2px #000"></div>`).join('')}</div><span class="s">Step ${st.i} of ${st.total}. A missed day just repeats the step. Nothing resets.</span>`) : ''}
    ${tips.length ? `<span class="lab" style="background:#fff;align-self:flex-start;padding:2px 4px">JOT-IT! NOTICED</span>` + tips.map((t, i) => `<div class="win wb"><span class="t">${esc(t.text)}</span><div class="btns">${btn('NO', 'tipNo', i)}${btn('YES', 'tipYes', i, 'y')}</div></div>`).join('') : win('LEARNING', `<span class="t">${runs < 3 ? `Run it ${3 - runs} more time${3 - runs === 1 ? '' : 's'} and I’ll start noticing your real timing.` : 'Your times look right. Nothing to change.'}</span>`)}
    ${win('STEPS', `<div class="list">${r.steps.map(s => `<div class="li"><span>${esc(s.name)}</span><span class="r">${s.mins} min</span></div>`).join('')}</div>`)}` };
};
ACT.editRoutine = id => go('routineEdit', { id });
ACT.tipYes = i => { const t = top().tips?.[+i]; if (t) { t.apply(); S.dismissed.push(t.key); haptic('success'); toast('UPDATED'); save(); render(); } };
ACT.tipNo = i => { const t = top().tips?.[+i]; if (t) { S.dismissed.push(t.key); save(); render(); } };

/* RUN a routine: one step at a time with a visual timer */
const runRoutine = () => S.run && S.routines.find(x => x.id === S.run.rid);
function startRun(r, open = true) {
  if (!S.run || S.run.rid !== r.id) S.run = { rid: r.id, start: now(), step: 0, stepStart: now(), took: [], skipped: [] };
  native('done', { group: 'rt:' + r.id + ':' + dayKey() });
  save(); if (open) go('run');
}
ACT.startRoutine = id => { const r = S.routines.find(x => x.id === id); if (r) startRun(r); };
SCREENS.run = () => {
  const r = runRoutine(); if (!r) return { title: '< ROUTINE', html: '<div class="empty">Nothing running.</div>' };
  const R = S.run, todays = r.steps.map((s, i) => ({ ...s, i })).filter(s => !(s.off || []).includes(new Date().getDay()));
  const cur = todays[R.step]; if (!cur) return { title: '< ROUTINE', html: '' };
  const left = R.stepStart + cur.mins * MIN - now(), pct = Math.min(100, Math.max(0, 100 - left / (cur.mins * MIN) * 100));
  const remaining = todays.slice(R.step).reduce((a, s) => a + s.mins, 0) * MIN, finish = now() + Math.max(0, left) + remaining - cur.mins * MIN;
  let target = r.doneBy ? at(r.doneBy, R.start) : 0;
  if (target && target < R.start - 60 * MIN) target += 864e5;            // "done by" after midnight
  if (target && target - R.start > 6 * 36e5) target = 0;                  // running it at another time of day: no deadline
  const late = target ? Math.round((finish - target) / MIN) : 0;
  return { title: '< ' + r.name.toUpperCase(), tick: 1000, html: `
    <span class="lab" style="text-align:center;background:#fff;align-self:center;padding:2px 6px">STEP ${R.step + 1} OF ${todays.length}</span>
    <div class="pie" style="background:conic-gradient(#000 0 ${pct}%,#fff ${pct}% 100%)" role="img" aria-label="${mmss(left)} left on this step"><div><b>${left > 0 ? mmss(left) : '+' + mmss(-left)}</b><span class="s">${left > 0 ? 'left' : 'over'}</span></div></div>
    <div class="win wb" style="text-align:center"><span class="h1">${esc(cur.name)}</span></div>
    <div class="btns wide">${btn('SKIP', 'runSkip')}${btn('DONE', 'runDone', '', 'go')}</div>
    ${win('NEXT', `<div class="list">${todays.slice(R.step + 1).map(s => `<div class="li"><span>${esc(s.name)}</span><span class="r">${s.mins} min</span></div>`).join('') || '<div class="empty">That’s the last one.</div>'}</div>`)}
    ${target ? `<div class="note">${late > 1 ? 'About ' + late + ' min behind. Skip something?' : 'Done by ' + clock(target) + ' · on track'}</div>` : ''}` };
};
function runNext(skipped) {
  const r = runRoutine(), R = S.run; if (!r) return;
  const todays = r.steps.map((s, i) => ({ ...s, i })).filter(s => !(s.off || []).includes(new Date().getDay())), cur = todays[R.step];
  if (skipped) R.skipped.push(cur.i); else R.took[cur.i] = now() - R.stepStart;
  R.step++; R.stepStart = now(); haptic(skipped ? 'selection' : 'confirm');
  if (R.step >= todays.length) {
    S.runs.push({ rid: r.id, day: dayKey(), start: R.start, end: now(), took: R.took, skipped: R.skipped, finished: true });
    S.runs = S.runs.slice(-300); S.run = null; haptic('success'); toast(r.name.toUpperCase() + ' DONE. NICE.'); save(); back(); return;
  }
  save(); render();
}
ACT.runDone = () => runNext(false);
ACT.runSkip = () => runNext(true);

/* SETTINGS */
SCREENS.settings = () => {
  const s = S.settings, tog = (k, label) => `<div class="row" style="align-items:center"><span class="t" style="flex:1">${label}</span><button class="tog${s[k] ? ' on' : ''}" data-f data-act="tog" data-arg="${k}" aria-pressed="${!!s[k]}">${s[k] ? 'ON' : 'OFF'}</button></div>`;
  const cyc = (k, label, unit = ' min') => `<div class="row" style="align-items:center"><span class="t" style="flex:1">${label}</span><button class="chip on" data-f data-act="cyc" data-arg="${k}" style="min-width:76px">${s[k]}${unit}</button></div>`;
  return { title: '< SETTINGS', html: `
    ${win('INSTEAD OF', `<span class="t strike">Class at 3:00 PM</span><span class="lab">JOT-IT! SAYS</span><span class="t">Free until 2:15. Then get ready. I’ll ping you.</span>`)}
    ${win('HOW I SHOW TIME', [tog('noClock', 'Hide clock times (blocks and minutes only)'), tog('startNotAt', 'Say when to START, not when it is'), tog('showFree', 'Show free time left, not a countdown'), tog('suggestGaps', 'Suggest one thing for gaps over 15 min'), tog('waitingCheck', 'Check in if I’ve been "just waiting" for 20 min'), tog('showRealTime', 'Show the real event time too')].join(''))}
    ${win('REMINDERS', [cyc('buffer', 'Buffer before anything'), cyc('headsUp', 'Heads-up before'), cyc('nudgeEvery', 'Ask again every'), tog('quiet', 'Quiet hours 11:30p–7a (gentle ones wait)'), tog('haptics', 'Haptic clicks')].join('') + `<div class="btns">${btn(NATIVE ? 'SEND A TEST' : 'NEEDS THE IPHONE APP', 'testNotify')}</div>`)}
    ${win('CANVAS', !MH?.jotitCanvas ? '<span class="t">Connect Canvas from the iPhone app to see what\u2019s due.</span>'
      : S.canvas.connected ? `<span class="t">Connected. ${S.canvas.items.length} items${S.canvas.fetched ? ' · synced ' + ago(S.canvas.fetched) : ''}.</span><div class="btns">${btn('DISCONNECT', 'cvDisconnect')}${btn('SYNC NOW', 'cvSync', '', 'y')}</div>`
      : `<span class="t">See what\u2019s due, get reminded the day before, and get assignments suggested when they fit your free time.</span><span class="s">Your token stays in the iPhone Keychain.</span><div class="btns">${btn('CONNECT CANVAS', 'cvConnect', '', 'go')}</div>`)}
    ${win('PLACES', `${S.places.length ? `<div class="list">${S.places.map(p => `<button class="li" data-f data-act="editPlace" data-arg="${p.id}"><span>${esc(p.name)}<span class="sub">${esc(p.addr || '')}</span></span><span class="r">${icon('next')}</span></button>`).join('')}</div>` : `<span class="t">${MH?.jotitPlaces ? 'Save work, school and the places you go, and travel time comes live from Apple Maps.' : 'Places and live travel time work in the iPhone app.'}</span>`}
      <span class="lab">I GET AROUND BY</span><div class="chips">${[['drive', 'DRIVING'], ['transit', 'TRANSIT'], ['walk', 'WALKING']].map(([k, l]) => `<button class="chip${(s.travelMode || 'drive') === k ? ' on' : ''}" data-f data-act="travelMode" data-arg="${k}">${l}</button>`).join('')}</div>
      ${MH?.jotitPlaces ? `<div class="btns">${btn('ADD A PLACE', 'editPlace', '', 'y')}</div>` : ''}`)}
    ${win('BRAIN DUMP', brainSettings())}
    ${win('WIDGETS', `<span class="t">Make Home Screen widgets look see-through by matching your wallpaper.</span><div class="btns">${btn(S.wall.spots.length ? 'EDIT SPOTS (' + S.wall.spots.length + ')' : 'SET UP', 'open', 'wall', 'y')}</div>`)}
    ${win('BEFORE YOU LEAVE LIST', `<textarea class="in" id="leaveList" data-f aria-label="Before you leave list, one per line">${esc(S.leave.list.join('\n'))}</textarea><div class="btns">${btn('SAVE LIST', 'saveLeave')}</div>`)}
    ${win('LOOK', `<div class="row" style="align-items:center"><span class="t" style="flex:1">Calm screen: less on it, plain background</span><button class="tog${s.calm !== false ? ' on' : ''}" data-f data-act="calmTog" aria-pressed="${s.calm !== false}">${s.calm !== false ? 'ON' : 'OFF'}</button></div><span class="lab">SCREEN</span><div class="chips">${['#b4b4b4', '#9fb0d8', '#c7b0dc', '#b7cfa6'].map(c => `<button class="chip${s.ink === c ? ' on' : ''}" data-f data-act="ink" data-arg="${c}" style="box-shadow:inset 0 0 0 2px #000,inset 0 0 0 8px ${c}" aria-label="Screen tint ${c}">${s.ink === c ? 'OK' : '&nbsp;'}</button>`).join('')}</div>
      <span class="lab">HIGHLIGHT</span><div class="chips">${['#ffd23f', '#7fe0c4', '#ff9f80', '#9fc4ff'].map(c => `<button class="chip${s.accent === c ? ' on' : ''}" data-f data-act="accent" data-arg="${c}" style="background:${c};color:#000" aria-label="Highlight ${c}">${s.accent === c ? 'OK' : '&nbsp;'}</button>`).join('')}</div>`)}
    <div class="note">Jot-It! · saved on this device only</div>` };
};
const CYCLES = { buffer: [0, 5, 10, 15, 20], headsUp: [0, 5, 10, 15], nudgeEvery: [2, 3, 5, 10] };
ACT.tog = k => { S.settings[k] = !S.settings[k]; save(); render(); tickClock(); };
ACT.calmTog = () => { S.settings.calm = S.settings.calm === false; applyLook(); save(); render(); };
ACT.cyc = k => { const o = CYCLES[k]; S.settings[k] = o[(o.indexOf(+S.settings[k]) + 1) % o.length]; save(); render(); };
ACT.ink = c => { S.settings.ink = c; applyLook(); save(); render(); };
ACT.accent = c => { S.settings.accent = c; applyLook(); save(); render(); };
ACT.saveLeave = () => { S.leave.list = document.getElementById('leaveList').value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 12); S.leave.checked = S.leave.checked.filter(x => S.leave.list.includes(x)); toast('SAVED'); save(); render(); };
ACT.testNotify = () => { if (!NATIVE) { toast('REMINDERS NEED THE IPHONE APP'); return; } native('test'); toast('TEST IN 5 SECONDS'); };
ACT.travelMode = m => { S.settings.travelMode = m; S.eta = {}; save(); render(); updateEtas(true); };
/* a place: search Apple Maps or save where you are, and say what it's for */
ACT.editPlace = id => { const p = placeOf(id) || { name: '', addr: '', lat: null, lng: null }; const usedFor = new Set([...S.week.filter(w => w.place === id).map(w => w.name), ...S.planLib.filter(x => x.place === id).map(x => x.name)]); go('placeEdit', { ...p, pid: id || '', q: '', results: [], usedFor: id ? [...usedFor] : [] }); };
SCREENS.placeEdit = v => {
  const names = [...new Set([...S.week.map(w => w.name), ...S.planLib.map(p => p.name)])];
  return { title: '< PLACE', html: `
  ${win(v.pid ? 'EDIT PLACE' : 'ADD A PLACE', `<label class="field"><span class="lab">CALL IT</span><input class="in" data-k="name" data-f value="${esc(v.name)}" placeholder="Work"></label>
    <span class="lab">WHERE IS IT</span>${v.lat != null ? `<span class="t">${icon('check')} ${esc(v.addr || 'Location saved')}</span>` : '<span class="s">Search below, or save where you are now.</span>'}
    <div class="row"><input class="in" data-k="q" data-f type="search" value="${esc(v.q)}" placeholder="Name or address" style="flex:1"><button class="btn" data-f data-act="placeSearch">FIND</button></div>
    ${v.results.length ? `<div class="list">${v.results.map((r, i) => `<button class="li" data-f data-act="placePick" data-arg="${i}"><span>${esc(r.name)}<span class="sub">${esc(r.addr)}</span></span></button>`).join('')}</div>` : ''}
    <div class="btns">${btn('I\u2019M HERE NOW', 'placeHere')}</div>
    ${names.length ? `<span class="lab">USED FOR</span><div class="chips">${names.map(n => `<button class="chip${v.usedFor.includes(n) ? ' on' : ''}" data-f data-act="placeFor" data-arg="${esc(n)}">${esc(n.toUpperCase())}</button>`).join('')}</div>` : ''}
    <div class="btns wide">${v.pid ? btn('DELETE', 'delPlace', v.pid) : ''}${btn('SAVE', 'savePlace', '', 'go')}</div>`)}` };
};
ACT.placeSearch = () => { readForm(); const v = top(); if (!v.q.trim()) return; toast('SEARCHING…'); placesCall('search', { q: v.q.trim() }).then(r => { v.results = r?.results || []; if (!v.results.length) toast('NOTHING FOUND'); render(); }); };
ACT.placePick = i => { readForm(); const v = top(), r = v.results[+i]; if (!r) return; Object.assign(v, { lat: r.lat, lng: r.lng, addr: r.addr || r.name, results: [] }); if (!v.name) v.name = r.name; render(); };
ACT.placeHere = () => { readForm(); const v = top(); toast('FINDING YOU…'); placesCall('here').then(r => { if (!r?.place) { toast('LOCATION IS OFF FOR JOT-IT!'); return; } Object.assign(v, { lat: r.place.lat, lng: r.place.lng, addr: r.place.addr || r.place.name }); render(); }); };
ACT.placeFor = n => { readForm(); const v = top(); v.usedFor = v.usedFor.includes(n) ? v.usedFor.filter(x => x !== n) : [...v.usedFor, n]; render(); };
ACT.savePlace = () => {
  readForm(); const v = top();
  if (!v.name.trim() || v.lat == null) { toast(v.lat == null ? 'FIND IT OR USE HERE' : 'NAME IT, PLEASE'); return; }
  let p = placeOf(v.pid); const data = { name: v.name.trim(), addr: v.addr || '', lat: v.lat, lng: v.lng };
  if (p) Object.assign(p, data); else { p = { id: uid(), ...data }; S.places.push(p); }
  for (const w of S.week) { if (v.usedFor.includes(w.name)) w.place = p.id; else if (w.place === p.id) w.place = ''; }
  for (const x of S.planLib) { if (v.usedFor.includes(x.name)) x.place = p.id; else if (x.place === p.id) x.place = ''; }
  S.eta = {}; haptic('success'); toast('SAVED · ' + p.name.toUpperCase()); save(); back(); updateEtas(true);
};
ACT.delPlace = id => { S.places = S.places.filter(p => p.id !== id); for (const x of [...S.week, ...S.planLib, ...S.events]) if (x.place === id) x.place = ''; save(); back(); };
ACT.cvConnect = () => canvasCall('connect').then(r => { if (r?.connected) { S.canvas.connected = true; toast('CANVAS CONNECTED'); syncCanvas(); } else if (r?.error) toast(r.error.toUpperCase().slice(0, 40)); save(); render(); });
ACT.cvSync = () => { toast('SYNCING…'); syncCanvas(true); };
ACT.cvDisconnect = () => canvasCall('disconnect').then(() => { S.canvas = { connected: false, items: [], fetched: 0, done: [] }; save(); render(); });
function syncCanvas(loud) {
  if (!MH?.jotitCanvas) return;
  canvasCall('fetch').then(r => {
    if (!r) return;
    if (r.error) { if (r.error === 'not connected') S.canvas.connected = false; if (loud) toast(r.error.toUpperCase().slice(0, 40)); save(); render(); return; }
    S.canvas.items = r.items || []; S.canvas.fetched = now(); S.canvas.connected = true;
    const live = new Set(S.canvas.items.map(i => i.id)); S.canvas.done = S.canvas.done.filter(x => live.has(x));
    if (loud) toast('SYNCED ' + S.canvas.items.length); save(); render();
  });
}
function applyLook() { document.body.classList.toggle('calm', S.settings.calm !== false); document.documentElement.style.setProperty('--ink', S.settings.ink); document.documentElement.style.setProperty('--accent', S.settings.accent); }

/* ---------------- render + focus ---------------- */
let focusIdx = 0, tickT = 0;
function render(nav) {
  const v = top(), out = (SCREENS[v.s] || SCREENS.home)(v);
  const keep = nav ? null : { id: document.activeElement?.id, scroll: view.scrollTop };
  titleEl.textContent = out.title;
  view.innerHTML = out.html;
  if (nav) { view.scrollTop = 0; focusIdx = v.focus ?? 0; } else { view.scrollTop = keep.scroll; if (keep.id) document.getElementById(keep.id)?.focus({ preventScroll: true }); }
  if (!document.activeElement?.matches('input,textarea')) document.body.classList.remove('typing');   // a focused field may have just been removed
  markFocus(false);
  clearTimeout(tickT);
  if (out.tick || ['today', 'home'].includes(v.s)) tickT = setTimeout(() => { if (!document.body.classList.contains('typing')) render(); }, out.tick || 20000);
}
const focusables = () => [...view.querySelectorAll('[data-f]')];
function markFocus(scroll = true) {
  const f = focusables(); view.querySelectorAll('.foc').forEach(e => e.classList.remove('foc'));
  if (!f.length || !padUsed) return;
  focusIdx = Math.max(0, Math.min(f.length - 1, focusIdx)); top().focus = focusIdx;
  f[focusIdx].classList.add('foc'); if (scroll) f[focusIdx].scrollIntoView({ block: 'nearest' });
}
// spatial navigation: pick the nearest focusable in the pushed direction
function move(dir) {
  padUsed = true;
  const f = focusables(); if (!f.length) return;
  const cur = f[focusIdx]?.getBoundingClientRect(); if (!cur) { focusIdx = 0; markFocus(); return; }
  const cx = cur.left + cur.width / 2, cy = cur.top + cur.height / 2;
  let best = -1, bestScore = Infinity;
  f.forEach((el, i) => {
    if (i === focusIdx) return;
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, dx = x - cx, dy = y - cy;
    const along = dir === 'up' ? -dy : dir === 'down' ? dy : dir === 'left' ? -dx : dx, across = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
    if (along <= 2) return;
    const score = along + across * 2.2;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  if (best < 0 && (dir === 'down' || dir === 'right')) best = Math.min(f.length - 1, focusIdx + 1);
  if (best < 0 && (dir === 'up' || dir === 'left')) best = Math.max(0, focusIdx - 1);
  if (best !== focusIdx) { focusIdx = best; haptic('selection'); }
  markFocus();
}
function press() {
  padUsed = true;
  const el = focusables()[focusIdx]; if (!el) return;
  haptic('confirm');
  if (el.matches('input,textarea')) { el.focus(); return; }
  el.click();
}
let padUsed = false;

/* clicks anywhere */
view.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const f = focusables().indexOf(el); if (f >= 0) focusIdx = f;
  ACT[el.dataset.act]?.(el.dataset.arg);
});
view.addEventListener('input', e => { if (e.target.id === 'findQ') { top().q = e.target.value; const p = e.target.selectionStart; render(); const q = document.getElementById('findQ'); q?.focus(); q?.setSelectionRange(p, p); } });
document.addEventListener('focusin', e => { if (e.target.matches('input,textarea')) document.body.classList.add('typing'); });
document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches('input,textarea')) document.body.classList.remove('typing'); }, 50));

/* the trackball: drag your thumb across it in any direction and the highlight follows, one step per
   short slide (shorter when you flick fast), with a tick each step. A tap with no slide picks.
   Holding still on an edge keeps moving that way. The ball's dots roll under your thumb. */
const pad = document.getElementById('pad'), ball = pad.querySelector('span');
const STEP = 22;   // px of travel per step at a calm speed
let P = null, holdT = 0, repT = 0;
const nudge = c => { pad.className = c; clearTimeout(nudge.t); nudge.t = setTimeout(() => pad.className = '', 110); };
const edgeDir = e => {
  const r = pad.getBoundingClientRect(), px = (e.clientX - r.left) / r.width - .5, py = (e.clientY - r.top) / r.height - .5;
  if (Math.max(Math.abs(px), Math.abs(py)) < .26) return '';
  return Math.abs(px) > Math.abs(py) ? (px > 0 ? 'right' : 'left') : (py > 0 ? 'down' : 'up');
};
const roll = (x, y) => { ball.style.backgroundPosition = `${x}px ${y}px`; };
const stopRepeat = () => { clearTimeout(holdT); clearInterval(repT); };
pad.addEventListener('pointerdown', e => {
  e.preventDefault(); pad.setPointerCapture?.(e.pointerId); stopRepeat();
  P = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, lt: performance.now(), ax: 0, ay: 0, rx: 0, ry: 0, moved: 0, steps: 0, repeated: false, e };
  holdT = setTimeout(() => {      // pressing and holding on an edge: keep going, faster after a bit
    if (!P || P.moved > 6) return; const d = edgeDir(P.e); if (!d) return;
    P.repeated = true; let n = 0;
    repT = setInterval(() => { move(d); nudge(d); if (++n === 6) { clearInterval(repT); repT = setInterval(() => { move(d); nudge(d); }, 80); } }, 160);
  }, 380);
});
pad.addEventListener('pointermove', e => {
  if (!P) return; P.e = e;
  const dx = e.clientX - P.lx, dy = e.clientY - P.ly, t = performance.now(), dt = Math.max(1, t - P.lt);
  P.lx = e.clientX; P.ly = e.clientY; P.lt = t;
  P.moved += Math.hypot(dx, dy); P.rx += dx * .6; P.ry += dy * .6; roll(P.rx, P.ry);
  if (P.moved > 6) clearTimeout(holdT);
  if (P.repeated) return;
  // flick faster → shorter steps (like a trackball spinning)
  const speed = Math.hypot(dx, dy) / dt, step = speed > 1.2 ? STEP * .45 : speed > .6 ? STEP * .7 : STEP;
  P.ax += dx; P.ay += dy;
  // follow the stronger axis so a slightly crooked swipe still goes straight
  while (Math.abs(P.ax) >= step || Math.abs(P.ay) >= step) {
    if (Math.abs(P.ax) >= Math.abs(P.ay)) { const d = P.ax > 0 ? 'right' : 'left'; P.ax -= Math.sign(P.ax) * step; P.ay *= .5; move(d); nudge(d); }
    else { const d = P.ay > 0 ? 'down' : 'up'; P.ay -= Math.sign(P.ay) * step; P.ax *= .5; move(d); nudge(d); }
    P.steps++;
  }
});
const endPad = e => {
  stopRepeat(); if (!P) return; const p = P; P = null;
  if (p.repeated || p.steps) return;
  if (p.moved < 8) { const d = edgeDir(e); if (d) { move(d); nudge(d); } else { press(); nudge('press'); } return; }
  // a short slide that didn't reach a full step still counts as one
  const d = Math.abs(p.ax) > Math.abs(p.ay) ? (p.ax > 0 ? 'right' : 'left') : (p.ay > 0 ? 'down' : 'up'); move(d); nudge(d);
};
pad.addEventListener('pointerup', endPad);
pad.addEventListener('pointercancel', () => { stopRepeat(); P = null; });
pad.addEventListener('keydown', e => { const d = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key]; if (d) { e.preventDefault(); move(d); nudge(d); } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); nudge('press'); } });
document.getElementById('kBack').addEventListener('click', () => { haptic('selection'); back(); });
document.getElementById('kHome').addEventListener('click', () => { haptic('selection'); home(); });
document.addEventListener('keydown', e => {
  if (e.target.matches('input,textarea') || e.target === pad) { if (e.key === 'Escape') e.target.blur(); return; }
  const d = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
  if (d) { e.preventDefault(); move(d); nudge(d); } else if (e.key === 'Enter') { e.preventDefault(); press(); } else if (e.key === 'Escape' || e.key === 'Backspace') back();
});

/* clock in the bar */
const clockEl = document.getElementById('clock');
const tickClock = () => { clockEl.textContent = noClock() ? '' : clock(now()); };
setInterval(tickClock, 15000); tickClock();

/* first run: your week, the Monday pick-up and two starter routines. Only fills what's empty. */
function seed() {
  if (S.seeded) return;
  const w = (name, type, days, start, end, prep = 20, travel = 15) => ({ id: uid(), name, type, days, start, end, prep, travel });
  if (!S.week.length) {
    const workMWF = w('Work', 'work', [1, 3, 5], '14:30', '19:00');
    S.week.push(
      w('Class', 'class', [1], '10:00', '13:00'),
      workMWF,
      w('Work', 'work', [2], '09:00', '16:30'),
      w('Painting class', 'class', [2], '17:20', '21:00', 0, 20),   // straight from work
      w('Class', 'class', [3], '08:00', '13:00'),
      w('Work', 'work', [4, 6], '09:00', '18:00'),
      w('Class', 'class', [5], '12:00', '13:00'));
    if (!S.planLib.length) S.planLib.push({ id: uid(), name: 'Pick up my girl', after: workMWF.id, time: '19:00', days: [1], on: true, plugged: [], travel: 15, prep: 0, mins: 30 });
  }
  const has = n => S.routines.some(r => r.name.toLowerCase() === n.toLowerCase());
  if (!has('Morning')) S.routines.push({ id: uid(), created: now(), name: 'Morning', time: '08:00', at: { 3: '06:30' }, doneBy: '', days: [0, 1, 2, 3, 4, 5, 6],
    steps: [['Water', 2], ['Shower', 10], ['Brush teeth', 3], ['Get dressed', 6], ['Breakfast', 12], ['Pack bag', 4]].map(([name, mins]) => ({ name, mins })), shift: null });
  if (!has('Night')) S.routines.push({ id: uid(), created: now(), name: 'Night', time: '23:30', at: { 2: '22:30' }, doneBy: '', days: [0, 1, 2, 3, 4, 5, 6],
    steps: [['Phone on charger', 1], ['Clothes + bag for tomorrow', 5], ['Brush teeth', 3], ['Lights out', 1]].map(([name, mins]) => ({ name, mins })), shift: null });
  S.seeded = 'week-1';
  save();
}

/* start */
seed();
applyLook();
render(true);
if (NATIVE) {
  native('drain').then(r => { for (const a of (r?.actions || [])) applyAction(a.group, a.action); });
  if (!S.notifyAsked) { S.notifyAsked = true; native('permission'); }
  updateEtas(true); setInterval(() => updateEtas(), 5 * MIN);
  canvasCall('status').then(r => { if (r?.connected) { S.canvas.connected = true; syncCanvas(); } });
  syncReminders();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateEtas(); syncWidget(true); if (S.canvas.connected && now() - S.canvas.fetched > 30 * MIN) syncCanvas(); render(); if (NATIVE) native('drain').then(r => { for (const a of (r?.actions || [])) applyAction(a.group, a.action); }); syncReminders(); } });
window.jotitDebug = { S, dayItems, buildSchedule, starts, nextStart, routineTime, suggestionsFor, go, render, save, updateEtas, top, freeSlot, localSort };
})();
