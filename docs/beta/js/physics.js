// Road cycling power model.
// P·η = ½·ρ·CdA·v³ + m·g·(Crr·cosθ + sinθ)·v   (no wind)

export const G = 9.80665;
export const CRR_ROAD = 0.0045;
export const DRIVETRAIN_EFF = 0.975;

/** Air density (kg/m³) from altitude (m), standard atmosphere, 15 °C at sea level. */
export function airDensity(alt) {
  const h = Math.max(-500, Math.min(9000, alt || 0));
  const T = 288.15 - 0.0065 * h;
  const p = 101325 * Math.pow(T / 288.15, 5.25588);
  return p / (287.05 * T);
}

function coeffs(grade, { mass, cda, rho, crr = CRR_ROAD }) {
  const theta = Math.atan(grade);
  return {
    a: 0.5 * rho * cda,
    b: mass * G * (crr * Math.cos(theta) + Math.sin(theta)),
  };
}

/** Speed (m/s) reached with crank power P (W) on a given grade. */
export function speedFromPower(P, grade, phys) {
  const { a, b } = coeffs(grade, phys);
  const c = Math.max(0, P) * (phys.eta ?? DRIVETRAIN_EFF);
  // f(v) = a·v³ + b·v − c has exactly one positive root when c > 0
  // (or when b < 0: coasting downhill).
  if (c === 0 && b >= 0) return 0;
  let lo = 0, hi = 40;
  while (a * hi ** 3 + b * hi - c < 0) hi *= 2;
  if (b < 0) lo = Math.sqrt(-b / (3 * a)); // f is increasing beyond this point
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (a * mid ** 3 + b * mid - c < 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Crank power (W, >= 0) needed to ride at speed v (m/s) on a given grade. */
export function powerFromSpeed(v, grade, phys) {
  const { a, b } = coeffs(grade, phys);
  return Math.max(0, (a * v ** 3 + b * v) / (phys.eta ?? DRIVETRAIN_EFF));
}
