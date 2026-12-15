// Glue: profile + settings → full plan (segments, passage table, code).

import { segmentProfile } from './segment.js';
import { solvePlan } from './solver.js';
import { encodePlan } from './encode.js';

export const MAX_SEGMENTS = 400;
export const CODE_WARN_CHARS = 7000; // the app settings hold about 8 KB in total

// A cutoff this close to the end of the course is the finish.
const FINISH_TOLERANCE = 1000;

/**
 * @param profile from buildProfile
 * @param s settings: params (see solver DEFAULTS) + {targetSec, startMs, pauses: [{km, durMin, type, name}],
 *   cutoffs: [{km, name, openMin (or null), closeMin, marginMin (0 = no target), finish}]}
 *   Cutoff times are minutes after the planned start; marginMin is the margin the plan should keep there.
 */
export function buildPlan(profile, s) {
  const rawPauses = (s.pauses || [])
    .filter(p => Number.isFinite(p.km) && p.km >= 0 && p.durMin > 0)
    .map(p => ({ ...p, pos: Math.min(p.km * 1000, profile.total) }))
    .sort((a, b) => a.pos - b.pos);
  const rawCuts = (s.cutoffs || [])
    .filter(c => Number.isFinite(c.km) && c.km > 0 && Number.isFinite(c.closeMin))
    .map(c => {
      const finish = !!c.finish || c.km * 1000 >= profile.total - FINISH_TOLERANCE;
      return { ...c, finish, pos: finish ? profile.total : c.km * 1000 };
    })
    .sort((a, b) => a.pos - b.pos);

  const { segments, snappedBreaks } = segmentProfile(profile, {
    breaks: [...rawPauses.map(p => p.pos), ...rawCuts.map(c => c.pos)],
    maxSegments: MAX_SEGMENTS,
  });
  const pauses = rawPauses.map((p, i) => ({ ...p, pos: snappedBreaks[i], dur: Math.round(p.durMin) * 60 }));
  const cutoffs = rawCuts.map((c, i) => ({ ...c, pos: c.finish ? profile.total : snappedBreaks[rawPauses.length + i] }));

  // Margins the rider asked for become passage targets: closing time minus the margin.
  const anchors = [];
  for (const c of cutoffs) {
    if (c.finish || !(c.marginMin > 0) || anchors.some(a => Math.abs(a.pos - c.pos) < 1)) continue;
    anchors.push({ pos: c.pos, t: (c.closeMin - c.marginMin) * 60 });
  }

  const res = solvePlan(segments, pauses, s, s.targetSec, s.startMs, anchors);
  if (!res.ok) return { ...res, segments, pauses, cutoffs };

  const rows = res.sim.rows;
  const plan = {
    totalDistance: profile.total,
    targetTotal: s.targetSec,
    sensorCorr: s.sensorCorr || 0,
    // Altitudes let the data field draw the profile ahead.
    startAlt: segments[0].eleStart,
    segments: segments.map((g, k) => ({ len: g.len, dt: rows[k].dt, power: rows[k].power, gain: g.gain, alt: g.eleEnd })),
    pauses: pauses.map(p => ({ pos: p.pos, dur: p.dur, type: p.type })),
  };
  // Planned passage at each cutoff (before any stop there) and the margin left.
  const last = rows[rows.length - 1];
  for (const c of cutoffs) {
    c.t = c.finish ? last.t0 + last.dt : timeAt(segments, rows, c.pos);
    c.margin = c.closeMin * 60 - c.t;
    c.early = c.openMin != null ? c.openMin * 60 - c.t : null; // > 0: arrives before it opens
  }
  if (cutoffs.length) {
    plan.startMin = Math.round(s.startMs / 60000);
    plan.cutoffs = cutoffs.map(c => ({ pos: c.pos, close: c.closeMin, open: c.openMin }));
  }
  const code = encodePlan(plan);

  return {
    ...res,
    segments,
    pauses,
    code,
    codeTooLong: code.length > CODE_WARN_CHARS,
    // Multiply model watts by this to get what the rider's power meter will show.
    meterFactor: 1 / (1 + (s.sensorCorr || 0)),
    arrivalMs: s.startMs + res.sim.total * 1000,
    cutoffs,
    passages: passageTable(profile, segments, rows, pauses, cutoffs),
    nightRanges: nightRanges(segments, rows),
  };
}

