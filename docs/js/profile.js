// Turns raw GPX points into a regularly sampled, smoothed elevation profile.

const R_EARTH = 6371008.8;

export function haversine(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * @param points {lat, lon, ele}[]
 * @param opts.step sampling step in metres
 * @param opts.smooth smoothing window in metres (centred moving average)
 * @returns {{step, total, dist, ele, lat, lon, gain, loss}}
 */
export function buildProfile(points, { step = 20, smooth = 200 } = {}) {
  // Cumulative distance, dropping zero-length steps.
  const d = [0];
  const pts = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const len = haversine(pts[pts.length - 1], points[i]);
    if (len < 0.01) continue;
    d.push(d[d.length - 1] + len);
    pts.push(points[i]);
  }
  const total = d[d.length - 1];
  if (!(total > 0)) {
    const e = new Error('noPoints');
    e.code = 'noPoints';
    throw e;
  }

  // Resample at a fixed step (the last sample is exactly at the finish).
  const n = Math.floor(total / step) + 1 + (total % step > 1e-6 ? 1 : 0);
  const dist = new Float64Array(n);
  const rawEle = new Float64Array(n);
  const lat = new Float64Array(n);
  const lon = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = Math.min(i * step, total);
    while (j < d.length - 2 && d[j + 1] < s) j++;
    const span = d[j + 1] - d[j];
    const f = span > 0 ? Math.min(1, Math.max(0, (s - d[j]) / span)) : 0;
    dist[i] = s;
    rawEle[i] = pts[j].ele + (pts[j + 1].ele - pts[j].ele) * f;
    lat[i] = pts[j].lat + (pts[j + 1].lat - pts[j].lat) * f;
    lon[i] = pts[j].lon + (pts[j + 1].lon - pts[j].lon) * f;
  }

  // Centred moving average using prefix sums; the window shrinks at both ends.
  const half = Math.max(0, Math.round(smooth / step / 2));
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + rawEle[i];
  const ele = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n - 1, i + half);
    ele[i] = (prefix[b + 1] - prefix[a]) / (b - a + 1);
  }

  let gain = 0, loss = 0;
  for (let i = 1; i < n; i++) {
    const de = ele[i] - ele[i - 1];
    if (de > 0) gain += de; else loss -= de;
  }
  return { step, total, dist, ele, lat, lon, gain, loss };
}
