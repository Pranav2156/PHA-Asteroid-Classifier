import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Upload,
  Download,
  ChevronLeft,
  ChevronRight,
  Search,
  RefreshCw,
  Trash2,
  ZoomIn,
  ZoomOut,
  Plus,
} from "lucide-react";
import {
  EDITABLE_ORBITAL_KEYS,
  DERIVED_ORBITAL_KEYS,
  computeDerivedOrbitalFields,
  applyDerivedFieldsAndDetectDiffs,
} from "../utils/orbital";

const MAX_BROWSER_ROWS = 25000;
const ENV_API_URL = (import.meta.env.VITE_API_URL || "").trim();
const API_STORAGE_KEY = "pha_api_base";

function normalizeApiUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "http://localhost:5000";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return /^(127\.0\.0\.1|localhost)(:|\/|$)/i.test(trimmed)
    ? `http://${trimmed}`
    : `https://${trimmed}`;
}

function getInitialApiBase() {
  if (ENV_API_URL && !ENV_API_URL.includes("enter-your-server-url")) {
    return normalizeApiUrl(ENV_API_URL);
  }
  try {
    const saved = window.localStorage.getItem(API_STORAGE_KEY);
    if (saved) return saved;
  } catch {
    // ignore storage access issues
  }
  return "http://localhost:5000";
}

const EDITABLE_SET = new Set(EDITABLE_ORBITAL_KEYS);
const DERIVED_SET = new Set(DERIVED_ORBITAL_KEYS);

const FEATURE_META = [
  { key: "H", label: "Absolute Mag (H)", unit: "mag", step: "0.01", desc: "Lower H means larger/brighter asteroid" },
  { key: "a", label: "Semi-Major Axis (a)", unit: "AU", step: "0.0001", desc: "Mean distance from the Sun" },
  { key: "e", label: "Eccentricity (e)", unit: "0–1", step: "0.0001", desc: "0 = circle, closer to 1 = elongated" },
  { key: "i", label: "Inclination (i)", unit: "deg", step: "0.001", desc: "Tilt relative to ecliptic plane" },
  { key: "om", label: "Asc. Node (om)", unit: "deg", step: "0.001", desc: "Longitude of ascending node" },
  { key: "w", label: "Arg. Perihelion (w)", unit: "deg", step: "0.001", desc: "Orientation of ellipse in orbital plane" },
  { key: "ma", label: "Mean Anomaly (ma)", unit: "deg", step: "0.001", desc: "Position along orbit at epoch" },
  { key: "neo", label: "NEO Flag", unit: "q < 1.3", step: "1", desc: "Near-Earth Object (1 if q < 1.3 AU, else 0)" },
  { key: "q", label: "Perihelion (q)", unit: "AU", step: "0.0001", desc: "Closest approach to the Sun: a*(1-e)" },
  { key: "ad", label: "Aphelion (ad)", unit: "AU", step: "0.0001", desc: "Farthest distance from the Sun: a*(1+e)" },
  { key: "n", label: "Mean Motion (n)", unit: "deg/d", step: "0.0001", desc: "Angular speed around the Sun: 360/per" },
  { key: "per", label: "Orbital Period (per)", unit: "days", step: "0.1", desc: "Time for one full solar orbit: 365.25636*a^1.5" },
];

const PANEL_CLS =
  "rounded border border-[#2d2d2d] bg-[#0b0b0b] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]";
const INPUT_CLS =
  "w-full rounded-[3px] border border-[#3a3a3a] bg-[#141414] px-2.5 py-1.5 font-mono tabular-nums text-sm text-neutral-100 transition hover:border-[#555555] focus:border-white focus:bg-[#191919] focus:outline-none";
const READONLY_INPUT_CLS =
  "w-full cursor-not-allowed rounded-[3px] border border-[#262626] bg-[#0e0e0e] px-2.5 py-1.5 font-mono tabular-nums text-sm text-neutral-400 focus:outline-none";
const BTN_SECONDARY_CLS =
  "rounded-[3px] border border-[#363636] bg-[#141414] text-neutral-200 transition hover:border-[#5c5c5c] hover:bg-[#202020] hover:text-white disabled:opacity-35";
const BTN_ACTION_CLS =
  "rounded-[3px] border border-[#4a4a4a] bg-[#1c1c1c] text-white shadow-sm transition hover:border-neutral-300 hover:bg-[#262626] disabled:opacity-40";

