// Synthetic GPX courses for tests.
export function makeGPX({ km = 100, eleFn = () => 100, stepM = 50, lat0 = 45, lon0 = 5, name = 'Test' } = {}) {
  const pts = [];
  const n = Math.round(km * 1000 / stepM);
  for (let i = 0; i <= n; i++) {
    const d = i * stepM;
    // Heading north: 1 m ≈ 1/111195 degree of latitude.
    pts.push(`<trkpt lat="${(lat0 + d / 111195).toFixed(7)}" lon="${lon0}"><ele>${eleFn(d).toFixed(1)}</ele></trkpt>`);
  }
  return `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name}</name><trkseg>${pts.join('')}</trkseg></trk></gpx>`;
}
