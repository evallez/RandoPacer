import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGPX } from '../docs/js/gpx.js';
import { buildProfile } from '../docs/js/profile.js';
import { DEFAULTS } from '../docs/js/solver.js';
import { encodePlan, decodePlan } from '../docs/js/encode.js';
import { buildPlan } from '../docs/js/plan.js';
import { acpTimes } from '../docs/js/acp.js';
import { makeGPX } from './helpers.js';

const hilly = d => 200 + 150 * Math.sin(d / 7000) + 60 * Math.sin(d / 1300);
const hm = (h, m) => h * 60 + m;
const settings = (over = {}) => ({
  ...DEFAULTS, ftp: 250, startMs: Date.parse('2026-06-06T05:00:00Z'), ...over,
});

test('ACP control times match the examples of the ACP rules for organizers', () => {
  // 200 km brevet (French rule for the first 60 km: 20 km/h + 1 h).
  assert.deepEqual(acpTimes(47, 200), { open: hm(1, 23), close: hm(3, 21) });
  assert.deepEqual(acpTimes(95.5, 200), { open: hm(2, 49), close: hm(6, 24) });
  assert.deepEqual(acpTimes(148, 200), { open: hm(4, 21), close: hm(9, 52) });
  assert.deepEqual(acpTimes(204, 200, true), { open: hm(5, 53), close: hm(13, 30) });
  // 600 km brevet.
  assert.deepEqual(acpTimes(92, 600), { open: hm(2, 42), close: hm(6, 8) });
  assert.deepEqual(acpTimes(199.5, 600), { open: hm(5, 53), close: hm(13, 20) });
  assert.deepEqual(acpTimes(307, 600), { open: hm(9, 14), close: hm(20, 28) });
  assert.deepEqual(acpTimes(401, 600), { open: hm(12, 10), close: hm(26, 44) });
  assert.deepEqual(acpTimes(497.5, 600), { open: hm(15, 24), close: hm(33, 12) });
  assert.deepEqual(acpTimes(603, 600, true), { open: hm(18, 48), close: hm(40, 0) });
  // 1000 km brevet, control at 890 km (RUSA explanation of the ACP calculator).
  assert.deepEqual(acpTimes(890, 1000), { open: hm(29, 9), close: hm(65, 23) });
  // 1200 km (Randonneurs Mondiaux): 90 h at the finish.
  assert.equal(acpTimes(1210, 1200, true).close, hm(90, 0));
});

test('the plan reports its margin at each cutoff', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 200, eleFn: hilly })).points);
  const s = settings({
    targetSec: 9 * 3600,
    pauses: [{ km: 100, durMin: 20, type: 'food' }],
    cutoffs: [
      { km: 100, closeMin: hm(6, 40), openMin: hm(2, 56) },
      { km: 200, closeMin: hm(13, 30), openMin: hm(5, 53), finish: true },
    ],
  });
  const plan = buildPlan(prof, s);
  assert.ok(plan.ok, plan.error);
  const [mid, fin] = plan.cutoffs;
  // Passage before the stop located at the cutoff.
  const pause = plan.passages.find(r => r.kind === 'pause');
  assert.ok(Math.abs(mid.t - pause.t) < 1e-6);
  assert.ok(Math.abs(mid.margin - (hm(6, 40) * 60 - mid.t)) < 1e-6);
  assert.ok(Math.abs(fin.t - 9 * 3600) < 2);
  assert.ok(Math.abs(fin.margin - 4.5 * 3600) < 2);
  assert.ok(mid.early < 0, 'arrives after the opening');
  // The cutoff appears in the passage table, before the stop at the same place.
  const iCut = plan.passages.findIndex(r => r.kind === 'cutoff');
  assert.equal(plan.passages[iCut + 1].kind, 'pause');
  assert.equal(plan.passages.at(-1).cutoff, fin);
});