/** Elapsed time (s, stops included) when reaching position pos (m), before any stop located there. */
export function timeAt(segments, rows, pos) {
  // Last segment starting strictly before pos, so a boundary gives the arrival time there.
  let lo = 0, hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].start < pos) lo = mid; else hi = mid - 1;
  }
  const g = segments[lo], r = rows[lo];
  const f = Math.min(1, Math.max(0, (pos - g.start) / g.len));
  return r.t0 + r.dt * f;
}

function niceStep(totalKm) {
  for (const st of [5, 10, 20, 25, 50, 100, 200]) if (totalKm / st <= 40) return st;
  return 500;
}

function passageTable(profile, segments, rows, pauses, cutoffs) {
  const totalKm = profile.total / 1000;
  const step = niceStep(totalKm);
  const out = [{ kind: 'start', pos: 0, t: 0 }];
  const marks = [];
  for (let km = step; km < totalKm - step * 0.3; km += step) {
    // A stop close to a mark already gives the time there.
    if (!pauses.some(p => Math.abs(p.pos - km * 1000) < step * 100)) marks.push(km * 1000);
  }
  // At the same spot: marks first, then the cutoff (reached on arrival), then the stops.
  const order = { mark: 0, cutoff: 1, pause: 2 };
  const events = [
    ...marks.filter(pos => !cutoffs.some(c => Math.abs(c.pos - pos) < step * 100)).map(pos => ({ kind: 'mark', pos })),
    ...cutoffs.filter(c => !c.finish).map(c => ({ kind: 'cutoff', pos: c.pos, cutoff: c })),
    ...pauses.filter(p => p.pos > 1 && p.pos < profile.total - 1).map(p => ({ kind: 'pause', pos: p.pos, pause: p })),
  ].sort((a, b) => a.pos - b.pos || order[a.kind] - order[b.kind]);
  for (const e of events) {
    const k = segIndex(segments, e.pos);
    if (e.kind === 'cutoff') {
      out.push({ kind: 'cutoff', pos: e.pos, t: e.cutoff.t, cutoff: e.cutoff, ...segInfo(segments[k], rows[k]) });
    } else if (e.kind === 'pause') {
      // Arrival = start time of the segment that begins right after the stop, minus the stop(s) there.
      const sameSpot = pauses.filter(p => Math.abs(p.pos - e.pos) < 1);
      const before = sameSpot.indexOf(e.pause);
      const leave = rows[k].t0 - sameSpot.slice(before + 1).reduce((a, p) => a + p.dur, 0);
      out.push({ kind: 'pause', pos: e.pos, t: leave - e.pause.dur, tLeave: leave, pause: e.pause, ...segInfo(segments[k], rows[k]) });
    } else {
      out.push({ kind: 'mark', pos: e.pos, t: timeAt(segments, rows, e.pos), ...segInfo(segments[k], rows[k]) });
    }
  }
  const last = rows[rows.length - 1];
  out.push({ kind: 'finish', pos: profile.total, t: last.t0 + last.dt, cutoff: cutoffs.find(c => c.finish) });
  // Cumulative D+ at each row.
  for (const r of out) r.gain = gainAt(segments, r.pos);
  return out;
}

function segIndex(segments, pos) {
  let k = 0;
  while (k < segments.length - 1 && segments[k + 1].start <= pos + 0.5) k++;
  return k;
}

function segInfo(g, r) {
  return { speed: r.v * 3.6, power: r.power, grade: g.grade, night: r.night };
}

function gainAt(segments, pos) {
  let gain = 0;
  for (const g of segments) {
    if (g.end <= pos) gain += g.gain;
    else if (g.start < pos) { gain += g.gain * (pos - g.start) / g.len; break; }
    else break;
  }
  return gain;
}

function nightRanges(segments, rows) {
  const out = [];
  for (let k = 0; k < segments.length; k++) {
    if (!rows[k].night) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last.end - segments[k].start) < 1) last.end = segments[k].end;
    else out.push({ start: segments[k].start, end: segments[k].end });
  }
  return out;
}
