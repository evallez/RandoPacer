// Finds the effort that makes the course fit the total time target, stops included.

import { airDensity, speedFromPower, powerFromSpeed } from './physics.js';
import { isNight } from './sun.js';

export const DEFAULTS = {
  riderKg: 75,
  bikeKg: 9,
  ftp: null,          // optional, only used for the feasibility verdict
  sensorCorr: 0,      // power meter correction: +0.10 = the meter reads 10 % low (e.g. one-sided meter)
  cda: 0.34,          // hoods
  climbBoost: 0.15,   // +15 % power at 6 % and steeper
  vmaxKmh: 60,
  fatigueOn: true,
  fatiguePer24h: 0.10,
  nightOn: true,
  nightReduction: 0.10,
  vmaxNightKmh: 45,
};

const CLIMB_FULL_GRADE = 0.06;   // climb boost reaches its maximum at this grade
const DESCENT_FULL_GRADE = 0.04; // descent reduction reaches its maximum here
const DESCENT_MIN_FACTOR = 0.5;  // power factor at and beyond DESCENT_FULL_GRADE
const FATIGUE_FLOOR = 0.5;

export function slopeFactor(grade, climbBoost) {
  if (grade >= 0) return 1 + climbBoost * Math.min(grade / CLIMB_FULL_GRADE, 1);
  return 1 - (1 - DESCENT_MIN_FACTOR) * Math.min(-grade / DESCENT_FULL_GRADE, 1);
}

/**
 * Rides the course once with a given base power.
 * @param segments from segmentProfile
 * @param pauses [{pos (m, snapped), dur (s), ...}] sorted by pos
 * @param p params (see DEFAULTS)
 * @param basePower W
 * @param startMs departure (epoch ms) — used for night detection
 */
export function simulate(segments, pauses, p, basePower, startMs) {
  const mass = p.riderKg + p.bikeKg;
  const vmax = p.vmaxKmh / 3.6;
  const vmaxNight = p.vmaxNightKmh / 3.6;
  let t = 0;        // seconds since departure, stops included
  let moving = 0;
  let pi = 0;
  const rows = new Array(segments.length);
  for (let k = 0; k < segments.length; k++) {
    const s = segments[k];
    while (pi < pauses.length && pauses[pi].pos <= s.start + 1) { t += pauses[pi].dur; pi++; }
    const fFatigue = p.fatigueOn ? Math.max(FATIGUE_FLOOR, 1 - p.fatiguePer24h * t / 86400) : 1;
    const night = p.nightOn && startMs != null && isNight(new Date(startMs + t * 1000), s.lat, s.lon);
    const fNight = night ? 1 - p.nightReduction : 1;
    const phys = { mass, cda: p.cda, rho: airDensity(s.alt) };
    let power = basePower * slopeFactor(s.grade, p.climbBoost) * fFatigue * fNight;
    let v = speedFromPower(power, s.grade, phys);
    const cap = night ? vmaxNight : vmax;
    let capped = false;
    if (v > cap) {
      v = cap;
      power = powerFromSpeed(v, s.grade, phys);
      capped = true;
    }
    const dt = s.len / v;
    rows[k] = { t0: t, dt, v, power, night, capped };
    t += dt;
    moving += dt;
  }
  while (pi < pauses.length) { t += pauses[pi].dur; pi++; }
  return { total: t, moving, rows };
}

/** Time-weighted average and normalized power over moving time. */
function powerStats(rows) {
  let sumT = 0, sumP = 0, sumP4 = 0;
  for (const r of rows) {
    sumT += r.dt;
    sumP += r.power * r.dt;
    sumP4 += r.power ** 4 * r.dt;
  }
  return { avg: sumP / sumT, np: Math.pow(sumP4 / sumT, 0.25) };
}

// Rough upper bound of sustainable intensity (NP / FTP) by moving duration, for a trained rider.
const SUSTAINABLE_IF = [[1, 1.00], [2, 0.90], [3, 0.85], [4, 0.80], [6, 0.75], [10, 0.70], [24, 0.60], [48, 0.55], [96, 0.50], [240, 0.45]];

export function sustainableIF(hours) {
  const h = Math.max(1, hours);
  for (let i = 0; i < SUSTAINABLE_IF.length - 1; i++) {
    const [h0, f0] = SUSTAINABLE_IF[i], [h1, f1] = SUSTAINABLE_IF[i + 1];
    if (h <= h1) {
      const x = (Math.log(h) - Math.log(h0)) / (Math.log(h1) - Math.log(h0));
      return f0 + (f1 - f0) * x;
    }
  }
  return SUSTAINABLE_IF[SUSTAINABLE_IF.length - 1][1];
}

/**
 * @returns {{ok: true, basePower, sim, avgPower, np, intensity, verdict, ...} | {ok: false, error, ...}}
 */
export function solvePlan(segments, pauses, p, targetSec, startMs) {
  const pauseTotal = pauses.reduce((a, x) => a + x.dur, 0);
  if (pauseTotal >= targetSec) return { ok: false, error: 'pausesExceed', pauseTotal };

  const LO = 5, HI = 2000;
  const fastest = simulate(segments, pauses, p, HI, startMs);
  if (fastest.total > targetSec) return { ok: false, error: 'tooFast', minTotal: fastest.total };

  let lo = LO, hi = HI;
  let sim = simulate(segments, pauses, p, lo, startMs);
  if (sim.total > targetSec) {
    for (let i = 0; i < 60; i++) {
      const mid = Math.sqrt(lo * hi);
      const s = simulate(segments, pauses, p, mid, startMs);
      if (s.total > targetSec) lo = mid; else hi = mid;
      if (hi / lo < 1.00001) break;
    }
    sim = simulate(segments, pauses, p, hi, startMs);
  } else {
    hi = lo; // even a minimal effort is fast enough
  }
  const { avg, np } = powerStats(sim.rows);
  const res = {
    ok: true,
    basePower: hi,
    sim,
    pauseTotal,
    avgPower: avg,
    np,
    movingHours: sim.moving / 3600,
    tooEasy: hi === LO,
  };
  if (p.ftp > 0) {
    // The FTP comes from the rider's own meter, so compare in meter units.
    res.intensity = np / (1 + (p.sensorCorr || 0)) / p.ftp;
    res.sustainable = sustainableIF(res.movingHours);
    const ratio = res.intensity / res.sustainable;
    res.verdict = ratio <= 0.9 ? 'realistic' : ratio <= 1.0 ? 'ambitious' : 'unrealistic';
  }
  return res;
}
