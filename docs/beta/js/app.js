import { parseGPX } from './gpx.js';
import { buildProfile } from './profile.js';
import { buildPlan } from './plan.js';
import { DEFAULTS } from './solver.js';
import { renderCharts } from './chart.js';
import { acpTimes } from './acp.js';
import {
  packTrack, unpackTrack, trackHash, stableJSON, newId, nextVersionName, makeBundle, readBundle, planImport,
  fileSlug, comparePoints,
} from './library.js';
import * as store from './store.js';
import { t, setLang, getLang, detectLang, applyStatic } from './i18n.js';
import * as F from './format.js';

const MAIN_KEY = 'randopacer.settings.v1';
// A test copy of the page (in a beta/ folder) keeps its own settings, starting from the main page's.
const BETA = /\/beta\//.test(location.pathname);
const STORE_KEY = BETA ? 'randopacer.settings.beta' : MAIN_KEY;
const CDA = { tops: 0.40, hoods: 0.34, drops: 0.30, aero: 0.26 };
const BAGS_CDA = 0.03;

const $ = id => document.getElementById(id);
let course = null; // {name, profile, track (packed points), hash}
let lastPlan = null;

// ---------- settings ----------------------------------------------------

function defaultStart() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(7, 0, 0, 0);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T07:00`;
}

const FIELDS = {
  start: { def: defaultStart, type: 'text' },
  targetH: { def: 10, type: 'num' },
  targetM: { def: 0, type: 'num' },
  riderKg: { def: DEFAULTS.riderKg, type: 'num' },
  bikeKg: { def: DEFAULTS.bikeKg, type: 'num' },
  ftp: { def: '', type: 'numOrEmpty' },
  sensorCorr: { def: 0, type: 'num' },
  position: { def: 'hoods', type: 'text' },
  bags: { def: false, type: 'bool' },
  cdaCustom: { def: 0.32, type: 'num' },
  climbBoost: { def: DEFAULTS.climbBoost * 100, type: 'num' },
  vmax: { def: DEFAULTS.vmaxKmh, type: 'num' },
  fatigueOn: { def: DEFAULTS.fatigueOn, type: 'bool' },
  fatiguePer24h: { def: DEFAULTS.fatiguePer24h * 100, type: 'num' },
  nightOn: { def: DEFAULTS.nightOn, type: 'bool' },
  nightReduction: { def: DEFAULTS.nightReduction * 100, type: 'num' },
  vmaxNight: { def: DEFAULTS.vmaxNightKmh, type: 'num' },
  cutMode: { def: 'none', type: 'text' },
  acpDist: { def: '200', type: 'text' },
  cutInput: { def: 'clock', type: 'text' },
};

let pauses = [];
// Cutoffs as entered: {km, name, margin (min, 0 = free), openAt/closeAt (clock mode, 'YYYY-MM-DDTHH:MM'),
// openH/openM/closeH/closeM (elapsed mode)}. In ACP mode only km, name and margin are used.
let cutoffs = [];
let cutInputMode = 'clock';

function loadSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? (BETA ? localStorage.getItem(MAIN_KEY) : null)) || {};
  } catch { /* ignore */ }
  applySettings(saved);
}

/** Puts settings (as readSettings returns them) into the form. */
function applySettings(saved) {
  saved = JSON.parse(JSON.stringify(saved || {}));
  for (const [id, f] of Object.entries(FIELDS)) {
    const v = id in saved ? saved[id] : (typeof f.def === 'function' ? f.def() : f.def);
    const input = $(id);
    if (f.type === 'bool') input.checked = !!v; else input.value = v;
  }
  pauses = Array.isArray(saved.pauses) ? saved.pauses : [];
  cutoffs = Array.isArray(saved.cutoffs) ? saved.cutoffs : [];
  cutInputMode = $('cutInput').value;
}

/** Saved settings as the form would give them back (older saves may lack newer fields). */
function normalizeSettings(saved) {
  const v = {};
  for (const [id, f] of Object.entries(FIELDS)) {
    const x = id in saved ? saved[id] : (typeof f.def === 'function' ? f.def() : f.def);
    if (f.type === 'bool') v[id] = !!x;
    else if (f.type === 'num') v[id] = parseFloat(x) || 0;
    else if (f.type === 'numOrEmpty') v[id] = x === '' || x == null ? '' : (parseFloat(x) || '');
    else v[id] = String(x);
  }
  v.pauses = Array.isArray(saved.pauses) ? saved.pauses : [];
  v.cutoffs = Array.isArray(saved.cutoffs) ? saved.cutoffs : [];
  return v;
}

function readSettings() {
  const v = {};
  for (const [id, f] of Object.entries(FIELDS)) {
    const input = $(id);
    if (f.type === 'bool') v[id] = input.checked;
    else if (f.type === 'num') v[id] = parseFloat(input.value) || 0;
    else if (f.type === 'numOrEmpty') v[id] = input.value === '' ? '' : (parseFloat(input.value) || '');
    else v[id] = input.value;
  }
  v.pauses = pauses;
  v.cutoffs = cutoffs;
  localStorage.setItem(STORE_KEY, JSON.stringify(v));
  return v;
}

function toPlanSettings(v, profile = course.profile) {
  const cda = (v.position === 'custom' ? v.cdaCustom : CDA[v.position] ?? CDA.hoods) + (v.bags ? BAGS_CDA : 0);
  const startMs = Date.parse(v.start) || Date.now();
  return {
    riderKg: Math.max(30, v.riderKg),
    bikeKg: Math.max(3, v.bikeKg),
    ftp: v.ftp > 0 ? v.ftp : null,
    sensorCorr: Math.max(-20, Math.min(30, v.sensorCorr)) / 100,
    cda: Math.max(0.15, Math.min(0.8, cda)),
    climbBoost: Math.max(0, v.climbBoost) / 100,
    vmaxKmh: Math.max(15, v.vmax),
    fatigueOn: v.fatigueOn,
    fatiguePer24h: Math.max(0, v.fatiguePer24h) / 100,
    nightOn: v.nightOn,
    nightReduction: Math.min(0.9, Math.max(0, v.nightReduction) / 100),
    vmaxNightKmh: Math.max(15, v.vmaxNight),
    targetSec: (Math.max(0, v.targetH) * 60 + Math.max(0, v.targetM)) * 60,
    startMs,
    pauses: v.pauses.map(p => ({
      km: parseFloat(p.km), durMin: (parseFloat(p.h) || 0) * 60 + (parseFloat(p.m) || 0), type: p.type, name: p.name,
    })),
    cutoffs: planCutoffs(v, startMs, profile.total),
  };
}

// ---------- cutoffs -------------------------------------------------------

const pad2 = n => String(n).padStart(2, '0');
function toLocalInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
const startMsOf = v => Date.parse(v.start) || Date.now();
const isBlank = x => x == null || x === '';

/** Minutes after the planned start of a cutoff's opening or closing time, or null when not given. */
function cutMinutes(c, which, mode, startMs) {
  if (mode === 'clock') {
    const ms = Date.parse(c[`${which}At`] || '');
    return Number.isFinite(ms) ? Math.round((ms - startMs) / 60000) : null;
  }
  if (isBlank(c[`${which}H`]) && isBlank(c[`${which}M`])) return null;
  return (parseFloat(c[`${which}H`]) || 0) * 60 + (parseFloat(c[`${which}M`]) || 0);
}

function setCutMinutes(c, which, mode, startMs, min) {
  if (mode === 'clock') {
    c[`${which}At`] = min == null ? '' : toLocalInput(startMs + min * 60000);
  } else {
    c[`${which}H`] = min == null ? '' : Math.floor(min / 60);
    c[`${which}M`] = min == null ? '' : min % 60;
  }
}

const atFinish = (km, total) => km * 1000 >= total - 1000;
const isFinishKm = km => !!course && atFinish(km, course.profile.total);

/** Cutoffs for the plan: minutes after the planned start; ACP mode adds the finish. */
function planCutoffs(v, startMs, total) {
  if (v.cutMode === 'none') return [];
  const out = [];
  v.cutoffs.forEach((c, row) => {
    const km = parseFloat(c.km);
    if (!Number.isFinite(km) || km <= 0) return;
    const marginMin = parseFloat(c.margin) || 0;
    if (v.cutMode === 'acp') {
      if (atFinish(km, total)) return; // the finish is added below
      const { open, close } = acpTimes(km, +v.acpDist);
      out.push({ row, km, name: c.name, openMin: open, closeMin: close, marginMin });
    } else {
      const closeMin = cutMinutes(c, 'close', v.cutInput, startMs);
      if (closeMin == null) return;
      out.push({ row, km, name: c.name, openMin: cutMinutes(c, 'open', v.cutInput, startMs), closeMin, marginMin });
    }
  });
  if (v.cutMode === 'acp') {
    const totalKm = total / 1000;
    const { open, close } = acpTimes(totalKm, +v.acpDist, true);
    out.push({ row: 'finish', km: totalKm, name: '', openMin: open, closeMin: close, marginMin: 0, finish: true });
  }
  return out;
}

function onCutInputChange() {
  const next = $('cutInput').value;
  if (next === cutInputMode) return;
  const startMs = startMsOf(readSettings());
  for (const c of cutoffs) {
    for (const which of ['open', 'close']) {
      setCutMinutes(c, which, next, startMs, cutMinutes(c, which, cutInputMode, startMs));
    }
  }
  cutInputMode = next;
  renderCuts();
  schedule();
}

// Km of a cutoff: whole km unless it really has a decimal (positions snap to the track points).
function kmText(m) {
  const k = m / 1000;
  return F.num(k, Math.abs(k - Math.round(k)) < 0.05 ? 0 : 1);
}
const signedDuration = sec => (sec < 0 ? '−' : '') + F.duration(Math.abs(sec));
const marginStatus = sec => (sec >= 1800 ? 'good' : sec >= 0 ? 'warn' : 'bad');

function marginLabel(min) {
  return t('marginWanted', { m: min > 0 ? F.duration(min * 60) : t('marginFree') });
}

function renderCuts() {
  const v = readSettings();
  const mode = v.cutMode;
  $('cutFields').hidden = mode === 'none';
  $('acpDistField').hidden = mode !== 'acp';
  $('cutInputField').hidden = mode !== 'custom';
  $('cutHint').textContent = mode === 'acp' ? t('cutHintAcp') : t('cutHintCustom');
  const list = $('cutRows');
  list.textContent = '';
  if (mode === 'none') return;
  const startMs = startMsOf(v);
  cutoffs.forEach((c, i) => {
    const item = document.createElement('div');
    item.className = 'cut-item';
    const top = document.createElement('div');
    top.className = 'cut-top';
    const km = document.createElement('input');
    km.type = 'number'; km.inputMode = 'decimal'; km.min = 0; km.step = 'any'; km.className = 'w-km';
    km.setAttribute('aria-label', t('cutKm'));
    km.placeholder = t('cutKm');
    km.value = c.km ?? '';
    km.addEventListener('input', () => { c.km = km.value; schedule(); });
    km.addEventListener('change', () => renderCuts());
    const name = document.createElement('input');
    name.type = 'text'; name.maxLength = 30; name.className = 'w-name';
    name.setAttribute('aria-label', t('cutName'));
    name.placeholder = t('cutName');
    name.value = c.name || '';
    name.addEventListener('input', () => { c.name = name.value; schedule(); });
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'icon-btn'; del.textContent = '×';
    del.title = t('remove');
    del.setAttribute('aria-label', t('remove'));
    del.addEventListener('click', () => { cutoffs.splice(i, 1); renderCuts(); schedule(); });
    const kmLabel = document.createElement('span');
    kmLabel.className = 'cut-km-label';
    kmLabel.textContent = t('cutKm');
    top.append(kmLabel, km, name, del);
    item.append(top);

    const kmVal = parseFloat(c.km);
    if (mode === 'acp') {
      const times = document.createElement('div');
      times.className = 'hint cut-times';
      if (Number.isFinite(kmVal) && kmVal > 0) {
        const { open, close } = acpTimes(kmVal, +v.acpDist);
        times.textContent = t('cutTimes', { open: F.clock(startMs + open * 60000), close: F.clock(startMs + close * 60000) });
      }
      item.append(times);
    } else {
      const grid = document.createElement('div');
      grid.className = 'cut-grid';
      for (const which of ['open', 'close']) {
        const label = document.createElement('label');
        label.className = 'field';
        const span = document.createElement('span');
        span.textContent = t(which === 'open' ? 'cutOpen' : 'cutClose');
        label.append(span);
        if (v.cutInput === 'clock') {
          const inp = document.createElement('input');
          inp.type = 'datetime-local';
          inp.value = c[`${which}At`] || '';
          inp.addEventListener('input', () => { c[`${which}At`] = inp.value; schedule(); });
          label.append(inp);
        } else {
          const box = document.createElement('div');
          box.className = 'inline';
          for (const unit of ['H', 'M']) {
            const inp = document.createElement('input');
            inp.type = 'number'; inp.inputMode = 'numeric'; inp.min = 0; inp.step = 1;
            if (unit === 'M') inp.max = 59;
            inp.className = 'w-h';
            inp.setAttribute('aria-label', `${span.textContent} (${unit === 'H' ? t('hours') : t('minutes')})`);
            inp.value = c[`${which}${unit}`] ?? '';
            inp.addEventListener('input', () => { c[`${which}${unit}`] = inp.value; schedule(); });
            box.append(inp, ` ${unit === 'H' ? t('hours') : t('minutes')} `);
          }
          label.append(box);
        }
        grid.append(label);
      }
      item.append(grid);
    }

    // Target margin (not at the finish, where the goal itself decides).
    if (!isFinishKm(kmVal)) {
      const wrap = document.createElement('label');
      wrap.className = 'cut-margin';
      const lab = document.createElement('span');
      const range = document.createElement('input');
      range.type = 'range';
      range.min = 0;
      const closeMin = mode === 'acp'
        ? (Number.isFinite(kmVal) && kmVal > 0 ? acpTimes(kmVal, +v.acpDist).close : 240)
        : (cutMinutes(c, 'close', v.cutInput, startMs) ?? 240);
      const max = Math.min(1440, Math.max(240, Math.round(closeMin / 2 / 60) * 60));
      range.max = max;
      range.step = max > 480 ? 15 : 5;
      range.value = Math.min(max, parseFloat(c.margin) || 0);
      lab.textContent = marginLabel(+range.value);
      range.addEventListener('input', () => { c.margin = +range.value; lab.textContent = marginLabel(+range.value); schedule(); });
      wrap.append(lab, range);
      item.append(wrap);
    }

    const status = document.createElement('div');
    status.className = 'cut-status';
    status.id = `cutStatus-${i}`;
    item.append(status);
    list.append(item);
  });

  const fin = $('acpFinish');
  fin.hidden = mode !== 'acp' || !course;
  if (!fin.hidden) {
    const totalKm = course.profile.total / 1000;
    const { open, close } = acpTimes(totalKm, +v.acpDist, true);
    $('acpFinishText').textContent = t('acpFinish', {
      km: F.num(totalKm, 0), open: F.clock(startMs + open * 60000), close: F.clock(startMs + close * 60000),
    });
  }
}

function addCut() {
  const v = readSettings();
  const last = cutoffs[cutoffs.length - 1];
  const totalKm = course ? course.profile.total / 1000 : 200;
  const km = last ? Math.min(Math.round(totalKm) - 1, (parseFloat(last.km) || 0) + 50) : Math.round(Math.min(50, totalKm / 2));
  const c = { km, name: '', margin: 0 };
  // A plausible closing time to start from: 15 km/h from the start.
  setCutMinutes(c, 'close', v.cutInput, startMsOf(v), Math.round(km / 15 * 60));
  setCutMinutes(c, 'open', v.cutInput, startMsOf(v), null);
  cutoffs.push(c);
  renderCuts();
  schedule();
}

// ---------- pauses table --------------------------------------------------

function renderPauses() {
  const body = $('pauseRows');
  body.textContent = '';
  pauses.forEach((p, i) => {
    const tr = document.createElement('tr');
    const cell = (input) => { const td = document.createElement('td'); td.append(input); tr.append(td); return input; };
    const num = (key, attrs) => {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.inputMode = 'decimal';
      const { ariaLabel, ...rest } = attrs;
      Object.assign(inp, rest);
      inp.setAttribute('aria-label', ariaLabel);
      inp.value = p[key] ?? '';
      inp.addEventListener('input', () => { p[key] = inp.value; schedule(); });
      return inp;
    };
    cell(num('km', { min: 0, step: 'any', className: 'w-km', ariaLabel: t('pauseKm') }));
    const dur = document.createElement('td');
    dur.className = 'dur';
    const h = num('h', { min: 0, step: 1, className: 'w-h', ariaLabel: `${t('pauseDur')} (${t('hours')})` });
    const m = num('m', { min: 0, max: 59, step: 1, className: 'w-m', ariaLabel: `${t('pauseDur')} (${t('minutes')})` });
    dur.append(h, ' h ', m);
    tr.append(dur);
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', t('pauseType'));
    for (const ty of ['food', 'sleep', 'other']) {
      const o = document.createElement('option');
      o.value = ty; o.textContent = t(ty);
      sel.append(o);
    }
    sel.value = p.type || 'food';
    sel.addEventListener('change', () => { p.type = sel.value; schedule(); });
    cell(sel);
    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 30;
    name.className = 'w-name';
    name.setAttribute('aria-label', t('pauseName'));
    name.placeholder = t('pauseName');
    name.value = p.name || '';
    name.addEventListener('input', () => { p.name = name.value; schedule(); });
    cell(name);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn';
    del.title = t('remove');
    del.setAttribute('aria-label', t('remove'));
    del.textContent = '×';
    del.addEventListener('click', () => { pauses.splice(i, 1); renderPauses(); schedule(); });
    cell(del);
    body.append(tr);
  });
  $('pauseTable').hidden = pauses.length === 0;
}

function addPause() {
  const last = pauses[pauses.length - 1];
  const totalKm = course ? course.profile.total / 1000 : 200;
  const km = last ? Math.min(Math.round(totalKm) - 1, (parseFloat(last.km) || 0) + 100) : Math.round(Math.min(100, totalKm / 2));
  pauses.push({ km, h: 0, m: 20, type: 'food', name: '' });
  renderPauses();
  schedule();
}

// ---------- course loading ------------------------------------------------

// A new course starts from scratch, except for the rider (weight, FTP, power meter) and the
// rider's starting settings (bike, position, strategy). A course already saved reopens as last saved.
const RIDER_KEYS = ['riderKg', 'ftp', 'sensorCorr'];
const HABIT_KEYS = ['bikeKg', 'position', 'bags', 'cdaCustom', 'climbBoost', 'vmax',
  'fatigueOn', 'fatiguePer24h', 'nightOn', 'nightReduction', 'vmaxNight'];
const START_KEY = 'randopacer.startSettings';

function startSettings() {
  try { return JSON.parse(localStorage.getItem(START_KEY)); } catch { return null; }
}

function freshSettings() {
  const cur = normalizeSettings(readSettings());
  const habits = startSettings();
  const out = {};
  for (const [id, f] of Object.entries(FIELDS)) {
    if (RIDER_KEYS.includes(id)) out[id] = cur[id];
    else if (HABIT_KEYS.includes(id) && habits && id in habits) out[id] = habits[id];
    else out[id] = typeof f.def === 'function' ? f.def() : f.def;
  }
  out.pauses = [];
  out.cutoffs = [];
  return out;
}

function setStartSettings() {
  const v = normalizeSettings(readSettings());
  const out = { saved: Date.now() };
  for (const k of HABIT_KEYS) out[k] = v[k];
  localStorage.setItem(START_KEY, JSON.stringify(out));
  renderDefaultsState();
  toast(t('defaultsSaved'));
}

function clearStartSettings() {
  localStorage.removeItem(START_KEY);
  renderDefaultsState();
  toast(t('defaultsCleared'));
}

function renderDefaultsState() {
  const s = startSettings();
  $('defaultsState').textContent = s ? t('defaultsMine', { date: dateText(s.saved) }) : t('defaultsNone');
  $('clearDefaults').hidden = !s;
}

function notice(msg) {
  $('noticeText').textContent = msg || '';
  $('notice').hidden = !msg;
}

async function loadFile(file) {
  let next;
  try {
    const gpx = parseGPX(await file.text());
    const track = packTrack(gpx.points);
    next = { name: gpx.name || file.name.replace(/\.gpx$/i, ''), track, profile: buildProfile(unpackTrack(track)) };
  } catch (e) {
    const key = { noPoints: 'errNoPoints', noElevation: 'errNoElevation' }[e.code] || 'errRead';
    showError(t(key));
    return;
  }
  // The plan on screen is about to be replaced.
  if (isDirty() && !confirm(t('confirmReplace'))) return;
  const known = lib.courses.find(c => c.hash === trackHash(next.track));
  const latest = known && lib.versions.filter(v => v.courseId === known.id).sort((a, b) => b.updated - a.updated)[0];
  showError(null);
  setCourse(next);
  if (latest) {
    loadVersion(latest, known);
    notice(t('noticeLatest', { version: latest.name, date: dateText(latest.updated) }));
    return;
  }
  if (known) { course.name = known.name; showCourseInfo(); }
  applySettings(freshSettings());
  work = { courseId: known ? known.id : null, versionId: null };
  savedJSON = null;
  notice(t('noticeFresh'));
  renderPauses();
  renderCuts();
  update();
  saveWork();
}

/** The course to plan, from its packed track (points rounded the same way whether loaded or saved). */
function setCourse({ name, track, profile }) {
  course = { name, track, hash: trackHash(track), profile: profile || buildProfile(unpackTrack(track)) };
  showCourseInfo();
}

function showCourseInfo() {
  $('courseInfo').hidden = !course;
  if (!course) return;
  $('courseInfo').textContent = t('courseInfo', {
    dist: F.km(course.profile.total), gain: F.meters(course.profile.gain), name: course.name,
  });
}

// ---------- results -------------------------------------------------------

let timer = null;
function schedule() { clearTimeout(timer); timer = setTimeout(update, 150); }

function update() {
  const v = readSettings();
  $('customCda').hidden = v.position !== 'custom';
  $('fatigueFields').hidden = !v.fatigueOn;
  $('nightFields').hidden = !v.nightOn;
  renderPlanBar();
  if (!course) { renderResults(null); return; }
  const s = toPlanSettings(v);
  const plan = buildPlan(course.profile, s);
  if (!plan.ok) {
    let msg;
    if (plan.error === 'pausesExceed') msg = t('errPausesExceed', { pauses: F.duration(plan.pauseTotal) });
    else if (plan.error === 'anchorTooFast') {
      const c = plan.cutoffs.find(x => Math.abs(x.pos - plan.pos) < 1);
      msg = t('errAnchor', {
        km: kmText(plan.pos),
        time: F.clock(s.startMs + plan.minT * 1000),
        margin: c ? signedDuration(c.closeMin * 60 - plan.minT) : '',
      });
    } else msg = t('errTooFast', { min: F.duration(plan.minTotal) });
    showError(msg);
    renderResults(null, true);
    clearCutStatus();
    return;
  }
  showError(null);
  lastPlan = { plan, s };
  renderResults(lastPlan);
}

function showError(msg) {
  $('error').hidden = !msg;
  $('error').textContent = msg || '';
}

function tile(label, value, detail, status) {
  const d = document.createElement('div');
  d.className = 'tile';
  const l = document.createElement('div'); l.className = 'tile-label'; l.textContent = label;
  const v = document.createElement('div'); v.className = 'tile-value';
  if (status) {
    const icon = document.createElement('span');
    icon.className = `status status-${status}`;
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = { realistic: '✓', ambitious: '!', unrealistic: '✕' }[status];
    v.append(icon);
  }
  v.append(value);
  d.append(l, v);
  if (detail) { const s = document.createElement('div'); s.className = 'tile-detail'; s.textContent = detail; d.append(s); }
  return d;
}

function renderResults(data, keepEmptyHidden = false) {
  $('empty').hidden = !!data || keepEmptyHidden || !!course;
  $('results').hidden = !data;
  if (!data) return;
  const { plan, s } = data;
  const multiDay = plan.sim.total > 20 * 3600;

  const tiles = $('tiles');
  tiles.textContent = '';
  tiles.append(
    tile(t('arrival'), F.clock(plan.arrivalMs, multiDay || new Date(plan.arrivalMs).getDate() !== new Date(s.startMs).getDate()),
      F.duration(plan.sim.total)),
    tile(t('moving'), F.duration(plan.sim.moving), `${t('pauseTime')} ${F.duration(plan.pauseTotal)}`),
    tile(t('avgSpeed'), `${F.num(course.profile.total / plan.sim.moving * 3.6, 1)} km/h`),
    tile(t('avgPower'), `${F.num(plan.avgPower * plan.meterFactor)} W`,
      t('np', { np: `${F.num(plan.np * plan.meterFactor)} W` }) + (s.sensorCorr ? ` · ${t('meterUnits')}` : '')),
  );
  if (plan.verdict) {
    tiles.append(tile(t('intensity'), t(plan.verdict),
      t('intensityDetail', { pct: F.num(plan.intensity * 100), sus: F.num(plan.sustainable * 100) }), plan.verdict));
  } else {
    tiles.append(tile(t('intensity'), '—', t('noFtp')));
  }
  $('tooEasy').hidden = !plan.tooEasy;
  renderCutResults(plan, s, multiDay, tiles);

  renderCharts($('charts'), {
    profile: course.profile, segments: plan.segments, rows: plan.sim.rows,
    pauses: plan.pauses, nightRanges: plan.nightRanges, startMs: s.startMs, meterFactor: plan.meterFactor,
    cutoffs: plan.cutoffs.map(c => ({ pos: c.pos, label: `${c.name || t('cutLegend')} · ${F.clock(s.startMs + c.closeMin * 60000, multiDay)}`, status: marginStatus(c.margin) })),
  });
  renderTable(plan, s, multiDay);

  $('code').value = plan.code;
  $('codeSize').textContent = t('codeSize', { n: F.num(plan.code.length), seg: plan.segments.length });
  $('codeTooLong').hidden = !plan.codeTooLong;
}

function clearCutStatus() {
  cutoffs.forEach((_, i) => { const el = $(`cutStatus-${i}`); if (el) el.textContent = ''; });
  $('acpFinishStatus').textContent = '';
  $('cutWarn').hidden = true;
}

/** Status under each cutoff in the settings, warnings and the smallest-margin tile. */
function renderCutResults(plan, s, multiDay, tiles) {
  clearCutStatus();
  const cuts = plan.cutoffs || [];
  const clockOf = min => F.clock(s.startMs + min * 60000, multiDay);
  for (const c of cuts) {
    const el = c.row === 'finish' ? null : $(`cutStatus-${c.row}`);
    const text = c.early > 0
      ? t('cutPlanEarly', { time: F.clock(s.startMs + c.t * 1000, multiDay), early: F.duration(c.early) })
      : t('cutPlan', { time: F.clock(s.startMs + c.t * 1000, multiDay), margin: signedDuration(c.margin) });
    const status = c.early > 0 ? 'warn' : marginStatus(c.margin);
    if (el) { el.textContent = text; el.className = `cut-status m-${status}`; }
    if (c.row === 'finish') {
      const fs = $('acpFinishStatus');
      fs.textContent = t('cutPlan', { time: F.clock(s.startMs + c.t * 1000, multiDay), margin: signedDuration(c.margin) });
      fs.className = `cut-status m-${marginStatus(c.margin)}`;
    }
  }
  // Cutoffs entered without a closing time.
  if ($('cutMode').value === 'custom') {
    cutoffs.forEach((c, i) => {
      const el = $(`cutStatus-${i}`);
      if (el && !el.textContent && parseFloat(c.km) > 0) { el.textContent = t('cutNeedsClose'); el.className = 'cut-status m-warn'; }
    });
  }

  const warn = $('cutWarn');
  warn.textContent = '';
  for (const c of cuts) {
    const name = c.name ? ` (${c.name})` : '';
    let msg = null;
    if (c.margin < 0) {
      msg = c.finish
        ? t('warnFinish', { late: F.duration(-c.margin), time: clockOf(c.closeMin) })
        : t('warnLate', { km: kmText(c.pos), name, late: F.duration(-c.margin), time: clockOf(c.closeMin) });
    } else if (c.early > 0) {
      msg = t('warnEarly', { km: kmText(c.pos), name, early: F.duration(c.early), time: clockOf(c.openMin) });
    }
    if (msg) {
      const li = document.createElement('li');
      li.className = c.margin < 0 ? 'm-bad' : 'm-warn';
      li.textContent = msg;
      warn.append(li);
    }
  }
  warn.hidden = !warn.childElementCount;

  if (cuts.length) {
    const worst = cuts.reduce((a, c) => (c.margin < a.margin ? c : a));
    const icon = { good: 'realistic', warn: 'ambitious', bad: 'unrealistic' }[marginStatus(worst.margin)];
    tiles.append(tile(t('tileMargin'), signedDuration(worst.margin), t('tileMarginAt', { km: kmText(worst.pos) }), icon));
  }
}

function marginSpan(sec, withWord = true) {
  const span = document.createElement('span');
  span.className = `m-${marginStatus(sec)}`;
  span.textContent = withWord ? t('rowMargin', { margin: signedDuration(sec) }) : signedDuration(sec);
  return span;
}

function renderTable(plan, s, multiDay) {
  const body = $('passRows');
  body.textContent = '';
  for (const r of plan.passages) {
    const tr = document.createElement('tr');
    if (r.kind !== 'mark') tr.className = `row-${r.kind}`;
    let what = '';
    if (r.kind === 'start') what = t('rowStart');
    else if (r.kind === 'finish') {
      what = document.createDocumentFragment();
      what.append(t('rowFinish'));
      if (r.cutoff) {
        what.append(` · ${t('cutCloseOnly', { close: F.clock(s.startMs + r.cutoff.closeMin * 60000, multiDay) })} · `, marginSpan(r.cutoff.margin));
      }
    } else if (r.kind === 'cutoff') {
      const c = r.cutoff;
      what = document.createDocumentFragment();
      what.append(`${t('rowCutoff', { name: c.name ? ` ${c.name}` : '', time: F.clock(s.startMs + c.closeMin * 60000, multiDay) })} · `, marginSpan(c.margin));
    } else if (r.kind === 'pause') {
      what = `${t('rowPause', { name: r.pause.name || t(r.pause.type), dur: F.duration(r.pause.dur) })} · ${t('rowLeave', { time: F.clock(s.startMs + r.tLeave * 1000, multiDay) })}`;
    }
    const cells = [
      F.num(r.pos / 1000, 1),
      what,
      F.clock(s.startMs + r.t * 1000, multiDay),
      F.elapsed(r.t),
      F.meters(r.gain),
      r.speed != null ? `${F.num(r.speed, 1)} km/h` : '',
      r.power != null ? `${F.num(r.power * plan.meterFactor)} W` : '',
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      if (typeof c === 'string') td.textContent = c; else td.append(c);
      tr.append(td);
    }
    body.append(tr);
  }
}

// ---------- saved plans -----------------------------------------------------
// A course (the track) holds versions (the settings). The plan on screen may be one of them,
// changed or not since it was saved, or not saved at all.

let lib = { courses: [], versions: [] };
let work = { courseId: null, versionId: null };
let savedJSON = null; // the open version's settings, to tell when the form differs from them

const byId = (list, id) => list.find(x => x.id === id);
const currentJSON = () => stableJSON(normalizeSettings(readSettings()));

async function refreshLib() {
  try {
    const [courses, versions] = await Promise.all([store.allCourses(), store.allVersions()]);
    lib = { courses, versions };
  } catch { lib = { courses: [], versions: [] }; }
}

/** Keeps the course on screen and which version it is, for the next visit. */
async function saveWork() {
  try {
    await store.setState('work', course ? { name: course.name, track: course.track, ...work } : { ...work });
  } catch { /* nothing kept: the page still works */ }
}

async function restoreWork() {
  await refreshLib();
  let w = null;
  try { w = await store.getState('work'); } catch { /* none */ }
  if (w && w.track && !course) {
    try {
      setCourse({ name: w.name, track: w.track });
      const ver = byId(lib.versions, w.versionId);
      work = {
        courseId: byId(lib.courses, w.courseId) ? w.courseId : null,
        versionId: ver && ver.courseId === w.courseId ? ver.id : null,
      };
      savedJSON = work.versionId ? stableJSON(normalizeSettings(ver.settings)) : null;
      renderCuts();
      update();
    } catch { course = null; }
  }
  renderPlanBar();
}

const isDirty = () => !!course && (!work.versionId || currentJSON() !== savedJSON);

function renderPlanBar() {
  const c = byId(lib.courses, work.courseId);
  const ver = byId(lib.versions, work.versionId);
  const dirty = isDirty();
  let name, state = '';
  if (!course) name = t('planNone');
  else if (ver) {
    name = `${c ? c.name : course.name} › ${ver.name}`;
    state = dirty ? t('planDirty') : t('planSaved');
  } else {
    name = c ? c.name : course.name;
    state = t('planUnsaved');
  }
  $('planName').textContent = name;
  $('planState').textContent = state;
  $('planState').className = `plan-state ${dirty ? 'm-warn' : 'm-good'}`;
  $('saveBtn').disabled = !course || (!!ver && !dirty);
  $('saveAsBtn').disabled = !course;
  $('libCount').textContent = lib.versions.length ? ` (${lib.versions.length})` : '';
}

function toast(msg, bad = false) {
  const el = $('toast');
  // Above an open window, which sits on top of the page.
  const dialogs = document.querySelectorAll('dialog[open]');
  const host = dialogs.length ? dialogs[dialogs.length - 1] : document.body;
  if (el.parentNode !== host) host.append(el);
  el.textContent = msg;
  el.className = `toast${bad ? ' toast-bad' : ''}`;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, bad ? 6000 : 3000);
}

/** Runs a storage step; tells the rider when the browser refuses (private browsing…). */
async function stored(fn) {
  try { await fn(); return true; } catch (e) { console.error(e); toast(t('storeError'), true); return false; }
}

/** What the library shows for a version: arrival, average power, smallest margin. */
function summaryOf(v, profile = course.profile) {
  const s = toPlanSettings(v, profile);
  const plan = buildPlan(profile, s);
  if (!plan.ok) return { error: plan.error, startMs: s.startMs };
  const cuts = plan.cutoffs || [];
  return {
    startMs: s.startMs,
    arrivalMs: plan.arrivalMs,
    total: plan.sim.total,
    power: Math.round(plan.avgPower * plan.meterFactor),
    minMargin: cuts.length ? Math.min(...cuts.map(x => x.margin)) : null,
  };
}

async function onSave() {
  if (!course) return;
  const ver = byId(lib.versions, work.versionId);
  if (!ver) { openSaveDialog(); return; }
  const v = normalizeSettings(readSettings());
  const now = Date.now();
  const c = byId(lib.courses, ver.courseId);
  const ok = await stored(() => store.put({
    courses: c ? [{ ...c, updated: now }] : [],
    versions: [{ ...ver, settings: v, summary: summaryOf(v), updated: now }],
  }));
  if (!ok) return;
  savedJSON = stableJSON(v);
  await refreshLib();
  renderPlanBar();
  toast(t('saved'));
}

function openSaveDialog() {
  if (!course) return;
  const c = byId(lib.courses, work.courseId);
  $('saveCourseField').hidden = !!c;
  $('saveCourse').required = !c;
  $('saveCourse').value = course.name || '';
  $('saveCourseText').hidden = !c;
  $('saveCourseText').textContent = c ? t('saveInCourse', { name: c.name }) : '';
  const names = c ? lib.versions.filter(x => x.courseId === c.id).map(x => x.name) : [];
  $('saveVersion').value = nextVersionName(names, t('versionDefault', { n: '{n}' }));
  $('saveDlg').showModal();
  $('saveVersion').select();
}

async function onSaveSubmit(e) {
  e.preventDefault();
  const now = Date.now();
  let c = byId(lib.courses, work.courseId);
  c = c ? { ...c, updated: now } : {
    id: newId(), name: $('saveCourse').value.trim() || course.name, hash: course.hash, track: course.track,
    total: course.profile.total, gain: course.profile.gain, created: now, updated: now,
  };
  const v = normalizeSettings(readSettings());
  const ver = {
    id: newId(), courseId: c.id, name: $('saveVersion').value.trim() || t('versionDefault', { n: 1 }),
    settings: v, summary: summaryOf(v), created: now, updated: now,
  };
  if (!(await stored(() => store.put({ courses: [c], versions: [ver] })))) return;
  store.keep();
  work = { courseId: c.id, versionId: ver.id };
  savedJSON = stableJSON(v);
  course.name = c.name;
  showCourseInfo();
  await refreshLib();
  saveWork();
  renderPlanBar();
  $('saveDlg').close();
  toast(t('saved'));
}

async function openVersion(id) {
  const ver = byId(lib.versions, id);
  const c = ver && byId(lib.courses, ver.courseId);
  if (!c) return;
  if (isDirty() && !confirm(t('confirmDiscard'))) return;
  notice(null);
  loadVersion(ver, c);
  $('libDlg').close();
}

/** Puts a saved version on screen, with its course. */
function loadVersion(ver, c) {
  applySettings(ver.settings);
  if (course && course.hash === c.hash) { course.name = c.name; showCourseInfo(); } else setCourse({ name: c.name, track: c.track });
  work = { courseId: c.id, versionId: ver.id };
  savedJSON = stableJSON(normalizeSettings(ver.settings));
  showError(null);
  renderPauses();
  renderCuts();
  update();
  saveWork();
}

// ----- library window

function download(name, data) {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const today = () => new Date().toISOString().slice(0, 10);

function exportCourse(c, versions) {
  const name = versions.length === 1 ? `${fileSlug(c.name)}-${fileSlug(versions[0].name)}` : fileSlug(c.name);
  download(`RandoPacer-${name}.json`, makeBundle([c], versions));
}

async function importFile(file) {
  let incoming = null;
  try { incoming = readBundle(JSON.parse(await file.text())); } catch { incoming = null; }
  if (!incoming) { toast(t('importBad'), true); return; }
  await refreshLib();
  const res = planImport(lib.courses, lib.versions, incoming, { suffix: t('importedSuffix') });
  if (!(await stored(() => store.put(res)))) return;
  store.keep();
  await refreshLib();
  // The course on screen may be one of those imported.
  if (course && !work.courseId) {
    const known = lib.courses.find(c => c.hash === course.hash);
    if (known) { work.courseId = known.id; saveWork(); }
  }
  renderLib();
  renderPlanBar();
  toast(t('importDone', { added: res.added, same: res.same }));
}

function dateText(ms) {
  return new Date(ms).toLocaleString(getLang() === 'fr' ? 'fr-FR' : 'en-GB',
    { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function summaryText(sum) {
  if (!sum) return '';
  if (sum.error) return t('sumError');
  const multiDay = sum.total > 20 * 3600 || new Date(sum.arrivalMs).getDate() !== new Date(sum.startMs).getDate();
  const parts = [t('sumArrival', { time: F.clock(sum.arrivalMs, multiDay) }), `${F.num(sum.power)} W`];
  if (sum.minMargin != null) parts.push(t('sumMargin', { m: signedDuration(sum.minMargin) }));
  return parts.join(' · ');
}

function button(label, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

/** "⋯" menu of secondary actions. */
function menu(items) {
  const d = document.createElement('details');
  d.className = 'menu';
  const sum = document.createElement('summary');
  sum.textContent = '⋯';
  sum.setAttribute('aria-label', t('more'));
  sum.title = t('more');
  const list = document.createElement('div');
  list.className = 'menu-list';
  for (const [label, fn, danger] of items) {
    list.append(button(label, danger ? 'menu-item danger' : 'menu-item', () => { d.open = false; fn(); }));
  }
  d.append(sum, list);
  return d;
}

async function afterChange() {
  await refreshLib();
  if (!byId(lib.versions, work.versionId)) { work.versionId = null; savedJSON = null; }
  if (!byId(lib.courses, work.courseId)) work.courseId = null;
  const c = byId(lib.courses, work.courseId);
  if (c && course) { course.name = c.name; showCourseInfo(); }
  saveWork();
  renderLib();
  renderPlanBar();
}

function renderLib() {
  const list = $('libList');
  list.textContent = '';
  $('exportAll').disabled = !lib.courses.length;
  if (!lib.courses.length) {
    const p = document.createElement('p');
    p.className = 'lib-empty';
    p.textContent = t('libEmpty');
    list.append(p);
    return;
  }
  const courses = [...lib.courses].sort((a, b) => b.updated - a.updated);
  for (const c of courses) {
    const versions = lib.versions.filter(v => v.courseId === c.id).sort((a, b) => a.created - b.created);
    const sec = document.createElement('section');
    sec.className = 'lib-course';

    const head = document.createElement('div');
    head.className = 'lib-head';
    const title = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = c.name;
    const info = document.createElement('div');
    info.className = 'hint';
    info.textContent = `${F.km(c.total)} · D+ ${F.meters(c.gain)} · ${t(versions.length > 1 ? 'nVersions' : 'oneVersion', { n: versions.length })}`;
    title.append(strong, info);
    head.append(title, menu([
      [t('rename'), async () => {
        const name = prompt(t('promptRename'), c.name);
        if (name && name.trim()) { await stored(() => store.put({ courses: [{ ...c, name: name.trim(), updated: Date.now() }] })); afterChange(); }
      }],
      [t('exportFile'), () => exportCourse(c, versions)],
      [t('delete'), async () => {
        if (!confirm(t('confirmDelCourse', { name: c.name, n: versions.length }))) return;
        await stored(() => store.deleteCourse(c.id));
        afterChange();
      }, true],
    ]));
    sec.append(head);

    const ul = document.createElement('ul');
    ul.className = 'lib-versions';
    const picked = new Set();
    const cmp = button('', 'btn btn-secondary', () => compareVersions(c, versions.filter(v => picked.has(v.id))));
    const syncCompare = () => {
      cmp.textContent = t('compareBtn', { n: picked.size });
      cmp.disabled = picked.size < 2;
      ul.querySelectorAll('input[type=checkbox]').forEach(box => { box.disabled = !box.checked && picked.size >= 3; });
    };
    for (const v of versions) {
      const li = document.createElement('li');
      li.className = `lib-version${v.id === work.versionId ? ' current' : ''}`;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.setAttribute('aria-label', t('comparePick', { name: v.name }));
      box.addEventListener('change', () => { if (box.checked) picked.add(v.id); else picked.delete(v.id); syncCompare(); });
      const main = document.createElement('div');
      main.className = 'lib-vmain';
      const nm = document.createElement('div');
      nm.className = 'lib-vname';
      nm.textContent = v.name;
      if (v.id === work.versionId) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = t('openedTag');
        nm.append(' ', tag);
      }
      const sum = document.createElement('div');
      sum.className = 'hint';
      sum.textContent = summaryText(v.summary);
      const when = document.createElement('div');
      when.className = 'hint small';
      when.textContent = t('updatedOn', { date: dateText(v.updated) });
      main.append(nm, sum, when);
      li.append(box, main, button(t('open'), 'btn btn-small', () => openVersion(v.id)), menu([
        [t('rename'), async () => {
          const name = prompt(t('promptRename'), v.name);
          if (name && name.trim()) { await stored(() => store.put({ versions: [{ ...v, name: name.trim(), updated: Date.now() }] })); afterChange(); }
        }],
        [t('duplicate'), async () => {
          const now = Date.now();
          await stored(() => store.put({ versions: [{ ...v, id: newId(), name: v.name + t('copySuffix'), created: now, updated: now }] }));
          afterChange();
        }],
        [t('exportFile'), () => exportCourse(c, [v])],
        [t('delete'), async () => {
          if (!confirm(t('confirmDelVersion', { name: v.name }))) return;
          await stored(() => store.deleteVersion(v.id));
          afterChange();
        }, true],
      ]));
      ul.append(li);
    }
    sec.append(ul);
    if (versions.length >= 2) {
      const foot = document.createElement('div');
      foot.className = 'lib-compare';
      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = t('compareHint');
      foot.append(cmp, hint);
      sec.append(foot);
      syncCompare();
    }
    list.append(sec);
  }
}

async function openLibrary() {
  await refreshLib();
  renderLib();
  $('libDlg').showModal();
}

// ----- comparison

const SETTING_ROWS = [
  ['position', v => t(`pos${v.position[0].toUpperCase()}${v.position.slice(1)}`) + (v.position === 'custom' ? ` ${F.num(v.cdaCustom, 2)}` : '')],
  ['bags', v => t(v.bags ? 'yes' : 'no')],
  ['riderKg', v => F.num(v.riderKg, 1)],
  ['bikeKg', v => F.num(v.bikeKg, 1)],
  ['ftp', v => (v.ftp ? `${v.ftp} W` : '—')],
  ['sensorCorr', v => `${v.sensorCorr} %`],
  ['climbBoost', v => `${v.climbBoost} %`],
  ['vmax', v => `${v.vmax} km/h`],
  ['fatigue', v => (v.fatigueOn ? `${t('yes')} · ${v.fatiguePer24h} %` : t('no'))],
  ['night', v => (v.nightOn ? `${t('yes')} · ${v.nightReduction} % · ${v.vmaxNight} km/h` : t('no'))],
];

function compareVersions(c, versions) {
  const profile = buildProfile(unpackTrack(c.track));
  const cols = versions.map(ver => {
    const v = normalizeSettings(ver.settings);
    const s = toPlanSettings(v, profile);
    const plan = buildPlan(profile, s);
    return { ver, v, s, plan: plan.ok ? plan : null };
  });
  const multiDay = cols.some(x => x.plan && (x.plan.sim.total > 20 * 3600 ||
    new Date(x.plan.arrivalMs).getDate() !== new Date(x.s.startMs).getDate()));
  const clock = (x, sec) => F.clock(x.s.startMs + sec * 1000, multiDay);

  const table = $('cmpTable');
  table.textContent = '';
  const row = (label, cells, cls) => {
    const tr = document.createElement('tr');
    if (cls) tr.className = cls;
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = label;
    tr.append(th);
    for (const cell of cells) {
      const td = document.createElement('td');
      if (cell instanceof Node) td.append(cell); else td.textContent = cell ?? '—';
      tr.append(td);
    }
    table.append(tr);
  };
  const section = label => {
    const tr = document.createElement('tr');
    tr.className = 'cmp-section';
    const th = document.createElement('th');
    th.colSpan = cols.length + 1;
    th.textContent = label;
    tr.append(th);
    table.append(tr);
  };
  const ok = fn => cols.map(x => (x.plan ? fn(x) : null));

  const head = document.createElement('tr');
  head.append(document.createElement('th'));
  for (const x of cols) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = x.ver.name;
    head.append(th);
  }
  const thead = document.createElement('thead');
  thead.append(head);
  table.append(thead);

  section(t('sSummary'));
  row(t('cmpStart'), cols.map(x => F.clock(x.s.startMs, true)));
  row(t('cmpGoal'), cols.map(x => F.duration(x.s.targetSec)));
  row(t('arrival'), cols.map(x => (x.plan ? F.clock(x.plan.arrivalMs, multiDay) : t('cmpError'))));
  row(t('moving'), ok(x => F.duration(x.plan.sim.moving)));
  row(t('pauseTime'), ok(x => F.duration(x.plan.pauseTotal)));
  row(t('avgSpeed'), ok(x => `${F.num(profile.total / x.plan.sim.moving * 3.6, 1)} km/h`));
  row(t('avgPower'), ok(x => `${F.num(x.plan.avgPower * x.plan.meterFactor)} W`));
  row(t('intensity'), ok(x => (x.plan.verdict ? `${F.num(x.plan.intensity * 100)} % · ${t(x.plan.verdict)}` : '—')));
  if (cols.some(x => x.plan && x.plan.cutoffs.length)) {
    row(t('tileMargin'), ok(x => {
      if (!x.plan.cutoffs.length) return '—';
      const worst = x.plan.cutoffs.reduce((a, b) => (b.margin < a.margin ? b : a));
      return marginSpan(worst.margin, false);
    }));
  }

  const differing = SETTING_ROWS.filter(([, fmt]) => new Set(cols.map(x => fmt(x.v))).size > 1);
  if (differing.length) {
    section(t('cmpSettings'));
    for (const [key, fmt] of differing) row(t(key), cols.map(x => fmt(x.v)));
  }

  const points = comparePoints(cols.map(x => x.plan));
  if (points.length) {
    section(t('cmpPoints'));
    for (const p of points) {
      const first = p.cells.find(Boolean);
      let label;
      if (p.kind === 'pause') label = `${t('cutKm')} ${kmText(p.pos)} · ${first.pause.name || t(first.pause.type)}`;
      else if (first.cutoff.finish) label = t('rowFinish');
      else label = `${t('cutKm')} ${kmText(p.pos)} · ${first.cutoff.name || t('cutLegend')}`;
      row(label, p.cells.map((r, i) => {
        if (!r) return '—';
        const x = cols[i];
        if (p.kind === 'pause') return t('cmpPause', { arr: clock(x, r.t), leave: clock(x, r.tLeave), dur: F.duration(r.pause.dur) });
        const frag = document.createDocumentFragment();
        frag.append(`${clock(x, r.cutoff.t)} · `, marginSpan(r.cutoff.margin));
        return frag;
      }), p.kind === 'cutoff' ? 'cmp-cutoff' : '');
    }
  }

  $('cmpTitle').textContent = t('cmpTitle', { name: c.name });
  $('cmpDlg').showModal();
}

// ---------- language --------------------------------------------------------

function applyLang(l) {
  setLang(l);
  localStorage.setItem('randopacer.lang', l);
  applyStatic();
  $('langBtn').textContent = getLang() === 'fr' ? 'EN' : 'FR';
  $('langBtn').setAttribute('aria-label', getLang() === 'fr' ? 'English' : 'Français');
  showCourseInfo();
  renderPauses();
  renderCuts();
  update();
  renderPlanBar();
  renderDefaultsState();
  renderPanelToggle();
  if ($('libDlg').open) renderLib();
}

// ---------- settings panel that folds away ---------------------------------

const PANEL_KEY = 'randopacer.panel';

function renderPanelToggle() {
  const folded = $('layout').classList.contains('folded');
  const label = t(folded ? 'showSettings' : 'hideSettings');
  const b = $('panelToggle');
  b.setAttribute('aria-expanded', String(!folded));
  b.setAttribute('aria-label', label);
  b.title = label;
}

function setFolded(folded) {
  $('layout').classList.toggle('folded', folded);
  renderPanelToggle();
  localStorage.setItem(PANEL_KEY, folded ? 'folded' : 'open');
  // The charts take the new width.
  if (lastPlan && !$('results').hidden) requestAnimationFrame(() => renderResults(lastPlan));
}

// ---------- init ------------------------------------------------------------

function init() {
  if (BETA) {
    const badge = document.createElement('span');
    badge.className = 'beta';
    badge.textContent = 'bêta';
    document.querySelector('h1').append(' ', badge);
  }
  loadSettings();
  applyLang(detectLang());
  // Folded last time: fold again once a course is on screen (without one, the settings come first).
  restoreWork().then(() => { if (course && localStorage.getItem(PANEL_KEY) === 'folded') setFolded(true); });
  $('panelToggle').addEventListener('click', () => setFolded(!$('layout').classList.contains('folded')));
  // The GPX picker, the stops and the cutoffs handle their own changes.
  const own = e => e.target.closest('#pauseRows, #cutRows, #gpx');
  $('settings').addEventListener('input', e => { if (!own(e)) schedule(); });
  $('settings').addEventListener('change', e => { if (!own(e)) schedule(); });
  // Cutoff settings that change the rows themselves.
  $('cutMode').addEventListener('change', renderCuts);
  $('acpDist').addEventListener('change', renderCuts);
  $('cutInput').addEventListener('change', onCutInputChange);
  $('start').addEventListener('change', () => { if ($('cutMode').value === 'acp') renderCuts(); });
  $('addCut').addEventListener('click', addCut);
  $('gpx').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadFile(f); });
  $('noticeClose').addEventListener('click', () => notice(null));
  $('setDefaults').addEventListener('click', setStartSettings);
  $('clearDefaults').addEventListener('click', clearStartSettings);
  $('addPause').addEventListener('click', addPause);
  $('saveBtn').addEventListener('click', onSave);
  $('saveAsBtn').addEventListener('click', openSaveDialog);
  $('libBtn').addEventListener('click', openLibrary);
  $('saveForm').addEventListener('submit', onSaveSubmit);
  $('saveCancel').addEventListener('click', () => $('saveDlg').close());
  $('libClose').addEventListener('click', () => $('libDlg').close());
  $('cmpClose').addEventListener('click', () => $('cmpDlg').close());
  $('exportAll').addEventListener('click', () => download(`RandoPacer-${t('fileAll')}-${today()}.json`, makeBundle(lib.courses, lib.versions)));
  $('importFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); });
  // Close the menus when clicking elsewhere.
  document.addEventListener('click', e => {
    document.querySelectorAll('details.menu[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
  });
  $('langBtn').addEventListener('click', () => applyLang(getLang() === 'fr' ? 'en' : 'fr'));
  $('copyBtn').addEventListener('click', async () => {
    const code = $('code').value;
    try { await navigator.clipboard.writeText(code); } catch { $('code').select(); document.execCommand('copy'); }
    $('copyBtn').textContent = t('copied');
    setTimeout(() => { $('copyBtn').textContent = t('copy'); }, 1500);
  });
  // Drag & drop anywhere on the page.
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f && /\.json$/i.test(f.name)) importFile(f);
    else if (f) loadFile(f);
  });
  let lastW = 0;
  window.addEventListener('resize', () => {
    const w = $('charts').clientWidth;
    if (lastPlan && !$('results').hidden && Math.abs(w - lastW) > 4) { lastW = w; renderResults(lastPlan); }
  });
}

init();
