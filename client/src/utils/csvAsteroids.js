import { computeDerivedOrbitalFields } from "./orbital.js";

export const FEATURE_META = [
  { key: "H", label: "Abs. Mag (H)", unit: "mag", step: "0.01", desc: "Lower H means larger/brighter asteroid" },
  { key: "a", label: "Semi-Major (a)", unit: "AU", step: "0.0001", desc: "Mean distance from the Sun" },
  { key: "e", label: "Eccentricity (e)", unit: "0–1", step: "0.0001", desc: "0 = circle, closer to 1 = elongated" },
  { key: "i", label: "Inclination (i)", unit: "deg", step: "0.001", desc: "Tilt relative to ecliptic plane" },
  { key: "om", label: "Asc. Node (om)", unit: "deg", step: "0.001", desc: "Longitude of ascending node" },
  { key: "w", label: "Arg. Peri (w)", unit: "deg", step: "0.001", desc: "Orientation of ellipse in orbital plane" },
  { key: "ma", label: "Mean Anom (ma)", unit: "deg", step: "0.001", desc: "Position along orbit at epoch" },
  { key: "neo", label: "NEO Flag", unit: "q < 1.3", step: "1", desc: "Near-Earth Object (1 if q < 1.3 AU, else 0)" },
  { key: "q", label: "Perihelion (q)", unit: "AU", step: "0.0001", desc: "Closest approach to the Sun: a*(1-e)" },
  { key: "ad", label: "Aphelion (ad)", unit: "AU", step: "0.0001", desc: "Farthest distance from the Sun: a*(1+e)" },
  { key: "n", label: "Mean Motion (n)", unit: "deg/d", step: "0.0001", desc: "Angular speed around the Sun: 360/per" },
  { key: "per", label: "Period (per)", unit: "days", step: "0.1", desc: "Time for one full solar orbit: 365.25636*a^1.5" },
];

export const SAMPLE_CSV_TEXT = `name,neo,pha,H,e,a,q,i,om,w,ma,ad,n,per,class
1 Ceres,0,0,3.40,0.076009,2.769165,2.558684,10.594067,80.305531,73.597695,77.372098,2.979647,0.213885,1683.145703,MBA
2 Pallas,0,0,4.20,0.229972,2.773841,2.135935,34.832932,173.024741,310.202392,144.975675,3.411748,0.213345,1687.410992,MBA
3 Juno,0,0,5.33,0.256936,2.668285,1.982706,12.991043,169.851482,248.066193,125.435355,3.353865,0.226129,1592.013769,MBA
4 Vesta,0,0,3.00,0.088721,2.361418,2.151909,7.141771,103.810804,150.728541,95.861938,2.570926,0.271609,1325.432763,MBA
5 Astraea,0,0,6.90,0.190913,2.574037,2.082619,5.367427,141.571026,358.648418,17.846343,3.065455,0.238661,1508.414421,MBA
99942 Apophis,1,1,19.70,0.191195,0.922438,0.746072,3.331369,204.446028,126.401879,215.541928,1.098804,1.112672,323.545312,ATE
101955 Bennu,1,1,20.19,0.203745,1.126391,0.896894,6.034939,2.060867,66.223068,101.703948,1.355888,0.824419,436.648728,APO
1862 Apollo,1,1,16.25,0.559862,1.470694,0.647309,6.352995,35.736655,285.852564,142.391042,2.294079,0.552509,651.572984,APO
4179 Toutatis,1,1,15.30,0.629032,2.536418,0.940928,0.446583,124.289652,278.798531,264.112349,4.131908,0.244006,1475.371248,APO
433 Eros,1,0,10.31,0.222728,1.458273,1.133475,10.827591,304.322163,178.816591,246.904129,1.783071,0.559577,643.342817,AMO
1036 Ganymed,1,0,9.45,0.533772,2.664969,1.242483,26.680736,215.517512,132.428114,19.124653,4.087455,0.226551,1589.042811,AMO
25143 Itokawa,1,1,19.20,0.280117,1.324118,0.953210,1.621401,69.080390,162.814769,329.874210,1.695026,0.646812,556.575432,APO`;

export function withDerivedFields(row) {
  return {
    ...row,
    ...computeDerivedOrbitalFields(row.a, row.e),
  };
}

export function formatDerivedDisplay(key, val) {
  if (val === null || val === undefined || val === "") return "";
  const num = Number(val);
  if (!Number.isFinite(num)) return "";
  if (key === "neo") return num === 1 ? "1 — Yes (NEO)" : "0 — No";
  if (key === "per") return num.toFixed(2);
  return num.toFixed(6);
}

export function createCustomAsteroid() {
  return withDerivedFields({
    _rowIdx: null,
    _isCustom: true,
    name: "Custom Asteroid",
    pha: null,
    H: null,
    e: null,
    a: null,
    i: null,
    om: null,
    w: null,
    ma: null,
  });
}
