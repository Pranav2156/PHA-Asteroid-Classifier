// Shared astronomical data, Keplerian orbital mechanics, and deterministic
// asteroid population seeds used by both Compact and Expanded Solar System views.

const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

export const PLANETS = [
  {
    id: "mercury",
    name: "Mercury",
    short: "Me",
    a: 0.387098,
    e: 0.205635,
    i: 7.005,
    om: 48.331,
    w: 29.124,
    ma0: 174.796,
    per: 87.969,
    color: "#a3a3a3",
    orbitColor: "rgba(163, 163, 163, 0.30)",
    radius: 2.6,
    summary: { type: "Terrestrial Planet", diameterKm: "4,879 km", temp: "167°C avg" },
  },
  {
    id: "venus",
    name: "Venus",
    short: "Ve",
    a: 0.723332,
    e: 0.006772,
    i: 3.3946,
    om: 76.68,
    w: 54.884,
    ma0: 50.115,
    per: 224.701,
    color: "#fde68a",
    orbitColor: "rgba(253, 230, 138, 0.32)",
    radius: 3.5,
    summary: { type: "Terrestrial Planet", diameterKm: "12,104 km", temp: "464°C avg" },
  },
  {
    id: "earth",
    name: "Earth",
    short: "Ea",
    a: 1.000001,
    e: 0.016709,
    i: 0.0,
    om: 0.0,
    w: 102.937,
    ma0: 357.529,
    per: 365.25636,
    color: "#38bdf8",
    orbitColor: "rgba(56, 189, 248, 0.55)",
    radius: 4.0,
    summary: { type: "Terrestrial Planet", diameterKm: "12,742 km", temp: "15°C avg" },
  },
  {
    id: "mars",
    name: "Mars",
    short: "Ma",
    a: 1.523679,
    e: 0.0934,
    i: 1.85,
    om: 49.558,
    w: 286.502,
    ma0: 19.373,
    per: 686.98,
    color: "#f87171",
    orbitColor: "rgba(248, 113, 113, 0.38)",
    radius: 3.3,
    summary: { type: "Terrestrial Planet", diameterKm: "6,779 km", temp: "-65°C avg" },
  },
  {
    id: "jupiter",
    name: "Jupiter",
    short: "Ju",
    a: 5.2044,
    e: 0.0489,
    i: 1.303,
    om: 100.464,
    w: 273.867,
    ma0: 20.02,
    per: 4332.59,
    color: "#fdba74",
    orbitColor: "rgba(253, 186, 116, 0.30)",
    radius: 6.8,
    summary: { type: "Gas Giant", diameterKm: "139,820 km", temp: "-110°C cloudtop" },
  },
  {
    id: "saturn",
    name: "Saturn",
    short: "Sa",
    a: 9.5826,
    e: 0.0565,
    i: 2.485,
    om: 113.665,
    w: 339.392,
    ma0: 317.02,
    per: 10759.22,
    color: "#fcd34d",
    orbitColor: "rgba(252, 211, 77, 0.26)",
    radius: 5.8,
    hasRings: true,
    summary: { type: "Gas Giant (Ringed)", diameterKm: "116,460 km", temp: "-140°C cloudtop" },
  },
  {
    id: "uranus",
    name: "Uranus",
    short: "Ur",
    a: 19.2184,
    e: 0.04717,
    i: 0.773,
    om: 74.006,
    w: 96.9988,
    ma0: 142.2386,
    per: 30688.5,
    color: "#67e8f9",
    orbitColor: "rgba(103, 232, 249, 0.22)",
    radius: 4.8,
    summary: { type: "Ice Giant", diameterKm: "50,724 km", temp: "-195°C cloudtop" },
  },
  {
    id: "neptune",
    name: "Neptune",
    short: "Ne",
    a: 30.1104,
    e: 0.00859,
    i: 1.77,
    om: 131.784,
    w: 273.187,
    ma0: 256.228,
    per: 60195.0,
    color: "#60a5fa",
    orbitColor: "rgba(96, 165, 250, 0.22)",
    radius: 4.7,
    summary: { type: "Ice Giant", diameterKm: "49,244 km", temp: "-200°C cloudtop" },
  },
];

