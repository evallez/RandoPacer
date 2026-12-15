import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGPX } from '../docs/js/gpx.js';
import { buildProfile } from '../docs/js/profile.js';
import { segmentProfile } from '../docs/js/segment.js';
import { speedFromPower, powerFromSpeed, airDensity } from '../docs/js/physics.js';
import { solarElevation } from '../docs/js/sun.js';
import { DEFAULTS, slopeFactor } from '../docs/js/solver.js';
import { encodePlan, decodePlan } from '../docs/js/encode.js';
import { buildPlan, CODE_WARN_CHARS } from '../docs/js/plan.js';
import { makeGPX } from './helpers.js';

const hilly = d => 200 + 150 * Math.sin(d / 7000) + 60 * Math.sin(d / 1300);

test('physics: 200 W on the flat is about 34-35 km/h', () => {
  const phys = { mass: 80, cda: 0.30, rho: 1.225 };
  const v = speedFromPower(200, 0, phys) * 3.6;
  assert.ok(v > 33.5 && v < 35.5, `v=${v}`);
  assert.ok(Math.abs(powerFromSpeed(v / 3.6, 0, phys) - 200) < 0.01);
});

test('physics: climbing and coasting', () => {
  const phys = { mass: 80, cda: 0.34, rho: 1.15 };
  const up = speedFromPower(250, 0.08, phys) * 3.6;
  assert.ok(up > 11.5 && up < 14, `up=${up}`);
  const coast = speedFromPower(0, -0.06, phys) * 3.6;
  assert.ok(coast > 50 && coast < 70, `coast=${coast}`);
  assert.equal(speedFromPower(0, 0, phys), 0);
  assert.ok(airDensity(2000) < airDensity(0));
});

test('sun: Paris at the June solstice', () => {
  const noon = solarElevation(new Date('2026-06-21T12:00:00Z'), 48.85, 2.35);
  assert.ok(Math.abs(noon - 64.6) < 1, `noon=${noon}`);
  const midnight = solarElevation(new Date('2026-06-21T23:59:00Z'), 48.85, 2.35);
  assert.ok(midnight < -6, `midnight=${midnight}`);
});

test('gpx: namespaces, route points and missing elevations', () => {
  const g = `<gpx><metadata><name>A &amp; B</name></metadata><rte>
    <rtept lon="5" lat="45"><ele>100</ele></rtept>
    <rtept lat="45.01" lon="5"/>
    <rtept lat="45.02" lon="5"><ele>300</ele></rtept></rte></gpx>`;
  const r = parseGPX(g);
  assert.equal(r.name, 'A & B');
  assert.equal(r.points.length, 3);
  assert.equal(r.points[1].ele, 200);
  assert.throws(() => parseGPX('<gpx><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="2" lon="1"/></trkseg></trk></gpx>'), /noElevation/);
  assert.throws(() => parseGPX('<gpx></gpx>'), /noPoints/);
});

test('profile and segmentation', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 120, eleFn: hilly })).points);
  assert.ok(Math.abs(prof.total - 120000) < 50, `total=${prof.total}`);
  const { segments, snappedBreaks } = segmentProfile(prof, { breaks: [50000, 80000], maxSegments: 400 });
  assert.ok(segments.length <= 400);
  assert.ok(Math.abs(segments.reduce((a, s) => a + s.len, 0) - prof.total) < 1e-6);
  for (const b of snappedBreaks) assert.ok(segments.some(s => s.start === b), `break ${b}`);
  assert.ok(segments.every(s => s.len <= 5000 + 1e-6));
});

test('slope factor', () => {
  assert.equal(slopeFactor(0, 0.15), 1);
  assert.equal(slopeFactor(0.1, 0.15), 1.15);
  assert.equal(slopeFactor(-0.1, 0.15), 0.5);
});

const baseSettings = (over = {}) => ({
  ...DEFAULTS, ftp: 250, startMs: Date.parse('2026-06-06T05:00:00Z'), ...over,
});

test('plan meets the time target, stops included', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 200, eleFn: hilly })).points);
  const s = baseSettings({ targetSec: 9 * 3600, pauses: [{ km: 100, durMin: 20, type: 'food' }] });
  const plan = buildPlan(prof, s);
  assert.ok(plan.ok, plan.error);
  assert.ok(Math.abs(plan.sim.total - s.targetSec) < 2, `total=${plan.sim.total}`);
  assert.equal(plan.pauseTotal, 1200);
  const slower = buildPlan(prof, { ...s, targetSec: 10 * 3600 });
  assert.ok(slower.avgPower < plan.avgPower);
  // Passage table ends at the finish, at the target time.
  const fin = plan.passages[plan.passages.length - 1];
  assert.equal(fin.kind, 'finish');
  assert.ok(Math.abs(fin.t - s.targetSec) < 2);
  const pause = plan.passages.find(r => r.kind === 'pause');
  assert.ok(Math.abs(pause.tLeave - pause.t - 1200) < 1e-6);
  assert.ok(['realistic', 'ambitious', 'unrealistic'].includes(plan.verdict));
});

test('impossible targets are reported', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 100, eleFn: hilly })).points);
  assert.equal(buildPlan(prof, baseSettings({ targetSec: 3600, pauses: [{ km: 50, durMin: 90 }] })).error, 'pausesExceed');
  assert.equal(buildPlan(prof, baseSettings({ targetSec: 3600 })).error, 'tooFast');
});

