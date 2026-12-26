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
  createStarfield,
  keplerianToHeliocentricAU,
  sampleOrbitPath3D,
  buildAsteroidOrbitalElements,
  mapRadialVec,
  mapRadiusAU,
  projectWorldPoint,
} from "../utils/solarSystemData";
import {
  FEATURE_META,
  SAMPLE_CSV_TEXT,
  withDerivedFields,
  formatDerivedDisplay,
  createCustomAsteroid,
} from "../utils/csvAsteroids";
import {
  parseCSVTextToStore,
  parseCSVFileStream,
  collectActiveIndices,
  buildCompactBinaryBatch,
  FLAG_VALID_ORBIT,
  getClassName,
} from "../utils/asteroidStore";
import { WebGLAsteroidRenderer } from "../utils/webglAsteroids";

const ENV_API_URL = (import.meta.env.VITE_API_URL || "").trim();
const API_STORAGE_KEY = "pha_api_base";
const EDITABLE_SET = new Set(EDITABLE_ORBITAL_KEYS);
const MAX_CSV_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB streaming limit (supports 1.6M+ NASA rows)
const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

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

function canUseDirectMlUrl(mlUrl) {
  if (!mlUrl) return false;
  try {
    const parsed = new URL(mlUrl);
    const pageProto = typeof window !== "undefined" ? window.location.protocol : "https:";
    const isLocalMl = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    if (pageProto === "https:" && parsed.protocol !== "https:") return false;
    return parsed.protocol === "https:" || isLocalMl;
  } catch {
    return false;
  }
}