const SAMPLE_CSV_TEXT = `name,neo,pha,H,e,a,q,i,om,w,ma,ad,n,per,class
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

// Fast RFC-4180 CSV parser aligned 1:1 with pandas dropna(how="all")
function parseCSV(text, maxRows = MAX_BROWSER_ROWS) {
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

  // Map exact column names + lowercase fallback for NASA/custom headers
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
      // Count remaining non-empty lines without allocating objects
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

function withDerivedFields(row) {
  return {
    ...row,
    ...computeDerivedOrbitalFields(row.a, row.e),
  };
}

function formatDerivedDisplay(key, val) {
  if (val === null || val === undefined || val === "") return "";
  const num = Number(val);
  if (!Number.isFinite(num)) return "";
  if (key === "neo") return num === 1 ? "1 — Yes (NEO)" : "0 — No";
  if (key === "per") return num.toFixed(2);
  return num.toFixed(6);
}

function createCustomAsteroid() {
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

function buildCsvFromDataset(rows) {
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

function PhaBadge({ prediction }) {
  const isPha = prediction === 1;
  return (
    <span
      className={`shrink-0 rounded-[2px] border px-1.5 py-0.5 font-mono text-[11px] font-medium ${
        isPha
          ? "border-red-800/80 bg-red-950/40 text-red-400"
          : "border-emerald-800/80 bg-emerald-950/40 text-emerald-400"
      }`}
    >
      {isPha ? "PHA" : "Safe"}
    </span>
  );
}

function OrbitVisualizer({ asteroid }) {
  const [zoom, setZoom] = useState(1.0);
  const rawA = Number(asteroid.a);
  const rawE = Number(asteroid.e);
  const rawQ = Number(asteroid.q);
  const rawAd = Number(asteroid.ad);
  const rawI = Number(asteroid.i);

  const a = Math.max(0.2, Number.isFinite(rawA) && asteroid.a !== null ? rawA : 1.5);
  const e = Math.min(0.95, Math.max(0, Number.isFinite(rawE) && asteroid.e !== null ? rawE : 0.1));
  const b = a * Math.sqrt(1 - e * e);
  const c = a * e;
  const rotDeg = ((Number(asteroid.om) || 0) + (Number(asteroid.w) || 0)) % 360;

  const maxRadius = Math.max(3.4, a * (1 + e) * 1.15);
  const scale = (135 / maxRadius) * zoom;
  const cx = 180;
  const cy = 155;

  const qVal = asteroid.q !== null && Number.isFinite(rawQ) ? rawQ : a * (1 - e);
  const adVal = asteroid.ad !== null && Number.isFinite(rawAd) ? rawAd : a * (1 + e);
  const crossesEarth = qVal <= 1.05 && adVal >= 0.95;

  return (
    <div className={`${PANEL_CLS} p-4`}>
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-300">
            2D Ecliptic Orbit Projection
          </h3>
          <p className="mt-0.5 font-mono tabular-nums text-[11px] text-neutral-400">
            q {asteroid.q !== null && Number.isFinite(rawQ) ? rawQ.toFixed(3) : "—"} AU · ad{" "}
            {asteroid.ad !== null && Number.isFinite(rawAd) ? rawAd.toFixed(3) : "—"} AU · i{" "}
            {asteroid.i !== null && Number.isFinite(rawI) ? rawI.toFixed(1) : "—"}°
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className={`${BTN_SECONDARY_CLS} p-1.5`}
            title="Zoom Out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono tabular-nums text-xs text-neutral-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.25).toFixed(2))))}
            className={`${BTN_SECONDARY_CLS} p-1.5`}
            title="Zoom In"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <svg viewBox="0 0 360 310" className="h-64 w-full rounded-[3px] border border-[#2a2a2a] bg-black">
        <line x1="0" y1={cy} x2="360" y2={cy} stroke="#161616" strokeWidth="1" />
        <line x1={cx} y1="0" x2={cx} y2="310" stroke="#161616" strokeWidth="1" />

        {/* Main Asteroid Belt (2.2 - 3.2 AU) */}
        <circle
          cx={cx}
          cy={cy}
          r={2.7 * scale}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth={Math.max(2, 1.0 * scale)}
        />

        {/* Mars Orbit (1.52 AU) */}
        <circle
          cx={cx}
          cy={cy}
          r={1.52 * scale}
          fill="none"
          stroke="rgba(248,113,113,0.35)"
          strokeDasharray="3 3"
          strokeWidth="1"
        />

        {/* Earth Orbit (1.0 AU) */}
        <circle
          cx={cx}
          cy={cy}
          r={1.0 * scale}
          fill="none"
          stroke="rgba(56,189,248,0.75)"
          strokeWidth="1.25"
        />

        {/* Asteroid Orbit */}
        <g transform={`rotate(${rotDeg} ${cx} ${cy})`}>
          <ellipse
            cx={cx - c * scale}
            cy={cy}
            rx={a * scale}
            ry={b * scale}
            fill="none"
            stroke={crossesEarth ? "#ef4444" : "#22c55e"}
            strokeWidth="1.75"
          />
          <circle cx={cx + (a - c) * scale} cy={cy} r="3.5" fill={crossesEarth ? "#ef4444" : "#22c55e"} />
        </g>

        {/* Sun */}
        <circle cx={cx} cy={cy} r="7.5" fill="none" stroke="rgba(250,204,21,0.35)" strokeWidth="1" />
        <circle cx={cx} cy={cy} r="3.5" fill="#facc15" />

        {/* Legend */}
        <g
          transform="translate(10, 15)"
          fontSize="9"
          fill="#888888"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          <circle cx="4" cy="-3" r="2.5" fill="#38bdf8" />
          <text x="11" y="0">Earth 1.0 AU</text>
          <circle cx="96" cy="-3" r="2.5" fill="#f87171" />
          <text x="103" y="0">Mars 1.52 AU</text>
          <circle cx="192" cy="-3" r="2.5" fill={crossesEarth ? "#ef4444" : "#22c55e"} />
          <text x="199" y="0">Target</text>
        </g>
      </svg>

      <div className="mt-2.5 flex items-center justify-between text-xs">
        <span className="text-neutral-400">
          Class <span className="font-mono text-neutral-100">{asteroid.class || "UNK"}</span>
        </span>
        <span className="flex items-center gap-1.5 font-mono text-[11px]">
          <span className={`h-1.5 w-1.5 rounded-full ${crossesEarth ? "bg-red-500" : "bg-emerald-500"}`} />
          <span className={crossesEarth ? "text-red-400" : "text-neutral-300"}>
            {crossesEarth ? "Crosses Earth Orbit (1 AU)" : "Outside Earth Orbit"}
          </span>
        </span>
      </div>
    </div>
  );
}

export default function PHAAsteroidClassifier() {
  const [apiBase, setApiBase] = useState(getInitialApiBase);
  const resolvedApiBase = useMemo(() => normalizeApiUrl(apiBase), [apiBase]);
  const [health, setHealth] = useState(null);
  const [threshold, setThreshold] = useState(0.5);
  const [autoPredict, setAutoPredict] = useState(false);

  // Dataset & selection
  const initialParsed = useMemo(() => parseCSV(SAMPLE_CSV_TEXT), []);
  const [dataset, setDataset] = useState(() => initialParsed.rows);
  const [totalFileRows, setTotalFileRows] = useState(() => initialParsed.totalRows);
  const [csvFile, setCsvFile] = useState(null);
  const [csvFileName, setCsvFileName] = useState("sample_asteroids.csv (built-in)");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [isCustom, setIsCustom] = useState(false);
  const [formState, setFormState] = useState(() => initialParsed.rows[0]);

  // Predictions map keyed by dataset _rowIdx
  const [predictionsByIdx, setPredictionsByIdx] = useState({});
  const [hasDatasetEdits, setHasDatasetEdits] = useState(false);
  const [activeResult, setActiveResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [csvWarning, setCsvWarning] = useState(() => initialParsed.warning || "");
  const [showJson, setShowJson] = useState(false);

  // Table search, filter & pagination
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("all"); // all | neo | pred_pha
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  const fileInputRef = useRef(null);
  const nextRowIdRef = useRef(initialParsed.rows.length);
  const [startupRetries, setStartupRetries] = useState(0);
  const isCheckingHealthRef = useRef(false);
  const wasExpressOnlineRef = useRef(false);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch(`${resolvedApiBase}/api/predictions`);
      if (res.ok) {
        const docs = await res.json();
        setHistory(docs);
      }
    } catch {
      // ignore when server offline
    }
  }, [resolvedApiBase]);

  const checkHealth = useCallback(
    async ({ silent = false } = {}) => {
      if (isCheckingHealthRef.current) return;
      isCheckingHealthRef.current = true;
      if (!silent) {
        setHealth(null);
        setStartupRetries(0);
      }
      try {
        const res = await fetch(`${resolvedApiBase}/api/health`);
        const data = await res.json();
        setHealth(data);
        if (data?.express === "ok" && !wasExpressOnlineRef.current) {
          wasExpressOnlineRef.current = true;
          fetchHistory();
        } else if (data?.express !== "ok") {
          wasExpressOnlineRef.current = false;
        }
      } catch {
        wasExpressOnlineRef.current = false;
        setHealth({ express: "unreachable", ml: { reachable: false, model_loaded: false } });
      } finally {
        isCheckingHealthRef.current = false;
      }
    },
    [resolvedApiBase, fetchHistory]
  );

  useEffect(() => {
    wasExpressOnlineRef.current = false;
    checkHealth();
    fetchHistory();
  }, [checkHealth, fetchHistory]);

  const isStackReady = Boolean(health?.express === "ok" && health?.ml?.model_loaded);
  const isWaitingForStartup = health !== null && !isStackReady && startupRetries < 20;

  // Auto-poll health if Express starts before ml_service (or while Render services wake up)
  useEffect(() => {
    if (health === null || isStackReady) return;
    let cancelled = false;
    const delayMs = startupRetries < 20 ? 3000 : 10000;
    const timer = window.setTimeout(() => {
      if (cancelled || document.hidden) return;
      setStartupRetries((n) => n + 1);
      checkHealth({ silent: true });
    }, delayMs);

    const onWakeFocus = () => {
      if (!cancelled && !document.hidden) {
        checkHealth({ silent: true });
      }
    };
    window.addEventListener("focus", onWakeFocus);
    document.addEventListener("visibilitychange", onWakeFocus);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", onWakeFocus);
      document.removeEventListener("visibilitychange", onWakeFocus);
    };
  }, [health, isStackReady, startupRetries, checkHealth]);

  const runSinglePredict = useCallback(
    async (asteroidObj, rowIdx = null) => {
      setLoading(true);
      setErrorMsg("");
      try {
        const payload = {
          name: asteroidObj.name,
          class_code: asteroidObj.class,
          pha: asteroidObj.pha,
          threshold,
        };
        for (const f of FEATURE_META) {
          const v = asteroidObj[f.key];
          payload[f.key] = v === "" || v === null || v === undefined ? null : Number(v);
        }

        const res = await fetch(`${resolvedApiBase}/api/predict`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Prediction request failed");
        }
        setActiveResult(data);
        if (rowIdx !== null) {
          setPredictionsByIdx((prev) => ({ ...prev, [rowIdx]: data }));
        }
        fetchHistory();
      } catch (err) {
        setErrorMsg(
          err.message === "Failed to fetch"
            ? `Cannot reach backend at ${resolvedApiBase} (Render free services may take ~30s to wake up).`
            : err.message
        );
      } finally {
        setLoading(false);
      }
    },
    [resolvedApiBase, threshold, fetchHistory]
  );

  // Switch to a blank custom asteroid draft
  const startNewAsteroid = useCallback(() => {
    setIsCustom(true);
    setFormState(createCustomAsteroid());
    setActiveResult(null);
    setErrorMsg("");
  }, []);

  // Append custom asteroid to the in-memory loaded dataset (never touches source CSV file)
  const commitCustomToDataset = useCallback(
    (draftObj) => {
      const newId = nextRowIdRef.current++;
      const newRow = withDerivedFields({
        ...draftObj,
        _rowIdx: newId,
        _isCustom: true,
        pha: null,
        name: String(draftObj.name || "").trim() || `Custom Asteroid #${newId + 1}`,
      });
      const nextLen = dataset.length + 1;
      setDataset((prev) => [...prev, newRow]);
      setTotalFileRows((prev) => prev + 1);
      setHasDatasetEdits(true);
      setIsCustom(false);
      setSelectedIdx(nextLen - 1);
      setFormState({ ...newRow });
      if (filterType === "all" && !search.trim()) {
        setPage(Math.max(1, Math.ceil(nextLen / PAGE_SIZE)));
      }
      return newRow;
    },
    [dataset.length, filterType, search]
  );

  // Update orbital field: edits custom rows in-place, or detaches original CSV rows into a custom draft
  const updateFeatureField = useCallback(
    (key, value) => {
      if (!EDITABLE_SET.has(key)) return;

      if (isCustom) {
        setFormState((prev) => withDerivedFields({ ...prev, [key]: value }));
        return;
      }

      if (formState._isCustom && formState._rowIdx !== null) {
        const targetId = formState._rowIdx;
        const nextRow = withDerivedFields({ ...formState, [key]: value });
        setFormState(nextRow);
        setDataset((prev) => prev.map((r) => (r._rowIdx === targetId ? nextRow : r)));
        setPredictionsByIdx((prev) => {
          if (!prev[targetId]) return prev;
          const copy = { ...prev };
          delete copy[targetId];
          return copy;
        });
        setActiveResult(null);
        setHasDatasetEdits(true);
        return;
      }

      // Detach original CSV row into a new custom asteroid draft so original CSV data stays intact
      setIsCustom(true);
      setActiveResult(null);
      setFormState((prev) =>
        withDerivedFields({
          ...prev,
          _rowIdx: null,
          _isCustom: true,
          pha: null,
          name: "Custom Asteroid",
          [key]: value,
        })
      );
    },
    [isCustom, formState]
  );

  const updateCustomName = useCallback(
    (newName) => {
      setFormState((prev) => ({ ...prev, name: newName }));
      if (!isCustom && formState._isCustom && formState._rowIdx !== null) {
        const targetId = formState._rowIdx;
        setDataset((prev) => prev.map((r) => (r._rowIdx === targetId ? { ...r, name: newName } : r)));
        setHasDatasetEdits(true);
      }
    },
    [isCustom, formState._isCustom, formState._rowIdx]
  );

  // Select asteroid from dataset by array index
  const selectAsteroid = useCallback(
    (idx) => {
      if (idx < 0 || idx >= dataset.length) return;
      const item = dataset[idx];
      setIsCustom(false);
      setSelectedIdx(idx);
      setFormState({ ...item });
      const cached = predictionsByIdx[item._rowIdx];
      if (cached) {
        const pred = cached.probability >= threshold ? 1 : 0;
        setActiveResult({
          ...cached,
          prediction: pred,
          label: pred === 1 ? "PHA (Potentially Hazardous)" : "Non-PHA (Safe)",
          threshold,
        });
      } else if (autoPredict) {
        runSinglePredict(item, item._rowIdx);
      } else {
        setActiveResult(null);
      }
    },
    [dataset, predictionsByIdx, threshold, autoPredict, runSinglePredict]
  );

  const selectAsteroidById = useCallback(
    (rowId) => {
      const idx = dataset.findIndex((r) => r._rowIdx === rowId);
      if (idx !== -1) selectAsteroid(idx);
    },
    [dataset, selectAsteroid]
  );

  // Delete an asteroid from in-memory loaded dataset (does not modify original CSV)
  const deleteAsteroid = useCallback(
    (rowId, e) => {
      if (e) e.stopPropagation();
      const delIdx = dataset.findIndex((r) => r._rowIdx === rowId);
      if (delIdx === -1) return;

      const nextDataset = dataset.filter((r) => r._rowIdx !== rowId);
      const nextPreds = { ...predictionsByIdx };
      delete nextPreds[rowId];

      setDataset(nextDataset);
      setPredictionsByIdx(nextPreds);
      setTotalFileRows((prev) => Math.max(0, prev - 1));
      setHasDatasetEdits(true);

      if (nextDataset.length === 0) {
        setSelectedIdx(0);
        setIsCustom(true);
        setFormState(createCustomAsteroid());
        setActiveResult(null);
        setPage(1);
        return;
      }

      if (!isCustom) {
        if (delIdx === selectedIdx) {
          const nextIdx = Math.min(delIdx, nextDataset.length - 1);
          const nextItem = nextDataset[nextIdx];
          setSelectedIdx(nextIdx);
          setFormState({ ...nextItem });
          const cached = nextPreds[nextItem._rowIdx];
          if (cached) {
            const pred = cached.probability >= threshold ? 1 : 0;
            setActiveResult({
              ...cached,
              prediction: pred,
              label: pred === 1 ? "PHA (Potentially Hazardous)" : "Non-PHA (Safe)",
              threshold,
            });
          } else {
            setActiveResult(null);
          }
        } else if (delIdx < selectedIdx) {
          setSelectedIdx((prev) => Math.max(0, prev - 1));
        }
      }
    },
    [dataset, predictionsByIdx, isCustom, selectedIdx, threshold]
  );

  const handlePredictCurrent = useCallback(() => {
    if (isCustom) {
      const addedRow = commitCustomToDataset(formState);
      runSinglePredict(addedRow, addedRow._rowIdx);
      return;
    }
    runSinglePredict(formState, formState._rowIdx ?? null);
  }, [isCustom, formState, commitCustomToDataset, runSinglePredict]);

  // Autofill form, orbit, and verdict when clicking a Recent Prediction card
  const selectHistoryItem = useCallback(
    (item) => {
      if (!item?.features) return;
      const feats = item.features;
      const baseRestored = {
        name: item.name || "Custom Asteroid",
        pha: item.actualPha ?? null,
      };
      for (const f of EDITABLE_ORBITAL_KEYS) {
        const v = feats[f];
        baseRestored[f] = v === undefined || v === null || v === "" ? null : Number(v);
      }
      const restored = withDerivedFields(baseRestored);

      const pred = item.probability >= threshold ? 1 : 0;
      const resultObj = {
        probability: item.probability,
        prediction: pred,
        label: pred === 1 ? "PHA (Potentially Hazardous)" : "Non-PHA (Safe)",
        threshold,
      };

      const matchIdx = dataset.findIndex((row) => {
        if (row.name !== restored.name) return false;
        return FEATURE_META.every((f) => {
          const a = row[f.key];
          const b = restored[f.key];
          if (a === null || a === undefined || b === null || b === undefined) {
            return (a ?? null) === (b ?? null);
          }
          return Math.abs(Number(a) - Number(b)) < 1e-6;
        });
      });

      setErrorMsg("");
      if (matchIdx !== -1) {
        const matched = dataset[matchIdx];
        setIsCustom(false);
        setSelectedIdx(matchIdx);
        setFormState({ ...matched });
        setPredictionsByIdx((prev) => ({
          ...prev,
          [matched._rowIdx]: prev[matched._rowIdx] || resultObj,
        }));
        setActiveResult(resultObj);
        if (filterType === "all" && !search.trim()) {
          setPage(Math.floor(matchIdx / PAGE_SIZE) + 1);
        }
      } else {
        setIsCustom(true);
        setFormState({ ...restored, _rowIdx: null, _isCustom: true });
        setActiveResult(resultObj);
      }

      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [dataset, threshold, filterType, search]
  );

  // Left/Right arrow keyboard shortcuts to switch asteroids
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowRight") {
        selectAsteroid(isCustom ? selectedIdx : Math.min(dataset.length - 1, selectedIdx + 1));
      } else if (e.key === "ArrowLeft") {
        selectAsteroid(isCustom ? selectedIdx : Math.max(0, selectedIdx - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dataset.length, selectedIdx, isCustom, selectAsteroid]);

  // Handle CSV upload (supports large NASA datasets without blocking UI)
  const handleFileUpload = async (file) => {
    if (!file) return;
    setCsvFile(file);
    setCsvFileName(file.name);
    setErrorMsg("");
    setCsvWarning("");

    try {
      let text;
      let isByteSlice = false;
      if (file.size > 15 * 1024 * 1024) {
        isByteSlice = true;
        const sliceText = await file.slice(0, 12 * 1024 * 1024).text();
        const lastNewline = sliceText.lastIndexOf("\n");
        text = lastNewline > 0 ? sliceText.slice(0, lastNewline) : sliceText;
      } else {
        text = await file.text();
      }

      const parsed = parseCSV(text, MAX_BROWSER_ROWS);
      if (parsed.missingColumns?.length > 0) {
        setErrorMsg(
          `Uploaded CSV is missing required column(s): ${parsed.missingColumns.join(", ")}. Required: ${EDITABLE_ORBITAL_KEYS.join(", ")}.`
        );
        return;
      }
      if (!parsed.rows.length) {
        setErrorMsg("Could not find valid rows in the uploaded CSV.");
        return;
      }

      nextRowIdRef.current = parsed.rows.length;
      setDataset(parsed.rows);
      setTotalFileRows(isByteSlice ? Math.max(parsed.totalRows, parsed.rows.length) : parsed.totalRows);
      setPredictionsByIdx({});
      setHasDatasetEdits(false);
      setIsCustom(false);
      setSelectedIdx(0);
      setFormState({ ...parsed.rows[0] });
      setActiveResult(null);
      setPage(1);
      setCsvWarning(parsed.warning || "");
    } catch (err) {
      setErrorMsg(`Failed to read CSV file: ${err.message}`);
    }
  };

  // Batch predict all rows (sends CSV to Express -> FastAPI /predict-csv)
  const handleBatchPredict = async () => {
    if (dataset.length === 0) {
      setErrorMsg("No asteroids in the loaded dataset to predict.");
      return;
    }
    setBatchLoading(true);
    setErrorMsg("");
    try {
      const blob = hasDatasetEdits
        ? new Blob([buildCsvFromDataset(dataset)], { type: "text/csv" })
        : csvFile || new Blob([SAMPLE_CSV_TEXT], { type: "text/csv" });
      const formData = new FormData();
      formData.append("file", blob, csvFile ? csvFile.name : "sample_asteroids.csv");
      formData.append("threshold", String(threshold));
      formData.append("max_results", String(MAX_BROWSER_ROWS));

      const res = await fetch(`${resolvedApiBase}/api/predict-csv`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Batch CSV prediction failed");
      }

      const nextMap = {};
      (data.results || []).forEach((r) => {
        const targetRow = dataset[r.index];
        if (!targetRow) return;
        nextMap[targetRow._rowIdx] = {
          probability: r.probability,
          prediction: r.prediction,
          label: r.prediction === 1 ? "PHA (Potentially Hazardous)" : "Non-PHA (Safe)",
          threshold: data.threshold,
        };
      });
      setPredictionsByIdx(nextMap);
      if (typeof data.count === "number") {
        setTotalFileRows(data.count);
      }
      if (Array.isArray(data.warnings) && data.warnings.length > 0) {
        setCsvWarning(data.warnings.join(" "));
      }
      const cur = nextMap[dataset[selectedIdx]?._rowIdx];
      if (!isCustom && cur) setActiveResult(cur);
    } catch (err) {
      setErrorMsg(
        err.message === "Failed to fetch"
          ? `Cannot reach backend at ${resolvedApiBase} (Render free services may take ~30s to wake up).`
          : err.message
      );
    } finally {
      setBatchLoading(false);
    }
  };

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_CSV_TEXT], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sample_asteroids.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearHistory = async () => {
    try {
      await fetch(`${resolvedApiBase}/api/predictions`, { method: "DELETE" });
    } catch {
      // ignore
    }
    setHistory([]);
  };

  const handleReloadModel = async () => {
    setErrorMsg("");
    try {
      const res = await fetch(`${resolvedApiBase}/api/reload-model`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not reload model");
      await checkHealth();
    } catch (err) {
      setErrorMsg(
        err.message === "Failed to fetch"
          ? `Cannot reach backend at ${resolvedApiBase} (Render free services may take ~30s to wake up).`
          : err.message
      );
    }
  };

  // Filtered table rows
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dataset.filter((row) => {
      if (q && !`${row.name} ${row.class}`.toLowerCase().includes(q)) return false;
      const predObj = predictionsByIdx[row._rowIdx];
      const pred = predObj ? (predObj.probability >= threshold ? 1 : 0) : null;
      if (filterType === "neo") return Number(row.neo) === 1;
      if (filterType === "pred_pha") return pred === 1;
      return true;
    });
  }, [dataset, search, filterType, predictionsByIdx, threshold]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const displayedPred = activeResult
    ? activeResult.probability >= threshold
      ? 1
      : 0
    : null;

  const stackStatuses = [
    {
      label: "Express",
      dot:
        health === null
          ? "bg-neutral-500 animate-pulse"
          : health.express === "ok"
          ? "bg-emerald-500"
          : isWaitingForStartup
          ? "bg-amber-500 animate-pulse"
          : "bg-red-500",
      textClass:
        health === null
          ? "text-neutral-400"
          : health.express === "ok"
          ? "text-neutral-200"
          : isWaitingForStartup
          ? "text-amber-400"
          : "text-red-400",
      value:
        health === null
          ? "Checking..."
          : health.express === "ok"
          ? "Online"
          : isWaitingForStartup
          ? "Waking Express..."
          : "Offline",
    },
    {
      label: "Store",
      dot: health?.express === "ok" ? "bg-emerald-500" : "bg-neutral-600",
      textClass: "text-neutral-200",
      value:
        health === null
          ? "..."
          : health.mongoConnected
          ? "MongoDB"
          : health.express === "ok"
          ? "Local JSON"
          : "Offline",
    },
    {
      label: "Model",
      dot:
        health === null
          ? "bg-neutral-500 animate-pulse"
          : health.ml?.model_loaded
          ? "bg-emerald-500"
          : health.ml?.reachable || isWaitingForStartup
          ? "bg-amber-500 animate-pulse"
          : "bg-red-500",
      textClass:
        health === null
          ? "text-neutral-400"
          : health.ml?.model_loaded
          ? "text-neutral-200"
          : health.ml?.reachable || isWaitingForStartup
          ? "text-amber-400"
          : "text-red-400",
      value:
        health === null
          ? "Checking..."
          : health.ml?.model_loaded
          ? `Loaded (${health.ml.model_type})`
          : health.ml?.reachable
          ? "Waiting for model.pkl"
          : health.express === "ok" && isWaitingForStartup
          ? "Starting ML..."
          : isWaitingForStartup
          ? "Waiting..."
          : "Offline",
    },
  ];

  const isTruncatedView = totalFileRows > dataset.length;

  return (
    <div className="min-h-screen bg-black text-neutral-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#2a2a2a] bg-black/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-white">
              PHA Asteroid Classifier
            </h1>
            <p className="text-xs text-neutral-400">
              Near-Earth orbital hazard classification &amp; ephemeris
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={apiBase}
              onChange={(e) => {
                const val = e.target.value;
                setApiBase(val);
                try {
                  window.localStorage.setItem(API_STORAGE_KEY, val);
                } catch {
                  // ignore
                }
              }}
              className="w-52 rounded-[3px] border border-[#3a3a3a] bg-[#141414] px-2.5 py-1 font-mono text-xs text-neutral-100 transition hover:border-[#555555] focus:border-white focus:outline-none sm:w-64"
              placeholder="https://your-server.onrender.com"
            />
            <button
              onClick={() => {
                checkHealth();
                fetchHistory();
              }}
              className={`${BTN_SECONDARY_CLS} p-1.5`}
              title="Ping Backend"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Stack Status Strip */}
        <div className="border-t border-[#1e1e1e] bg-[#080808]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-5 font-mono">
              {stackStatuses.map((s) => (
                <span key={s.label} className="flex items-center gap-1.5 text-neutral-400">
                  <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
                  {s.label}: <span className={s.textClass}>{s.value}</span>
                </span>
              ))}
            </div>

            <button
              onClick={handleReloadModel}
              className={`${BTN_SECONDARY_CLS} px-2.5 py-0.5 font-mono text-[11px]`}
            >
              Reload model.pkl
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-5">
        {errorMsg && (
          <div className="flex items-start gap-2.5 rounded border border-red-800/80 bg-red-950/35 p-3 text-xs text-red-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <div>
              <p className="font-medium text-red-300">Request Error</p>
              <p className="mt-0.5 font-mono text-red-300/85">{errorMsg}</p>
            </div>
          </div>
        )}

        {csvWarning && (
          <div className="flex items-start justify-between gap-2.5 rounded border border-amber-700/70 bg-amber-950/30 p-3 text-xs text-amber-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <p className="font-medium text-amber-300">Derived Fields Notice (Non-Blocking)</p>
                <p className="mt-0.5 font-mono text-amber-200/85">{csvWarning}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCsvWarning("")}
              className="shrink-0 rounded-[2px] border border-amber-700/60 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 transition hover:border-amber-500 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* CSV Upload & Switcher Bar */}
        <section className={`${PANEL_CLS} px-4 py-3`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium ${BTN_ACTION_CLS}`}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload CSV
              </button>
              <button
                onClick={handleDownloadSample}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium ${BTN_SECONDARY_CLS}`}
              >
                <Download className="h-3.5 w-3.5" />
                Sample CSV
              </button>
              <button
                onClick={handleBatchPredict}
                disabled={batchLoading}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium ${BTN_ACTION_CLS}`}
              >
                {batchLoading
                  ? "Running..."
                  : isTruncatedView && !hasDatasetEdits
                  ? `Predict Full CSV (${totalFileRows.toLocaleString()})`
                  : `Predict Entire CSV (${dataset.length.toLocaleString()})`}
              </button>
              <div className="ml-1 flex items-center gap-1.5 font-mono text-[11px] text-neutral-400">
                <span className="max-w-[200px] truncate text-neutral-200">{csvFileName}</span>
                <span className="text-neutral-500">
                  ({totalFileRows.toLocaleString()} {totalFileRows === 1 ? "row" : "rows"}
                  {isTruncatedView ? `, showing ${dataset.length.toLocaleString()}` : ""})
                </span>
              </div>
            </div>

            {/* Prev / Next Asteroid Switcher + New Custom Asteroid */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={startNewAsteroid}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium ${
                  isCustom
                    ? "rounded-[3px] bg-white text-black shadow-sm"
                    : BTN_ACTION_CLS
                }`}
                title="Enter values for a new custom asteroid"
              >
                <Plus className="h-3.5 w-3.5" />
                New Asteroid
              </button>

              <label className="mx-1 flex cursor-pointer items-center gap-1.5 text-xs text-neutral-300 hover:text-white">
                <input
                  type="checkbox"
                  checked={autoPredict}
                  onChange={(e) => setAutoPredict(e.target.checked)}
                  className="rounded-[2px] border-[#404040] bg-[#141414] accent-white"
                />
                Auto-predict
              </label>

              <button
                onClick={() => selectAsteroid(isCustom ? selectedIdx : selectedIdx - 1)}
                disabled={!isCustom && selectedIdx <= 0}
                className={`${BTN_SECONDARY_CLS} p-1.5`}
                title="Previous Asteroid (Left Arrow)"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[84px] text-center font-mono tabular-nums text-xs text-neutral-200">
                {isCustom ? "Custom" : `${selectedIdx + 1} / ${dataset.length}`}
              </span>
              <button
                onClick={() => selectAsteroid(isCustom ? selectedIdx : selectedIdx + 1)}
                disabled={!isCustom && selectedIdx >= dataset.length - 1}
                className={`${BTN_SECONDARY_CLS} p-1.5`}
                title="Next Asteroid (Right Arrow)"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Feature Inputs */}
          <div className="space-y-4 lg:col-span-7">
            <div className={`${PANEL_CLS} p-5`}>
              <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-[#222222] pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    {isCustom || formState._isCustom ? (
                      <input
                        type="text"
                        value={formState.name}
                        onChange={(e) => updateCustomName(e.target.value)}
                        placeholder="Custom Asteroid Name"
                        className="rounded-[3px] border border-[#3a3a3a] bg-[#141414] px-2.5 py-0.5 text-sm font-semibold text-white focus:border-white focus:outline-none"
                      />
                    ) : (
                      <h2 className="text-base font-semibold tracking-tight text-white">
                        {formState.name || "Selected Asteroid"}
                      </h2>
                    )}
                    <span
                      className="rounded-[2px] border border-[#363636] bg-[#141414] px-1.5 py-0.5 font-mono text-[10px] text-neutral-300"
                      title="JPL SBDB orbit class (automatically computed from a, e, q, ad)"
                    >
                      {formState.class || "UNK"} · auto
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-neutral-400">
                    {isCustom
                      ? "New custom asteroid · click Add to Dataset or Predict PHA Risk to add it to Loaded Asteroids"
                      : formState._isCustom
                      ? "Custom asteroid in loaded dataset · edits update this loaded row only"
                      : "Editing any parameter creates a new Custom Asteroid · use Left / Right keys to step rows"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(isCustom || formState._isCustom) && (
                    <span className="rounded-[3px] border border-[#4a4a4a] bg-[#1c1c1c] px-2 py-0.5 font-mono text-[11px] text-neutral-200">
                      {isCustom ? "New Custom" : "Custom"}
                    </span>
                  )}
                  <button
                    onClick={() => setShowJson((v) => !v)}
                    className={`rounded-[3px] border px-2.5 py-1 font-mono text-[11px] transition ${
                      showJson
                        ? "border-white bg-white font-semibold text-black"
                        : "border-[#363636] bg-[#141414] text-neutral-300 hover:border-[#5c5c5c] hover:text-white"
                    }`}
                  >
                    JSON
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {FEATURE_META.map((f) => {
                  const isDerived = DERIVED_SET.has(f.key);
                  const rawVal = formState[f.key];
                  return (
                    <div key={f.key} className="space-y-1">
                      <label
                        className="flex items-center justify-between text-[11px] font-medium text-neutral-300"
                        title={isDerived ? `${f.desc} (auto-computed from a and e)` : f.desc}
                      >
                        <span className="flex items-center gap-1.5">
                          <span>{f.label}</span>
                          {isDerived && (
                            <span className="rounded-[2px] border border-[#303030] bg-[#161616] px-1 py-px font-mono text-[9px] uppercase tracking-wider text-neutral-400">
                              auto
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-[10px] text-neutral-500">{f.unit}</span>
                      </label>
                      {isDerived ? (
                        <input
                          type="text"
                          readOnly
                          tabIndex={-1}
                          value={formatDerivedDisplay(f.key, rawVal)}
                          placeholder="auto"
                          title="Automatically computed from a and e (read-only)"
                          className={`${READONLY_INPUT_CLS} placeholder:text-neutral-600`}
                        />
                      ) : (
                        <input
                          type="number"
                          step={f.step}
                          value={rawVal ?? ""}
                          placeholder="missing"
                          onChange={(e) =>
                            updateFeatureField(f.key, e.target.value === "" ? null : e.target.value)
                          }
                          className={`${INPUT_CLS} placeholder:text-neutral-600`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {showJson && (
                <pre className="mt-4 max-h-48 overflow-auto rounded-[3px] border border-[#2c2c2c] bg-[#050505] p-3 font-mono text-xs text-neutral-200">
                  {JSON.stringify(
                    {
                      ...Object.fromEntries(
                        FEATURE_META.map((f) => [
                          f.key,
                          formState[f.key] === null || formState[f.key] === ""
                            ? null
                            : Number(formState[f.key]),
                        ])
                      ),
                      threshold,
                    },
                    null,
                    2
                  )}
                </pre>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#222222] pt-4">
                <div className="flex items-center gap-3">
                  <label className="text-xs text-neutral-300">
                    Threshold{" "}
                    <span className="ml-1 font-mono tabular-nums font-semibold text-white">
                      {threshold.toFixed(3)}
                    </span>
                  </label>
                  <input
                    type="range"
                    min="0.01"
                    max="0.999"
                    step="0.001"
                    value={threshold}
                    onChange={(e) => setThreshold(Number(e.target.value))}
                    className="w-36 accent-white"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isCustom && (
                    <button
                      onClick={() => commitCustomToDataset(formState)}
                      className={`px-3.5 py-2 text-xs font-medium ${BTN_ACTION_CLS}`}
                    >
                      Add to Dataset
                    </button>
                  )}
                  <button
                    onClick={handlePredictCurrent}
                    disabled={loading}
                    className="rounded-[3px] bg-white px-4 py-2 text-xs font-semibold text-black shadow-[0_1px_8px_rgba(255,255,255,0.14)] transition hover:bg-neutral-200 disabled:opacity-40"
                  >
                    {loading ? "Running Model..." : isCustom ? "Add & Predict PHA Risk" : "Predict PHA Risk"}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Prediction Result + Orbit Visualizer */}
          <div className="space-y-4 lg:col-span-5">
            {/* Prediction Card */}
            <div className={`${PANEL_CLS} p-5`}>
              <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-300">
                Classification Verdict
              </h3>
              {activeResult ? (
                <div className="mt-3 space-y-3.5">
                  <div
                    className={`rounded-[3px] border border-[#333333] border-l-[3px] bg-[#121212] p-4 ${
                      displayedPred === 1 ? "border-l-red-500" : "border-l-emerald-500"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {displayedPred === 1 ? (
                          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                        )}
                        <span
                          className={`text-sm font-semibold ${
                            displayedPred === 1 ? "text-red-400" : "text-emerald-400"
                          }`}
                        >
                          {displayedPred === 1
                            ? "Potentially Hazardous (PHA)"
                            : "Non-Hazardous (Safe)"}
                        </span>
                      </div>
                    </div>
                    <div className="mt-3 flex items-baseline justify-between">
                      <span className="font-mono tabular-nums text-2xl font-semibold text-white">
                        {(activeResult.probability * 100).toFixed(2)}%
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-neutral-400">
                        Threshold {(threshold * 100).toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  {/* Probability bar */}
                  <div>
                    <div className="relative h-2 w-full overflow-hidden rounded-[2px] bg-[#1d1d1d]">
                      <div
                        className={`h-full transition-all duration-300 ${
                          displayedPred === 1 ? "bg-red-500" : "bg-emerald-500"
                        }`}
                        style={{ width: `${Math.min(100, activeResult.probability * 100)}%` }}
                      />
                      <div
                        className="absolute top-0 h-full w-0.5 bg-white"
                        style={{ left: `${threshold * 100}%` }}
                        title={`Threshold: ${threshold}`}
                      />
                    </div>
                    <div className="mt-1 flex justify-between font-mono text-[10px] text-neutral-500">
                      <span>0%</span>
                      <span>50%</span>
                      <span>100%</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 rounded-[3px] border border-[#2a2a2a] bg-[#121212] p-6 text-center text-xs text-neutral-400">
                  Run <span className="font-medium text-white">Predict PHA Risk</span> or{" "}
                  <span className="font-medium text-white">Predict Entire CSV</span> to score this object.
                </div>
              )}
            </div>

            {/* 2D Orbit Visualizer */}
            <OrbitVisualizer asteroid={formState} />
          </div>
        </div>

        {/* Paginated Asteroid Switcher Table */}
        <section className={PANEL_CLS}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222222] p-4">
            <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-300">
              Loaded Asteroids
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-neutral-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search name or class..."
                  className="rounded-[3px] border border-[#3a3a3a] bg-[#141414] py-1.5 pl-8 pr-3 text-xs text-neutral-100 placeholder:text-neutral-500 transition hover:border-[#555555] focus:border-white focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { id: "all", label: "All" },
                  { id: "neo", label: "NEO Only" },
                  { id: "pred_pha", label: "Predicted PHA" },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setFilterType(tab.id);
                      setPage(1);
                    }}
                    className={`rounded-[3px] px-2.5 py-1.5 text-xs font-medium transition ${
                      filterType === tab.id
                        ? "bg-white text-black shadow-sm"
                        : BTN_SECONDARY_CLS
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#222222] bg-[#111111] text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                  <th className="px-4 py-2.5">#</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Class</th>
                  <th className="px-3 py-2.5">NEO</th>
                  <th className="px-3 py-2.5 text-right">H</th>
                  <th className="px-3 py-2.5 text-right">e</th>
                  <th className="px-3 py-2.5 text-right">a (AU)</th>
                  <th className="px-3 py-2.5 text-right">q (AU)</th>
                  <th className="px-3 py-2.5 text-right">Prob</th>
                  <th className="px-3 py-2.5">Predicted</th>
                  <th className="px-4 py-2.5 text-right">Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a1a1a]">
                {pagedRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-xs text-neutral-500">
                      {dataset.length === 0
                        ? "No asteroids in loaded dataset. Click New Asteroid or Upload CSV."
                        : "No loaded asteroids match the current search or filter."}
                    </td>
                  </tr>
                ) : (
                  pagedRows.map((row) => {
                  const predObj = predictionsByIdx[row._rowIdx];
                  const pred = predObj ? (predObj.probability >= threshold ? 1 : 0) : null;
                  const isSelected = !isCustom && dataset[selectedIdx]?._rowIdx === row._rowIdx;

                  return (
                    <tr
                      key={row._rowIdx}
                      onClick={() => selectAsteroidById(row._rowIdx)}
                      className={`cursor-pointer transition ${
                        isSelected
                          ? "bg-[#1a1a1a] text-white"
                          : "text-neutral-300 hover:bg-[#141414]"
                      }`}
                    >
                      <td
                        className={`border-l-2 px-4 py-2 font-mono tabular-nums ${
                          isSelected
                            ? "border-l-white text-neutral-200"
                            : "border-l-transparent text-neutral-500"
                        }`}
                      >
                        {row._rowIdx + 1}
                      </td>
                      <td className="px-3 py-2 font-medium text-neutral-100">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{row.name}</span>
                          {row._isCustom && (
                            <span className="rounded-[2px] border border-[#444444] bg-[#1b1b1b] px-1 py-px font-mono text-[9px] uppercase text-neutral-300">
                              Custom
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-neutral-300">{row.class}</td>
                      <td className="px-3 py-2 font-mono tabular-nums text-neutral-300">
                        {row.neo !== null && row.neo !== undefined ? row.neo : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {row.H !== null ? Number(row.H).toFixed(2) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {row.e !== null ? Number(row.e).toFixed(3) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {row.a !== null ? Number(row.a).toFixed(3) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {row.q !== null ? Number(row.q).toFixed(3) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-neutral-100">
                        {predObj ? `${(predObj.probability * 100).toFixed(1)}%` : "—"}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {pred === null ? <span className="text-neutral-500">—</span> : <PhaBadge prediction={pred} />}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          onClick={(e) => deleteAsteroid(row._rowIdx, e)}
                          className="inline-flex items-center justify-center rounded-[3px] border border-[#333333] bg-[#141414] p-1 text-neutral-400 transition hover:border-red-800 hover:bg-red-950/40 hover:text-red-400"
                          title="Remove from loaded dataset (does not modify original CSV)"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-[#222222] px-4 py-2.5 text-xs text-neutral-400">
            <span className="font-mono tabular-nums text-[11px]">
              Showing {pagedRows.length} of {filteredRows.length.toLocaleString()} matching rows
              {isTruncatedView ? ` (first ${dataset.length.toLocaleString()} previewed)` : ""}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, safePage - 1))}
                disabled={safePage <= 1}
                className={`${BTN_SECONDARY_CLS} px-2.5 py-1`}
              >
                Prev
              </button>
              <span className="font-mono tabular-nums text-[11px] text-neutral-300">
                Page {safePage} / {totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, safePage + 1))}
                disabled={safePage >= totalPages}
                className={`${BTN_SECONDARY_CLS} px-2.5 py-1`}
              >
                Next
              </button>
            </div>
          </div>
        </section>

        {/* Prediction History */}
        <section className={`${PANEL_CLS} p-4`}>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-medium uppercase tracking-wider text-neutral-300">
              Recent Predictions (Server Log)
            </h3>
            {history.length > 0 && (
              <button
                onClick={handleClearHistory}
                className={`${BTN_SECONDARY_CLS} inline-flex items-center gap-1 px-2.5 py-1 text-xs hover:border-red-800 hover:text-red-400`}
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <p className="text-xs text-neutral-500">No predictions logged yet.</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {history.slice(0, 8).map((item) => (
                <button
                  type="button"
                  key={item._id}
                  onClick={() => selectHistoryItem(item)}
                  title="Click to load asteroid parameters and verdict"
                  className="flex w-full cursor-pointer items-center justify-between rounded-[3px] border border-[#2a2a2a] bg-[#121212] px-3 py-2 text-left text-xs transition hover:border-[#5c5c5c] hover:bg-[#191919]"
                >
                  <div className="truncate pr-2">
                    <div className="truncate font-medium text-neutral-100">{item.name}</div>
                    <div className="font-mono tabular-nums text-[11px] text-neutral-400">
                      {(item.probability * 100).toFixed(1)}% · th={item.threshold}
                    </div>
                  </div>
                  <PhaBadge prediction={item.prediction} />
                </button>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
