// Glue: profile + settings → full plan (segments, passage table, code).

import { segmentProfile } from './segment.js';
import { solvePlan } from './solver.js';
import { encodePlan } from './encode.js';

export const MAX_SEGMENTS = 400;
export const CODE_WARN_CHARS = 7000; // the app settings hold about 8 KB in total

/**
 * @param profile from buildProfile
 * @param s settings: params (see solver DEFAULTS) + {targetSec, startMs, pauses: [{km, durMin, type, name}]}
 */
export function buildPlan(profile, s) {
  const rawPauses = (s.pauses || [])
    .filter(p => Number.isFinite(p.km) && p.km >= 0 && p.durMin > 0)
    .map(p => ({ ...p, pos: Math.min(p.km * 1000, profile.total) }))
    .sort((a, b) => a.pos - b.pos);

  const { segments, snappedBreaks } = segmentProfile(profile, {
    breaks: rawPauses.map(p => p.pos),
    maxSegments: MAX_SEGMENTS,
  });
  const pauses = rawPauses.map((p, i) => ({ ...p, pos: snappedBreaks[i], dur: Math.round(p.durMin) * 60 }));

  const res = solvePlan(segments, pauses, s, s.targetSec, s.startMs);
  if (!res.ok) return { ...res, segments, pauses };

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
    passages: passageTable(profile, segments, rows, pauses),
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

function passageTable(profile, segments, rows, pauses) {
  const totalKm = profile.total / 1000;
  const step = niceStep(totalKm);
  const out = [{ kind: 'start', pos: 0, t: 0 }];
  const marks = [];
  for (let km = step; km < totalKm - step * 0.3; km += step) {
    // A stop close to a mark already gives the time there.
    if (!pauses.some(p => Math.abs(p.pos - km * 1000) < step * 100)) marks.push(km * 1000);
  }
  const events = [
    ...marks.map(pos => ({ kind: 'mark', pos })),
    ...pauses.filter(p => p.pos > 1 && p.pos < profile.total - 1).map(p => ({ kind: 'pause', pos: p.pos, pause: p })),
  ].sort((a, b) => a.pos - b.pos || (a.kind === 'pause' ? 1 : -1));
  for (const e of events) {
    const k = segIndex(segments, e.pos);
    if (e.kind === 'pause') {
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
  out.push({ kind: 'finish', pos: profile.total, t: last.t0 + last.dt });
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
