import {
  EDITABLE_ORBITAL_KEYS,
  computeDerivedOrbitalFields,
  applyDerivedFieldsAndDetectDiffs,
} from "./orbital";

export const MAX_BROWSER_ROWS = 25000;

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

function splitCSVLine(line) {
  if (!line.includes('"')) {
    return line.split(",").map((s) => s.trim());
  }
  const cells = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(field.trim());
      field = "";
    } else {
      field += ch;
    }
  }
  cells.push(field.trim());
  return cells;
}

function parseBin(val) {
  if (val === undefined || val === null || val === "") return null;
  const s = String(val).trim().toLowerCase();
  if (["1", "1.0", "y", "yes", "true"].includes(s)) return 1;
  if (["0", "0.0", "n", "no", "false"].includes(s)) return 0;
  const num = Number(s);
  return num === 0 || num === 1 ? num : null;
}

function parseNullableFloat(val) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s || ["nan", "null", "none", "na"].includes(s.toLowerCase())) return null;
  const num = Number(s);
  return Number.isFinite(num) ? num : null;
}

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

// Fast RFC-4180 CSV parser aligned 1:1 with pandas dropna(how="all")
export function parseCSV(text, maxRows = MAX_BROWSER_ROWS) {
  const cleanText = text.replace(/^\uFEFF/, "");
  const lines = cleanText.split(/\r?\n/);
  if (lines.length < 2) {
    return { rows: [], totalRows: 0, truncated: false, warning: "", missingColumns: [] };
  }

  let headerIdx = -1;
  let headers = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cells = splitCSVLine(lines[i]);
    if (cells.some((c) => c !== "")) {
      headers = cells;
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1 || headers.length === 0) {
    return { rows: [], totalRows: 0, truncated: false, warning: "", missingColumns: [] };
  }

  const exactIndex = new Map();
  const lowerIndex = new Map();
  headers.forEach((h, i) => {
    const clean = h.trim();
    if (!exactIndex.has(clean)) exactIndex.set(clean, i);
    const low = clean.toLowerCase();
    if (!lowerIndex.has(low)) lowerIndex.set(low, i);
  });

  const colIdx = (name) => {
    if (exactIndex.has(name)) return exactIndex.get(name);
    return lowerIndex.get(name.toLowerCase()) ?? -1;
  };

  const missingColumns = EDITABLE_ORBITAL_KEYS.filter((k) => colIdx(k) < 0);
  if (missingColumns.length > 0) {
    return { rows: [], totalRows: 0, truncated: false, warning: "", missingColumns };
  }

  const idxName = colIdx("name");
  const idxFullName = colIdx("full_name");
  const idxPdes = colIdx("pdes");
  const idxSpkid = colIdx("spkid");
  const idxId = colIdx("id");
  const idxClass = colIdx("class");
  const idxPha = colIdx("pha");
  const idxNeo = colIdx("neo");
  const idxQ = colIdx("q");
  const idxAd = colIdx("ad");
  const idxN = colIdx("n");
  const idxPer = colIdx("per");
  const editableCols = EDITABLE_ORBITAL_KEYS.map((key) => [key, colIdx(key)]);

  const parsedRows = [];
  const diffNotices = [];
  let totalRows = 0;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    if (parsedRows.length >= maxRows) {
      if (line.replace(/,/g, "").trim() !== "") totalRows++;
      continue;
    }

    const cells = splitCSVLine(line);
    if (!cells.some((c) => c !== "")) continue;

    const rowIdx = totalRows;
    totalRows++;

    const getCell = (idx) => (idx >= 0 ? cells[idx] ?? "" : "");
    const displayName =
      getCell(idxName) ||
      getCell(idxFullName) ||
      getCell(idxPdes) ||
      getCell(idxSpkid) ||
      getCell(idxId) ||
      `Asteroid #${rowIdx + 1}`;

    const baseObj = {
      _rowIdx: rowIdx,
      name: displayName,
      pha: parseBin(getCell(idxPha)),
    };

    for (const [key, cIdx] of editableCols) {
      baseObj[key] = parseNullableFloat(getCell(cIdx));
    }

    const providedRaw = {
      neo: idxNeo >= 0 ? parseBin(getCell(idxNeo)) : null,
      q: idxQ >= 0 ? parseNullableFloat(getCell(idxQ)) : null,
      ad: idxAd >= 0 ? parseNullableFloat(getCell(idxAd)) : null,
      n: idxN >= 0 ? parseNullableFloat(getCell(idxN)) : null,
      per: idxPer >= 0 ? parseNullableFloat(getCell(idxPer)) : null,
      class: idxClass >= 0 ? getCell(idxClass) || null : null,
    };

    const { row: normalizedRow, diffs } = applyDerivedFieldsAndDetectDiffs(baseObj, providedRaw);
    if (diffs.length > 0) {
      diffNotices.push(`Row ${rowIdx + 1} (${displayName}): ${diffs.join(", ")}`);
    }
    parsedRows.push(normalizedRow);
  }

  let warning = "";
  if (diffNotices.length > 0) {
    const preview = diffNotices.slice(0, 3).join("; ");
    const extra = diffNotices.length > 3 ? ` (+${diffNotices.length - 3} more)` : "";
    warning = `Recomputed derived fields from (a, e) on ${diffNotices.length} row(s) whose CSV values differed noticeably: ${preview}${extra}`;
  }

  return {
    rows: parsedRows,
    totalRows,
    truncated: totalRows > parsedRows.length,
    warning,
    missingColumns: [],
  };
}

export function buildCsvFromDataset(rows) {
  const cols = ["name", "neo", "pha", ...FEATURE_META.filter((f) => f.key !== "neo").map((f) => f.key), "class"];
  const escapeCell = (val) => {
    if (val === null || val === undefined) return "";
    const s = String(val);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(",")];
  for (const r of rows) {
    lines.push(cols.map((c) => escapeCell(r[c])).join(","));
  }
  return lines.join("\n");
}