function formatEpochDate(offsetDays) {
  const baseMs = Date.UTC(2026, 0, 1);
  const dt = new Date(baseMs + offsetDays * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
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

/**
 * Zero-allocation hit-tester over columnar TypedArrays (handles 1.6M+ rows cleanly on tap/click).
 */
function pickNearestStoreAsteroid(store, simDays, cam, vp, scaleMode, lx, ly, maxDistPx) {
  if (!store || store.count === 0) return null;
  const cx = vp.width * 0.5 + (cam.panX || 0);
  const cy = vp.height * 0.5 + (cam.panY || 0);
  const yaw = (cam.yawDeg || 0) * DEG_TO_RAD;
  const pitch = (cam.pitchDeg ?? 90) * DEG_TO_RAD;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const tiltFactor = 1 - Math.abs(sinP);
  const usePersp = tiltFactor > 0.02;
  const isBalanced = scaleMode === "balanced";
  const scaleBase = cam.baseScale * cam.zoom;

  const glElems = store.glElems;
  const P = store.P;
  const Q = store.Q;
  const visState = store.visState;
  const maxDistSq = maxDistPx * maxDistPx;

  let bestIdx = -1;
  let bestDistSq = maxDistSq;

  for (let idx = 0; idx < store.count; idx++) {
    if (visState[idx] === 0) continue;

    const gIdx = idx * 4;
    const a = glElems[gIdx];
    const e = glElems[gIdx + 1];
    const ma0 = glElems[gIdx + 2];
    const n = glElems[gIdx + 3];

    let mDeg = (ma0 + ((n * simDays) % 360)) % 360;
    if (mDeg < 0) mDeg += 360;
    const M = mDeg * DEG_TO_RAD;

    let E = e < 0.75 ? M : Math.PI;
    for (let k = 0; k < 4; k++) {
      const f = E - e * Math.sin(E) - M;
      const fp = 1 - e * Math.cos(E);
      E -= f / (fp > 1e-4 ? fp : 1e-4);
    }

    const xv = a * (Math.cos(E) - e);
    const yv = a * Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(E);

    const pIdx = idx * 3;
    let px = xv * P[pIdx] + yv * Q[pIdx];
    let py = xv * P[pIdx + 1] + yv * Q[pIdx + 1];
    let pz = xv * P[pIdx + 2] + yv * Q[pIdx + 2];

    if (isBalanced) {
      const r = Math.hypot(px, py, pz);
      if (r > 1e-5) {
        const fac = Math.pow(r, 0.56) / r;
        px *= fac;
        py *= fac;
        pz *= fac;
      }
    }

    const x1 = px * cosY - py * sinY;
    const y1 = px * sinY + py * cosY;
    const screenYWorld = y1 * sinP + pz * cosP;
    const persp = usePersp
      ? 38 / Math.max(8, 38 - (pz * sinP - y1 * cosP) * tiltFactor)
      : 1;

    const pxPerUnit = scaleBase * persp;
    const sx = cx + x1 * pxPerUnit;
    const sy = cy - screenYWorld * pxPerUnit;

    const dx = sx - lx;
    const dy = sy - ly;
    const d2 = dx * dx + dy * dy;
    if (d2 <= bestDistSq) {
      bestDistSq = d2;
      bestIdx = idx;
    }
  }

  if (bestIdx === -1) return null;
  const score = store.getScore(bestIdx);
  return {
    type: "asteroid",
    rowIdx: bestIdx,
    name: store.getName(bestIdx),
    orbitClass: getClassName(store.classIds[bestIdx]),
    q: store.flags[bestIdx] & FLAG_VALID_ORBIT ? store.q[bestIdx] : null,
    risk: { isScored: score !== null, score },
  };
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

  // -------------------- COLUMNAR DATASET & CLASSIFIER STATE --------------------
  const initialParsed = useMemo(() => parseCSVTextToStore(SAMPLE_CSV_TEXT), []);
  const storeRef = useRef(initialParsed.store);
  const needsFullUploadRef = useRef(true);
  const [storeSeq, setStoreSeq] = useState(0); // bumped on CSV replace or row add/edit/delete/score

  const [datasetCount, setDatasetCount] = useState(() => initialParsed.store.activeCount);
  const [totalFileRows, setTotalFileRows] = useState(() => initialParsed.store.count);
  const [csvFile, setCsvFile] = useState(null);
  const [csvFileName, setCsvFileName] = useState("sample_asteroids.csv");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [isCustom, setIsCustom] = useState(false);
  const [formState, setFormState] = useState(() => initialParsed.store.getRow(0));
  const [threshold, setThreshold] = useState(0.5);
  const [autoPredict, setAutoPredict] = useState(false);

  const [hasDatasetEdits, setHasDatasetEdits] = useState(false);
  const [activeResult, setActiveResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchProgress, setBatchProgress] = useState(null); // { scored, total, pct, batchNum, totalBatches }
  const [parseProgress, setParseProgress] = useState(null); // { rowsParsed, pct } while streaming large CSV
  const [errorMsg, setErrorMsg] = useState("");
  const [csvWarning, setCsvWarning] = useState(() => initialParsed.warning || "");
  const [showJson, setShowJson] = useState(false);

  const fileInputRef = useRef(null);
  const streamAbortRef = useRef(null);
  const batchAbortRef = useRef(null);

  // -------------------- EXPLORER PANELS & CAMERA STATE --------------------
  const [leftTab, setLeftTab] = useState("catalog");
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [popFilter, setPopFilter] = useState("all");
  const [catalogLimit, setCatalogLimit] = useState(200);
  const [catalogState, setCatalogState] = useState({
    filteredValidTotal: initialParsed.store.count,
    catalogMatchTotal: initialParsed.store.count,
    previewItems: [],
  });

  const [scaleMode, setScaleMode] = useState("balanced");
  const [showPlanetOrbits, setShowPlanetOrbits] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showDatasetOrbits, setShowDatasetOrbits] = useState(false);

  // Right inspector accordions & focus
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
  const [interactionMode, setInteractionMode] = useState("rotate");
  const [focusTarget, setFocusTarget] = useState(null);
  const camRef = useRef({
    yawDeg: -26,
    pitchDeg: 46,
    panX: 0,
    panY: 0,
    zoom: 1.0,
  });

  // 3-layer Canvas & WebGL refs
  const bgCanvasRef = useRef(null);
  const glCanvasRef = useRef(null);
  const fgCanvasRef = useRef(null);
  const glRendererRef = useRef(null);
  const viewportRef = useRef({ width: 1200, height: 800 });
  const hitTargetsRef = useRef([]);
  const activePointersRef = useRef(new Map());
  const gestureStartRef = useRef(null);
  const pinchStateRef = useRef(null);

  // Debounce search so typing across 1.6M rows stays instant
  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
      setCatalogLimit(200);
    }, 150);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  // Cleanup any in-flight streams on unmount
  useEffect(() => {
    return () => {
      if (streamAbortRef.current) streamAbortRef.current.abort();
      if (batchAbortRef.current) batchAbortRef.current.abort();
    };
  }, []);

  // -------------------- INITIALIZE WEBGL LAYER --------------------
  useEffect(() => {
    const glCanvas = glCanvasRef.current;
    if (!glCanvas) return undefined;
    try {
      const renderer = new WebGLAsteroidRenderer(glCanvas);
      glRendererRef.current = renderer;
      renderer.uploadGeometry(storeRef.current);
      return () => {
        renderer.destroy();
        glRendererRef.current = null;
      };
    } catch {
      glRendererRef.current = null;
      return undefined;
    }
  }, []);

  // -------------------- RECOMPUTE FILTERED VISIBILITY & SYNC WEBGL --------------------
  useEffect(() => {
    const store = storeRef.current;
    const summary = store.recomputeVisibility({
      searchQuery: debouncedSearch,
      popFilter,
      threshold,
      catalogLimit,
    });
    setCatalogState(summary);

    const gl = glRendererRef.current;
    if (gl) {
      if (needsFullUploadRef.current || gl.count !== store.count) {
        gl.uploadGeometry(store);
        needsFullUploadRef.current = false;
      } else {
        gl.uploadStateOnly(store);
      }
    }
  }, [debouncedSearch, popFilter, threshold, catalogLimit, storeSeq]);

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
          storeRef.current.setScore(rowIdx, data.probability);
          setStoreSeq((s) => s + 1);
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

  const commitCustomToDataset = useCallback((draftObj) => {
    const store = storeRef.current;
    const newRow = withDerivedFields({
      ...draftObj,
      _isCustom: true,
      pha: null,
      name: String(draftObj.name || "").trim() || `Custom Asteroid #${store.count + 1}`,
    });
    const newId = store.appendRow(newRow);
    newRow._rowIdx = newId;
    needsFullUploadRef.current = true;

    setDatasetCount(store.activeCount);
    setTotalFileRows((prev) => prev + 1);
    setHasDatasetEdits(true);
    setIsCustom(false);
    setSelectedIdx(newId);
    setFormState(store.getRow(newId));
    setStoreSeq((s) => s + 1);
    return store.getRow(newId);
  }, []);

  const updateFeatureField = useCallback(
    (key, value) => {
      if (!EDITABLE_SET.has(key) || !formState) return;
      setInspectedPlanet(null);

      if (isCustom) {
        setFormState((prev) => (prev ? withDerivedFields({ ...prev, [key]: value }) : prev));
        return;
      }

      if (formState._isCustom && formState._rowIdx !== null && formState._rowIdx !== undefined) {
        const targetId = formState._rowIdx;
        const nextRow = withDerivedFields({ ...formState, [key]: value });
        const store = storeRef.current;
        store.updateRow(targetId, nextRow);
        if (glRendererRef.current) {
          glRendererRef.current.updateSingleVertex(store, targetId);
        }
        setFormState(nextRow);
        setActiveResult(null);
        setHasDatasetEdits(true);
        setStoreSeq((s) => s + 1);
        return;
      }

      // Detach CSV row into a custom draft cleanly
      setIsCustom(true);
      setActiveResult(null);
      setFormState((prev) =>
        prev
          ? withDerivedFields({
              ...prev,
              _rowIdx: null,
              _isCustom: true,
              pha: null,
              name: "Custom Asteroid",
              [key]: value,
            })
          : prev
      );
    },
    [isCustom, formState]
  );

  const updateCustomName = useCallback(
    (newName) => {
      setFormState((prev) => (prev ? { ...prev, name: newName } : prev));
      if (!isCustom && formState?._isCustom && formState._rowIdx !== null && formState._rowIdx !== undefined) {
        storeRef.current.updateNameOnly(formState._rowIdx, newName);
        setHasDatasetEdits(true);
        setStoreSeq((s) => s + 1);
      }
    },
    [isCustom, formState]
  );

  const selectAsteroid = useCallback(
    (rowIdx) => {
      const store = storeRef.current;
      if (rowIdx < 0 || rowIdx >= store.count || store.isDeleted(rowIdx)) return;
      const item = store.getRow(rowIdx);
      setInspectedPlanet(null);
      setIsCustom(false);
      setSelectedIdx(rowIdx);
      setFormState(item);

      const prob = store.getScore(rowIdx);
      if (prob !== null) {
        const pred = prob >= threshold ? 1 : 0;
        setActiveResult({
          probability: prob,
          prediction: pred,
          label: pred === 1 ? "PHA (Potentially Hazardous)" : "Non-PHA (Safe)",
          threshold,
        });
      } else if (autoPredict) {
        runSinglePredict(item, rowIdx);
      } else {
        setActiveResult(null);
      }
    },
    [threshold, autoPredict, runSinglePredict]
  );

  const deleteAsteroid = useCallback(
    (rowId, e) => {
      if (e) e.stopPropagation();
      const store = storeRef.current;
      if (!store.deleteRow(rowId)) return;

      setDatasetCount(store.activeCount);
      setTotalFileRows((prev) => Math.max(0, prev - 1));
      setHasDatasetEdits(true);

      if (focusTarget?.type === "asteroid" && focusTarget.rowIdx === rowId) {
        setFocusTarget(null);
      }

      if (store.activeCount === 0) {
        setSelectedIdx(-1);
        setIsCustom(true);
        setFormState(createCustomAsteroid());
        setActiveResult(null);
      } else if (!isCustom && rowId === selectedIdx) {
        let nextIdx = store.findNextActiveIndex(rowId, 1);
        if (nextIdx === -1) nextIdx = store.findNextActiveIndex(rowId, -1);
        if (nextIdx !== -1) {
          selectAsteroid(nextIdx);
        }
      }

      setStoreSeq((s) => s + 1);
    },
    [isCustom, selectedIdx, focusTarget, selectAsteroid]
  );

  const handlePredictCurrent = useCallback(() => {
    if (!formState && !isCustom) return;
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
        pha: null,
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

      const store = storeRef.current;
      let matchIdx = -1;
      for (let idx = 0; idx < Math.min(store.count, 50000); idx++) {
        if (store.isDeleted(idx)) continue;
        if (store.getName(idx) !== restored.name) continue;
        const cand = store.getRow(idx);
        const eq = EDITABLE_ORBITAL_KEYS.every((k) => {
          const a = cand[k];
          const b = restored[k];
          if (a === null || b === null) return (a ?? null) === (b ?? null);
          return Math.abs(Number(a) - Number(b)) < 1e-6;
        });
        if (eq) {
          matchIdx = idx;
          break;
        }
      }

      setErrorMsg("");
      if (matchIdx !== -1) {
        const matched = store.getRow(matchIdx);
        setIsCustom(false);
        setSelectedIdx(matchIdx);
        setFormState(matched);
        if (store.getScore(matchIdx) === null) {
          store.setScore(matchIdx, item.probability);
          setStoreSeq((s) => s + 1);
        }
        setActiveResult(resultObj);
        setFocusTarget({ type: "asteroid", rowIdx: matchIdx });
      } else {
        setIsCustom(true);
        setFormState({ ...restored, _rowIdx: null, _isCustom: true });
        setActiveResult(resultObj);
        setFocusTarget({ type: "draft" });
      }

      camRef.current.panX = 0;
      camRef.current.panY = 0;
      setRightOpen(true);
      if (typeof window !== "undefined" && window.innerWidth < 1024) {
        setLeftOpen(false);
      }
    },
    [threshold]
  );

  // -------------------- STREAMING CSV UPLOAD (NO ROW LIMIT) --------------------
  const handleFileUpload = async (file) => {
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setErrorMsg("Uploaded CSV exceeds the 2 GB maximum limit.");
      return;
    }

    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
    }
    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
    }
    const controller = new AbortController();
    streamAbortRef.current = controller;

    setCsvFile(file);
    setCsvFileName(file.name);
    setErrorMsg("");
    setCsvWarning("");
    setParseProgress({ rowsParsed: 0, pct: 0 });

    try {
      const parsed = await parseCSVFileStream(file, {
        signal: controller.signal,
        onProgress: (p) => setParseProgress(p),
      });

      if (parsed.aborted) return;

      if (parsed.missingColumns?.length > 0) {
        setErrorMsg(
          `Uploaded CSV is missing required column(s): ${parsed.missingColumns.join(", ")}. Required: ${EDITABLE_ORBITAL_KEYS.join(", ")}.`
        );
        return;
      }

      const nextStore = parsed.store;
      if (!nextStore || nextStore.count === 0) {
        setErrorMsg("Could not find valid rows in the uploaded CSV.");
        return;
      }

      storeRef.current = nextStore;
      needsFullUploadRef.current = true;
      setDatasetCount(nextStore.activeCount);
      setTotalFileRows(nextStore.count);
      setHasDatasetEdits(false);
      setInspectedPlanet(null);
      setFocusTarget(null);
      setCatalogLimit(200);
      setIsCustom(false);

      const firstIdx = nextStore.findFirstActiveIndex();
      setSelectedIdx(firstIdx);
      setFormState(firstIdx !== -1 ? nextStore.getRow(firstIdx) : createCustomAsteroid());
      setActiveResult(null);
      setCsvWarning(parsed.warning || "");
      setStoreSeq((s) => s + 1);
    } catch (err) {
      if (err?.name !== "AbortError") {
        setErrorMsg(`Failed to read CSV file: ${err.message}`);
      }
    } finally {
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
        setParseProgress(null);
      }
    }
  };

  // -------------------- PIPELINED GZIP BINARY BATCH SCORING (50k/batch + DIRECT ML FAST-PATH) --------------------
  const handleBatchPredict = async () => {
    const store = storeRef.current;
    if (store.activeCount === 0) {
      setErrorMsg("No asteroids in the loaded dataset to predict.");
      return;
    }

    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
    }
    const controller = new AbortController();
    batchAbortRef.current = controller;

    setBatchLoading(true);
    setErrorMsg("");

    const activeIndices = collectActiveIndices(store);
    const total = activeIndices.length;
    const BATCH_SIZE = 50000;
    const tasks = [];
    for (let start = 0; start < total; start += BATCH_SIZE) {
      tasks.push({ start, count: Math.min(BATCH_SIZE, total - start) });
    }
    const totalBatches = tasks.length;

    let useDirectMl = canUseDirectMlUrl(health?.mlServiceUrl);
    const directEndpoint = useDirectMl
      ? `${normalizeApiUrl(health.mlServiceUrl)}/predict-batch?threshold=${encodeURIComponent(threshold)}`
      : null;
    const proxyEndpoint = `${resolvedApiBase}/api/predict-batch?threshold=${encodeURIComponent(threshold)}`;

    let nextTaskIdx = 0;
    let completedBatches = 0;
    let completedRows = 0;

    const sendBatch = async (payloadBuf) => {
      if (useDirectMl && directEndpoint) {
        try {
          const directRes = await fetch(directEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: payloadBuf,
            signal: controller.signal,
          });
          if (directRes.ok) {
            return directRes.arrayBuffer();
          }
          // Fall back if ML URL rejected direct request (e.g. cold or proxy error)
          useDirectMl = false;
        } catch (err) {
          if (err?.name === "AbortError") throw err;
          useDirectMl = false;
        }
      }

      const res = await fetch(proxyEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: payloadBuf,
        signal: controller.signal,
      });

      if (!res.ok) {
        let errText = "Batch prediction failed";
        try {
          const errJson = await res.json();
          if (errJson?.error) errText = errJson.error;
        } catch {
          // ignore parse errors
        }
        throw new Error(errText);
      }
      return res.arrayBuffer();
    };

    try {
      setBatchProgress({ scored: 0, total, pct: 0, batchNum: 0, totalBatches });

      const worker = async () => {
        while (!controller.signal.aborted) {
          const myIdx = nextTaskIdx++;
          if (myIdx >= tasks.length) return;
          const { start, count } = tasks[myIdx];

          const batchBuf = await buildCompactBinaryBatch(store, activeIndices, start, count);
          const resBuf = await sendBatch(batchBuf);
          const probs = new Float32Array(resBuf);
          const limit = Math.min(count, probs.length);
          for (let k = 0; k < limit; k++) {
            store.scores[activeIndices[start + k]] = probs[k];
          }

          completedBatches++;
          completedRows += count;
          setBatchProgress({
            scored: completedRows,
            total,
            pct: Math.min(100, Math.round((completedRows / total) * 100)),
            batchNum: completedBatches,
            totalBatches,
          });
          setStoreSeq((s) => s + 1);

          if (!isCustom && selectedIdx >= 0) {
            const curProb = store.getScore(selectedIdx);
            if (curProb !== null) {
              const pred = curProb >= threshold ? 1 : 0;
              setActiveResult({
                probability: curProb,
                prediction: pred,
                label: pred === 1 ? "PHA (Potentially Hazardous)" : "Non-PHA (Safe)",
                threshold,
              });
            }
          }
        }
      };

      const concurrency = Math.min(2, totalBatches);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
    } catch (err) {
      if (err?.name !== "AbortError") {
        setErrorMsg(
          err.message === "Failed to fetch"
            ? `Cannot reach backend at ${resolvedApiBase} (Render free services may take ~30s to wake up).`
            : err.message
        );
      }
    } finally {
      if (batchAbortRef.current === controller) {
        batchAbortRef.current = null;
        setBatchLoading(false);
        setBatchProgress(null);
      }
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

  // -------------------- SOLAR SYSTEM ASSETS --------------------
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

  // -------------------- KEYBOARD SHORTCUTS & 3-CANVAS RESIZE --------------------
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
        const next =
          selectedIdx >= 0
            ? storeRef.current.findNextActiveIndex(selectedIdx, 1)
            : storeRef.current.findFirstActiveIndex();
        if (next !== -1) selectAsteroid(next);
      } else if (e.key === "ArrowLeft") {
        const prev = selectedIdx >= 0 ? storeRef.current.findNextActiveIndex(selectedIdx, -1) : -1;
        if (prev !== -1) selectAsteroid(prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedIdx, selectAsteroid]);

  useEffect(() => {
    const fgCanvas = fgCanvasRef.current;
    const bgCanvas = bgCanvasRef.current;
    const glCanvas = glCanvasRef.current;
    if (!fgCanvas || !bgCanvas || !glCanvas) return undefined;

    const resize = () => {
      const rect = fgCanvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(rect.width * dpr);
      const ph = Math.round(rect.height * dpr);
      for (const c of [bgCanvas, glCanvas, fgCanvas]) {
        c.width = pw;
        c.height = ph;
      }
      viewportRef.current = { width: rect.width, height: rect.height };
    };

    resize();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(resize);
      observer.observe(fgCanvas);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // -------------------- UNIFIED 60 FPS RENDER LOOP (2D BG + WEBGL 1.6M + 2D FG) --------------------
  const renderStateRef = useRef({});
  renderStateRef.current = {
    isPlaying,
    speedDaysPerSec,
    simDirection,
    scaleMode,
    showPlanetOrbits,
    showLabels,
    showDatasetOrbits,
    focusTarget,
    inspectedPlanet,
    activeElements,
    activeOrbitCurve,
    activeResult,
    formState,
    selectedIdx,
    isCustom,
    threshold,
    hoveredTarget,
    catalogState,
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
      const bgCanvas = bgCanvasRef.current;
      const fgCanvas = fgCanvasRef.current;
      const glCanvas = glCanvasRef.current;
      const store = storeRef.current;

      if (bgCanvas && fgCanvas && glCanvas) {
        const vp = viewportRef.current;
        const dpr = fgCanvas.width / Math.max(1, vp.width);
        const rawCam = camRef.current;
        const maxWorldR = s.scaleMode === "balanced" ? mapRadiusAU(32.0, "balanced") : 31.0;
        const baseScale = (Math.min(vp.width, vp.height) * 0.42) / maxWorldR;
        const cam = { ...rawCam, baseScale };

        // Track focused planet or target asteroid across all 3 layers identically
        if (s.focusTarget) {
          let trackVec = null;
          if (s.focusTarget.type === "planet") {
            const foundP = PLANETS.find((p) => p.id === s.focusTarget.id);
            if (foundP) trackVec = keplerianToHeliocentricAU(foundP, simDays);
          } else if (s.focusTarget.type === "asteroid" && s.focusTarget.rowIdx >= 0) {
            const row = store.getRow(s.focusTarget.rowIdx);
            const el = buildAsteroidOrbitalElements(row);
            if (el.hasValidOrbit) trackVec = keplerianToHeliocentricAU(el, simDays);
          } else if (s.activeElements.hasValidOrbit) {
            trackVec = keplerianToHeliocentricAU(s.activeElements, simDays);
          }
          if (trackVec) {
            const mappedTrack = mapRadialVec(trackVec, s.scaleMode);
            const trackedProj = projectWorldPoint(mappedTrack, { ...cam, panX: 0, panY: 0 }, vp);
            cam.panX = vp.width * 0.5 - trackedProj.sx + rawCam.panX;
            cam.panY = vp.height * 0.5 - trackedProj.sy + rawCam.panY;
          }
        }

        // -------- LAYER 1: 2D BACKGROUND (Stars, Rings, Belt Swarm, Orbits) --------
        const bgCtx = bgCanvas.getContext("2d");
        bgCtx.save();
        bgCtx.scale(dpr, dpr);
        bgCtx.fillStyle = "#020202";
        bgCtx.fillRect(0, 0, vp.width, vp.height);

        for (let k = 0; k < starfield.length; k++) {
          const st = starfield[k];
          bgCtx.fillStyle = `rgba(255, 255, 255, ${st.alpha})`;
          bgCtx.fillRect(st.nx * vp.width, st.ny * vp.height, st.r, st.r);
        }

        const ringsAU = s.scaleMode === "balanced" ? SCALE_RINGS_BALANCED : SCALE_RINGS_LINEAR;
        for (const au of ringsAU) {
          const dispR = mapRadiusAU(au, s.scaleMode);
          bgCtx.beginPath();
          bgCtx.strokeStyle = "rgba(255,255,255,0.035)";
          bgCtx.lineWidth = 1;
          const segs = 72;
          for (let idx = 0; idx < segs; idx++) {
            const ang = (TWO_PI * idx) / segs;
            const p = projectWorldPoint({ x: dispR * Math.cos(ang), y: dispR * Math.sin(ang), z: 0 }, cam, vp);
            if (idx === 0) bgCtx.moveTo(p.sx, p.sy);
            else bgCtx.lineTo(p.sx, p.sy);
          }
          bgCtx.closePath();
          bgCtx.stroke();
        }

        if (s.showPlanetOrbits) {
          for (let idx = 0; idx < PLANETS.length; idx++) {
            const pl = PLANETS[idx];
            const isHighlighted = s.inspectedPlanet?.id === pl.id;
            drawProjectedOrbitCurve(
              bgCtx,
              planetOrbitCurves[idx].points,
              s.scaleMode,
              cam,
              vp,
              isHighlighted ? pl.color : pl.orbitColor,
              isHighlighted ? 1.8 : pl.id === "earth" ? 1.35 : 0.95
            );
          }
        }

        if (s.showDatasetOrbits && s.catalogState?.previewItems) {
          const preview = s.catalogState.previewItems;
          const limit = Math.min(preview.length, 64);
          for (let k = 0; k < limit; k++) {
            const item = preview[k];
            if (!s.isCustom && item.idx === s.selectedIdx) continue;
            if (!item._orbitPts) {
              item._orbitPts = sampleOrbitPath3D(buildAsteroidOrbitalElements(store.getRow(item.idx)), 52);
            }
            drawProjectedOrbitCurve(
              bgCtx,
              item._orbitPts,
              s.scaleMode,
              cam,
              vp,
              item.isPha
                ? "rgba(239, 68, 68, 0.28)"
                : item.isNeo
                ? "rgba(249, 115, 22, 0.24)"
                : "rgba(34, 197, 94, 0.18)",
              0.85
            );
          }
        }

        // Selected / Custom Target Orbit Curve (PHA strictly from model prediction; Safe/unscored NEO orange; Non-NEO green)
        const activePred = s.activeResult;
        const isActivePha = Boolean(activePred && activePred.probability >= s.threshold);
        const isActiveNeo = Number(s.formState?.neo) === 1;
        const activeColor = isActivePha
          ? "#ef4444"
          : isActiveNeo || s.activeElements.crossesEarth
          ? "#f97316"
          : "#22c55e";

        if (s.activeElements.hasValidOrbit && s.activeOrbitCurve.length > 0) {
          drawProjectedOrbitCurve(bgCtx, s.activeOrbitCurve, s.scaleMode, cam, vp, activeColor, 1.9);
          const qProj = projectWorldPoint(mapRadialVec(s.activeOrbitCurve[0], s.scaleMode), cam, vp);
          const adProj = projectWorldPoint(
            mapRadialVec(s.activeOrbitCurve[Math.floor(s.activeOrbitCurve.length / 2)], s.scaleMode),
            cam,
            vp
          );
          bgCtx.fillStyle = "rgba(255,255,255,0.65)";
          bgCtx.fillRect(qProj.sx - 2, qProj.sy - 2, 4, 4);
          bgCtx.fillStyle = "rgba(160,160,160,0.55)";
          bgCtx.fillRect(adProj.sx - 1.5, adProj.sy - 1.5, 3, 3);
          if (s.showLabels) {
            bgCtx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
            bgCtx.fillStyle = "rgba(220,220,220,0.7)";
            bgCtx.fillText(`q ${s.activeElements.q.toFixed(2)}`, qProj.sx + 5, qProj.sy - 3);
          }
        }
        bgCtx.restore();

        // -------- LAYER 2: WEBGL GPU POINT CLOUD (ALL 1.6M+ FILTERED ASTEROIDS) --------
        const gl = glRendererRef.current;
        const filteredTotal = s.catalogState?.filteredValidTotal || 0;
        const pointSizeCss = filteredTotal > 50000 ? 1.25 : filteredTotal > 500 ? 1.65 : 2.3;
        const pointAlpha = filteredTotal > 50000 ? 0.48 : filteredTotal > 500 ? 0.78 : 0.94;

        if (gl) {
          gl.render({
            widthPx: glCanvas.width,
            heightPx: glCanvas.height,
            vpWidth: vp.width,
            vpHeight: vp.height,
            dpr,
            simDays,
            balanced: s.scaleMode === "balanced",
            camera: cam,
            pointSizeCss,
            alpha: pointAlpha,
          });
        }

        // -------- LAYER 3: 2D FOREGROUND (Sun, Planets, Target Reticle, Fallback Dots) --------
        const fgCtx = fgCanvas.getContext("2d");
        fgCtx.save();
        fgCtx.scale(dpr, dpr);
        fgCtx.clearRect(0, 0, vp.width, vp.height);

        // Graceful Canvas 2D fallback only if WebGL is unavailable
        if (!gl && store.count > 0) {
          const stride = Math.max(1, Math.ceil(store.count / 12000));
          const sz = filteredTotal > 500 ? 1.5 : 2.1;
          for (let idx = 0; idx < store.count; idx += stride) {
            const st = store.visState[idx];
            if (st === 0) continue;
            const pos = keplerianToHeliocentricAU(
              buildAsteroidOrbitalElements(store.getRow(idx)),
              simDays
            );
            if (!pos) continue;
            const proj = projectWorldPoint(mapRadialVec(pos, s.scaleMode), cam, vp);
            fgCtx.fillStyle = st === 4 ? "#ef4444" : st === 2 ? "#f97316" : "#22c55e";
            fgCtx.fillRect(proj.sx - sz * 0.5, proj.sy - sz * 0.5, sz, sz);
          }
        }

        const hits = [];

        // Sun
        const sunProj = projectWorldPoint({ x: 0, y: 0, z: 0 }, cam, vp);
        const sunR = Math.max(4.5, Math.min(9.5, 5.5 * Math.sqrt(rawCam.zoom)));
        drawSunGlow(fgCtx, sunProj.sx, sunProj.sy, sunR);
        hits.push({
          type: "sun",
          id: "sun",
          name: "Sun",
          sx: sunProj.sx,
          sy: sunProj.sy,
          radius: sunR + 5,
        });
        if (s.showLabels) {
          fgCtx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
          fgCtx.fillStyle = "rgba(254, 240, 138, 0.85)";
          fgCtx.fillText("Sun", sunProj.sx + sunR + 4, sunProj.sy - 4);
        }

        // Planets
        for (const pl of PLANETS) {
          const pos = keplerianToHeliocentricAU(pl, simDays);
          if (!pos) continue;
          const proj = projectWorldPoint(mapRadialVec(pos, s.scaleMode), cam, vp);
          const r = Math.max(2.6, Math.min(11, pl.radius * (0.78 + Math.log10(rawCam.zoom + 1) * 0.45) * proj.scale));
          const isSelectedPlanet = s.inspectedPlanet?.id === pl.id;
          const isHoveredPlanet = s.hoveredTarget?.type === "planet" && s.hoveredTarget.id === pl.id;

          if (pl.hasRings) {
            fgCtx.beginPath();
            fgCtx.ellipse(proj.sx, proj.sy, r * 2.1, r * 0.78, -0.35, 0, Math.PI * 2);
            fgCtx.strokeStyle = "rgba(252, 211, 77, 0.65)";
            fgCtx.lineWidth = 1.4;
            fgCtx.stroke();
          }

          if (isSelectedPlanet || isHoveredPlanet) {
            fgCtx.beginPath();
            fgCtx.arc(proj.sx, proj.sy, r + 5, 0, Math.PI * 2);
            fgCtx.strokeStyle = "#ffffff";
            fgCtx.lineWidth = 1.25;
            fgCtx.stroke();
          }

          fgCtx.beginPath();
          fgCtx.arc(proj.sx, proj.sy, r, 0, Math.PI * 2);
          fgCtx.fillStyle = pl.color;
          fgCtx.fill();

          if (s.showLabels) {
            fgCtx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
            fgCtx.fillStyle = isSelectedPlanet ? "#ffffff" : "rgba(220, 220, 220, 0.85)";
            fgCtx.fillText(pl.name, proj.sx + r + 5, proj.sy + 3);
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

        // Active / Selected Target Asteroid Marker & Label
        if (s.activeElements.hasValidOrbit && !s.inspectedPlanet) {
          const astPos = keplerianToHeliocentricAU(s.activeElements, simDays);
          if (astPos) {
            const proj = projectWorldPoint(mapRadialVec(astPos, s.scaleMode), cam, vp);
            const dotR = 3.0;
            fgCtx.beginPath();
            fgCtx.arc(proj.sx, proj.sy, dotR + 4.5, 0, Math.PI * 2);
            fgCtx.strokeStyle = "#ffffff";
            fgCtx.lineWidth = 1.4;
            fgCtx.stroke();

            fgCtx.beginPath();
            fgCtx.arc(proj.sx, proj.sy, dotR, 0, Math.PI * 2);
            fgCtx.fillStyle = activeColor;
            fgCtx.fill();

            if (s.showLabels && s.formState?.name) {
              fgCtx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
              fgCtx.fillStyle = "#ffffff";
              fgCtx.fillText(s.formState.name, proj.sx + dotR + 6, proj.sy + 4);
            }
          }
        }

        // Hover ring if hovering another asteroid
        if (s.hoveredTarget?.type === "asteroid" && (s.isCustom || s.hoveredTarget.rowIdx !== s.selectedIdx)) {
          const hovRow = store.getRow(s.hoveredTarget.rowIdx);
          const hovEl = buildAsteroidOrbitalElements(hovRow);
          if (hovEl.hasValidOrbit) {
            const hovPos = keplerianToHeliocentricAU(hovEl, simDays);
            if (hovPos) {
              const proj = projectWorldPoint(mapRadialVec(hovPos, s.scaleMode), cam, vp);
              fgCtx.beginPath();
              fgCtx.arc(proj.sx, proj.sy, 6.5, 0, Math.PI * 2);
              fgCtx.strokeStyle = "rgba(255,255,255,0.65)";
              fgCtx.lineWidth = 1.0;
              fgCtx.stroke();
            }
          }
        }

        hitTargetsRef.current = hits;
        fgCtx.restore();
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [starfield, planetOrbitCurves]);

  // -------------------- WHEEL & POINTER INTERACTIONS --------------------
  useEffect(() => {
    const canvas = fgCanvasRef.current;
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

  const getCurrentRenderCamera = useCallback(() => {
    const vp = viewportRef.current;
    const rawCam = camRef.current;
    const maxWorldR = scaleMode === "balanced" ? mapRadiusAU(32.0, "balanced") : 31.0;
    const baseScale = (Math.min(vp.width, vp.height) * 0.42) / maxWorldR;
    const cam = { ...rawCam, baseScale };

    if (focusTarget) {
      let trackVec = null;
      const simDays = simDaysRef.current;
      if (focusTarget.type === "planet") {
        const foundP = PLANETS.find((p) => p.id === focusTarget.id);
        if (foundP) trackVec = keplerianToHeliocentricAU(foundP, simDays);
      } else if (focusTarget.type === "asteroid" && focusTarget.rowIdx >= 0) {
        const el = buildAsteroidOrbitalElements(storeRef.current.getRow(focusTarget.rowIdx));
        if (el.hasValidOrbit) trackVec = keplerianToHeliocentricAU(el, simDays);
      } else if (activeElements.hasValidOrbit) {
        trackVec = keplerianToHeliocentricAU(activeElements, simDays);
      }
      if (trackVec) {
        const mappedTrack = mapRadialVec(trackVec, scaleMode);
        const trackedProj = projectWorldPoint(mappedTrack, { ...cam, panX: 0, panY: 0 }, vp);
        cam.panX = vp.width * 0.5 - trackedProj.sx + rawCam.panX;
        cam.panY = vp.height * 0.5 - trackedProj.sy + rawCam.panY;
      }
    }
    return cam;
  }, [scaleMode, focusTarget, activeElements]);

  const findNearestBody = useCallback(
    (lx, ly, isTouch = false, allowFullStoreScan = true) => {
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
      if (best) return best;

      const store = storeRef.current;
      const vp = viewportRef.current;
      const cam = getCurrentRenderCamera();
      const simDays = simDaysRef.current;

      if (allowFullStoreScan || store.count <= 15000) {
        return pickNearestStoreAsteroid(store, simDays, cam, vp, scaleMode, lx, ly, thresholdPx);
      }
      return null;
    },
    [getCurrentRenderCamera, scaleMode]
  );

  const handlePointerDown = (e) => {
    const canvas = fgCanvasRef.current;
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
    const canvas = fgCanvasRef.current;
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
      const hit = findNearestBody(lx, ly, false, false);
      if (hit) {
        setHoveredTarget({ ...hit, lx, ly });
      } else if (hoveredTarget) {
        setHoveredTarget(null);
      }
    }
  };

  const handlePointerUpOrCancel = (e) => {
    const canvas = fgCanvasRef.current;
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
      const hit = findNearestBody(lx, ly, e.pointerType === "touch", true);
      if (hit) {
        if (hit.type === "asteroid") {
          setInspectedPlanet(null);
          if (hit.rowIdx !== null && hit.rowIdx !== undefined) {
            selectAsteroid(hit.rowIdx);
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
      } else {
        // Clicking empty black space deselects any active asteroid or planet
        setInspectedPlanet(null);
        setFocusTarget(null);
        setIsCustom(false);
        setSelectedIdx(-1);
        setFormState(null);
        setActiveResult(null);
        setHoveredTarget(null);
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

  const store = storeRef.current;
  const hasPrevRow = !isCustom && selectedIdx >= 0 && store.findNextActiveIndex(selectedIdx, -1) !== -1;
  const hasNextRow =
    !isCustom &&
    ((selectedIdx === -1 && store.activeCount > 0) ||
      (selectedIdx >= 0 && store.findNextActiveIndex(selectedIdx, 1) !== -1));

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
              {Math.round(hudSimDays)}d) · {catalogState.filteredValidTotal.toLocaleString()} shown
              <span className="hidden md:inline">
                {" "}· {csvFileName} ({totalFileRows.toLocaleString()} rows)
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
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
            <Server className="hidden h-3 w-3 sm:inline" />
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
            <span className="font-mono text-[10px] opacity-80">
              ({catalogState.catalogMatchTotal.toLocaleString()})
            </span>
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
              {stackStatuses.map((st) => (
                <div key={st.label} className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-neutral-400">
                    <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                    {st.label}
                  </span>
                  <span className={st.textClass}>{st.value}</span>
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
        {/* Streaming CSV / Batch Scoring Progress + Request Error / Warning Banners */}
        {(parseProgress || batchProgress || errorMsg || csvWarning) && (
          <div className="pointer-events-none fixed inset-x-0 top-14 z-30 flex flex-col items-center gap-2 px-3">
            {parseProgress && (
              <div className="pointer-events-auto w-full max-w-md rounded border border-[#3a3a3a] bg-[#0c0c0c]/95 p-2.5 text-xs text-neutral-200 shadow-lg backdrop-blur-md">
                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span>
                    Streaming CSV... {parseProgress.pct}% ({parseProgress.rowsParsed.toLocaleString()} rows)
                  </span>
                  <button
                    type="button"
                    onClick={() => streamAbortRef.current?.abort()}
                    className="rounded-[2px] border border-[#444] px-1.5 py-0.5 text-[10px] text-neutral-300 hover:border-red-600 hover:text-red-300"
                  >
                    Cancel
                  </button>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[2px] bg-[#1e1e1e]">
                  <div
                    className="h-full bg-white transition-all duration-150"
                    style={{ width: `${parseProgress.pct}%` }}
                  />
                </div>
              </div>
            )}

            {batchProgress && (
              <div className="pointer-events-auto w-full max-w-md rounded border border-[#3a3a3a] bg-[#0c0c0c]/95 p-2.5 text-xs text-neutral-200 shadow-lg backdrop-blur-md">
                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span>
                    Scoring batch {batchProgress.batchNum}/{batchProgress.totalBatches} · {batchProgress.pct}% (
                    {batchProgress.scored.toLocaleString()} / {batchProgress.total.toLocaleString()})
                  </span>
                  <button
                    type="button"
                    onClick={() => batchAbortRef.current?.abort()}
                    className="rounded-[2px] border border-[#444] px-1.5 py-0.5 text-[10px] text-neutral-300 hover:border-red-600 hover:text-red-300"
                  >
                    Cancel
                  </button>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[2px] bg-[#1e1e1e]">
                  <div
                    className="h-full bg-white transition-all duration-150"
                    style={{ width: `${batchProgress.pct}%` }}
                  />
                </div>
              </div>
            )}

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

        {/* 3-Layer Synchronized Viewport: 2D Background + WebGL 1.6M Point Cloud + 2D Interactive Foreground */}
        <canvas ref={bgCanvasRef} className="pointer-events-none absolute inset-0 block h-full w-full" />
        <canvas ref={glCanvasRef} className="pointer-events-none absolute inset-0 block h-full w-full" />
        <canvas
          ref={fgCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onContextMenu={(e) => e.preventDefault()}
          className={`absolute inset-0 block h-full w-full touch-none ${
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
                <div className="space-y-2 border-b border-[#222222] bg-[#0c0c0c] p-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={Boolean(parseProgress)}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium ${BTN_ACTION_CLS}`}
                      title="Upload NASA / Custom Asteroid CSV (supports 1.6M+ rows)"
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
                      disabled={batchLoading || Boolean(parseProgress)}
                      className="inline-flex items-center justify-center gap-1 rounded-[3px] bg-white py-1.5 text-[11px] font-semibold text-black transition hover:bg-neutral-200 disabled:opacity-40"
                      title="Score entire CSV dataset via ML model"
                    >
                      {batchLoading
                        ? "Scoring..."
                        : datasetCount > 999999
                        ? `Score (${(datasetCount / 1e6).toFixed(1)}M)`
                        : datasetCount > 9999
                        ? `Score (${(datasetCount / 1000).toFixed(0)}k)`
                        : `Predict (${datasetCount})`}
                    </button>
                  </div>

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
                        onClick={() => {
                          const prev = store.findNextActiveIndex(selectedIdx, -1);
                          if (prev !== -1) selectAsteroid(prev);
                        }}
                        disabled={!hasPrevRow}
                        className={`${BTN_SECONDARY_CLS} p-1`}
                        title="Previous Asteroid (Left Arrow)"
                      >
                        <ChevronLeft className="h-3 w-3" />
                      </button>
                      <span className="min-w-[68px] text-center font-mono tabular-nums text-[10px] text-neutral-300">
                        {isCustom
                          ? "Custom"
                          : selectedIdx >= 0
                          ? `${(selectedIdx + 1).toLocaleString()}/${store.count.toLocaleString()}`
                          : `—/${store.count.toLocaleString()}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const next =
                            selectedIdx >= 0
                              ? store.findNextActiveIndex(selectedIdx, 1)
                              : store.findFirstActiveIndex();
                          if (next !== -1) selectAsteroid(next);
                        }}
                        disabled={!hasNextRow}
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
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search any of 1.6M+ rows..."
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
                        onClick={() => {
                          setPopFilter(tab.id);
                          setCatalogLimit(200);
                        }}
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
                          checked={showDatasetOrbits}
                          onChange={(e) => setShowDatasetOrbits(e.target.checked)}
                          className="accent-white"
                        />
                        <span>Sample orbits</span>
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

                {/* Virtual-Slice Scrollable Catalog */}
                <div className="flex-1 overflow-y-auto p-2">
                  <div className="mb-1 flex items-center justify-between px-1 text-[10px] uppercase tracking-wider text-neutral-500">
                    <span>Matches ({catalogState.catalogMatchTotal.toLocaleString()})</span>
                    <span>Showing {catalogState.previewItems.length.toLocaleString()}</span>
                  </div>
                  {catalogState.previewItems.length === 0 ? (
                    <p className="px-2 py-4 text-center text-xs text-neutral-500">
                      No asteroids match the filter.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {catalogState.previewItems.map((item) => {
                        const isSel = !isCustom && item.idx === selectedIdx && !inspectedPlanet;
                        return (
                          <div
                            key={item.idx}
                            className={`group flex items-center gap-1 rounded-[3px] border pr-1 text-xs transition ${
                              isSel
                                ? "border-white/70 bg-[#1a1a1a] text-white"
                                : "border-transparent bg-[#111111] text-neutral-300 hover:border-[#363636] hover:bg-[#161616]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                selectAsteroid(item.idx);
                                setFocusTarget({ type: "asteroid", rowIdx: item.idx });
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
                                    style={{ backgroundColor: item.color }}
                                  />
                                  <span className="truncate">{item.name}</span>
                                  {item.isCustom && (
                                    <span className="rounded-[2px] border border-[#444] bg-[#1a1a1a] px-1 py-px font-mono text-[8px] uppercase text-neutral-300">
                                      Custom
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-neutral-500">
                                  {item.orbitClass} · a {item.a.toFixed(2)} · q {item.q.toFixed(2)}
                                </div>
                              </div>
                              {item.isScored && (
                                <span className="shrink-0 font-mono text-[10px] text-neutral-300">
                                  {(item.score * 100).toFixed(0)}%
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => deleteAsteroid(item.idx, e)}
                              className="rounded-[2px] p-1 text-neutral-500 opacity-70 transition hover:bg-red-950/40 hover:text-red-400 group-hover:opacity-100"
                              title="Remove from loaded dataset (does not modify CSV file)"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}

                      {catalogState.catalogMatchTotal > catalogState.previewItems.length && (
                        <button
                          type="button"
                          onClick={() => setCatalogLimit((l) => l + 200)}
                          className={`${BTN_SECONDARY_CLS} mt-1 w-full py-1.5 font-mono text-[10px]`}
                        >
                          Show +200 more ({(catalogState.catalogMatchTotal - catalogState.previewItems.length).toLocaleString()} left)
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-[#222222] bg-[#070707] px-3 py-1.5 font-mono text-[10px] text-neutral-400">
                  <span className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                    PHA
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
                    NEO (Safe)
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
                    Non-NEO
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
                {!inspectedPlanet && formState && (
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
              ) : !formState ? (
                <div className="rounded-[3px] border border-[#2a2a2a] bg-[#121212] p-4 text-center space-y-2.5">
                  <p className="text-xs font-medium text-neutral-200">No Object Selected</p>
                  <p className="text-[11px] leading-relaxed text-neutral-400">
                    Click an asteroid or planet on the Solar System, choose one from Catalog, or create a custom asteroid.
                  </p>
                  <button
                    type="button"
                    onClick={startNewAsteroid}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium ${BTN_ACTION_CLS}`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Asteroid
                  </button>
                </div>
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
                          <span
                            className={`rounded-[2px] border px-1.5 py-0.5 ${
                              Number(formState.neo) === 1
                                ? displayedPred === 1
                                  ? "border-red-800/80 bg-red-950/40 text-red-400"
                                  : "border-orange-800/70 bg-orange-950/35 text-orange-300"
                                : "border-[#2f2f2f] bg-[#141414] text-neutral-400"
                            }`}
                          >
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

                    {/* Predict / Add Actions */}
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

                  {/* JSON Payload Preview */}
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

                  {/* Accordion 1: Manual Orbital Inputs */}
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

                  {/* Accordion 3: Live Simulation Ephemeris */}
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
                              setFocusTarget(
                                isCustom ? { type: "draft" } : { type: "asteroid", rowIdx: selectedIdx }
                              );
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
