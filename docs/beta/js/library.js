// Saved plans: courses (the track) and their versions (the settings), in a form that can be
// stored in the browser and written to a file. No browser API here, so that it can be tested in Node.

export const BUNDLE_APP = 'RandoPacer';
export const BUNDLE_FORMAT = 1;

// Positions in millionths of a degree (about 0.1 m), altitudes in decimetres, each stored as the
// difference with the previous point: a GPX shrinks to a few characters per point.
const LL = 1e6;
const EL = 10;

/** Compact track: {n, lat, lon, ele} as integer differences. */
export function packTrack(points) {
  const lat = [], lon = [], ele = [];
  let pa = 0, po = 0, pe = 0;
  for (const p of points) {
    const a = Math.round(p.lat * LL), o = Math.round(p.lon * LL), e = Math.round(p.ele * EL);
    lat.push(a - pa); lon.push(o - po); ele.push(e - pe);
    pa = a; po = o; pe = e;
  }
  return { n: points.length, lat, lon, ele };
}

export function unpackTrack(track) {
  const pts = new Array(track.n);
  let a = 0, o = 0, e = 0;
  for (let i = 0; i < track.n; i++) {
    a += track.lat[i]; o += track.lon[i]; e += track.ele[i];
    pts[i] = { lat: a / LL, lon: o / LL, ele: e / EL };
  }
  return pts;
}

/** Same track, same hash: recognises a course loaded again from its GPX or imported twice. */
export function trackHash(track) {
  let h = 0x811c9dc5;
  const mix = x => {
    h ^= x & 0xffff; h = Math.imul(h, 0x01000193);
    h ^= (x >>> 16) & 0xffff; h = Math.imul(h, 0x01000193);
  };
  mix(track.n);
  for (let i = 0; i < track.n; i++) { mix(track.lat[i]); mix(track.lon[i]); mix(track.ele[i]); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** JSON with sorted keys: two settings objects are the same plan when these strings are equal. */
export function stableJSON(v) {
  if (Array.isArray(v)) return `[${v.map(stableJSON).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter(k => v[k] !== undefined)
      .map(k => `${JSON.stringify(k)}:${stableJSON(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/** Next free default name: "Version 3" when "Version 1" and "Version 2" exist. */
export function nextVersionName(names, pattern) {
  for (let n = 1; ; n++) {
    const name = pattern.replace('{n}', n);
    if (!names.includes(name)) return name;
  }
}

/** File content for some courses with their versions. */
export function makeBundle(courses, versions, now = Date.now()) {
  return {
    app: BUNDLE_APP,
    format: BUNDLE_FORMAT,
    exported: new Date(now).toISOString(),
    courses: courses.map(c => ({
      id: c.id, name: c.name, hash: c.hash, total: c.total, gain: c.gain,
      created: c.created, updated: c.updated, track: c.track,
      versions: versions.filter(v => v.courseId === c.id).map(v => ({
        id: v.id, name: v.name, settings: v.settings, summary: v.summary, created: v.created, updated: v.updated,
      })),
    })),
  };
}

const isTrack = tr => tr && Number.isInteger(tr.n) && tr.n >= 2 &&
  ['lat', 'lon', 'ele'].every(k => Array.isArray(tr[k]) && tr[k].length === tr.n && tr[k].every(Number.isFinite));

/** Checks a file read as JSON; returns its courses, or null when it is not a RandoPacer file. */
export function readBundle(data) {
  if (!data || data.app !== BUNDLE_APP || !Array.isArray(data.courses)) return null;
  if (!(data.format <= BUNDLE_FORMAT)) return null;
  const courses = [];
  for (const c of data.courses) {
    if (!c || typeof c.name !== 'string' || !isTrack(c.track)) return null;
    const versions = (Array.isArray(c.versions) ? c.versions : [])
      .filter(v => v && typeof v.name === 'string' && v.settings && typeof v.settings === 'object');
    courses.push({ ...c, versions });
  }
  return courses;
}

/**
 * What to store to import courses read from a file. A course already saved (same track) gets the
 * new versions; a version already saved unchanged is skipped; one saved under the same id but
 * changed since is kept as a copy, so that nothing is overwritten.
 * @returns {{courses: object[], versions: object[], added: number, same: number}}
 */
export function planImport(existingCourses, existingVersions, incoming, { now = Date.now(), id = newId, suffix = ' (imported)' } = {}) {
  const outCourses = [], outVersions = [];
  let added = 0, same = 0;
  const courseIds = new Set(existingCourses.map(c => c.id));
  for (const c of incoming) {
    const hash = trackHash(c.track);
    let target = existingCourses.find(e => e.hash === hash) || outCourses.find(e => e.hash === hash);
    if (!target) {
      target = {
        id: c.id && !courseIds.has(c.id) ? c.id : id(),
        name: c.name, hash, track: c.track, total: c.total, gain: c.gain,
        created: c.created || now, updated: c.updated || now,
      };
      courseIds.add(target.id);
      outCourses.push(target);
    }
    const known = [...existingVersions, ...outVersions];
    for (const v of c.versions) {
      const twin = known.find(e => e.id === v.id);
      const sameSettings = e => stableJSON(e.settings) === stableJSON(v.settings);
      const sameName = e => e.courseId === target.id && e.name === v.name;
      if (known.some(e => (e.id === v.id || sameName(e)) && sameSettings(e))) { same++; continue; }
      const copy = !!twin;
      outVersions.push({
        id: copy || !v.id ? id() : v.id,
        courseId: target.id,
        name: copy ? v.name + suffix : v.name,
        settings: v.settings,
        summary: v.summary || null,
        created: v.created || now,
        updated: v.updated || now,
      });
      added++;
    }
  }
  return { courses: outCourses, versions: outVersions, added, same };
}

/** A file name without characters that file systems refuse. */
export function fileSlug(s) {
  return (s || 'plan').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'plan';
}

/**
 * Rows to compare plans side by side: the stops and cutoffs of all of them, matched by kind and
 * place (within 300 m). Each row holds, per plan, the passage found there or null.
 */
export function comparePoints(plans) {
  const rows = [];
  plans.forEach((plan, col) => {
    if (!plan) return;
    for (const r of plan.passages) {
      let kind = r.kind;
      if (kind === 'finish') { if (!r.cutoff) continue; kind = 'cutoff'; }
      if (kind !== 'pause' && kind !== 'cutoff') continue;
      let row = rows.find(x => x.kind === kind && Math.abs(x.pos - r.pos) <= 300 && !x.cells[col]);
      if (!row) {
        row = { kind, pos: r.pos, cells: plans.map(() => null) };
        rows.push(row);
      }
      row.cells[col] = r;
    }
  });
  const order = { cutoff: 0, pause: 1 };
  return rows.sort((a, b) => a.pos - b.pos || order[a.kind] - order[b.kind]);
}
