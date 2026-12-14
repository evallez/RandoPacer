// Low-precision solar position (good to a few tenths of a degree), enough to tell day from night.

const RAD = Math.PI / 180;

/** Sun elevation above the horizon, in degrees. */
export function solarElevation(date, lat, lon) {
  const n = date.getTime() / 86400000 + 2440587.5 - 2451545.0; // days since J2000
  const L = (280.460 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.0000004 * n) * RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmstDeg = (280.46061837 + 360.98564736629 * n) % 360;
  const ha = (gmstDeg + lon) * RAD - ra;
  const el = Math.asin(Math.sin(lat * RAD) * Math.sin(dec) +
    Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(ha));
  return el / RAD;
}

/** Night = the sun is more than 6° below the horizon (end of civil twilight). */
export const NIGHT_SUN_ELEVATION = -6;

export function isNight(date, lat, lon) {
  return solarElevation(date, lat, lon) < NIGHT_SUN_ELEVATION;
}