test('a margin asked at a cutoff moves the effort before it, the finish time stays', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 300, eleFn: hilly })).points);
  const base = settings({ targetSec: 16 * 3600, pauses: [{ km: 150, durMin: 30, type: 'food' }] });
  const free = buildPlan(prof, { ...base, cutoffs: [{ km: 150, closeMin: hm(10, 0) }] });
  assert.ok(free.ok, free.error);
  const freeMargin = free.cutoffs[0].margin;
  const want = Math.round(freeMargin / 60) + 45; // 45 min more than the free plan
  const tuned = buildPlan(prof, { ...base, cutoffs: [{ km: 150, closeMin: hm(10, 0), marginMin: want }] });
  assert.ok(tuned.ok, tuned.error);
  assert.ok(Math.abs(tuned.cutoffs[0].margin - want * 60) < 3, `margin=${tuned.cutoffs[0].margin}`);
  assert.ok(Math.abs(tuned.sim.total - base.targetSec) < 3, `total=${tuned.sim.total}`);
  const firstPower = plan => plan.sim.rows[0].power / free.sim.rows[0].power;
  assert.ok(firstPower(tuned) > 1.02, 'harder before the cutoff');
  const lastPower = plan => plan.sim.rows.at(-1).power;
  assert.ok(lastPower(tuned) < lastPower(free), 'easier after it');
  // An impossible margin is reported.
  const tooMuch = buildPlan(prof, { ...base, cutoffs: [{ km: 150, closeMin: hm(10, 0), marginMin: 9 * 60 }] });
  assert.equal(tooMuch.error, 'anchorTooFast');
  assert.ok(Math.abs(tooMuch.pos - 150000) < 200);
});

test('codes carry the cutoffs in format v3; plans without cutoffs stay in v2', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 150, eleFn: hilly })).points);
  const s = settings({ targetSec: 7 * 3600, pauses: [{ km: 60, durMin: 15, type: 'food' }] });
  assert.equal(decodePlan(buildPlan(prof, s).code).version, 2);
  const plan = buildPlan(prof, {
    ...s,
    cutoffs: [{ km: 60, closeMin: hm(4, 0), openMin: hm(1, 46) }, { km: 150, closeMin: hm(10, 0), openMin: null }],
  });
  const dec = decodePlan(plan.code);
  assert.equal(dec.version, 3);
  assert.equal(dec.startMin, Date.parse('2026-06-06T05:00:00Z') / 60000);
  assert.equal(dec.cutoffs.length, 2);
  assert.ok(Math.abs(dec.cutoffs[0].pos - 60000) < 200);
  assert.deepEqual([dec.cutoffs[0].close, dec.cutoffs[0].open], [hm(4, 0), hm(1, 46)]);
  assert.equal(dec.cutoffs[1].pos, Math.round(prof.total));
  assert.equal(dec.cutoffs[1].open, null);
  assert.equal(encodePlan(dec), plan.code);
});

test('golden v3 code used by the Garmin data field tests (garmin/source/Tests.mc)', () => {
  // The v2 golden plan, planned to start on 2026-06-06 at 05:00 UTC, with a cutoff at the stop
  // (opens after 5 min, closes after 30 min) and one at the finish (closes after 1 h, no opening time).
  const plan = {
    totalDistance: 10000, targetTotal: 2400, sensorCorr: 0.1, startAlt: 100,
    segments: [{ len: 4000, dt: 600, power: 200, gain: 40, alt: 140 }, { len: 6000, dt: 1200, power: 150, gain: 0, alt: 95 }],
    pauses: [{ pos: 4000, dur: 600, type: 'food' }],
    startMin: Date.parse('2026-06-06T05:00:00Z') / 60000,
    cutoffs: [{ pos: 4000, close: 30, open: 5 }, { pos: 10000, close: 60, open: null }],
  };
  const code = encodePlan(plan);
  console.log(`golden v3: ${code}`);
  assert.equal(code, 'UlADkE7gEgIBzAjMCKAf2ATIAShQ8C6wCZYBAFmgHwoA7LiTDgKgHx4G8C48ABA=');
  const dec = decodePlan(code);
  assert.deepEqual(dec.cutoffs, plan.cutoffs);
});
