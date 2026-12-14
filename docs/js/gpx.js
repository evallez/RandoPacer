// GPX parsing without DOMParser so the same code runs in the browser and in Node tests.

const PT_RE = /<(?:\w+:)?(trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?\1>)/g;
const LAT_RE = /\blat\s*=\s*["']([^"']+)["']/;
const LON_RE = /\blon\s*=\s*["']([^"']+)["']/;
const ELE_RE = /<(?:\w+:)?ele>\s*([^<]+?)\s*<\/(?:\w+:)?ele>/;
const NAME_RE = /<(?:\w+:)?name>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/(?:\w+:)?name>/;

/**
 * Parse a GPX document.
 * @returns {{name: string, points: {lat: number, lon: number, ele: number}[]}}
 * @throws Error with code 'noPoints' or 'noElevation'
 */
export function parseGPX(text) {
  const byType = { trkpt: [], rtept: [] };
  let m;
  PT_RE.lastIndex = 0;
  while ((m = PT_RE.exec(text)) !== null) {
    const attrs = m[2] || '';
    const body = m[3] || '';
    const lat = parseFloat((attrs.match(LAT_RE) || [])[1]);
    const lon = parseFloat((attrs.match(LON_RE) || [])[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleM = body.match(ELE_RE);
    const ele = eleM ? parseFloat(eleM[1]) : NaN;
    byType[m[1]].push({ lat, lon, ele });
  }
  const points = byType.trkpt.length >= 2 ? byType.trkpt : byType.rtept;
  if (points.length < 2) throw codedError('noPoints');

  // Fill missing elevations by linear interpolation; fail if there are none at all.
  const known = points.map((p, i) => (Number.isFinite(p.ele) ? i : -1)).filter(i => i >= 0);
  if (known.length < 2) throw codedError('noElevation');
  for (let k = 0; k < known.length - 1; k++) {
    const a = known[k], b = known[k + 1];
    for (let i = a + 1; i < b; i++) {
      points[i].ele = points[a].ele + (points[b].ele - points[a].ele) * (i - a) / (b - a);
    }
  }
  for (let i = 0; i < known[0]; i++) points[i].ele = points[known[0]].ele;
  for (let i = known[known.length - 1] + 1; i < points.length; i++) points[i].ele = points[known[known.length - 1]].ele;

  const nameM = text.match(NAME_RE);
  const name = nameM ? decodeEntities(nameM[1].trim()) : '';
  return { name, points };
}

function decodeEntities(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function codedError(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}
