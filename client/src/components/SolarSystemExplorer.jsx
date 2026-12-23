import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Upload,
  Download,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Search,
  RefreshCw,
  Trash2,
  Plus,
  Play,
  Pause,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  SlidersHorizontal,
  Crosshair,
  Move,
  Compass,
  FastForward,
  Rewind,
  PanelLeft,
  PanelRight,
  Server,
  History,
  X,
} from "lucide-react";
import { EDITABLE_ORBITAL_KEYS } from "../utils/orbital";
import {
  PLANETS,
  createAsteroidBeltPopulations,
  createStarfield,
  keplerianToHeliocentricAU,
  sampleOrbitPath3D,
  buildAsteroidOrbitalElements,
  mapRadialVec,
  mapRadiusAU,
  projectWorldPoint,
} from "../utils/solarSystemData";
import {
  MAX_BROWSER_ROWS,
  FEATURE_META,
  SAMPLE_CSV_TEXT,
  withDerivedFields,
  formatDerivedDisplay,
  createCustomAsteroid,
  parseCSV,
  buildCsvFromDataset,
} from "../utils/csvAsteroids";

const ENV_API_URL = (import.meta.env.VITE_API_URL || "").trim();
const API_STORAGE_KEY = "pha_api_base";
const EDITABLE_SET = new Set(EDITABLE_ORBITAL_KEYS);
const MAX_CSV_BYTES = 1024 * 1024 * 1024; // 1 GB max CSV upload limit

const BTN_SECONDARY_CLS =
  "rounded-[3px] border border-[#363636] bg-[#141414] text-neutral-200 transition hover:border-[#5c5c5c] hover:bg-[#202020] hover:text-white disabled:opacity-35";
const BTN_ACTION_CLS =
  "rounded-[3px] border border-[#4a4a4a] bg-[#1c1c1c] text-white shadow-sm transition hover:border-neutral-300 hover:bg-[#262626] disabled:opacity-40";
const INPUT_CLS =
  "w-full rounded-[3px] border border-[#3a3a3a] bg-[#141414] px-2 py-1 font-mono tabular-nums text-xs text-neutral-100 transition hover:border-[#555555] focus:border-white focus:bg-[#191919] focus:outline-none";
const READONLY_INPUT_CLS =
  "w-full cursor-not-allowed rounded-[3px] border border-[#242424] bg-[#0e0e0e] px-2 py-1 font-mono tabular-nums text-xs text-neutral-400 focus:outline-none";

const SPEED_OPTIONS = [
  { label: "1d/s", value: 1 },
  { label: "15d/s", value: 15 },
  { label: "60d/s", value: 60 },
  { label: "180d/s", value: 180 },
  { label: "365d/s", value: 365 },
];

const SCALE_RINGS_BALANCED = [1, 5.2, 9.58, 19.2, 30.1];
const SCALE_RINGS_LINEAR = [1, 2, 3, 5.2, 10, 20, 30];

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

