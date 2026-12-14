import { parseGPX } from './gpx.js';
import { buildProfile } from './profile.js';
import { buildPlan } from './plan.js';
import { DEFAULTS } from './solver.js';
import { renderCharts } from './chart.js';
import { t, setLang, getLang, detectLang, applyStatic } from './i18n.js';
import * as F from './format.js';

const STORE_KEY = 'randopacer.settings.v1';
const CDA = { tops: 0.40, hoods: 0.34, drops: 0.30, aero: 0.26 };
const BAGS_CDA = 0.03;

const $ = id => document.getElementById(id);
let course = null; // {name, profile}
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
};

let pauses = [];

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { /* ignore */ }
  for (const [id, f] of Object.entries(FIELDS)) {
    const v = id in saved ? saved[id] : (typeof f.def === 'function' ? f.def() : f.def);
    const input = $(id);
    if (f.type === 'bool') input.checked = !!v; else input.value = v;
  }
  pauses = Array.isArray(saved.pauses) ? saved.pauses : [];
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
  localStorage.setItem(STORE_KEY, JSON.stringify(v));
  return v;
}

function toPlanSettings(v) {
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
  };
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

async function loadFile(file) {
  showError(null);
  try {
    const text = await file.text();
    const gpx = parseGPX(text);
    course = { name: gpx.name || file.name.replace(/\.gpx$/i, ''), profile: buildProfile(gpx.points) };
    $('courseInfo').textContent = t('courseInfo', {
      dist: F.km(course.profile.total), gain: F.meters(course.profile.gain), name: course.name,
    });
    $('courseInfo').hidden = false;
    update();
  } catch (e) {
    course = null;
    $('courseInfo').hidden = true;
    const key = { noPoints: 'errNoPoints', noElevation: 'errNoElevation' }[e.code] || 'errRead';
    showError(t(key));
    renderResults(null);
  }
}

// ---------- results -------------------------------------------------------

let timer = null;
function schedule() { clearTimeout(timer); timer = setTimeout(update, 150); }

function update() {
  const v = readSettings();
  $('customCda').hidden = v.position !== 'custom';
  $('fatigueFields').hidden = !v.fatigueOn;
  $('nightFields').hidden = !v.nightOn;
  if (!course) { renderResults(null); return; }
  const s = toPlanSettings(v);
  const plan = buildPlan(course.profile, s);
  if (!plan.ok) {
    const msg = plan.error === 'pausesExceed'
      ? t('errPausesExceed', { pauses: F.duration(plan.pauseTotal) })
      : t('errTooFast', { min: F.duration(plan.minTotal) });
    showError(msg);
    renderResults(null, true);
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

  renderCharts($('charts'), {
    profile: course.profile, segments: plan.segments, rows: plan.sim.rows,
    pauses: plan.pauses, nightRanges: plan.nightRanges, startMs: s.startMs, meterFactor: plan.meterFactor,
  });
  renderTable(plan, s, multiDay);

  $('code').value = plan.code;
  $('codeSize').textContent = t('codeSize', { n: F.num(plan.code.length), seg: plan.segments.length });
  $('codeTooLong').hidden = !plan.codeTooLong;
}

function renderTable(plan, s, multiDay) {
  const body = $('passRows');
  body.textContent = '';
  for (const r of plan.passages) {
    const tr = document.createElement('tr');
    if (r.kind !== 'mark') tr.className = `row-${r.kind}`;
    let what = '';
    if (r.kind === 'start') what = t('rowStart');
    else if (r.kind === 'finish') what = t('rowFinish');
    else if (r.kind === 'pause') {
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
      td.textContent = c;
      tr.append(td);
    }
    body.append(tr);
  }
}

// ---------- language --------------------------------------------------------

function applyLang(l) {
  setLang(l);
  localStorage.setItem('randopacer.lang', l);
  applyStatic();
  $('langBtn').textContent = getLang() === 'fr' ? 'EN' : 'FR';
  $('langBtn').setAttribute('aria-label', getLang() === 'fr' ? 'English' : 'Français');
  if (course) {
    $('courseInfo').textContent = t('courseInfo', {
      dist: F.km(course.profile.total), gain: F.meters(course.profile.gain), name: course.name,
    });
  }
  renderPauses();
  update();
}

// ---------- init ------------------------------------------------------------

function init() {
  loadSettings();
  applyLang(detectLang());
  $('settings').addEventListener('input', e => { if (!e.target.closest('#pauseRows')) schedule(); });
  $('settings').addEventListener('change', e => { if (!e.target.closest('#pauseRows')) schedule(); });
  $('gpx').addEventListener('change', e => { if (e.target.files[0]) loadFile(e.target.files[0]); });
  $('addPause').addEventListener('click', addPause);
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
    if (f) loadFile(f);
  });
  let lastW = 0;
  window.addEventListener('resize', () => {
    const w = $('charts').clientWidth;
    if (lastPlan && !$('results').hidden && Math.abs(w - lastW) > 4) { lastW = w; renderResults(lastPlan); }
  });
}

init();
