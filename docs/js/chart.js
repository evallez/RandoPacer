// Two stacked charts sharing the distance axis: elevation, then target speed.
// Single series each (no legend box: the chart titles name them), night bands and stop markers,
// a crosshair + tooltip on hover and with the keyboard (← →).

import { t } from './i18n.js';
import * as F from './format.js';

const NS = 'http://www.w3.org/2000/svg';
const M = { left: 52, right: 16 };
const ELE_H = 190, SPEED_H = 150;
const ELE_TOP = 26, ELE_BOTTOM = 6;
const SPEED_TOP = 10, SPEED_BOTTOM = 26;

function el(name, attrs = {}, parent) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

function niceTicks(min, max, count = 4) {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => span / s <= count + 0.5);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

export function renderCharts(container, d) {
  container.textContent = '';
  const W = Math.max(320, container.clientWidth);
  const totalKm = d.profile.total / 1000;
  const x = m => M.left + (m / 1000) / totalKm * (W - M.left - M.right);
  const xInv = px => Math.min(d.profile.total, Math.max(0, (px - M.left) / (W - M.left - M.right) * totalKm * 1000));

  // --- Elevation --------------------------------------------------------
  const { dist, ele } = d.profile;
  let eMin = Infinity, eMax = -Infinity;
  for (let i = 0; i < ele.length; i++) { eMin = Math.min(eMin, ele[i]); eMax = Math.max(eMax, ele[i]); }
  const eT = niceTicks(eMin, eMax + 1);
  const yE = v => ELE_TOP + (1 - (v - eT.lo) / (eT.hi - eT.lo)) * (ELE_H - ELE_TOP - ELE_BOTTOM);

  const svgE = el('svg', { width: W, height: ELE_H, class: 'chart', role: 'img', 'aria-label': t('elevation') });
  const svgS = el('svg', { width: W, height: SPEED_H, class: 'chart', role: 'img', 'aria-label': t('targetSpeed') });

  const nightBand = (svg, top, bottom) => {
    for (const r of d.nightRanges) {
      el('rect', { x: x(r.start), y: top, width: Math.max(1, x(r.end) - x(r.start)), height: bottom - top, class: 'night' }, svg);
    }
  };
  nightBand(svgE, ELE_TOP, ELE_H - ELE_BOTTOM);
  for (const v of eT.ticks) {
    el('line', { x1: M.left, x2: W - M.right, y1: yE(v), y2: yE(v), class: 'grid' }, svgE);
    el('text', { x: M.left - 8, y: yE(v) + 4, class: 'tick', 'text-anchor': 'end' }, svgE).textContent = F.num(v);
  }
  const stride = Math.max(1, Math.floor(dist.length / (W * 1.5)));
  let line = '';
  for (let i = 0; i < dist.length; i += stride) line += `${line ? 'L' : 'M'}${x(dist[i]).toFixed(1)},${yE(ele[i]).toFixed(1)}`;
  line += `L${x(dist[dist.length - 1]).toFixed(1)},${yE(ele[ele.length - 1]).toFixed(1)}`;
  const base = yE(eT.lo);
  el('path', { d: `${line}L${x(d.profile.total)},${base}L${x(0)},${base}Z`, class: 'area' }, svgE);
  el('path', { d: line, class: 'series' }, svgE);
  el('line', { x1: M.left, x2: W - M.right, y1: base, y2: base, class: 'axis' }, svgE);

  // --- Target speed (step line) ----------------------------------------
  let vMax = 0;
  for (const r of d.rows) vMax = Math.max(vMax, r.v * 3.6);
  const sT = niceTicks(0, vMax);
  const yS = v => SPEED_TOP + (1 - (v - sT.lo) / (sT.hi - sT.lo)) * (SPEED_H - SPEED_TOP - SPEED_BOTTOM);
  nightBand(svgS, SPEED_TOP, SPEED_H - SPEED_BOTTOM);
  for (const v of sT.ticks) {
    el('line', { x1: M.left, x2: W - M.right, y1: yS(v), y2: yS(v), class: v === 0 ? 'axis' : 'grid' }, svgS);
    el('text', { x: M.left - 8, y: yS(v) + 4, class: 'tick', 'text-anchor': 'end' }, svgS).textContent = F.num(v);
  }
  let step = '';
  d.segments.forEach((g, k) => {
    const y = yS(d.rows[k].v * 3.6).toFixed(1);
    step += `${k === 0 ? 'M' : 'V'}${k === 0 ? `${x(g.start).toFixed(1)},` : ''}${y}H${x(g.end).toFixed(1)}`;
  });
  el('path', { d: step, class: 'series' }, svgS);
  const xT = niceTicks(0, totalKm, Math.max(3, Math.floor(W / 90)));
  for (const v of xT.ticks) {
    if (v > totalKm + 1e-9) continue;
    const px = x(v * 1000);
    const anchor = px > W - M.right - 14 ? 'end' : 'middle';
    el('text', { x: anchor === 'end' ? W - M.right : px, y: SPEED_H - 8, class: 'tick', 'text-anchor': anchor }, svgS).textContent = F.num(v);
  }

  // --- Stops: reference lines, labelled when there is room ---------------
  let lastLabelX = -Infinity;
  for (const p of d.pauses) {
    const px = x(p.pos);
    el('line', { x1: px, x2: px, y1: ELE_TOP - 4, y2: ELE_H - ELE_BOTTOM, class: 'ref' }, svgE);
    el('line', { x1: px, x2: px, y1: SPEED_TOP, y2: SPEED_H - SPEED_BOTTOM, class: 'ref' }, svgS);
    if (px - lastLabelX > 84 && px < W - 40) {
      const label = `${p.name || t(p.type)} · ${F.duration(p.dur)}`;
      el('text', { x: px, y: ELE_TOP - 10, class: 'ref-label', 'text-anchor': 'middle' }, svgE).textContent = label;
      lastLabelX = px;
    }
  }

  // --- Cutoffs: solid lines coloured by the plan's margin, labelled at the bottom --
  let lastCutX = -Infinity;
  for (const c of d.cutoffs || []) {
    const px = x(c.pos);
    el('line', { x1: px, x2: px, y1: ELE_TOP - 4, y2: ELE_H - ELE_BOTTOM, class: `cut cut-${c.status}` }, svgE);
    el('line', { x1: px, x2: px, y1: SPEED_TOP, y2: SPEED_H - SPEED_BOTTOM, class: `cut cut-${c.status}` }, svgS);
    if (px - lastCutX > 110) {
      const anchor = px > W - M.right - 60 ? 'end' : px < M.left + 60 ? 'start' : 'middle';
      el('text', { x: px + (anchor === 'end' ? -4 : anchor === 'start' ? 4 : 0), y: ELE_H - ELE_BOTTOM - 6, class: 'cut-label', 'text-anchor': anchor }, svgE).textContent = c.label;
      lastCutX = px;
    }
  }

  // --- Crosshair + tooltip ----------------------------------------------
  const crossE = el('line', { y1: ELE_TOP - 4, y2: ELE_H - ELE_BOTTOM, class: 'cross', visibility: 'hidden' }, svgE);
  const crossS = el('line', { y1: SPEED_TOP, y2: SPEED_H - SPEED_BOTTOM, class: 'cross', visibility: 'hidden' }, svgS);
  const dotE = el('circle', { r: 4, class: 'dot', visibility: 'hidden' }, svgE);
  const dotS = el('circle', { r: 4, class: 'dot', visibility: 'hidden' }, svgS);

  const wrap = document.createElement('div');
  wrap.className = 'chart-wrap';
  wrap.tabIndex = 0;
  wrap.setAttribute('aria-label', `${t('elevation')} / ${t('targetSpeed')} — ← →`);
  const titleE = document.createElement('div');
  titleE.className = 'chart-title';
  titleE.append(t('elevation'));
  const legend = document.createElement('span');
  legend.className = 'chart-legend';
  if (d.nightRanges.length) {
    const sw = document.createElement('span'); sw.className = 'swatch-night';
    legend.append(sw, t('nightLegend'));
  }
  if (d.pauses.length) {
    const sw = document.createElement('span'); sw.className = 'swatch-ref';
    legend.append(sw, t('pauseLegend'));
  }
  if (d.cutoffs && d.cutoffs.length) {
    const sw = document.createElement('span'); sw.className = 'swatch-cut';
    legend.append(sw, t('cutLegend'));
  }
  titleE.append(legend);
  const titleS = document.createElement('div');
  titleS.className = 'chart-title';
  titleS.textContent = t('targetSpeed');
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.hidden = true;
  wrap.append(titleE, svgE, titleS, svgS, tip);
  container.append(wrap);

  let current = null;
  function show(pos) {
    current = pos;
    const k = segAt(d.segments, pos);
    const g = d.segments[k], r = d.rows[k];
    const i = Math.min(ele.length - 1, Math.round(pos / d.profile.step));
    const px = x(pos);
    for (const c of [crossE, crossS]) { c.setAttribute('x1', px); c.setAttribute('x2', px); c.setAttribute('visibility', 'visible'); }
    dotE.setAttribute('cx', px); dotE.setAttribute('cy', yE(ele[i])); dotE.setAttribute('visibility', 'visible');
    dotS.setAttribute('cx', px); dotS.setAttribute('cy', yS(r.v * 3.6)); dotS.setAttribute('visibility', 'visible');
    const tSec = r.t0 + r.dt * Math.min(1, Math.max(0, (pos - g.start) / g.len));
    const rowsData = [
      [t('tipSpeed'), `${F.num(r.v * 3.6, 1)} km/h`],
      [t('tipPower'), `${F.num(r.power * (d.meterFactor ?? 1))} W`],
      [t('tipEle'), F.meters(ele[i])],
      [t('tipGrade'), F.pct(g.grade, 1)],
      [t('tipTime'), `${F.clock(d.startMs + tSec * 1000)} (${F.elapsed(tSec)})`],
    ];
    tip.textContent = '';
    const head = document.createElement('div');
    head.className = 'tip-head';
    head.textContent = t('tipKm', { km: F.num(pos / 1000, 1) }) + (r.night ? ` · ${t('nightLegend')}` : '');
    tip.append(head);
    for (const [label, value] of rowsData) {
      const row = document.createElement('div');
      row.className = 'tip-row';
      const b = document.createElement('strong'); b.textContent = value;
      const s = document.createElement('span'); s.textContent = label;
      row.append(b, s);
      tip.append(row);
    }
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${px + 14 + tw > W ? px - 14 - tw : px + 14}px`;
    tip.style.top = `${ELE_TOP + 20}px`;
  }
  function hide() {
    for (const c of [crossE, crossS, dotE, dotS]) c.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  }
  wrap.addEventListener('pointermove', e => {
    const rect = svgE.getBoundingClientRect();
    show(xInv(e.clientX - rect.left));
  });
  wrap.addEventListener('pointerleave', () => { if (document.activeElement !== wrap) hide(); });
  wrap.addEventListener('focus', () => show(current ?? 0));
  wrap.addEventListener('blur', hide);
  wrap.addEventListener('keydown', e => {
    const stepM = d.profile.total / 100;
    if (e.key === 'ArrowRight') { show(Math.min(d.profile.total, (current ?? 0) + stepM)); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { show(Math.max(0, (current ?? 0) - stepM)); e.preventDefault(); }
  });
}

function segAt(segments, pos) {
  let lo = 0, hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].start <= pos) lo = mid; else hi = mid - 1;
  }
  return lo;
}