test('code round trip and corruption detection', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 150, eleFn: hilly })).points);
  const s = baseSettings({ targetSec: 7 * 3600, pauses: [{ km: 60, durMin: 15, type: 'food' }, { km: 110, durMin: 45, type: 'sleep' }] });
  const plan = buildPlan(prof, s);
  const dec = decodePlan(plan.code);
  assert.equal(dec.segments.length, plan.segments.length);
  assert.equal(dec.pauses.length, 2);
  assert.equal(dec.pauses[1].type, 'sleep');
  assert.equal(dec.pauses[1].dur, 2700);
  const sumLen = dec.segments.reduce((a, x) => a + x.len, 0);
  assert.ok(Math.abs(sumLen - prof.total) <= 1);
  const sumT = dec.segments.reduce((a, x) => a + x.dt, 0) + dec.pauses.reduce((a, x) => a + x.dur, 0);
  assert.ok(Math.abs(sumT - s.targetSec) <= 2, `sumT=${sumT}`);
  const broken = plan.code.slice(0, 10) + (plan.code[10] === 'A' ? 'B' : 'A') + plan.code.slice(11);
  assert.throws(() => decodePlan(broken));
  // Re-encoding the decoded integers gives the same code.
  assert.equal(encodePlan(dec), plan.code);
  // Altitudes for the profile on the device (format v2).
  assert.equal(dec.version, 2);
  assert.ok(Math.abs(dec.startAlt - prof.ele[0]) <= 1, `startAlt=${dec.startAlt}`);
  assert.ok(Math.abs(dec.segments.at(-1).alt - prof.ele.at(-1)) <= 1);
  const mid = plan.segments[Math.floor(plan.segments.length / 2)];
  assert.ok(Math.abs(dec.segments[Math.floor(plan.segments.length / 2)].alt - mid.eleEnd) <= 1);
});

test('a 1200 km brevet with sleep stops fits in the settings', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 1200, eleFn: hilly, stepM: 100 })).points);
  const pauses = [];
  for (let km = 100; km < 1200; km += 100) pauses.push({ km, durMin: km % 400 === 0 ? 240 : 25, type: km % 400 === 0 ? 'sleep' : 'food' });
  const plan = buildPlan(prof, baseSettings({ targetSec: 85 * 3600, pauses }));
  assert.ok(plan.ok, plan.error);
  assert.ok(plan.segments.length <= 400, `segments=${plan.segments.length}`);
  assert.ok(plan.code.length < CODE_WARN_CHARS, `code=${plan.code.length}`);
  assert.ok(plan.nightRanges.length >= 3, `nights=${plan.nightRanges.length}`);
  console.log(`1200 km: ${plan.segments.length} segments, code ${plan.code.length} chars, NP ${plan.np.toFixed(0)} W`);
});

test('passage table: a stop on a km mark keeps arrival before departure', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 300, eleFn: hilly })).points);
  const plan = buildPlan(prof, baseSettings({ targetSec: 16 * 3600, pauses: [{ km: 200, durMin: 40, type: 'food' }] }));
  for (let i = 1; i < plan.passages.length; i++) {
    assert.ok(plan.passages[i].t >= plan.passages[i - 1].t, `row ${i} goes back in time`);
    assert.ok(plan.passages[i].pos >= plan.passages[i - 1].pos);
  }
  assert.ok(!plan.passages.some(r => r.kind === 'mark' && Math.abs(r.pos - 200000) < 1000));
});

test('power meter correction: shown in meter units, carried in the code', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 100, eleFn: hilly })).points);
  const s = baseSettings({ targetSec: 4 * 3600, pauses: [] });
  const ref = buildPlan(prof, s);
  const corr = buildPlan(prof, { ...s, sensorCorr: 0.10 });
  // Same physics, same times; only the meter-unit view and the verdict change.
  assert.ok(Math.abs(corr.avgPower - ref.avgPower) < 1e-9);
  assert.ok(Math.abs(corr.meterFactor - 1 / 1.1) < 1e-12);
  assert.ok(Math.abs(corr.intensity - ref.intensity / 1.1) < 1e-9);
  assert.equal(decodePlan(corr.code).sensorCorr, 0.1);
  assert.equal(decodePlan(ref.code).sensorCorr, 0);
  const neg = buildPlan(prof, { ...s, sensorCorr: -0.05 });
  assert.equal(decodePlan(neg.code).sensorCorr, -0.05);
});

test('golden code used by the Garmin data field tests (garmin/source/Tests.mc)', () => {
  const plan = {
    totalDistance: 10000, targetTotal: 2400, sensorCorr: 0.1, startAlt: 100,
    segments: [{ len: 4000, dt: 600, power: 200, gain: 40, alt: 140 }, { len: 6000, dt: 1200, power: 150, gain: 0, alt: 95 }],
    pauses: [{ pos: 4000, dur: 600, type: 'food' }],
  };
  assert.equal(encodePlan(plan), 'UlACkE7gEgIBzAjMCKAf2ATIAShQ8C6wCZYBAFmgHwoAiw==');
  // The damaged variant used in Tests.mc is rejected.
  assert.throws(() => decodePlan('UlACkE7gEgIBzAjMCKAf2ATIAShQ8C6wCZYBAFmgHwoAjw=='));
});

test('codes in format v1 (no altitudes) are still read', () => {
  const dec = decodePlan('UlABkE7gEgIBzAigH9gEyAEo8C6wCZYBAKAfCgAN');
  assert.equal(dec.version, 1);
  assert.equal(dec.startAlt, null);
  assert.equal(dec.segments[0].alt, undefined);
  assert.equal(dec.segments[1].power, 150);
  assert.equal(dec.pauses[0].pos, 4000);
});
