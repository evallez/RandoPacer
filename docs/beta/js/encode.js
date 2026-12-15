// Compact plan code pasted into the Connect IQ app settings.
//
// Format v2 (then standard base64):
//   'R' 'P' version(=2)
//   varint totalDistance (m)   varint targetTotal (s)   varint nSeg   varint nPause
//   varint sensorCorr (per mille + 1000; 1100 = the meter reads 10 % low)
//   Powers below are model watts; the data field divides them by (1 + sensorCorr) for display.
//   varint startAltitude (m + 1000)
//   nSeg  × [varint length (m), varint movingTime (s), varint power (W), varint gain (m),
//            zigzag altitude change (m, to the section's end)]
//   nPause× [varint deltaPos (m, from previous pause), varint duration (min), byte type]
//   byte checksum = sum of all previous bytes mod 256
// Lengths, times, gains and altitudes are deltas of rounded cumulative values, so rounding never drifts.
// Unsigned LEB128 varints: 7 bits per byte, high bit = "more bytes follow".
// Zigzag: 0, -1, 1, -2, 2… → 0, 1, 2, 3, 4…
// Format v1 is v2 without startAltitude and without the altitude changes (no profile on the device).
// Format v3 (plans with time cutoffs) is v2 followed, before the checksum, by:
//   varint plannedStart (minutes since 1970-01-01 UTC)   varint nCut
//   nCut × [varint deltaPos (m, from previous cutoff), varint closing (min after the planned start),
//           varint opening + 1 (min after the planned start; 0 = no opening time)]
// Plans without cutoffs stay in v2, so that older versions of the data field still read them.

export const PAUSE_TYPES = ['food', 'sleep', 'other'];
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function pushVarint(out, value) {
  let v = Math.max(0, Math.round(value));
  do {
    let byte = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) byte |= 0x80;
    out.push(byte);
  } while (v > 0);
}

const zigzag = d => (d >= 0 ? 2 * d : -2 * d - 1);
const unzigzag = z => (z % 2 === 0 ? z / 2 : -(z + 1) / 2);

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
    s += B64[b0 >> 2];
    s += B64[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    s += b1 === undefined ? '=' : B64[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    s += b2 === undefined ? '=' : B64[b2 & 63];
  }
  return s;
}

export function fromBase64(str) {
  const clean = str.replace(/[^A-Za-z0-9+/]/g, '');
  const out = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c = [0, 1, 2, 3].map(k => (i + k < clean.length ? B64.indexOf(clean[i + k]) : -1));
    out.push((c[0] << 2) | (c[1] >> 4));
    if (c[2] >= 0) out.push(((c[1] & 15) << 4) | (c[2] >> 2));
    if (c[3] >= 0) out.push(((c[2] & 3) << 6) | c[3]);
  }
  return out;
}

/**
 * @param plan {totalDistance, targetTotal, sensorCorr, startAlt,
 *               segments: [{len, dt, power, gain, alt (altitude at the section's end)}], pauses: [{pos, dur, type}]}
 */
export function encodePlan(plan) {
  const cutoffs = plan.cutoffs || [];
  const out = [0x52, 0x50, cutoffs.length ? 3 : 2];
  pushVarint(out, plan.totalDistance);
  pushVarint(out, plan.targetTotal);
  pushVarint(out, plan.segments.length);
  pushVarint(out, plan.pauses.length);
  pushVarint(out, Math.round((plan.sensorCorr || 0) * 1000) + 1000);
  let rAlt = Math.max(-1000, Math.round(plan.startAlt ?? 0));
  pushVarint(out, rAlt + 1000);
  let cumLen = 0, cumT = 0, cumGain = 0;
  let rLen = 0, rT = 0, rGain = 0;
  for (const s of plan.segments) {
    cumLen += s.len; cumT += s.dt; cumGain += s.gain;
    const nLen = Math.round(cumLen), nT = Math.round(cumT), nGain = Math.round(cumGain);
    const nAlt = Math.max(-1000, Math.round(s.alt ?? rAlt));
    pushVarint(out, nLen - rLen);
    pushVarint(out, nT - rT);
    pushVarint(out, s.power);
    pushVarint(out, nGain - rGain);
    pushVarint(out, zigzag(nAlt - rAlt));
    rLen = nLen; rT = nT; rGain = nGain; rAlt = nAlt;
  }
  let prev = 0;
  for (const p of plan.pauses) {
    const pos = Math.round(p.pos);
    pushVarint(out, pos - prev);
    pushVarint(out, p.dur / 60);
    out.push(Math.max(0, PAUSE_TYPES.indexOf(p.type)));
    prev = pos;
  }
  if (cutoffs.length) {
    pushVarint(out, plan.startMin);
    pushVarint(out, cutoffs.length);
    prev = 0;
    for (const c of cutoffs) {
      const pos = Math.round(c.pos);
      pushVarint(out, pos - prev);
      pushVarint(out, c.close);
      pushVarint(out, c.open == null ? 0 : Math.max(0, c.open) + 1);
      prev = pos;
    }
  }
  out.push(out.reduce((a, b) => (a + b) % 256, 0));
  return toBase64(out);
}

/** Reference decoder (mirrors what the Garmin data field does). Throws on a damaged code. */
export function decodePlan(code) {
  const bytes = fromBase64(code);
  if (bytes.length < 4) throw new Error('badCode');
  const sum = bytes.slice(0, -1).reduce((a, b) => (a + b) % 256, 0);
  if (sum !== bytes[bytes.length - 1]) throw new Error('badChecksum');
  if (bytes[0] !== 0x52 || bytes[1] !== 0x50) throw new Error('badCode');
  const version = bytes[2];
  if (version < 1 || version > 3) throw new Error('badVersion');
  let i = 3;
  const read = () => {
    let v = 0, mul = 1, byte;
    do {
      if (i >= bytes.length - 1) throw new Error('badCode');
      byte = bytes[i++];
      v += (byte & 0x7f) * mul;
      mul *= 128;
    } while (byte & 0x80);
    return v;
  };
  const totalDistance = read();
  const targetTotal = read();
  const nSeg = read();
  const nPause = read();
  const sensorCorr = (read() - 1000) / 1000;
  let alt = version >= 2 ? read() - 1000 : null;
  const startAlt = alt;
  const segments = [];
  for (let k = 0; k < nSeg; k++) {
    const seg = { len: read(), dt: read(), power: read(), gain: read() };
    if (version >= 2) {
      alt += unzigzag(read());
      seg.alt = alt;
    }
    segments.push(seg);
  }
  const pauses = [];
  let pos = 0;
  for (let k = 0; k < nPause; k++) {
    pos += read();
    const dur = read() * 60;
    const type = PAUSE_TYPES[bytes[i++]] ?? 'other';
    pauses.push({ pos, dur, type });
  }
  const cutoffs = [];
  let startMin = null;
  if (version >= 3) {
    startMin = read();
    const nCut = read();
    pos = 0;
    for (let k = 0; k < nCut; k++) {
      pos += read();
      const close = read();
      const open = read();
      cutoffs.push({ pos, close, open: open > 0 ? open - 1 : null });
    }
  }
  if (i !== bytes.length - 1) throw new Error('badCode');
  return { version, totalDistance, targetTotal, sensorCorr, startAlt, segments, pauses, startMin, cutoffs };
}
