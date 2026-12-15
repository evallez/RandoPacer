import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGPX } from '../docs/js/gpx.js';
import { buildProfile } from '../docs/js/profile.js';
import { DEFAULTS } from '../docs/js/solver.js';
import { buildPlan } from '../docs/js/plan.js';
import {
  packTrack, unpackTrack, trackHash, stableJSON, nextVersionName, makeBundle, readBundle, planImport,
  fileSlug, comparePoints,
} from '../docs/js/library.js';
import { makeGPX } from './helpers.js';

const hilly = d => 200 + 150 * Math.sin(d / 7000) + 60 * Math.sin(d / 1300);

test('a packed track gives back the same profile, and is small', () => {
  const text = makeGPX({ km: 60, eleFn: hilly, stepM: 25 });
  const points = parseGPX(text).points;
  const track = packTrack(points);
  const back = unpackTrack(track);
  assert.equal(back.length, points.length);
  for (let i = 0; i < points.length; i += 97) {
    assert.ok(Math.abs(back[i].lat - points[i].lat) < 1e-6);
    assert.ok(Math.abs(back[i].ele - points[i].ele) < 0.051);
  }
  // Packing again what was unpacked changes nothing: a saved course reopens exactly as loaded.
  assert.deepEqual(packTrack(back), track);
  const a = buildProfile(points), b = buildProfile(back);
  assert.ok(Math.abs(a.total - b.total) < 1);
  assert.ok(Math.abs(a.gain - b.gain) < 1);
  assert.ok(JSON.stringify(track).length < text.length / 4);
});

test('the track hash tells courses apart', () => {
  const t1 = packTrack(parseGPX(makeGPX({ km: 20, eleFn: hilly })).points);
  const t2 = packTrack(parseGPX(makeGPX({ km: 20, eleFn: d => hilly(d) + 1 })).points);
  assert.equal(trackHash(t1), trackHash(packTrack(unpackTrack(t1))));
  assert.notEqual(trackHash(t1), trackHash(t2));
  assert.match(trackHash(t1), /^[0-9a-f]{8}$/);
});

test('settings compare whatever the order of their keys', () => {
  assert.equal(stableJSON({ b: 1, a: [{ y: 2, x: '3' }] }), stableJSON({ a: [{ x: '3', y: 2 }], b: 1 }));
  assert.notEqual(stableJSON({ a: 1 }), stableJSON({ a: '1' }));
  assert.equal(nextVersionName(['Version 1', 'Version 3'], 'Version {n}'), 'Version 2');
  assert.equal(fileSlug('Paris-Brest-Paris 2027 : été'), 'Paris-Brest-Paris-2027-ete');
});

test('export and import: new courses, new versions, nothing overwritten', () => {
  const track = packTrack(parseGPX(makeGPX({ km: 20, eleFn: hilly })).points);
  const course = { id: 'c1', name: 'BRM 200', hash: trackHash(track), track, total: 20000, gain: 500, created: 1, updated: 2 };
  const v1 = { id: 'v1', courseId: 'c1', name: 'Version 1', settings: { targetH: 10, pauses: [] }, created: 1, updated: 2 };
  const v2 = { id: 'v2', courseId: 'c1', name: 'Version 2', settings: { targetH: 9, pauses: [] }, created: 1, updated: 2 };
  const bundle = JSON.parse(JSON.stringify(makeBundle([course], [v1, v2], 0)));
  const incoming = readBundle(bundle);
  assert.equal(incoming.length, 1);
  assert.equal(incoming[0].versions.length, 2);
  assert.equal(readBundle({ app: 'Other', courses: [] }), null);
  assert.equal(readBundle({ ...bundle, courses: [{ ...bundle.courses[0], track: { n: 3, lat: [1], lon: [], ele: [] } }] }), null);

  // On another device with nothing saved: everything comes in as it was.
  let ids = 0;
  const opts = { now: 5, id: () => `new${++ids}` };
  const fresh = planImport([], [], incoming, opts);
  assert.equal(fresh.courses.length, 1);
  assert.equal(fresh.courses[0].id, 'c1');
  assert.deepEqual(fresh.versions.map(v => v.id), ['v1', 'v2']);
  assert.equal(fresh.added, 2);

  // Imported again where it came from: already there.
  const again = planImport([course], [v1, v2], incoming, opts);
  assert.equal(again.courses.length, 0);
  assert.equal(again.versions.length, 0);
  assert.equal(again.same, 2);

  // Version 2 changed here since the export: the file's one is kept beside it, as a copy.
  const changed = { ...v2, settings: { targetH: 8, pauses: [] } };
  const keep = planImport([course], [v1, changed], incoming, { ...opts, suffix: ' (importée)' });
  assert.equal(keep.versions.length, 1);
  assert.equal(keep.versions[0].name, 'Version 2 (importée)');
  assert.notEqual(keep.versions[0].id, 'v2');
  assert.equal(keep.versions[0].courseId, 'c1');

  // The same GPX saved under another course id here: versions join that course.
  const other = { ...course, id: 'mine', name: 'Mon BRM' };
  const join = planImport([other], [], incoming, opts);
  assert.equal(join.courses.length, 0);
  assert.ok(join.versions.every(v => v.courseId === 'mine'));
});

test('comparison rows match the stops and cutoffs of several plans', () => {
  const prof = buildProfile(parseGPX(makeGPX({ km: 200, eleFn: hilly })).points);
  const base = { ...DEFAULTS, ftp: 250, startMs: Date.parse('2026-06-06T05:00:00Z'), targetSec: 10 * 3600 };
  const cut = { km: 120, name: 'Ctrl', openMin: null, closeMin: 8 * 60, marginMin: 0 };
  const a = buildPlan(prof, { ...base, pauses: [{ km: 100, durMin: 30, type: 'food' }], cutoffs: [cut] });
  const b = buildPlan(prof, { ...base, pauses: [{ km: 100.2, durMin: 60, type: 'food' }, { km: 150, durMin: 10, type: 'other' }], cutoffs: [cut] });
  assert.ok(a.ok && b.ok);
  const rows = comparePoints([a, b]);
  assert.deepEqual(rows.map(r => [r.kind, Math.round(r.pos / 1000)]), [['pause', 100], ['cutoff', 120], ['pause', 150]]);
  assert.ok(rows[0].cells[0] && rows[0].cells[1]);
  assert.equal(rows[2].cells[0], null);
  // The longer stop leaves later and reaches the cutoff with less margin.
  assert.ok(rows[0].cells[1].tLeave - rows[0].cells[1].t > rows[0].cells[0].tLeave - rows[0].cells[0].t);
  assert.ok(Number.isFinite(rows[1].cells[0].cutoff.margin));
});
