// Shared pure orbital mechanics derivation and JPL Small-Body Database classification.
// Reference sidereal year in days (Gaussian/JPL standard): 365.25636
export const SIDEREAL_YEAR_DAYS = 365.25636;

export const EDITABLE_ORBITAL_KEYS = ["H", "a", "e", "i", "om", "w", "ma"];
export const DERIVED_ORBITAL_KEYS = ["neo", "q", "ad", "n", "per", "class"];

/**
 * Derive official JPL Small-Body Database (SBDB) orbit-class code from (a, q, ad, e).
 * Precedence follows JPL SBDB dynamic population boundaries (AU):
 *   1. Near-Earth Asteroids (q < 1.3):
 *      - IEO: a < 1.0 and ad < 0.983  (Atira / Interior-Earth)
 *      - ATE: a < 1.0 and ad >= 0.983 (Aten)
 *      - APO: a >= 1.0 and q < 1.017  (Apollo)
 *      - AMO: 1.017 <= q < 1.3        (Amor)
 *   2. Mars-Crossers & Main Belt (q >= 1.3):
 *      - MCA: a < 3.2 and 1.3 <= q < 1.666
 *      - IMB: a < 2.0 and q >= 1.666
 *      - MBA: 2.0 <= a <= 3.2 and q >= 1.666
 *      - OMB: 3.2 < a < 4.6
 *   3. Outer Solar System & Fallback:
 *      - TJN: 4.6 <= a <= 5.5 and e < 0.3
 *      - CEN: 5.5 < a <= 30.1 (or a == 5.5 with e >= 0.3 -> AST below; JPL CEN is 5.5 < a < 30.1)
 *      - TNO: a > 30.1
 *      - AST: catch-all (e.g., 4.6 <= a <= 5.5 with e >= 0.3)
 */
export function deriveJplOrbitClass(a, q, ad, e = null) {
  if (!Number.isFinite(a) || !Number.isFinite(q) || !Number.isFinite(ad)) {
    return "UNK";
  }
  const ecc = Number.isFinite(e) && e !== null ? e : a > 0 ? 1 - q / a : NaN;

  // 1. Near-Earth Objects (q < 1.3 AU)
  if (q < 1.3) {
    if (a < 1.0) {
      return ad < 0.983 ? "IEO" : "ATE";
    }
    return q < 1.017 ? "APO" : "AMO";
  }

  // 2. Mars-Crossing & Main Belt
  if (a < 3.2 && q < 1.666) {
    return "MCA";
  }
  if (a < 2.0 && q >= 1.666) {
    return "IMB";
  }
  if (a >= 2.0 && a <= 3.2 && q >= 1.666) {
    return "MBA";
  }
  if (a > 3.2 && a < 4.6) {
    return "OMB";
  }

  // 3. Outer Solar System & Catch-all
  if (a >= 4.6 && a <= 5.5) {
    return Number.isFinite(ecc) && ecc < 0.3 ? "TJN" : "AST";
  }
  if (a > 5.5 && a <= 30.1) {
    return "CEN";
  }
  if (a > 30.1) {
    return "TNO";
  }
  return "AST";
}

/**
 * Shared pure function used by both the single-asteroid form and CSV ingestion.
 * Computes derived orbital fields exclusively from `a` (AU) and `e` (eccentricity):
 *   q   = a * (1 - e)
 *   ad  = a * (1 + e)
 *   per = 365.25636 * a^1.5
 *   n   = 360 / per
 *   neo = 1 if q < 1.3 else 0
 *   class = JPL SBDB orbit class
 */
export function computeDerivedOrbitalFields(aVal, eVal) {
  const a = aVal === null || aVal === undefined || aVal === "" ? NaN : Number(aVal);
  const e = eVal === null || eVal === undefined || eVal === "" ? NaN : Number(eVal);

  if (!Number.isFinite(a) || !Number.isFinite(e) || a <= 0 || e < 0 || e >= 1) {
    return {
      q: null,
      ad: null,
      per: null,
      n: null,
      neo: null,
      class: "UNK",
    };
  }

  const q = a * (1 - e);
  const ad = a * (1 + e);
  const per = SIDEREAL_YEAR_DAYS * Math.pow(a, 1.5);
  const n = 360 / per;
  const neo = q < 1.3 ? 1 : 0;
  const orbitClass = deriveJplOrbitClass(a, q, ad, e);

  return {
    q,
    ad,
    per,
    n,
    neo,
    class: orbitClass,
  };
}

function differsNoticeably(provided, computed, absTol = 0.005, relTol = 0.005) {
  if (provided === null || provided === undefined || provided === "") return false;
  const p = Number(provided);
  if (!Number.isFinite(p) || !Number.isFinite(computed)) return false;
  const diff = Math.abs(p - computed);
  return diff > absTol && diff > Math.abs(computed) * relTol;
}

/**
 * Apply derived orbital fields to an asteroid row and collect any noticeable
 * discrepancies against provided CSV values (non-blocking warning details).
 */
export function applyDerivedFieldsAndDetectDiffs(row, providedRaw = null) {
  const derived = computeDerivedOrbitalFields(row.a, row.e);
  const diffs = [];

  if (providedRaw && derived.q !== null) {
    if (differsNoticeably(providedRaw.q, derived.q, 0.005, 0.005)) {
      diffs.push(`q (${providedRaw.q} -> ${derived.q.toFixed(4)})`);
    }
    if (differsNoticeably(providedRaw.ad, derived.ad, 0.005, 0.005)) {
      diffs.push(`ad (${providedRaw.ad} -> ${derived.ad.toFixed(4)})`);
    }
    if (differsNoticeably(providedRaw.per, derived.per, 1.0, 0.005)) {
      diffs.push(`per (${providedRaw.per} -> ${derived.per.toFixed(2)})`);
    }
    if (differsNoticeably(providedRaw.n, derived.n, 0.002, 0.005)) {
      diffs.push(`n (${providedRaw.n} -> ${derived.n.toFixed(4)})`);
    }
    if (
      providedRaw.neo !== null &&
      providedRaw.neo !== undefined &&
      Number(providedRaw.neo) !== derived.neo
    ) {
      diffs.push(`neo (${providedRaw.neo} -> ${derived.neo})`);
    }
    if (providedRaw.class && String(providedRaw.class).trim() !== "" && String(providedRaw.class).trim().toUpperCase() !== "UNK") {
      const pCls = String(providedRaw.class).trim().toUpperCase();
      if (pCls !== derived.class) {
        diffs.push(`class (${pCls} -> ${derived.class})`);
      }
    }
  }

  return {
    row: {
      ...row,
      ...derived,
    },
    diffs,
  };
}
