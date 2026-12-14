// Splits the profile into sections of roughly constant gradient
// (Douglas-Peucker on distance/elevation, with vertical tolerance).

function simplify(dist, ele, eps) {
  const n = dist.length;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const slope = (ele[b] - ele[a]) / (dist[b] - dist[a]);
    let worst = -1, worstDev = 0;
    for (let i = a + 1; i < b; i++) {
      const dev = Math.abs(ele[i] - (ele[a] + slope * (dist[i] - dist[a])));
      if (dev > worstDev) { worstDev = dev; worst = i; }
    }
    if (worstDev > eps) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const idx = [];
  for (let i = 0; i < n; i++) if (keep[i]) idx.push(i);
  return idx;
}

function nearestIndex(profile, pos) {
  const i = Math.round(pos / profile.step);
  return Math.max(0, Math.min(profile.dist.length - 1, i));
}

/**
 * @param profile from buildProfile
 * @param opts.breaks positions (m) where a section must start (pauses)
 * @param opts.maxSegments upper bound on the number of sections
 * @param opts.maxLen maximum section length (m)
 * @param opts.eps initial elevation tolerance (m)
 * @returns {{segments: object[], snappedBreaks: number[], eps: number}}
 */
export function segmentProfile(profile, { breaks = [], maxSegments = 400, maxLen = 5000, eps = 2 } = {}) {
  const { dist, ele, lat, lon, total } = profile;
  const n = dist.length;
  // Long courses: make sure maxLen alone cannot exceed the budget.
  const minLenForBudget = total / (maxSegments * 0.6);
  const effMaxLen = Math.max(maxLen, minLenForBudget);
  const breakIdx = [...new Set(breaks
    .filter(p => p > 0 && p < total)
    .map(p => nearestIndex(profile, p))
    .filter(i => i > 0 && i < n - 1))];

  let idx;
  for (let tries = 0; tries < 40; tries++) {
    const set = new Set(simplify(dist, ele, eps));
    for (const b of breakIdx) set.add(b);
    const sorted = [...set].sort((a, b) => a - b);
    idx = [sorted[0]];
    for (let k = 1; k < sorted.length; k++) {
      const a = sorted[k - 1], b = sorted[k];
      const len = dist[b] - dist[a];
      const parts = Math.ceil(len / effMaxLen - 1e-9);
      for (let p = 1; p < parts; p++) {
        const mid = Math.round(a + (b - a) * p / parts);
        if (mid > idx[idx.length - 1] && mid < b) idx.push(mid);
      }
      idx.push(b);
    }
    if (idx.length - 1 <= maxSegments) break;
    eps *= 1.4;
  }

  const segments = [];
  for (let k = 0; k < idx.length - 1; k++) {
    const a = idx[k], b = idx[k + 1];
    const len = dist[b] - dist[a];
    if (len <= 0) continue;
    let gain = 0, loss = 0;
    for (let i = a + 1; i <= b; i++) {
      const de = ele[i] - ele[i - 1];
      if (de > 0) gain += de; else loss -= de;
    }
    const mid = Math.round((a + b) / 2);
    segments.push({
      i0: a, i1: b,
      start: dist[a], end: dist[b], len,
      grade: (ele[b] - ele[a]) / len,
      eleStart: ele[a], eleEnd: ele[b],
      gain, loss,
      lat: lat[mid], lon: lon[mid], alt: ele[mid],
    });
  }
  return {
    segments,
    snappedBreaks: breaks.map(p => (p <= 0 ? 0 : p >= total ? total : dist[nearestIndex(profile, p)])),
    eps,
  };
}