function formatEpochDate(offsetDays) {
  const baseMs = Date.UTC(2026, 0, 1);
  const dt = new Date(baseMs + offsetDays * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getAsteroidRiskState(row, predObj, threshold) {
  if (predObj) {
    const isPha = predObj.probability >= threshold;
    return {
      isPha,
      isScored: true,
      score: predObj.probability,
      color: isPha ? "#ef4444" : Number(row.neo) === 1 ? "#f59e0b" : "#22c55e",
    };
  }
  const csvPha = row.pha === 1;
  return {
    isPha: csvPha,
    isScored: false,
    score: null,
    color: csvPha ? "#ef4444" : Number(row.neo) === 1 ? "#f59e0b" : "#22c55e",
  };
}

function PhaBadge({ prediction }) {
  const isPha = prediction === 1;
  return (
    <span
      className={`shrink-0 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
        isPha
          ? "border-red-800/80 bg-red-950/40 text-red-400"
          : "border-emerald-800/80 bg-emerald-950/40 text-emerald-400"
      }`}
    >
      {isPha ? "PHA" : "Safe"}
    </span>
  );
}

function drawSunGlow(ctx, sx, sy, coreR) {
  const glowR = coreR * 4.2;
  const grad = ctx.createRadialGradient(sx, sy, coreR * 0.25, sx, sy, glowR);
  grad.addColorStop(0, "rgba(254, 240, 138, 0.95)");
  grad.addColorStop(0.28, "rgba(250, 204, 21, 0.48)");
  grad.addColorStop(0.65, "rgba(245, 158, 11, 0.12)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");

  ctx.beginPath();
  ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(sx, sy, coreR, 0, Math.PI * 2);
  ctx.fillStyle = "#fef08a";
  ctx.fill();
}

function drawProjectedOrbitCurve(ctx, orbitPts, scaleMode, camera, viewport, strokeStyle, lineWidth = 1) {
  if (!orbitPts || orbitPts.length === 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  for (let idx = 0; idx < orbitPts.length; idx++) {
    const mapped = mapRadialVec(orbitPts[idx], scaleMode);
    const p = projectWorldPoint(mapped, camera, viewport);
    if (idx === 0) ctx.moveTo(p.sx, p.sy);
    else ctx.lineTo(p.sx, p.sy);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

export default function SolarSystemExplorer() {
  // -------------------- API / STACK HEALTH --------------------
  const [apiBase, setApiBase] = useState(getInitialApiBase);
  const resolvedApiBase = useMemo(() => normalizeApiUrl(apiBase), [apiBase]);
  const [health, setHealth] = useState(null);
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [startupRetries, setStartupRetries] = useState(0);
  const isCheckingHealthRef = useRef(false);
  const wasExpressOnlineRef = useRef(false);

  // -------------------- DATASET & CLASSIFIER STATE --------------------
  const initialParsed = useMemo(() => parseCSV(SAMPLE_CSV_TEXT), []);
  const [dataset, setDataset] = useState(() => initialParsed.rows);
  const [totalFileRows, setTotalFileRows] = useState(() => initialParsed.totalRows);
  const [csvFile, setCsvFile] = useState(null);
  const [csvFileName, setCsvFileName] = useState("sample_asteroids.csv");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [isCustom, setIsCustom] = useState(false);
  const [formState, setFormState] = useState(() => initialParsed.rows[0]);
  const [threshold, setThreshold] = useState(0.5);
  const [autoPredict, setAutoPredict] = useState(false);

  const [predictionsByIdx, setPredictionsByIdx] = useState({});
  const [hasDatasetEdits, setHasDatasetEdits] = useState(false);
  const [activeResult, setActiveResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [csvWarning, setCsvWarning] = useState(() => initialParsed.warning || "");
  const [showJson, setShowJson] = useState(false);

  const fileInputRef = useRef(null);
  const nextRowIdRef = useRef(initialParsed.rows.length);

  // -------------------- EXPLORER PANELS & CAMERA STATE --------------------
  const [leftTab, setLeftTab] = useState("catalog"); // "catalog" | "history"
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [popFilter, setPopFilter] = useState("all"); // "all" | "pha" | "neo" | "safe"
  const [scaleMode, setScaleMode] = useState("balanced");
  const [showPlanetOrbits, setShowPlanetOrbits] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showBeltCloud, setShowBeltCloud] = useState(true);
  const [showDatasetOrbits, setShowDatasetOrbits] = useState(false);

  // Right inspector accordions & body focus
  const [inspectedPlanet, setInspectedPlanet] = useState(null);
  const [manualOpen, setManualOpen] = useState(true);
  const [derivedOpen, setDerivedOpen] = useState(false);
  const [ephemerisOpen, setEphemerisOpen] = useState(true);
  const [hoveredTarget, setHoveredTarget] = useState(null);

  // Simulation clock & camera
  const [isPlaying, setIsPlaying] = useState(() => {
    try {
      return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return true;
    }
  });
  const [speedDaysPerSec, setSpeedDaysPerSec] = useState(15);
  const [simDirection, setSimDirection] = useState(1);
  const [hudSimDays, setHudSimDays] = useState(0);
  const simDaysRef = useRef(0);

  const [zoomHud, setZoomHud] = useState(1.0);
  const [interactionMode, setInteractionMode] = useState("rotate"); // "rotate" | "pan"
  const [focusTarget, setFocusTarget] = useState(null);
  const camRef = useRef({
    yawDeg: -26,
    pitchDeg: 46,
    panX: 0,
    panY: 0,
    zoom: 1.0,
  });

  const canvasRef = useRef(null);
  const viewportRef = useRef({ width: 1200, height: 800 });
  const hitTargetsRef = useRef([]);
  const activePointersRef = useRef(new Map());
  const gestureStartRef = useRef(null);
  const pinchStateRef = useRef(null);

  // -------------------- BACKEND HEALTH & HISTORY --------------------
  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch(`${resolvedApiBase}/api/predictions`);
      if (res.ok) {
        const docs = await res.json();
        setHistory(docs);
      }
    } catch {
      // offline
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

  useEffect(() => {
    if (health === null || isStackReady) return undefined;
    let cancelled = false;
    const delayMs = startupRetries < 20 ? 3000 : 10000;
    const timer = window.setTimeout(() => {
      if (cancelled || document.hidden) return;
      setStartupRetries((n) => n + 1);
      checkHealth({ silent: true });
    }, delayMs);

    const onWakeFocus = () => {
      if (!cancelled && !document.hidden) checkHealth({ silent: true });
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

  // -------------------- MODEL INFERENCE ACTIONS --------------------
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

  // -------------------- ASTEROID EDITING & DATASET HANDLERS --------------------
  const startNewAsteroid = useCallback(() => {
    setInspectedPlanet(null);
    setIsCustom(true);
    setFormState(createCustomAsteroid());
    setActiveResult(null);
    setErrorMsg("");
    setManualOpen(true);
    setRightOpen(true);
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setLeftOpen(false);
    }
  }, []);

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
      return newRow;
    },
    [dataset.length]
  );

  const updateFeatureField = useCallback(
    (key, value) => {
      if (!EDITABLE_SET.has(key)) return;
      setInspectedPlanet(null);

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

      // Detach CSV row into a custom draft so source rows stay untouched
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

  const selectAsteroid = useCallback(
    (idx) => {
      if (idx < 0 || idx >= dataset.length) return;
      const item = dataset[idx];
      setInspectedPlanet(null);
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

      if (focusTarget?.type === "asteroid" && focusTarget.key === `row_${rowId}`) {
        setFocusTarget(null);
      }

      if (nextDataset.length === 0) {
        setSelectedIdx(0);
        setIsCustom(true);
        setFormState(createCustomAsteroid());
        setActiveResult(null);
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
    [dataset, predictionsByIdx, isCustom, selectedIdx, threshold, focusTarget]
  );

  const handlePredictCurrent = useCallback(() => {
    if (isCustom) {
      const addedRow = commitCustomToDataset(formState);
      runSinglePredict(addedRow, addedRow._rowIdx);
      return;
    }
    runSinglePredict(formState, formState._rowIdx ?? null);
  }, [isCustom, formState, commitCustomToDataset, runSinglePredict]);

  const selectHistoryItem = useCallback(
    (item) => {
      if (!item?.features) return;
      setInspectedPlanet(null);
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
        setFocusTarget({ type: "asteroid", key: `row_${matched._rowIdx}` });
      } else {
        setIsCustom(true);
        setFormState({ ...restored, _rowIdx: null, _isCustom: true });
        setActiveResult(resultObj);
        setFocusTarget({ type: "asteroid", key: "custom_draft" });
      }

      camRef.current.panX = 0;
      camRef.current.panY = 0;
      setRightOpen(true);
      if (typeof window !== "undefined" && window.innerWidth < 1024) {
        setLeftOpen(false);
      }
    },
    [dataset, threshold]
  );

  // -------------------- CSV UPLOAD / DOWNLOAD / BATCH PREDICT --------------------
  const handleFileUpload = async (file) => {
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setErrorMsg("Uploaded CSV exceeds the 1 GB maximum limit.");
      return;
    }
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
      setInspectedPlanet(null);
      setFocusTarget(null);
      setIsCustom(false);
      setSelectedIdx(0);
      setFormState({ ...parsed.rows[0] });
      setActiveResult(null);
      setCsvWarning(parsed.warning || "");
    } catch (err) {
      setErrorMsg(`Failed to read CSV file: ${err.message}`);
    }
  };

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

  // -------------------- SOLAR SYSTEM ASSETS & FILTERED DATA --------------------
  const populations = useMemo(() => createAsteroidBeltPopulations(), []);
  const starfield = useMemo(() => createStarfield(260), []);
  const planetOrbitCurves = useMemo(
    () => PLANETS.map((pl) => ({ id: pl.id, orbitColor: pl.orbitColor, points: sampleOrbitPath3D(pl, 112) })),
    []
  );

  const activeElements = useMemo(() => buildAsteroidOrbitalElements(formState), [formState]);
  const activeOrbitCurve = useMemo(
    () => (activeElements.hasValidOrbit ? sampleOrbitPath3D(activeElements, 128) : []),
    [activeElements]
  );

  const preparedDataset = useMemo(() => {
    const list = [];
    for (const row of dataset) {
      const el = buildAsteroidOrbitalElements(row);
      if (!el.hasValidOrbit) continue;
      const isSelected = !isCustom && formState && formState._rowIdx === row._rowIdx;
      list.push({
        key: `row_${row._rowIdx}`,
        row,
        el,
        isSelected,
        orbitPts: null,
      });
    }
    if (isCustom && activeElements.hasValidOrbit) {
      list.unshift({
        key: "custom_draft",
        row: { ...formState, name: formState?.name || "Custom Asteroid" },
        el: activeElements,
        isSelected: true,
        isDraft: true,
        orbitPts: null,
      });
    }
    return list;
  }, [dataset, isCustom, formState, activeElements]);

  const filteredPrepared = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return preparedDataset.filter((item) => {
      const { row } = item;
      if (q && !`${row.name || ""} ${row.class || ""}`.toLowerCase().includes(q)) {
        return false;
      }
      const predObj = !item.isDraft ? predictionsByIdx[row._rowIdx] : activeResult;
      const risk = getAsteroidRiskState(row, predObj, threshold);
      if (popFilter === "pha") return risk.isPha;
      if (popFilter === "neo") return Number(row.neo) === 1;
      if (popFilter === "safe") return !risk.isPha;
      return true;
    });
  }, [preparedDataset, searchQuery, popFilter, predictionsByIdx, threshold, activeResult]);

  // -------------------- KEYBOARD SHORTCUTS & RESIZE --------------------
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (e.key === "Escape") {
        setServerMenuOpen(false);
        setHoveredTarget(null);
        return;
      }
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === " ") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === "ArrowRight") {
        selectAsteroid(isCustom ? selectedIdx : Math.min(dataset.length - 1, selectedIdx + 1));
      } else if (e.key === "ArrowLeft") {
        selectAsteroid(isCustom ? selectedIdx : Math.max(0, selectedIdx - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dataset.length, selectedIdx, isCustom, selectAsteroid]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      viewportRef.current = { width: rect.width, height: rect.height };
    };

    resize();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // -------------------- 60 FPS 3D CANVAS RENDER LOOP --------------------
  const renderStateRef = useRef({});
  renderStateRef.current = {
    isPlaying,
    speedDaysPerSec,
    simDirection,
    scaleMode,
    showPlanetOrbits,
    showLabels,
    showBeltCloud,
    showDatasetOrbits,
    focusTarget,
    inspectedPlanet,
    activeElements,
    activeOrbitCurve,
    activeResult,
    filteredPrepared,
    predictionsByIdx,
    threshold,
    hoveredTarget,
  };

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastHudSync = lastTime;

    const draw = (now) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const s = renderStateRef.current;
      if (s.isPlaying) {
        simDaysRef.current += dt * s.speedDaysPerSec * s.simDirection;
      }

      if (now - lastHudSync > 120) {
        lastHudSync = now;
        setHudSimDays(simDaysRef.current);
      }

      const simDays = simDaysRef.current;
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        const vp = viewportRef.current;
        const dpr = canvas.width / Math.max(1, vp.width);
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, vp.width, vp.height);
        ctx.fillStyle = "#020202";
        ctx.fillRect(0, 0, vp.width, vp.height);

        const rawCam = camRef.current;
        const maxWorldR = s.scaleMode === "balanced" ? mapRadiusAU(32.0, "balanced") : 31.0;
        const baseScale = (Math.min(vp.width, vp.height) * 0.42) / maxWorldR;
        const cam = { ...rawCam, baseScale };

        if (s.focusTarget) {
          let trackVec = null;
          if (s.focusTarget.type === "planet") {
            const foundP = PLANETS.find((p) => p.id === s.focusTarget.id);
            if (foundP) trackVec = keplerianToHeliocentricAU(foundP, simDays);
          } else if (s.focusTarget.type === "asteroid") {
            const foundA = s.filteredPrepared.find((it) => it.key === s.focusTarget.key);
            if (foundA) trackVec = keplerianToHeliocentricAU(foundA.el, simDays);
            else if (s.activeElements.hasValidOrbit) trackVec = keplerianToHeliocentricAU(s.activeElements, simDays);
          }
          if (trackVec) {
            const mappedTrack = mapRadialVec(trackVec, s.scaleMode);
            const noPanCam = { ...cam, panX: 0, panY: 0 };
            const trackedProj = projectWorldPoint(mappedTrack, noPanCam, vp);
            cam.panX = vp.width * 0.5 - trackedProj.sx + rawCam.panX;
            cam.panY = vp.height * 0.5 - trackedProj.sy + rawCam.panY;
          }
        }

        for (let k = 0; k < starfield.length; k++) {
          const st = starfield[k];
          ctx.fillStyle = `rgba(255, 255, 255, ${st.alpha})`;
          ctx.fillRect(st.nx * vp.width, st.ny * vp.height, st.r, st.r);
        }

        const ringsAU = s.scaleMode === "balanced" ? SCALE_RINGS_BALANCED : SCALE_RINGS_LINEAR;
        for (const au of ringsAU) {
          const dispR = mapRadiusAU(au, s.scaleMode);
          ctx.beginPath();
          ctx.strokeStyle = "rgba(255,255,255,0.035)";
          ctx.lineWidth = 1;
          const segs = 72;
          for (let idx = 0; idx < segs; idx++) {
            const ang = (Math.PI * 2 * idx) / segs;
            const p = projectWorldPoint({ x: dispR * Math.cos(ang), y: dispR * Math.sin(ang), z: 0 }, cam, vp);
            if (idx === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          }
          ctx.closePath();
          ctx.stroke();
        }

        if (s.showBeltCloud) {
          for (const pt of populations.mainBelt) {
            const p3d = keplerianToHeliocentricAU(pt, simDays);
            if (!p3d) continue;
            const proj = projectWorldPoint(mapRadialVec(p3d, s.scaleMode), cam, vp);
            const sz = Math.min(1.2, pt.size);
            ctx.fillStyle = `rgba(210, 214, 220, ${pt.alpha})`;
            ctx.fillRect(proj.sx - sz * 0.5, proj.sy - sz * 0.5, sz, sz);
          }
          for (const pt of populations.trojans) {
            const p3d = keplerianToHeliocentricAU(pt, simDays);
            if (!p3d) continue;
            const proj = projectWorldPoint(mapRadialVec(p3d, s.scaleMode), cam, vp);
            ctx.fillStyle = `rgba(253, 186, 116, ${pt.alpha})`;
            ctx.fillRect(proj.sx - 0.55, proj.sy - 0.55, 1.1, 1.1);
          }
          for (const pt of populations.outerKuiper) {
            const p3d = keplerianToHeliocentricAU(pt, simDays);
            if (!p3d) continue;
            const proj = projectWorldPoint(mapRadialVec(p3d, s.scaleMode), cam, vp);
            ctx.fillStyle = `rgba(147, 197, 253, ${pt.alpha})`;
            ctx.fillRect(proj.sx - 0.55, proj.sy - 0.55, 1.1, 1.1);
          }
        }

        if (s.showPlanetOrbits) {
          for (let idx = 0; idx < PLANETS.length; idx++) {
            const pl = PLANETS[idx];
            const isHighlighted = s.inspectedPlanet?.id === pl.id;
            drawProjectedOrbitCurve(
              ctx,
              planetOrbitCurves[idx].points,
              s.scaleMode,
              cam,
              vp,
              isHighlighted ? pl.color : pl.orbitColor,
              isHighlighted ? 1.8 : pl.id === "earth" ? 1.35 : 0.95
            );
          }
        }

        if (s.showDatasetOrbits) {
          const limit = Math.min(s.filteredPrepared.length, 70);
          for (let idx = 0; idx < limit; idx++) {
            const item = s.filteredPrepared[idx];
            if (item.isSelected) continue;
            if (!item.orbitPts) {
              item.orbitPts = sampleOrbitPath3D(item.el, 56);
            }
            const predObj = !item.isDraft ? s.predictionsByIdx[item.row._rowIdx] : s.activeResult;
            const risk = getAsteroidRiskState(item.row, predObj, s.threshold);
            drawProjectedOrbitCurve(
              ctx,
              item.orbitPts,
              s.scaleMode,
              cam,
              vp,
              risk.isPha ? "rgba(239, 68, 68, 0.25)" : "rgba(163, 163, 163, 0.16)",
              0.85
            );
          }
        }

        const activePred = s.activeResult;
        const activeColor = activePred
          ? activePred.probability >= s.threshold
            ? "#ef4444"
            : "#22c55e"
          : s.activeElements.crossesEarth
          ? "#f97316"
          : "#22c55e";

        if (s.activeElements.hasValidOrbit && s.activeOrbitCurve.length > 0) {
          drawProjectedOrbitCurve(ctx, s.activeOrbitCurve, s.scaleMode, cam, vp, activeColor, 2.0);
          const qProj = projectWorldPoint(mapRadialVec(s.activeOrbitCurve[0], s.scaleMode), cam, vp);
          const adProj = projectWorldPoint(
            mapRadialVec(s.activeOrbitCurve[Math.floor(s.activeOrbitCurve.length / 2)], s.scaleMode),
            cam,
            vp
          );
          ctx.fillStyle = "rgba(255,255,255,0.65)";
          ctx.fillRect(qProj.sx - 2, qProj.sy - 2, 4, 4);
          ctx.fillStyle = "rgba(160,160,160,0.55)";
          ctx.fillRect(adProj.sx - 1.5, adProj.sy - 1.5, 3, 3);
          if (s.showLabels) {
            ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
            ctx.fillStyle = "rgba(220,220,220,0.7)";
            ctx.fillText(`q ${s.activeElements.q.toFixed(2)}`, qProj.sx + 5, qProj.sy - 3);
          }
        }

        const hits = [];

        const sunProj = projectWorldPoint({ x: 0, y: 0, z: 0 }, cam, vp);
        const sunR = Math.max(4.5, Math.min(9.5, 5.5 * Math.sqrt(rawCam.zoom)));
        drawSunGlow(ctx, sunProj.sx, sunProj.sy, sunR);
        hits.push({
          type: "sun",
          id: "sun",
          name: "Sun",
          sx: sunProj.sx,
          sy: sunProj.sy,
          radius: sunR + 5,
        });
        if (s.showLabels) {
          ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillStyle = "rgba(254, 240, 138, 0.85)";
          ctx.fillText("Sun", sunProj.sx + sunR + 4, sunProj.sy - 4);
        }

        for (const pl of PLANETS) {
          const pos = keplerianToHeliocentricAU(pl, simDays);
          if (!pos) continue;
          const proj = projectWorldPoint(mapRadialVec(pos, s.scaleMode), cam, vp);
          const r = Math.max(2.6, Math.min(11, pl.radius * (0.78 + Math.log10(rawCam.zoom + 1) * 0.45) * proj.scale));
          const isSelectedPlanet = s.inspectedPlanet?.id === pl.id;
          const isHoveredPlanet = s.hoveredTarget?.type === "planet" && s.hoveredTarget.id === pl.id;

          if (pl.hasRings) {
            ctx.beginPath();
            ctx.ellipse(proj.sx, proj.sy, r * 2.1, r * 0.78, -0.35, 0, Math.PI * 2);
            ctx.strokeStyle = "rgba(252, 211, 77, 0.65)";
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }

          if (isSelectedPlanet || isHoveredPlanet) {
            ctx.beginPath();
            ctx.arc(proj.sx, proj.sy, r + 5, 0, Math.PI * 2);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 1.25;
            ctx.stroke();
          }

          ctx.beginPath();
          ctx.arc(proj.sx, proj.sy, r, 0, Math.PI * 2);
          ctx.fillStyle = pl.color;
          ctx.fill();

          if (s.showLabels) {
            ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
            ctx.fillStyle = isSelectedPlanet ? "#ffffff" : "rgba(220, 220, 220, 0.85)";
            ctx.fillText(pl.name, proj.sx + r + 5, proj.sy + 3);
          }

          hits.push({
            type: "planet",
            id: pl.id,
            name: pl.name,
            item: pl,
            sx: proj.sx,
            sy: proj.sy,
            radius: r + 4,
          });
        }

        const maxDots = Math.min(s.filteredPrepared.length, 6000);
        const dotSize = maxDots > 500 ? 1.5 : 2.1;
        const dotHalf = dotSize * 0.5;
        const strokeItems = [];
        ctx.save();
        ctx.globalAlpha = maxDots > 500 ? 0.78 : 0.94;
        for (let idx = 0; idx < maxDots; idx++) {
          const item = s.filteredPrepared[idx];
          const pos = keplerianToHeliocentricAU(item.el, simDays);
          if (!pos) continue;
          const proj = projectWorldPoint(mapRadialVec(pos, s.scaleMode), cam, vp);
          const predObj = !item.isDraft ? s.predictionsByIdx[item.row._rowIdx] : s.activeResult;
          const risk = getAsteroidRiskState(item.row, predObj, s.threshold);
          const isSel = item.isSelected && !s.inspectedPlanet;
          const isHov = s.hoveredTarget?.type === "asteroid" && s.hoveredTarget.key === item.key;

          hits.push({
            type: "asteroid",
            key: item.key,
            rowIdx: item.row._rowIdx,
            isDraft: item.isDraft,
            name: item.row.name,
            orbitClass: item.el.class,
            q: item.el.q,
            risk,
            sx: proj.sx,
            sy: proj.sy,
            radius: isSel ? 8 : 4,
          });

          if (isSel || isHov || risk.isPha) {
            strokeItems.push({ item, proj, risk, isSel, isHov });
          } else {
            ctx.fillStyle = risk.color;
            ctx.fillRect(proj.sx - dotHalf, proj.sy - dotHalf, dotSize, dotSize);
          }
        }
        ctx.restore();

        for (const st of strokeItems) {
          const { item, proj, risk, isSel, isHov } = st;
          const dotR = isSel ? 3.0 : risk.isPha ? (maxDots > 500 ? 1.7 : 2.2) : 2.4;

          if (isSel || isHov) {
            ctx.beginPath();
            ctx.arc(proj.sx, proj.sy, dotR + 4.5, 0, Math.PI * 2);
            ctx.strokeStyle = isSel ? "#ffffff" : "rgba(255,255,255,0.65)";
            ctx.lineWidth = isSel ? 1.4 : 1.0;
            ctx.stroke();
          }

          ctx.beginPath();
          ctx.arc(proj.sx, proj.sy, dotR, 0, Math.PI * 2);
          ctx.fillStyle = risk.color;
          ctx.fill();

          if (s.showLabels && (isSel || isHov || (maxDots <= 40 && risk.isPha))) {
            ctx.font = `${isSel ? "600 " : ""}11px ui-monospace, SFMono-Regular, Menlo, monospace`;
            ctx.fillStyle = "#ffffff";
            ctx.fillText(item.row.name, proj.sx + dotR + 6, proj.sy + 4);
          }
        }

        hitTargetsRef.current = hits;
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [populations, starfield, planetOrbitCurves]);

  // -------------------- WHEEL & POINTER INTERACTIONS --------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0014);
      const nextZoom = Math.min(24, Math.max(0.2, camRef.current.zoom * factor));
      camRef.current.zoom = nextZoom;
      setZoomHud(nextZoom);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const findNearestTarget = useCallback((lx, ly, isTouch = false) => {
    const thresholdPx = isTouch ? 24 : 13;
    let best = null;
    let bestDist = Infinity;
    for (const hit of hitTargetsRef.current) {
      const d = Math.hypot(hit.sx - lx, hit.sy - ly);
      const effectiveRadius = Math.max(thresholdPx, hit.radius || 8);
      if (d <= effectiveRadius && d < bestDist) {
        bestDist = d;
        best = hit;
      }
    }
    return best;
  }, []);

  const handlePointerDown = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture?.(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const lx = e.clientX - rect.left;
    const ly = e.clientY - rect.top;

    activePointersRef.current.set(e.pointerId, { x: lx, y: ly, pointerType: e.pointerType });
    const pts = Array.from(activePointersRef.current.values());

    if (pts.length === 1) {
      gestureStartRef.current = {
        lastX: lx,
        lastY: ly,
        movedDist: 0,
        button: e.button,
        shiftKey: e.shiftKey,
      };
      pinchStateRef.current = null;
    } else if (pts.length === 2) {
      const [p1, p2] = pts;
      pinchStateRef.current = {
        midX: (p1.x + p2.x) * 0.5,
        midY: (p1.y + p2.y) * 0.5,
        dist: Math.max(10, Math.hypot(p1.x - p2.x, p1.y - p2.y)),
      };
      gestureStartRef.current = null;
    }
  };

  const handlePointerMove = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const lx = e.clientX - rect.left;
    const ly = e.clientY - rect.top;

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: lx, y: ly, pointerType: e.pointerType });
      const pts = Array.from(activePointersRef.current.values());

      if (pts.length === 2 && pinchStateRef.current) {
        const [p1, p2] = pts;
        const midX = (p1.x + p2.x) * 0.5;
        const midY = (p1.y + p2.y) * 0.5;
        const dist = Math.max(10, Math.hypot(p1.x - p2.x, p1.y - p2.y));

        const prev = pinchStateRef.current;
        camRef.current.panX += midX - prev.midX;
        camRef.current.panY += midY - prev.midY;
        const nextZoom = Math.min(24, Math.max(0.2, camRef.current.zoom * (dist / prev.dist)));
        camRef.current.zoom = nextZoom;
        setZoomHud(nextZoom);

        pinchStateRef.current = { midX, midY, dist };
        return;
      }

      if (pts.length === 1 && gestureStartRef.current) {
        const gs = gestureStartRef.current;
        const dx = lx - gs.lastX;
        const dy = ly - gs.lastY;
        gs.movedDist += Math.hypot(dx, dy);
        gs.lastX = lx;
        gs.lastY = ly;

        const isPan = gs.button === 2 || gs.button === 1 || gs.shiftKey || interactionMode === "pan";
        if (isPan) {
          camRef.current.panX += dx;
          camRef.current.panY += dy;
        } else {
          camRef.current.yawDeg = (camRef.current.yawDeg + dx * 0.42) % 360;
          camRef.current.pitchDeg = Math.max(-88, Math.min(88, camRef.current.pitchDeg + dy * 0.42));
        }
        return;
      }
    }

    if (e.pointerType !== "touch") {
      const hit = findNearestTarget(lx, ly, false);
      if (hit) {
        setHoveredTarget({ ...hit, lx, ly });
      } else if (hoveredTarget) {
        setHoveredTarget(null);
      }
    }
  };

  const handlePointerUpOrCancel = (e) => {
    const canvas = canvasRef.current;
    if (canvas) canvas.releasePointerCapture?.(e.pointerId);

    const rect = canvas?.getBoundingClientRect();
    const gs = gestureStartRef.current;
    const wasTap = gs && gs.movedDist < 7 && activePointersRef.current.size === 1 && rect;

    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) pinchStateRef.current = null;
    if (activePointersRef.current.size === 0) gestureStartRef.current = null;

    if (wasTap && e.button !== 2) {
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      const hit = findNearestTarget(lx, ly, e.pointerType === "touch");
      if (hit) {
        if (hit.type === "asteroid") {
          setInspectedPlanet(null);
          if (!hit.isDraft && hit.rowIdx !== null && hit.rowIdx !== undefined) {
            selectAsteroidById(hit.rowIdx);
          }
          if (typeof window !== "undefined" && window.innerWidth < 1024) {
            setRightOpen(true);
            setLeftOpen(false);
          }
        } else if (hit.type === "planet") {
          setInspectedPlanet(hit.item);
          if (typeof window !== "undefined" && window.innerWidth < 1024) {
            setRightOpen(true);
            setLeftOpen(false);
          }
        } else if (hit.type === "sun") {
          setInspectedPlanet({
            id: "sun",
            name: "Sun",
            a: 0,
            e: 0,
            i: 0,
            per: 0,
            color: "#fef08a",
            summary: { type: "G-Type Main-Sequence Star", diameterKm: "1,392,700 km", temp: "5,500°C photosphere" },
          });
        }
      }
    }
  };

  const resetCamera = (preset = "3d") => {
    setFocusTarget(null);
    if (preset === "top") {
      camRef.current = { yawDeg: 0, pitchDeg: 90, panX: 0, panY: 0, zoom: 1.0 };
    } else {
      camRef.current = { yawDeg: -26, pitchDeg: 46, panX: 0, panY: 0, zoom: 1.0 };
    }
    setZoomHud(camRef.current.zoom);
  };

  const stepZoom = (factor) => {
    const nextZoom = Math.min(24, Math.max(0.2, camRef.current.zoom * factor));
    camRef.current.zoom = nextZoom;
    setZoomHud(nextZoom);
  };

  const inspectorEphemeris = useMemo(() => {
    const body = inspectedPlanet || (activeElements.hasValidOrbit ? activeElements : null);
    if (!body) return null;
    if (body.id === "sun") return { rAU: 0, earthDistAU: 1.0 };
    const pos = keplerianToHeliocentricAU(body, hudSimDays);
    const earthPos = keplerianToHeliocentricAU(PLANETS[2], hudSimDays);
    if (!pos || !earthPos) return null;
    const rAU = Math.hypot(pos.x, pos.y, pos.z);
    const earthDistAU = Math.hypot(pos.x - earthPos.x, pos.y - earthPos.y, pos.z - earthPos.z);
    return { rAU, earthDistAU };
  }, [inspectedPlanet, activeElements, hudSimDays]);

  const displayedPred = activeResult
    ? activeResult.probability >= threshold
      ? 1
      : 0
    : null;
  const isTruncatedView = totalFileRows > dataset.length;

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

  const overallDot =
    isStackReady
      ? "bg-emerald-500"
      : health === null || isWaitingForStartup
      ? "bg-amber-500 animate-pulse"
      : "bg-red-500";

  return (
    <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-black text-neutral-100 select-none">
      {/* Hidden CSV Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          handleFileUpload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {/* ==================== TOP MISSION-CONTROL HEADER ==================== */}
      <header className="relative z-30 flex flex-wrap items-center justify-between gap-2 border-b border-[#242424] bg-[#070707]/95 px-3 py-2 backdrop-blur-md sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-xs font-semibold uppercase tracking-wider text-white sm:text-sm">
                PHA Asteroid Classifier
              </h1>
              <span className="hidden rounded-[2px] border border-[#323232] bg-[#141414] px-1.5 py-0.5 font-mono text-[10px] text-neutral-400 md:inline-block">
                {scaleMode === "balanced" ? "Balanced Radial" : "Linear AU"}
              </span>
            </div>
            <p className="truncate font-mono tabular-nums text-[10px] text-neutral-400 sm:text-[11px]">
              Epoch {formatEpochDate(hudSimDays)} ({hudSimDays >= 0 ? "+" : ""}
              {Math.round(hudSimDays)}d) · {filteredPrepared.length.toLocaleString()} shown
              <span className="hidden md:inline">
                {" "}· {csvFileName} ({totalFileRows.toLocaleString()} rows)
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Stack / Server Settings Popover Trigger */}
          <button
            type="button"
            onClick={() => setServerMenuOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[11px] transition ${
              serverMenuOpen
                ? "border-white bg-[#1e1e1e] text-white"
                : "border-[#343434] bg-[#121212] text-neutral-300 hover:border-[#5c5c5c] hover:text-white"
            }`}
            title="Backend & ML Service Status / API Settings"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${overallDot}`} />
            <Server className="h-3 w-3 hidden sm:inline" />
            <span className="font-mono text-[10px]">
              {isStackReady ? "ML Ready" : isWaitingForStartup ? "Waking..." : health?.express === "ok" ? "Model Wait" : "API"}
            </span>
          </button>

          <button
            type="button"
            onClick={startNewAsteroid}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium ${
              isCustom ? "rounded-[3px] bg-white text-black shadow-sm" : BTN_ACTION_CLS
            }`}
            title="Add New Custom Asteroid Manually"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New Asteroid</span>
            <span className="sm:hidden">New</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setLeftOpen((v) => !v);
              if (typeof window !== "undefined" && window.innerWidth < 1024 && !leftOpen) {
                setRightOpen(false);
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 text-xs font-medium transition ${
              leftOpen
                ? "border-white bg-white text-black"
                : "border-[#383838] bg-[#141414] text-neutral-200 hover:border-[#666] hover:text-white"
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" />
            <span>Catalog</span>
            <span className="font-mono text-[10px] opacity-80">({filteredPrepared.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setRightOpen((v) => !v);
              if (typeof window !== "undefined" && window.innerWidth < 1024 && !rightOpen) {
                setLeftOpen(false);
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 text-xs font-medium transition ${
              rightOpen
                ? "border-white bg-white text-black"
                : "border-[#383838] bg-[#141414] text-neutral-200 hover:border-[#666] hover:text-white"
            }`}
          >
            <PanelRight className="h-3.5 w-3.5" />
            <span>Inspector</span>
          </button>
        </div>

        {/* Backend Status & API Config Dropdown */}
        {serverMenuOpen && (
          <div className="absolute right-3 top-12 z-40 w-[min(92vw,330px)] rounded border border-[#323232] bg-[#0a0a0a]/95 p-3 text-xs shadow-2xl backdrop-blur-md">
            <div className="mb-2 flex items-center justify-between border-b border-[#222222] pb-2">
              <span className="font-semibold uppercase tracking-wider text-neutral-200">
                Stack &amp; API Configuration
              </span>
              <button
                type="button"
                onClick={() => setServerMenuOpen(false)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1.5 font-mono text-[11px]">
              {stackStatuses.map((s) => (
                <div key={s.label} className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-neutral-400">
                    <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
                    {s.label}
                  </span>
                  <span className={s.textClass}>{s.value}</span>
                </div>
              ))}
            </div>

            <div className="mt-3 space-y-2 border-t border-[#222222] pt-2.5">
              <label className="block text-[11px] text-neutral-400">Express API URL</label>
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
                  className={INPUT_CLS}
                  placeholder="http://localhost:5000"
                />
                <button
                  type="button"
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
              <button
                type="button"
                onClick={handleReloadModel}
                className={`${BTN_SECONDARY_CLS} w-full py-1.5 font-mono text-[11px]`}
              >
                Reload model.pkl
              </button>
            </div>
          </div>
        )}
      </header>

      {/* ==================== MAIN 3D EXPLORER WORKSPACE ==================== */}
      <div className="relative flex-1 overflow-hidden">
        {/* Floating Request Error / CSV Diff Alerts */}
        {(errorMsg || csvWarning) && (
          <div className="pointer-events-none fixed inset-x-0 top-14 z-30 flex flex-col items-center gap-2 px-3">
            {errorMsg && (
              <div className="pointer-events-auto flex w-full max-w-xl items-start justify-between gap-2 rounded border border-red-800/80 bg-[#140505]/95 p-2.5 text-xs text-red-200 shadow-lg backdrop-blur-md">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  <p className="font-mono text-[11px] text-red-200">{errorMsg}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorMsg("")}
                  className="shrink-0 text-red-300 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {csvWarning && (
              <div className="pointer-events-auto flex w-full max-w-xl items-start justify-between gap-2 rounded border border-amber-700/70 bg-[#140e04]/95 p-2.5 text-xs text-amber-200 shadow-lg backdrop-blur-md">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <p className="font-mono text-[11px] text-amber-200/90">{csvWarning}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setCsvWarning("")}
                  className="shrink-0 rounded-[2px] border border-amber-700/60 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 hover:text-white"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        {/* Full-Bleed Interactive Solar System Canvas */}
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onContextMenu={(e) => e.preventDefault()}
          className={`block h-full w-full touch-none ${
            hoveredTarget
              ? "cursor-pointer"
              : interactionMode === "pan"
              ? "cursor-move"
              : "cursor-grab active:cursor-grabbing"
          }`}
        />

        {/* Hover Tooltip */}
        {hoveredTarget && (
          <div
            className="pointer-events-none absolute z-10 rounded-[3px] border border-[#3a3a3a] bg-[#0a0a0a]/95 px-2.5 py-1.5 text-[11px] shadow-lg backdrop-blur-sm"
            style={{
              left: Math.min(viewportRef.current.width - 190, Math.max(10, hoveredTarget.lx + 14)),
              top: Math.max(10, hoveredTarget.ly - 42),
            }}
          >
            <div className="font-semibold text-white">{hoveredTarget.name}</div>
            {hoveredTarget.type === "asteroid" && (
              <div className="font-mono text-[10px] text-neutral-400">
                {hoveredTarget.orbitClass} · q {hoveredTarget.q?.toFixed(3)} AU
                {hoveredTarget.risk?.isScored && ` · ${(hoveredTarget.risk.score * 100).toFixed(1)}%`}
              </div>
            )}
            {hoveredTarget.type === "planet" && (
              <div className="font-mono text-[10px] text-neutral-400">
                Planet · a {hoveredTarget.item.a.toFixed(2)} AU
              </div>
            )}
          </div>
        )}

        {/* Collapsed Left / Right Expand Tabs (Desktop) */}
        {!leftOpen && (
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            className="absolute left-3 top-3 z-10 hidden items-center gap-1 rounded-[3px] border border-[#383838] bg-[#0b0b0b]/90 px-2.5 py-1.5 text-xs font-medium text-neutral-200 backdrop-blur-md transition hover:border-white hover:text-white lg:inline-flex"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>CSV &amp; Catalog</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}
        {!rightOpen && (
          <button
            type="button"
            onClick={() => setRightOpen(true)}
            className="absolute right-3 top-3 z-10 hidden items-center gap-1 rounded-[3px] border border-[#383838] bg-[#0b0b0b]/90 px-2.5 py-1.5 text-xs font-medium text-neutral-200 backdrop-blur-md transition hover:border-white hover:text-white lg:inline-flex"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Asteroid Inspector</span>
          </button>
        )}

        {/* ==================== LEFT PANEL: CSV UPLOAD, CATALOG, FILTERS & HISTORY ==================== */}
        {leftOpen && (
          <aside className="absolute bottom-24 left-2 top-2 z-20 flex w-[min(90vw,320px)] flex-col overflow-hidden rounded border border-[#2c2c2c] bg-[#090909]/95 shadow-2xl backdrop-blur-md sm:bottom-16 sm:left-3 sm:top-3">
            {/* Panel Header + Tabs */}
            <div className="flex items-center justify-between border-b border-[#222222] px-2.5 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLeftTab("catalog")}
                  className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-1 text-[11px] font-medium transition ${
                    leftTab === "catalog"
                      ? "bg-white text-black"
                      : "text-neutral-400 hover:bg-[#161616] hover:text-white"
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Catalog
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab("history")}
                  className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-1 text-[11px] font-medium transition ${
                    leftTab === "history"
                      ? "bg-white text-black"
                      : "text-neutral-400 hover:bg-[#161616] hover:text-white"
                  }`}
                >
                  <History className="h-3 w-3" />
                  Logs ({history.length})
                </button>
              </div>
              <button
                type="button"
                onClick={() => setLeftOpen(false)}
                className={`${BTN_SECONDARY_CLS} p-1`}
                title="Collapse Left Panel"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </div>

            {leftTab === "catalog" ? (
              <>
                {/* CSV Upload / Sample / Batch Score Controls */}
                <div className="space-y-2 border-b border-[#222222] bg-[#0c0c0c] p-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium ${BTN_ACTION_CLS}`}
                      title="Upload NASA / Custom Asteroid CSV"
                    >
                      <Upload className="h-3 w-3" />
                      Upload CSV
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadSample}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium ${BTN_SECONDARY_CLS}`}
                      title="Download Sample CSV"
                    >
                      <Download className="h-3 w-3" />
                      Sample
                    </button>
                    <button
                      type="button"
                      onClick={handleBatchPredict}
                      disabled={batchLoading}
                      className="inline-flex items-center justify-center gap-1 rounded-[3px] bg-white py-1.5 text-[11px] font-semibold text-black transition hover:bg-neutral-200 disabled:opacity-40"
                      title="Score entire CSV dataset via ML model"
                    >
                      {batchLoading ? "Running..." : isTruncatedView && !hasDatasetEdits ? "Score All" : `Predict (${dataset.length})`}
                    </button>
                  </div>

                  {/* Row Switcher + Auto-Predict */}
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <label className="flex cursor-pointer items-center gap-1.5 text-neutral-300 hover:text-white">
                      <input
                        type="checkbox"
                        checked={autoPredict}
                        onChange={(e) => setAutoPredict(e.target.checked)}
                        className="accent-white"
                      />
                      <span>Auto-predict</span>
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => selectAsteroid(isCustom ? selectedIdx : selectedIdx - 1)}
                        disabled={!isCustom && selectedIdx <= 0}
                        className={`${BTN_SECONDARY_CLS} p-1`}
                        title="Previous Asteroid (Left Arrow)"
                      >
                        <ChevronLeft className="h-3 w-3" />
                      </button>
                      <span className="min-w-[62px] text-center font-mono tabular-nums text-[10px] text-neutral-300">
                        {isCustom ? "Custom" : `${selectedIdx + 1}/${dataset.length}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => selectAsteroid(isCustom ? selectedIdx : selectedIdx + 1)}
                        disabled={!isCustom && selectedIdx >= dataset.length - 1}
                        className={`${BTN_SECONDARY_CLS} p-1`}
                        title="Next Asteroid (Right Arrow)"
                      >
                        <ChevronRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Search & Population Filters */}
                <div className="space-y-2.5 border-b border-[#222222] p-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-neutral-500" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search name or class..."
                      className="w-full rounded-[3px] border border-[#363636] bg-[#141414] py-1.5 pl-8 pr-2.5 text-xs text-neutral-100 placeholder:text-neutral-500 focus:border-white focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-4 gap-1">
                    {[
                      { id: "all", label: "All" },
                      { id: "pha", label: "PHA" },
                      { id: "neo", label: "NEO" },
                      { id: "safe", label: "Safe" },
                    ].map((tab) => (
                      <button
                        type="button"
                        key={tab.id}
                        onClick={() => setPopFilter(tab.id)}
                        className={`rounded-[3px] py-1 text-[11px] font-medium transition ${
                          popFilter === tab.id
                            ? "bg-white text-black"
                            : "border border-[#303030] bg-[#141414] text-neutral-300 hover:border-[#555] hover:text-white"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between text-neutral-400">
                      <span>Radial Scale</span>
                      <div className="flex rounded-[3px] border border-[#303030] bg-[#121212] p-0.5">
                        {[
                          { id: "balanced", label: "Balanced" },
                          { id: "linear", label: "True AU" },
                        ].map((m) => (
                          <button
                            type="button"
                            key={m.id}
                            onClick={() => setScaleMode(m.id)}
                            className={`rounded-[2px] px-2 py-0.5 font-mono text-[10px] transition ${
                              scaleMode === m.id ? "bg-white font-semibold text-black" : "text-neutral-400 hover:text-white"
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1 pt-0.5">
                      <label className="flex cursor-pointer items-center gap-1.5 text-neutral-300">
                        <input
                          type="checkbox"
                          checked={showPlanetOrbits}
                          onChange={(e) => setShowPlanetOrbits(e.target.checked)}
                          className="accent-white"
                        />
                        <span>Planet orbits</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-neutral-300">
                        <input
                          type="checkbox"
                          checked={showLabels}
                          onChange={(e) => setShowLabels(e.target.checked)}
                          className="accent-white"
                        />
                        <span>Labels</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-neutral-300">
                        <input
                          type="checkbox"
                          checked={showBeltCloud}
                          onChange={(e) => setShowBeltCloud(e.target.checked)}
                          className="accent-white"
                        />
                        <span>Belt cloud</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-neutral-300">
                        <input
                          type="checkbox"
                          checked={showDatasetOrbits}
                          onChange={(e) => setShowDatasetOrbits(e.target.checked)}
                          className="accent-white"
                        />
                        <span>All orbits</span>
                      </label>
                    </div>
                  </div>
                </div>

                {/* Quick Planets */}
                <div className="border-b border-[#222222] px-2.5 py-2">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-neutral-500">
                    Planets
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {PLANETS.map((pl) => (
                      <button
                        type="button"
                        key={pl.id}
                        onClick={() => {
                          setInspectedPlanet(pl);
                          setFocusTarget({ type: "planet", id: pl.id });
                          camRef.current.panX = 0;
                          camRef.current.panY = 0;
                          setRightOpen(true);
                        }}
                        className={`inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] transition ${
                          inspectedPlanet?.id === pl.id
                            ? "border-white bg-[#1e1e1e] text-white"
                            : "border-[#2a2a2a] bg-[#121212] text-neutral-300 hover:border-[#4c4c4c] hover:text-white"
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: pl.color }} />
                        {pl.short}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Scrollable Asteroid Rows with Delete */}
                <div className="flex-1 overflow-y-auto p-2">
                  <div className="mb-1 flex items-center justify-between px-1 text-[10px] uppercase tracking-wider text-neutral-500">
                    <span>Loaded ({filteredPrepared.length})</span>
                    {filteredPrepared.length > 200 && <span>Top 200</span>}
                  </div>
                  {filteredPrepared.length === 0 ? (
                    <p className="px-2 py-4 text-center text-xs text-neutral-500">
                      No asteroids match the filter.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {filteredPrepared.slice(0, 200).map((item) => {
                        const predObj = !item.isDraft ? predictionsByIdx[item.row._rowIdx] : activeResult;
                        const risk = getAsteroidRiskState(item.row, predObj, threshold);
                        const isSel = item.isSelected && !inspectedPlanet;
                        return (
                          <div
                            key={item.key}
                            className={`group flex items-center gap-1 rounded-[3px] border pr-1 text-xs transition ${
                              isSel
                                ? "border-white/70 bg-[#1a1a1a] text-white"
                                : "border-transparent bg-[#111111] text-neutral-300 hover:border-[#363636] hover:bg-[#161616]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedPlanet(null);
                                if (!item.isDraft) {
                                  selectAsteroidById(item.row._rowIdx);
                                }
                                setFocusTarget({ type: "asteroid", key: item.key });
                                camRef.current.panX = 0;
                                camRef.current.panY = 0;
                                if (typeof window !== "undefined" && window.innerWidth < 1024) {
                                  setRightOpen(true);
                                  setLeftOpen(false);
                                }
                              }}
                              className="flex min-w-0 flex-1 items-center justify-between px-2 py-1.5 text-left"
                            >
                              <div className="min-w-0 pr-1.5">
                                <div className="flex items-center gap-1.5 truncate font-medium">
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: risk.color }}
                                  />
                                  <span className="truncate">{item.row.name}</span>
                                  {item.row._isCustom && (
                                    <span className="rounded-[2px] border border-[#444] bg-[#1a1a1a] px-1 py-px font-mono text-[8px] uppercase text-neutral-300">
                                      Custom
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-neutral-500">
                                  {item.el.class} · a {item.el.a.toFixed(2)} · q {item.el.q.toFixed(2)}
                                </div>
                              </div>
                              {risk.isScored && (
                                <span className="shrink-0 font-mono text-[10px] text-neutral-300">
                                  {(risk.score * 100).toFixed(0)}%
                                </span>
                              )}
                            </button>
                            {!item.isDraft && (
                              <button
                                type="button"
                                onClick={(e) => deleteAsteroid(item.row._rowIdx, e)}
                                className="rounded-[2px] p-1 text-neutral-500 opacity-70 transition hover:bg-red-950/40 hover:text-red-400 group-hover:opacity-100"
                                title="Remove from loaded dataset (does not modify CSV file)"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-[#222222] bg-[#070707] px-3 py-1.5 font-mono text-[10px] text-neutral-400">
                  <span className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                    PHA
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    NEO
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Safe/MBA
                  </span>
                </div>
              </>
            ) : (
              /* History / Server Log Tab */
              <div className="flex flex-1 flex-col overflow-hidden">
                <div className="flex items-center justify-between border-b border-[#222222] px-3 py-2 text-[11px]">
                  <span className="uppercase tracking-wider text-neutral-400">Recent Predictions</span>
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearHistory}
                      className={`${BTN_SECONDARY_CLS} inline-flex items-center gap-1 px-2 py-0.5 text-[10px] hover:border-red-800 hover:text-red-400`}
                    >
                      <Trash2 className="h-3 w-3" />
                      Clear
                    </button>
                  )}
                </div>
                <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                  {history.length === 0 ? (
                    <p className="py-6 text-center text-xs text-neutral-500">
                      No predictions logged yet.
                    </p>
                  ) : (
                    history.slice(0, 20).map((item) => (
                      <button
                        type="button"
                        key={item._id}
                        onClick={() => selectHistoryItem(item)}
                        className="flex w-full items-center justify-between rounded-[3px] border border-[#2a2a2a] bg-[#111111] px-2.5 py-2 text-left text-xs transition hover:border-[#5c5c5c] hover:bg-[#191919]"
                        title="Click to restore parameters, verdict & 3D orbit"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="truncate font-medium text-neutral-100">{item.name}</div>
                          <div className="font-mono tabular-nums text-[10px] text-neutral-400">
                            {(item.probability * 100).toFixed(1)}% · th={item.threshold}
                          </div>
                        </div>
                        <PhaBadge prediction={item.prediction} />
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* ==================== RIGHT PANEL: INSPECTOR, MANUAL ENTRY, DERIVED FIELDS & VERDICT ==================== */}
        {rightOpen && (
          <aside className="absolute bottom-24 right-2 top-2 z-20 flex w-[min(92vw,345px)] flex-col overflow-hidden rounded border border-[#2c2c2c] bg-[#090909]/95 shadow-2xl backdrop-blur-md sm:bottom-16 sm:right-3 sm:top-3">
            <div className="flex items-center justify-between border-b border-[#222222] px-3 py-2.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-neutral-200">
                {inspectedPlanet ? "Planetary Body" : "Asteroid Inspector"}
              </span>
              <div className="flex items-center gap-1.5">
                {!inspectedPlanet && (
                  <button
                    type="button"
                    onClick={() => setShowJson((v) => !v)}
                    className={`rounded-[3px] border px-2 py-0.5 font-mono text-[10px] transition ${
                      showJson
                        ? "border-white bg-white font-semibold text-black"
                        : "border-[#363636] bg-[#141414] text-neutral-300 hover:border-[#5c5c5c] hover:text-white"
                    }`}
                  >
                    JSON
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRightOpen(false)}
                  className={`${BTN_SECONDARY_CLS} p-1`}
                  title="Collapse Inspector"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
              {inspectedPlanet ? (
                <>
                  <div className="rounded-[3px] border border-[#2a2a2a] bg-[#121212] p-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: inspectedPlanet.color }}
                        />
                        <h3 className="text-sm font-semibold text-white">{inspectedPlanet.name}</h3>
                      </div>
                      <span className="font-mono text-[10px] text-neutral-400">
                        {inspectedPlanet.id === "sun" ? "STAR" : "PLANET"}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-neutral-400">{inspectedPlanet.summary?.type}</p>
                  </div>

                  <div className="space-y-1.5 rounded-[3px] border border-[#242424] bg-[#0e0e0e] p-3 font-mono text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-neutral-500">Diameter</span>
                      <span className="text-neutral-200">{inspectedPlanet.summary?.diameterKm}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">Temperature</span>
                      <span className="text-neutral-200">{inspectedPlanet.summary?.temp}</span>
                    </div>
                    {inspectedPlanet.id !== "sun" && (
                      <>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Semi-Major (a)</span>
                          <span className="text-neutral-200">{inspectedPlanet.a.toFixed(4)} AU</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Eccentricity (e)</span>
                          <span className="text-neutral-200">{inspectedPlanet.e.toFixed(4)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Period (per)</span>
                          <span className="text-neutral-200">{inspectedPlanet.per.toFixed(1)} d</span>
                        </div>
                      </>
                    )}
                    {inspectorEphemeris && (
                      <div className="flex justify-between border-t border-[#202020] pt-1.5">
                        <span className="text-neutral-400">Live Helio Dist (r)</span>
                        <span className="text-white">{inspectorEphemeris.rAU.toFixed(4)} AU</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {inspectedPlanet.id !== "sun" && (
                      <button
                        type="button"
                        onClick={() => {
                          setFocusTarget({ type: "planet", id: inspectedPlanet.id });
                          camRef.current.panX = 0;
                          camRef.current.panY = 0;
                        }}
                        className={`${BTN_SECONDARY_CLS} inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs`}
                      >
                        <Crosshair className="h-3.5 w-3.5" />
                        Track {inspectedPlanet.name}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setInspectedPlanet(null);
                        setFocusTarget(null);
                      }}
                      className="rounded-[3px] bg-white px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-neutral-200"
                    >
                      Back to Asteroid Inspector
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {/* Asteroid Identity + Verdict Card */}
                  <div className="space-y-2.5 rounded-[3px] border border-[#2a2a2a] bg-[#121212] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {isCustom || formState._isCustom ? (
                          <input
                            type="text"
                            value={formState.name}
                            onChange={(e) => updateCustomName(e.target.value)}
                            placeholder="Custom Asteroid Name"
                            className="w-full rounded-[3px] border border-[#3a3a3a] bg-[#181818] px-2 py-1 text-xs font-semibold text-white focus:border-white focus:outline-none"
                          />
                        ) : (
                          <h3 className="truncate text-sm font-semibold text-white">
                            {formState.name || "Target Asteroid"}
                          </h3>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                          <span
                            className="rounded-[2px] border border-[#3a3a3a] bg-[#181818] px-1.5 py-0.5 text-neutral-200"
                            title="JPL SBDB orbit class (auto-derived)"
                          >
                            {formState.class || "UNK"} · auto
                          </span>
                          <span className="rounded-[2px] border border-[#2f2f2f] bg-[#141414] px-1.5 py-0.5 text-neutral-400">
                            {Number(formState.neo) === 1 ? "NEO" : "Non-NEO"}
                          </span>
                          {activeElements.hasValidOrbit && activeElements.crossesEarth && (
                            <span className="rounded-[2px] border border-orange-700/80 bg-orange-950/40 px-1.5 py-0.5 text-orange-400">
                              Crosses Earth
                            </span>
                          )}
                          {(isCustom || formState._isCustom) && (
                            <span className="rounded-[2px] border border-[#4a4a4a] bg-[#1c1c1c] px-1.5 py-0.5 text-neutral-200">
                              {isCustom ? "New Draft" : "Custom"}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Verdict Bar */}
                    <div className="border-t border-[#222222] pt-2.5">
                      {activeResult ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5">
                              {displayedPred === 1 ? (
                                <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                              )}
                              <span
                                className={`font-semibold ${
                                  displayedPred === 1 ? "text-red-400" : "text-emerald-400"
                                }`}
                              >
                                {displayedPred === 1 ? "Potentially Hazardous (PHA)" : "Non-Hazardous (Safe)"}
                              </span>
                            </div>
                            <span className="font-mono font-semibold text-white">
                              {(activeResult.probability * 100).toFixed(2)}%
                            </span>
                          </div>
                          <div className="relative h-1.5 w-full overflow-hidden rounded-[2px] bg-[#1e1e1e]">
                            <div
                              className={`h-full transition-all duration-200 ${
                                displayedPred === 1 ? "bg-red-500" : "bg-emerald-500"
                              }`}
                              style={{ width: `${Math.min(100, activeResult.probability * 100)}%` }}
                            />
                            <div
                              className="absolute top-0 h-full w-0.5 bg-white"
                              style={{ left: `${threshold * 100}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-neutral-400">
                          Click <span className="font-medium text-white">Predict PHA Risk</span> or edit values below.
                        </p>
                      )}
                    </div>

                    {/* Live Threshold Slider */}
                    <div className="space-y-1 border-t border-[#222222] pt-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-neutral-400">Decision Threshold</span>
                        <span className="font-mono tabular-nums font-semibold text-white">
                          {threshold.toFixed(3)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.01"
                        max="0.999"
                        step="0.001"
                        value={threshold}
                        onChange={(e) => setThreshold(Number(e.target.value))}
                        className="w-full accent-white"
                      />
                    </div>

                    {/* Predict / Add to Dataset Actions */}
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {isCustom && (
                        <button
                          type="button"
                          onClick={() => commitCustomToDataset(formState)}
                          className={`flex-1 py-1.5 text-[11px] font-medium ${BTN_ACTION_CLS}`}
                        >
                          Add to Dataset
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handlePredictCurrent}
                        disabled={loading}
                        className="flex-1 rounded-[3px] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-black shadow-[0_1px_8px_rgba(255,255,255,0.12)] transition hover:bg-neutral-200 disabled:opacity-40"
                      >
                        {loading ? "Scoring..." : isCustom ? "Add & Predict" : "Predict PHA Risk"}
                      </button>
                    </div>
                  </div>

                  {/* Optional JSON Payload Preview */}
                  {showJson && (
                    <pre className="max-h-40 overflow-auto rounded-[3px] border border-[#2c2c2c] bg-[#050505] p-2.5 font-mono text-[10px] text-neutral-300">
                      {JSON.stringify(
                        {
                          ...Object.fromEntries(
                            FEATURE_META.map((f) => [
                              f.key,
                              formState[f.key] === null || formState[f.key] === "" ? null : Number(formState[f.key]),
                            ])
                          ),
                          class: formState.class,
                          threshold,
                        },
                        null,
                        2
                      )}
                    </pre>
                  )}

                  {/* Accordion 1: Manual Orbital Inputs (7 editable features) */}
                  <div className="rounded-[3px] border border-[#242424] bg-[#0e0e0e]">
                    <button
                      type="button"
                      onClick={() => setManualOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-neutral-300"
                    >
                      <span>Orbital Inputs (Editable)</span>
                      {manualOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                    {manualOpen && (
                      <div className="space-y-2 border-t border-[#1e1e1e] px-3 py-2.5">
                        {!isCustom && !formState._isCustom && (
                          <p className="text-[10px] text-neutral-500">
                            Editing any value creates a new Custom Asteroid draft.
                          </p>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          {FEATURE_META.filter((f) => EDITABLE_SET.has(f.key)).map((f) => (
                            <div key={f.key} className="space-y-0.5">
                              <label
                                className="flex items-center justify-between text-[10px] text-neutral-400"
                                title={f.desc}
                              >
                                <span>{f.label}</span>
                                <span className="font-mono text-[9px] text-neutral-500">{f.unit}</span>
                              </label>
                              <input
                                type="number"
                                step={f.step}
                                value={formState[f.key] ?? ""}
                                placeholder="missing"
                                onChange={(e) =>
                                  updateFeatureField(f.key, e.target.value === "" ? null : e.target.value)
                                }
                                className={`${INPUT_CLS} placeholder:text-neutral-600`}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Accordion 2: Auto-Derived Orbital Fields */}
                  <div className="rounded-[3px] border border-[#242424] bg-[#0e0e0e]">
                    <button
                      type="button"
                      onClick={() => setDerivedOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-neutral-300"
                    >
                      <span>Auto-Derived Fields</span>
                      {derivedOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                    {derivedOpen && (
                      <div className="grid grid-cols-2 gap-2 border-t border-[#1e1e1e] px-3 py-2.5">
                        {FEATURE_META.filter((f) => !EDITABLE_SET.has(f.key)).map((f) => (
                          <div key={f.key} className="space-y-0.5">
                            <label className="flex items-center justify-between text-[10px] text-neutral-400" title={f.desc}>
                              <span className="flex items-center gap-1">
                                <span>{f.label}</span>
                                <span className="rounded-[2px] border border-[#303030] bg-[#161616] px-1 font-mono text-[8px] uppercase text-neutral-400">
                                  auto
                                </span>
                              </span>
                            </label>
                            <input
                              type="text"
                              readOnly
                              tabIndex={-1}
                              value={formatDerivedDisplay(f.key, formState[f.key])}
                              placeholder="auto"
                              className={READONLY_INPUT_CLS}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Accordion 3: Live Simulation Ephemeris + Focus Buttons */}
                  <div className="rounded-[3px] border border-[#242424] bg-[#0e0e0e]">
                    <button
                      type="button"
                      onClick={() => setEphemerisOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-neutral-300"
                    >
                      <span>Live Ephemeris &amp; Camera</span>
                      {ephemerisOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                    {ephemerisOpen && (
                      <div className="space-y-2 border-t border-[#1e1e1e] px-3 py-2.5 font-mono text-[11px]">
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Sun Distance (r)</span>
                          <span className="text-neutral-200">
                            {inspectorEphemeris ? `${inspectorEphemeris.rAU.toFixed(4)} AU` : "—"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Earth Distance (Δ)</span>
                          <span className="text-neutral-200">
                            {inspectorEphemeris ? `${inspectorEphemeris.earthDistAU.toFixed(4)} AU` : "—"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">Period / Perihelion</span>
                          <span className="text-neutral-200">
                            {activeElements.hasValidOrbit
                              ? `${activeElements.per.toFixed(0)}d · ${activeElements.q.toFixed(2)} AU`
                              : "—"}
                          </span>
                        </div>
                        <div className="flex gap-1.5 pt-1 font-sans">
                          <button
                            type="button"
                            disabled={!activeElements.hasValidOrbit}
                            onClick={() => {
                              const key = isCustom ? "custom_draft" : `row_${formState?._rowIdx}`;
                              setFocusTarget({ type: "asteroid", key });
                              camRef.current.panX = 0;
                              camRef.current.panY = 0;
                              const nextZoom = Math.min(24, Math.max(camRef.current.zoom, 1.8));
                              camRef.current.zoom = nextZoom;
                              setZoomHud(nextZoom);
                            }}
                            className={`${BTN_SECONDARY_CLS} flex-1 inline-flex items-center justify-center gap-1 py-1 text-[11px]`}
                          >
                            <Crosshair className="h-3 w-3" />
                            Track Target
                          </button>
                          <button
                            type="button"
                            onClick={() => resetCamera("3d")}
                            className={`${BTN_SECONDARY_CLS} px-2.5 py-1 text-[11px]`}
                          >
                            Sun
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </aside>
        )}

        {/* ==================== BOTTOM SIMULATION & CAMERA CONTROLS ==================== */}
        <div className="pointer-events-none absolute inset-x-2 bottom-2.5 z-20 flex justify-center sm:bottom-3">
          <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded border border-[#2d2d2d] bg-[#090909]/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-md">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="inline-flex items-center gap-1 rounded-[3px] bg-white px-2.5 py-1 text-[11px] font-semibold text-black transition hover:bg-neutral-200"
              title="Play / Pause (Space)"
            >
              {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span>{isPlaying ? "Pause" : "Play"}</span>
            </button>

            <button
              type="button"
              onClick={() => setSimDirection((d) => (d === 1 ? -1 : 1))}
              className={`${BTN_SECONDARY_CLS} inline-flex items-center gap-1 px-2 py-1 font-mono text-[10px]`}
              title="Reverse / Forward Time"
            >
              {simDirection === -1 ? (
                <>
                  <Rewind className="h-3 w-3 text-amber-400" />
                  <span>Rev</span>
                </>
              ) : (
                <>
                  <FastForward className="h-3 w-3" />
                  <span>Fwd</span>
                </>
              )}
            </button>

            <div className="flex items-center rounded-[3px] border border-[#2d2d2d] bg-[#121212] p-0.5">
              {SPEED_OPTIONS.map((sp) => (
                <button
                  type="button"
                  key={sp.value}
                  onClick={() => setSpeedDaysPerSec(sp.value)}
                  className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] transition ${
                    speedDaysPerSec === sp.value
                      ? "bg-white font-semibold text-black"
                      : "text-neutral-400 hover:text-white"
                  }`}
                >
                  {sp.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                simDaysRef.current = 0;
                setHudSimDays(0);
              }}
              className={`${BTN_SECONDARY_CLS} px-2 py-1 font-mono text-[10px]`}
              title="Reset Simulation Time to J2000"
            >
              t=0
            </button>

            <span className="hidden h-4 w-px bg-[#2a2a2a] sm:inline-block" />

            <button
              type="button"
              onClick={() => setInteractionMode((m) => (m === "rotate" ? "pan" : "rotate"))}
              className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-1 text-[11px] transition ${
                interactionMode === "pan"
                  ? "border-white bg-white font-semibold text-black"
                  : BTN_SECONDARY_CLS
              }`}
              title="Toggle Left-Drag between 3D Rotate and 2D Pan"
            >
              {interactionMode === "pan" ? (
                <>
                  <Move className="h-3 w-3" />
                  <span>Pan</span>
                </>
              ) : (
                <>
                  <Compass className="h-3 w-3" />
                  <span>Rotate</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => resetCamera("3d")}
              className={`${BTN_SECONDARY_CLS} px-2 py-1 font-mono text-[10px]`}
            >
              3D
            </button>
            <button
              type="button"
              onClick={() => resetCamera("top")}
              className={`${BTN_SECONDARY_CLS} px-2 py-1 font-mono text-[10px]`}
            >
              Top
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepZoom(0.75)}
                className={`${BTN_SECONDARY_CLS} p-1`}
                title="Zoom Out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[40px] text-center font-mono tabular-nums text-[10px] text-neutral-300">
                {zoomHud.toFixed(1)}x
              </span>
              <button
                type="button"
                onClick={() => stepZoom(1.33)}
                className={`${BTN_SECONDARY_CLS} p-1`}
                title="Zoom In"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => resetCamera("3d")}
              className={`${BTN_SECONDARY_CLS} inline-flex items-center gap-1 px-2 py-1 text-[10px]`}
              title="Reset Camera & Track Focus"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden sm:inline">Reset</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