// Deterministic Mulberry32 PRNG so background belt & star particles never flicker across frames
function createSeededRandom(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createAsteroidBeltPopulations() {
  const rand = createSeededRandom(20261223);
  const mainBelt = [];
  const trojans = [];
  const outerKuiper = [];

  // Simplified Main Asteroid Belt (2.08 - 3.28 AU) with Kirkwood-like density feel
  for (let idx = 0; idx < 320; idx++) {
    const a = 2.08 + rand() * 1.2;
    const e = 0.02 + rand() * 0.16;
    const i = (rand() - 0.5) * 22;
    const om = rand() * 360;
    const w = rand() * 360;
    const ma0 = rand() * 360;
    const per = 365.25636 * Math.pow(a, 1.5);
    mainBelt.push({ a, e, i, om, w, ma0, per, alpha: 0.22 + rand() * 0.35, size: rand() > 0.85 ? 1.5 : 1.0 });
  }

  // Jupiter Trojan Swarms at L4 (+60 deg) and L5 (-60 deg) near 5.204 AU
  const jup = PLANETS[4];
  for (let idx = 0; idx < 84; idx++) {
    const campOffset = idx % 2 === 0 ? 60 : -60;
    const ma0 = (jup.ma0 + campOffset + (rand() - 0.5) * 34 + 360) % 360;
    const a = 5.08 + rand() * 0.26;
    const e = 0.02 + rand() * 0.09;
    const i = (rand() - 0.5) * 24;
    trojans.push({
      a,
      e,
      i,
      om: jup.om + (rand() - 0.5) * 25,
      w: jup.w + (rand() - 0.5) * 30,
      ma0,
      per: jup.per,
      alpha: 0.22 + rand() * 0.26,
    });
  }

  // Outer Kuiper / TNO belt beyond Neptune (31 - 44 AU)
  for (let idx = 0; idx < 96; idx++) {
    const a = 31.0 + rand() * 13.0;
    const e = rand() * 0.12;
    const i = (rand() - 0.5) * 18;
    const om = rand() * 360;
    const w = rand() * 360;
    const ma0 = rand() * 360;
    const per = 365.25636 * Math.pow(a, 1.5);
    outerKuiper.push({ a, e, i, om, w, ma0, per, alpha: 0.14 + rand() * 0.2 });
  }

  return { mainBelt, trojans, outerKuiper };
}

export function createStarfield(count = 220) {
  const rand = createSeededRandom(99417);
  const stars = [];
  for (let idx = 0; idx < count; idx++) {
    stars.push({
      nx: rand(),
      ny: rand(),
      r: rand() > 0.88 ? 1.3 : 0.75,
      alpha: 0.08 + rand() * 0.24,
    });
  }
  return stars;
}

/**
 * Solve Kepler's Equation M = E - e*sin(E) using Newton-Raphson.
 */
export function solveEccentricAnomaly(meanAnomRad, e) {
  const mNorm = ((meanAnomRad % TWO_PI) + TWO_PI) % TWO_PI;
  if (e < 1e-6) return mNorm;

  let E = e < 0.8 ? mNorm : Math.PI;
  const iters = e < 0.7 ? 5 : 8;
  for (let k = 0; k < iters; k++) {
    const f = E - e * Math.sin(E) - mNorm;
    const fp = 1 - e * Math.cos(E);
    E -= f / Math.max(1e-6, fp);
  }
  return E;
}

/**
 * Convert orbital elements (AU & degrees) to 3D heliocentric ecliptic coordinates (AU).
 */
export function orbitalFrameToHeliocentricAU(xv, yv, iDeg, omDeg, wDeg) {
  const w = (wDeg || 0) * DEG_TO_RAD;
  const om = (omDeg || 0) * DEG_TO_RAD;
  const inc = (iDeg || 0) * DEG_TO_RAD;

  const cosW = Math.cos(w);
  const sinW = Math.sin(w);
  const cosO = Math.cos(om);
  const sinO = Math.sin(om);
  const cosI = Math.cos(inc);
  const sinI = Math.sin(inc);

  const xOrb = xv * cosW - yv * sinW;
  const yOrb = xv * sinW + yv * cosW;

  return {
    x: xOrb * cosO - yOrb * cosI * sinO,
    y: xOrb * sinO + yOrb * cosI * cosO,
    z: yOrb * sinI,
  };
}

export function keplerianToHeliocentricAU(el, simDays = 0) {
  const a = el.a;
  const e = el.e;
  if (!Number.isFinite(a) || !Number.isFinite(e) || a <= 0 || e < 0 || e >= 1) {
    return null;
  }
  const per = Number.isFinite(el.per) && el.per > 0 ? el.per : 365.25636 * Math.pow(a, 1.5);
  const ma0 = Number.isFinite(el.ma0) ? el.ma0 : Number.isFinite(el.ma) ? el.ma : 0;
  const M = (ma0 + (360 / per) * simDays) * DEG_TO_RAD;
  const E = solveEccentricAnomaly(M, e);

  const xv = a * (Math.cos(E) - e);
  const yv = a * Math.sqrt(1 - e * e) * Math.sin(E);
  return orbitalFrameToHeliocentricAU(xv, yv, el.i || 0, el.om || 0, el.w || 0);
}

export function sampleOrbitPath3D(el, segments = 88) {
  const a = el.a;
  const e = el.e;
  if (!Number.isFinite(a) || !Number.isFinite(e) || a <= 0 || e < 0 || e >= 1) {
    return [];
  }
  const sqrtOneMinusE2 = Math.sqrt(1 - e * e);
  const points = new Array(segments);
  for (let s = 0; s < segments; s++) {
    const E = (TWO_PI * s) / segments;
    const xv = a * (Math.cos(E) - e);
    const yv = a * sqrtOneMinusE2 * Math.sin(E);
    points[s] = orbitalFrameToHeliocentricAU(xv, yv, el.i || 0, el.om || 0, el.w || 0);
  }
  return points;
}

/**
 * Normalize an asteroid row (from CSV/formState) for 3D simulation without mutating source.
 */
export function buildAsteroidOrbitalElements(raw) {
  if (!raw) return { hasValidOrbit: false };
  const a = raw.a === null || raw.a === undefined || raw.a === "" ? NaN : Number(raw.a);
  const e = raw.e === null || raw.e === undefined || raw.e === "" ? NaN : Number(raw.e);
  if (!Number.isFinite(a) || !Number.isFinite(e) || a <= 0 || e < 0 || e >= 1) {
    return {
      hasValidOrbit: false,
      name: raw.name || "Target Asteroid",
      class: raw.class || "UNK",
    };
  }

  const i = Number.isFinite(Number(raw.i)) && raw.i !== null && raw.i !== "" ? Number(raw.i) : 0;
  const om = Number.isFinite(Number(raw.om)) && raw.om !== null && raw.om !== "" ? Number(raw.om) : 0;
  const w = Number.isFinite(Number(raw.w)) && raw.w !== null && raw.w !== "" ? Number(raw.w) : 0;
  const ma = Number.isFinite(Number(raw.ma)) && raw.ma !== null && raw.ma !== "" ? Number(raw.ma) : 0;
  const per =
    Number.isFinite(Number(raw.per)) && raw.per !== null && Number(raw.per) > 0
      ? Number(raw.per)
      : 365.25636 * Math.pow(a, 1.5);
  const q = Number.isFinite(Number(raw.q)) && raw.q !== null ? Number(raw.q) : a * (1 - e);
  const ad = Number.isFinite(Number(raw.ad)) && raw.ad !== null ? Number(raw.ad) : a * (1 + e);
  const neo = raw.neo !== null && raw.neo !== undefined ? Number(raw.neo) : q < 1.3 ? 1 : 0;

  return {
    hasValidOrbit: true,
    a,
    e,
    i,
    om,
    w,
    ma,
    ma0: ma,
    per,
    q,
    ad,
    neo,
    class: raw.class || "UNK",
    crossesEarth: q <= 1.05 && ad >= 0.95,
  };
}

/**
 * Radial distance scaling.
 * "balanced" uses smooth monotonic power curve (r^0.56) so inner rocky worlds,
 * the Asteroid Belt, and outer gas/ice giants are all clear without losing radial ordering.
 * "linear" preserves true 1:1 AU proportions.
 */
export function mapRadialVec(pos, scaleMode = "balanced") {
  if (!pos) return null;
  if (scaleMode === "linear") return pos;
  const r = Math.hypot(pos.x, pos.y, pos.z);
  if (r < 1e-8) return { x: 0, y: 0, z: 0 };
  const mappedR = Math.pow(r, 0.56);
  const factor = mappedR / r;
  return {
    x: pos.x * factor,
    y: pos.y * factor,
    z: pos.z * factor,
  };
}

export function mapRadiusAU(au, scaleMode = "balanced") {
  if (scaleMode === "linear") return au;
  return au > 0 ? Math.pow(au, 0.56) : 0;
}

/**
 * Project a 3D world point (in display-AU units) onto 2D screen canvas coordinates.
 */
export function projectWorldPoint(vec, camera, viewport) {
  const { width, height } = viewport;
  const cx = width * 0.5 + (camera.panX || 0);
  const cy = height * 0.5 + (camera.panY || 0);

  const yaw = (camera.yawDeg || 0) * DEG_TO_RAD;
  const pitch = (camera.pitchDeg ?? 90) * DEG_TO_RAD;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  // Rotate around ecliptic Z axis (yaw)
  const x1 = vec.x * cosY - vec.y * sinY;
  const y1 = vec.x * sinY + vec.y * cosY;
  const z1 = vec.z;

  // Pitch from ecliptic north pole (+90° top-down -> 0° edge-on)
  const screenYWorld = y1 * sinP + z1 * cosP;
  const depth = z1 * sinP - y1 * cosP;

  // Subtle 3D perspective when tilted away from straight top-down
  const tiltFactor = 1 - Math.abs(sinP);
  const focalDist = 38;
  const persp = tiltFactor > 0.02 ? focalDist / Math.max(8, focalDist - depth * tiltFactor) : 1;

  const pxPerUnit = camera.baseScale * camera.zoom * persp;
  return {
    sx: cx + x1 * pxPerUnit,
    sy: cy - screenYWorld * pxPerUnit,
    depth,
    scale: persp,
  };
}
