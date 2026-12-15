// Opening and closing times of ACP brevet controls (Audax Club Parisien rules for organizers,
// with the French rule for controls in the first 60 km, which the ACP examples use).
// Times in minutes after the official start.

// Maximum speeds (opening) and minimum speeds (closing), per stretch of the distance from the start.
const OPEN_SPEEDS = [[200, 34], [400, 32], [600, 30], [1000, 28], [1300, 26]];
const CLOSE_SPEEDS = [[600, 15], [1000, 11.428], [1300, 13.333]];

// Overall time limit (h) per brevet distance. 1200 km follows the Randonneurs Mondiaux rules.
export const ACP_LIMITS = { 200: 13.5, 300: 20, 400: 27, 600: 40, 1000: 75, 1200: 90 };
export const ACP_DISTANCES = Object.keys(ACP_LIMITS).map(Number);

function hoursFor(km, speeds) {
  let h = 0, prev = 0;
  for (const [limit, v] of speeds) {
    if (km <= prev) break;
    h += (Math.min(km, limit) - prev) / v;
    prev = limit;
  }
  return h;
}

/**
 * @param km control distance from the start (rounded to the nearest km, as on the route cards)
 * @param brevet nominal brevet distance (200, 300, 400, 600, 1000 or 1200)
 * @param isFinish the finish control: closes at the overall limit, opens as if at the nominal distance
 * @returns {{open: number, close: number}} minutes after the start
 */
export function acpTimes(km, brevet, isFinish = false) {
  const d = Math.max(0, Math.round(km));
  const limitMin = Math.round(ACP_LIMITS[brevet] * 60);
  const open = Math.round(hoursFor(Math.min(d, brevet), OPEN_SPEEDS) * 60);
  if (isFinish) return { open, close: limitMin };
  const closeH = d <= 60 ? d / 20 + 1 : hoursFor(d, CLOSE_SPEEDS);
  return { open, close: Math.min(limitMin, Math.round(closeH * 60)) };
}
