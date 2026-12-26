import {
  EDITABLE_ORBITAL_KEYS,
  SIDEREAL_YEAR_DAYS,
  deriveJplOrbitClass,
} from "./orbital.js";

export const CLASS_NAMES = [
  "UNK",
  "AMO",
  "APO",
  "AST",
  "ATE",
  "CEN",
  "IEO",
  "IMB",
  "MBA",
  "MCA",
  "OMB",
  "TJN",
  "TNO",
];

const CLASS_TO_ID = Object.fromEntries(CLASS_NAMES.map((c, idx) => [c, idx]));

export const FLAG_NEO = 1;
export const FLAG_PHA_CSV = 2;
export const FLAG_HAS_PHA_CSV = 4;
export const FLAG_IS_CUSTOM = 8;
export const FLAG_VALID_ORBIT = 16;
export const FLAG_DELETED = 32;

const DEG_TO_RAD = Math.PI / 180;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

export function getClassName(id) {
  return CLASS_NAMES[id] || "UNK";
}

export function getClassId(cls) {
  if (!cls) return 0;
  const key = String(cls).trim().toUpperCase();
  return CLASS_TO_ID[key] ?? 0;
}

function parseBinRaw(s) {
  if (!s) return -1;
  const low = s.toLowerCase();
  if (low === "1" || low === "1.0" || low === "y" || low === "yes" || low === "true") return 1;
  if (low === "0" || low === "0.0" || low === "n" || low === "no" || low === "false") return 0;
  return -1;
}

function parseNumRaw(s) {
  if (!s) return NaN;
  const c0 = s.charCodeAt(0);
  // Fast reject NaN/null/none/na text without extra lowercasing when obviously non-numeric
  if ((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122)) {
    const low = s.toLowerCase();
    if (low === "nan" || low === "null" || low === "none" || low === "na") return NaN;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function differsNoticeably(p, c, absTol, relTol) {
  if (!Number.isFinite(p) || !Number.isFinite(c)) return false;
  const d = Math.abs(p - c);
  return d > absTol && d > Math.abs(c) * relTol;
}

function computeBasis(iDeg, omDeg, wDeg, outP, outPIdx, outQ, outQIdx) {
  const i = Number.isFinite(iDeg) ? iDeg * DEG_TO_RAD : 0;
  const om = Number.isFinite(omDeg) ? omDeg * DEG_TO_RAD : 0;
  const w = Number.isFinite(wDeg) ? wDeg * DEG_TO_RAD : 0;

  const cosW = Math.cos(w);
  const sinW = Math.sin(w);
  const cosO = Math.cos(om);
  const sinO = Math.sin(om);
  const cosI = Math.cos(i);
  const sinI = Math.sin(i);

  // Basis vectors P (along perihelion xv) and Q (yv) in 3D heliocentric ecliptic coords
  outP[outPIdx] = cosW * cosO - sinW * cosI * sinO;
  outP[outPIdx + 1] = cosW * sinO + sinW * cosI * cosO;
  outP[outPIdx + 2] = sinW * sinI;

  outQ[outQIdx] = -sinW * cosO - cosW * cosI * sinO;
  outQ[outQIdx + 1] = -sinW * sinO + cosW * cosI * cosO;
  outQ[outQIdx + 2] = cosW * sinI;
}

/**
 * Columnar Structure-of-Arrays (SoA) asteroid store capable of holding 1.6M+ rows
 * in compact TypedArrays + packed UTF-8 name buffer with minimal memory overhead.
 */
export class AsteroidStore {
  constructor(initialCapacity = 1024) {
    const cap = Math.max(64, initialCapacity | 0);
    this.capacity = cap;
    this.count = 0;
    this.activeCount = 0;

    // Exact 64-bit editable inputs
    this.H = new Float64Array(cap);
    this.a = new Float64Array(cap);
    this.e = new Float64Array(cap);
    this.i = new Float64Array(cap);
    this.om = new Float64Array(cap);
    this.w = new Float64Array(cap);
    this.ma = new Float64Array(cap);

    // Auto-derived 32-bit values
    this.q = new Float32Array(cap);
    this.ad = new Float32Array(cap);
    this.n = new Float32Array(cap);
    this.per = new Float32Array(cap);

    // WebGL-ready interleaved attributes:
    // glElems: [a, e, ma0_deg, n_deg_per_day]
    // P: [Px, Py, Pz], Q: [Qx, Qy, Qz]
    this.glElems = new Float32Array(cap * 4);
    this.P = new Float32Array(cap * 3);
    this.Q = new Float32Array(cap * 3);

    this.classIds = new Uint8Array(cap);
    this.flags = new Uint8Array(cap);
    this.scores = new Float32Array(cap);
    this.scores.fill(-1.0);
    this.visState = new Uint8Array(cap);

    // Packed UTF-8 names (avoids allocating 1.6M individual V8 strings)
    this.nameOffsets = new Uint32Array(cap);
    this.nameLens = new Uint16Array(cap);
    this.nameBytes = new Uint8Array(cap * 18);
    this.nameBytesUsed = 0;
  }

  _grow(minCap) {
    const newCap = Math.max(minCap, Math.floor(this.capacity * 1.5));
    const resizeF64 = (arr) => {
      const next = new Float64Array(newCap);
      next.set(arr.subarray(0, this.count));
      return next;
    };
    const resizeF32 = (arr, stride = 1) => {
      const next = new Float32Array(newCap * stride);
      next.set(arr.subarray(0, this.count * stride));
      return next;
    };
    const resizeU8 = (arr, fill = 0) => {
      const next = new Uint8Array(newCap);
      if (fill !== 0) next.fill(fill, this.count);
      next.set(arr.subarray(0, this.count));
      return next;
    };

    this.H = resizeF64(this.H);
    this.a = resizeF64(this.a);
    this.e = resizeF64(this.e);
    this.i = resizeF64(this.i);
    this.om = resizeF64(this.om);
    this.w = resizeF64(this.w);
    this.ma = resizeF64(this.ma);

    this.q = resizeF32(this.q);
    this.ad = resizeF32(this.ad);
    this.n = resizeF32(this.n);
    this.per = resizeF32(this.per);
    this.glElems = resizeF32(this.glElems, 4);
    this.P = resizeF32(this.P, 3);
    this.Q = resizeF32(this.Q, 3);

    this.classIds = resizeU8(this.classIds);
    this.flags = resizeU8(this.flags);
    this.visState = resizeU8(this.visState);

    const nextScores = new Float32Array(newCap);
    nextScores.fill(-1.0);
    nextScores.set(this.scores.subarray(0, this.count));
    this.scores = nextScores;

    const nextOffsets = new Uint32Array(newCap);
    nextOffsets.set(this.nameOffsets.subarray(0, this.count));
    this.nameOffsets = nextOffsets;

    const nextLens = new Uint16Array(newCap);
    nextLens.set(this.nameLens.subarray(0, this.count));
    this.nameLens = nextLens;

    this.capacity = newCap;
  }

  _writeName(idx, nameStr) {
    const encoded = textEncoder.encode(String(nameStr || `Asteroid #${idx + 1}`).slice(0, 512));
    const len = encoded.length;
    if (this.nameBytesUsed + len > this.nameBytes.length) {
      const nextCap = Math.max(this.nameBytes.length * 2, this.nameBytesUsed + len + 65536);
      const nextBuf = new Uint8Array(nextCap);
      nextBuf.set(this.nameBytes.subarray(0, this.nameBytesUsed));
      this.nameBytes = nextBuf;
    }
    const off = this.nameBytesUsed;
    this.nameBytes.set(encoded, off);
    this.nameBytesUsed += len;
    this.nameOffsets[idx] = off;
    this.nameLens[idx] = len;
  }

  pushRaw(nameStr, H, a, e, i, om, w, ma, phaBin, isCustom = false) {
    const idx = this.count;
    if (idx >= this.capacity) {
      this._grow(idx + 1024);
    }
    this.count++;
    this.activeCount++;
    this._writeName(idx, nameStr);
    this._setOrbitalValues(idx, H, a, e, i, om, w, ma, phaBin, isCustom);
    this.scores[idx] = -1.0;
    return idx;
  }

  _setOrbitalValues(idx, H, a, e, i, om, w, ma, phaBin, isCustom) {
    this.H[idx] = H;
    this.a[idx] = a;
    this.e[idx] = e;
    this.i[idx] = i;
    this.om[idx] = om;
    this.w[idx] = w;
    this.ma[idx] = ma;

    let flags = 0;
    if (phaBin === 0 || phaBin === 1) {
      flags |= FLAG_HAS_PHA_CSV;
      if (phaBin === 1) flags |= FLAG_PHA_CSV;
    }
    if (isCustom) flags |= FLAG_IS_CUSTOM;

    const valid = Number.isFinite(a) && Number.isFinite(e) && a > 0 && e >= 0 && e < 1;
    if (valid) {
      flags |= FLAG_VALID_ORBIT;
      const q = a * (1 - e);
      const ad = a * (1 + e);
      const per = SIDEREAL_YEAR_DAYS * Math.pow(a, 1.5);
      const n = 360 / per;
      if (q < 1.3) flags |= FLAG_NEO;

      this.q[idx] = q;
      this.ad[idx] = ad;
      this.per[idx] = per;
      this.n[idx] = n;
      this.classIds[idx] = getClassId(deriveJplOrbitClass(a, q, ad, e));

      const gIdx = idx * 4;
      this.glElems[gIdx] = a;
      this.glElems[gIdx + 1] = e;
      this.glElems[gIdx + 2] = Number.isFinite(ma) ? ma : 0;
      this.glElems[gIdx + 3] = n;
      computeBasis(i, om, w, this.P, idx * 3, this.Q, idx * 3);
    } else {
      this.q[idx] = NaN;
      this.ad[idx] = NaN;
      this.per[idx] = NaN;
      this.n[idx] = NaN;
      this.classIds[idx] = 0;
      const gIdx = idx * 4;
      this.glElems[gIdx] = 0;
      this.glElems[gIdx + 1] = 0;
      this.glElems[gIdx + 2] = 0;
      this.glElems[gIdx + 3] = 0;
    }
    this.flags[idx] = flags;
  }

  appendRow(rowObj) {
    const H = rowObj.H === null || rowObj.H === undefined || rowObj.H === "" ? NaN : Number(rowObj.H);
    const a = rowObj.a === null || rowObj.a === undefined || rowObj.a === "" ? NaN : Number(rowObj.a);
    const e = rowObj.e === null || rowObj.e === undefined || rowObj.e === "" ? NaN : Number(rowObj.e);
    const i = rowObj.i === null || rowObj.i === undefined || rowObj.i === "" ? NaN : Number(rowObj.i);
    const om = rowObj.om === null || rowObj.om === undefined || rowObj.om === "" ? NaN : Number(rowObj.om);
    const w = rowObj.w === null || rowObj.w === undefined || rowObj.w === "" ? NaN : Number(rowObj.w);
    const ma = rowObj.ma === null || rowObj.ma === undefined || rowObj.ma === "" ? NaN : Number(rowObj.ma);
    const phaBin = rowObj.pha === 0 || rowObj.pha === 1 ? rowObj.pha : -1;
    return this.pushRaw(rowObj.name, H, a, e, i, om, w, ma, phaBin, Boolean(rowObj._isCustom));
  }

  updateRow(idx, rowObj) {
    if (idx < 0 || idx >= this.count) return;
    if (rowObj.name !== undefined && rowObj.name !== this.getName(idx)) {
      this._writeName(idx, rowObj.name);
    }
    const toNum = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));
    const phaBin = rowObj.pha === 0 || rowObj.pha === 1 ? rowObj.pha : -1;
    this._setOrbitalValues(
      idx,
      toNum(rowObj.H),
      toNum(rowObj.a),
      toNum(rowObj.e),
      toNum(rowObj.i),
      toNum(rowObj.om),
      toNum(rowObj.w),
      toNum(rowObj.ma),
      phaBin,
      Boolean(rowObj._isCustom)
    );
    // Editing orbital inputs clears stale predicted score
    this.scores[idx] = -1.0;
  }

  updateNameOnly(idx, newName) {
    if (idx < 0 || idx >= this.count) return;
    this._writeName(idx, newName);
  }

  deleteRow(idx) {
    if (idx < 0 || idx >= this.count) return false;
    if (this.flags[idx] & FLAG_DELETED) return false;
    this.flags[idx] |= FLAG_DELETED;
    this.visState[idx] = 0;
    this.activeCount = Math.max(0, this.activeCount - 1);
    return true;
  }

  getName(idx) {
    if (idx < 0 || idx >= this.count) return "";
    const off = this.nameOffsets[idx];
    const len = this.nameLens[idx];
    return textDecoder.decode(this.nameBytes.subarray(off, off + len));
  }

  getRow(idx) {
    if (idx < 0 || idx >= this.count) return null;
    const f = this.flags[idx];
    const valid = Boolean(f & FLAG_VALID_ORBIT);
    const valOrNull = (arr) => (Number.isFinite(arr[idx]) ? arr[idx] : null);
    return {
      _rowIdx: idx,
      _isCustom: Boolean(f & FLAG_IS_CUSTOM),
      name: this.getName(idx),
      class: getClassName(this.classIds[idx]),
      pha: null,
      neo: valid ? (f & FLAG_NEO ? 1 : 0) : null,
      H: valOrNull(this.H),
      a: valOrNull(this.a),
      e: valOrNull(this.e),
      i: valOrNull(this.i),
      om: valOrNull(this.om),
      w: valOrNull(this.w),
      ma: valOrNull(this.ma),
      q: valid ? this.q[idx] : null,
      ad: valid ? this.ad[idx] : null,
      n: valid ? this.n[idx] : null,
      per: valid ? this.per[idx] : null,
    };
  }

  isDeleted(idx) {
    return Boolean(this.flags[idx] & FLAG_DELETED);
  }

  getScore(idx) {
    const s = this.scores[idx];
    return s >= 0 ? s : null;
  }

  setScore(idx, prob) {
    if (idx >= 0 && idx < this.count) {
      this.scores[idx] = Number.isFinite(prob) ? prob : -1.0;
    }
  }

  applyBatchScores(float32Probs, hadEdits = false) {
    if (!hadEdits) {
      const len = Math.min(this.count, float32Probs.length);
      this.scores.set(float32Probs.subarray(0, len));
      return;
    }
    let src = 0;
    for (let idx = 0; idx < this.count && src < float32Probs.length; idx++) {
      if (this.flags[idx] & FLAG_DELETED) continue;
      this.scores[idx] = float32Probs[src++];
    }
  }

  findFirstActiveIndex() {
    for (let idx = 0; idx < this.count; idx++) {
      if (!(this.flags[idx] & FLAG_DELETED)) return idx;
    }
    return -1;
  }

  findNextActiveIndex(fromIdx, step) {
    let idx = fromIdx + step;
    while (idx >= 0 && idx < this.count) {
      if (!(this.flags[idx] & FLAG_DELETED)) return idx;
      idx += step;
    }
    return -1;
  }

  /**
   * Recomputes visibility & risk state across all rows (zero per-row allocation),
   * collecting the top `catalogLimit` matching items for the left catalog UI.
   */
  recomputeVisibility({ searchQuery = "", popFilter = "all", threshold = 0.5, catalogLimit = 200 }) {
    const q = searchQuery.trim().toLowerCase();
    const hasSearch = q.length > 0;
    const count = this.count;

    // Precompute matching class flags for fast search filter (check class string against q once)
    const classMatchesSearch = hasSearch
      ? CLASS_NAMES.map((cls) => cls.toLowerCase().includes(q))
      : null;

    let filteredValidTotal = 0;
    let catalogMatchTotal = 0;
    const previewItems = [];

    for (let idx = 0; idx < count; idx++) {
      const f = this.flags[idx];
      if (f & FLAG_DELETED) {
        this.visState[idx] = 0;
        continue;
      }

      const validOrbit = Boolean(f & FLAG_VALID_ORBIT);
      const score = this.scores[idx];
      const isScored = score >= 0;
      // PHA / Safe classifications strictly come from model predictions (never CSV flags)
      const isPha = isScored && score >= threshold;
      const isSafe = isScored && score < threshold;
      const isNeo = validOrbit && Boolean(f & FLAG_NEO);

      let matchesFilter = true;
      if (popFilter === "pha") matchesFilter = isPha;
      else if (popFilter === "neo") matchesFilter = isNeo;
      else if (popFilter === "safe") matchesFilter = isSafe;

      if (!matchesFilter) {
        this.visState[idx] = 0;
        continue;
      }

      if (hasSearch) {
        const clsId = this.classIds[idx];
        const clsHit = classMatchesSearch[clsId];
        if (!clsHit) {
          const nameLower = this.getName(idx).toLowerCase();
          if (!nameLower.includes(q)) {
            this.visState[idx] = 0;
            continue;
          }
        }
      }

      catalogMatchTotal++;
      if (validOrbit) {
        // 1=unscored non-NEO green, 2=NEO (unscored/safe) orange, 3=predicted Safe non-NEO green, 4=predicted PHA red
        this.visState[idx] = isPha ? 4 : isNeo ? 2 : isScored ? 3 : 1;
        filteredValidTotal++;
        if (previewItems.length < catalogLimit) {
          previewItems.push({
            idx,
            name: this.getName(idx),
            orbitClass: getClassName(this.classIds[idx]),
            a: this.a[idx],
            q: this.q[idx],
            isCustom: Boolean(f & FLAG_IS_CUSTOM),
            isPha,
            isSafe,
            isNeo,
            isScored,
            score: isScored ? score : null,
            color: isPha ? "#ef4444" : isNeo ? "#f97316" : "#22c55e",
          });
        }
      } else {
        this.visState[idx] = 0;
      }
    }

    return {
      filteredValidTotal,
      catalogMatchTotal,
      previewItems,
    };
  }
}

/**
 * Extract only needed column cells from one CSV line using a fast zero-array scan
 * when unquoted, falling back to RFC-4180 quote parsing when quotes exist.
 */
function extractNeededCells(line, neededCols, maxCol, outCells) {
  outCells.fill("");
  if (!line.includes('"')) {
    let start = 0;
    let col = 0;
    const len = line.length;
    while (start <= len && col <= maxCol) {
      const comma = line.indexOf(",", start);
      const end = comma === -1 ? len : comma;
      const slot = neededCols.get(col);
      if (slot !== undefined) {
        outCells[slot] = line.slice(start, end).trim();
      }
      if (comma === -1) break;
      start = comma + 1;
      col++;
    }
    return;
  }

  let field = "";
  let inQuotes = false;
  let col = 0;
  for (let i = 0; i < line.length && col <= maxCol; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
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
      const slot = neededCols.get(col);
      if (slot !== undefined) outCells[slot] = field.trim();
      field = "";
      col++;
    } else {
      field += ch;
    }
  }
  if (col <= maxCol) {
    const slot = neededCols.get(col);
    if (slot !== undefined) outCells[slot] = field.trim();
  }
}

function splitHeaderLine(line) {
  if (!line.includes('"')) return line.split(",").map((s) => s.trim());
  const cells = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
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

function initHeaderMapping(headerLine) {
  const headers = splitHeaderLine(headerLine);
  const exactIndex = new Map();
  const lowerIndex = new Map();
  headers.forEach((h, idx) => {
    const clean = h.trim();
    if (!exactIndex.has(clean)) exactIndex.set(clean, idx);
    const low = clean.toLowerCase();
    if (!lowerIndex.has(low)) lowerIndex.set(low, idx);
  });

  const colIdx = (name) => {
    if (exactIndex.has(name)) return exactIndex.get(name);
    return lowerIndex.get(name.toLowerCase()) ?? -1;
  };

  const missingColumns = EDITABLE_ORBITAL_KEYS.filter((k) => colIdx(k) < 0);
  if (missingColumns.length > 0) {
    return { missingColumns };
  }

  // Slot indices 0..16 for needed cells
  const names = [
    "name", "full_name", "pdes", "spkid", "id",
    "H", "a", "e", "i", "om", "w", "ma",
    "pha", "neo", "q", "ad", "n", "per", "class",
  ];
  const neededCols = new Map();
  let maxCol = 0;
  names.forEach((colName, slotIdx) => {
    const idx = colIdx(colName);
    if (idx >= 0) {
      neededCols.set(idx, slotIdx);
      if (idx > maxCol) maxCol = idx;
    }
  });

  return { missingColumns: [], neededCols, maxCol, slotCount: names.length };
}

function ingestParsedLine(line, store, ctx, cellsBuf, diffStats) {
  if (!line || !line.trim()) return;
  extractNeededCells(line, ctx.neededCols, ctx.maxCol, cellsBuf);

  // Skip all-empty comma rows like `,,,,`
  let anyNonEmpty = false;
  for (let s = 0; s < cellsBuf.length; s++) {
    if (cellsBuf[s] !== "") {
      anyNonEmpty = true;
      break;
    }
  }
  if (!anyNonEmpty && line.replace(/,/g, "").trim() === "") return;

  const rowIdx = store.count;
  const displayName =
    cellsBuf[0] || cellsBuf[1] || cellsBuf[2] || cellsBuf[3] || cellsBuf[4] || `Asteroid #${rowIdx + 1}`;

  const H = parseNumRaw(cellsBuf[5]);
  const a = parseNumRaw(cellsBuf[6]);
  const e = parseNumRaw(cellsBuf[7]);
  const i = parseNumRaw(cellsBuf[8]);
  const om = parseNumRaw(cellsBuf[9]);
  const w = parseNumRaw(cellsBuf[10]);
  const ma = parseNumRaw(cellsBuf[11]);
  const phaBin = parseBinRaw(cellsBuf[12]);

  const idx = store.pushRaw(displayName, H, a, e, i, om, w, ma, phaBin, false);

  // Detect noticeable discrepancies against CSV-provided derived values without large allocations
  if (store.flags[idx] & FLAG_VALID_ORBIT) {
    let rowDiff = null;
    const pQ = parseNumRaw(cellsBuf[14]);
    if (differsNoticeably(pQ, store.q[idx], 0.005, 0.005)) {
      (rowDiff ||= []).push(`q (${cellsBuf[14]} -> ${store.q[idx].toFixed(4)})`);
    }
    const pAd = parseNumRaw(cellsBuf[15]);
    if (differsNoticeably(pAd, store.ad[idx], 0.005, 0.005)) {
      (rowDiff ||= []).push(`ad (${cellsBuf[15]} -> ${store.ad[idx].toFixed(4)})`);
    }
    const pN = parseNumRaw(cellsBuf[16]);
    if (differsNoticeably(pN, store.n[idx], 0.002, 0.005)) {
      (rowDiff ||= []).push(`n (${cellsBuf[16]} -> ${store.n[idx].toFixed(4)})`);
    }
    const pPer = parseNumRaw(cellsBuf[17]);
    if (differsNoticeably(pPer, store.per[idx], 1.0, 0.005)) {
      (rowDiff ||= []).push(`per (${cellsBuf[17]} -> ${store.per[idx].toFixed(2)})`);
    }
    const pNeo = parseBinRaw(cellsBuf[13]);
    const calcNeo = store.flags[idx] & FLAG_NEO ? 1 : 0;
    if (pNeo !== -1 && pNeo !== calcNeo) {
      (rowDiff ||= []).push(`neo (${cellsBuf[13]} -> ${calcNeo})`);
    }
    const pCls = cellsBuf[18] ? cellsBuf[18].toUpperCase() : "";
    const calcCls = getClassName(store.classIds[idx]);
    if (pCls && pCls !== "UNK" && pCls !== calcCls) {
      (rowDiff ||= []).push(`class (${pCls} -> ${calcCls})`);
    }

    if (rowDiff) {
      diffStats.count++;
      if (diffStats.previews.length < 3) {
        diffStats.previews.push(`Row ${rowIdx + 1} (${displayName}): ${rowDiff.join(", ")}`);
      }
    }
  }
}

function formatDiffWarning(diffStats) {
  if (diffStats.count === 0) return "";
  const extra = diffStats.count > 3 ? ` (+${diffStats.count - 3} more)` : "";
  return `Recomputed derived fields from (a, e) on ${diffStats.count.toLocaleString()} row(s) whose CSV values differed noticeably: ${diffStats.previews.join("; ")}${extra}`;
}

export function parseCSVTextToStore(text) {
  const cleanText = text.replace(/^\uFEFF/, "");
  const lines = cleanText.split(/\r?\n/);
  let headerIdx = -1;
  let mapping = null;
  for (let idx = 0; idx < lines.length; idx++) {
    if (!lines[idx].trim()) continue;
    mapping = initHeaderMapping(lines[idx]);
    headerIdx = idx;
    break;
  }
  if (!mapping) {
    return { store: new AsteroidStore(16), warning: "", missingColumns: [] };
  }
  if (mapping.missingColumns.length > 0) {
    return { store: new AsteroidStore(16), warning: "", missingColumns: mapping.missingColumns };
  }

  const estimatedRows = Math.max(16, lines.length - headerIdx);
  const store = new AsteroidStore(estimatedRows);
  const cellsBuf = new Array(mapping.slotCount).fill("");
  const diffStats = { count: 0, previews: [] };

  for (let idx = headerIdx + 1; idx < lines.length; idx++) {
    ingestParsedLine(lines[idx], store, mapping, cellsBuf, diffStats);
  }

  return {
    store,
    warning: formatDiffWarning(diffStats),
    missingColumns: [],
  };
}

/**
 * Stream any CSV File (including 1.6M+ rows / 500MB–1GB+) via WHATWG ReadableStream
 * without materializing the file as one string in memory.
 */
export async function parseCSVFileStream(file, { onProgress, signal } = {}) {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder("utf-8");

  let remainder = "";
  let bytesRead = 0;
  let firstChunk = true;
  let mapping = null;
  let store = null;
  let cellsBuf = null;
  const diffStats = { count: 0, previews: [] };
  let lastYieldTime = performance.now();

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel();
        return { aborted: true };
      }

      const { done, value } = await reader.read();
      if (done) break;

      bytesRead += value.byteLength;
      let text = decoder.decode(value, { stream: true });
      if (firstChunk) {
        firstChunk = false;
        text = text.replace(/^\uFEFF/, "");
      }

      const combined = remainder + text;
      const lines = combined.split(/\r?\n/);
      remainder = lines.pop() ?? "";

      let startLine = 0;
      if (!mapping) {
        while (startLine < lines.length && !lines[startLine].trim()) {
          startLine++;
        }
        if (startLine < lines.length) {
          mapping = initHeaderMapping(lines[startLine]);
          startLine++;
          if (mapping.missingColumns.length > 0) {
            await reader.cancel();
            return { store: null, warning: "", missingColumns: mapping.missingColumns };
          }

          // Estimate total rows from chunk byte ratio so TypedArrays pre-allocate once cleanly
          const remainingInChunk = Math.max(1, lines.length - startLine);
          const estTotal = Math.min(
            2600000,
            Math.max(
              remainingInChunk + 64,
              Math.ceil((file.size / Math.max(1, bytesRead)) * remainingInChunk * 1.06)
            )
          );
          store = new AsteroidStore(estTotal);
          cellsBuf = new Array(mapping.slotCount).fill("");
        }
      }

      if (mapping && store) {
        for (let idx = startLine; idx < lines.length; idx++) {
          ingestParsedLine(lines[idx], store, mapping, cellsBuf, diffStats);

          if ((idx & 8191) === 0 && performance.now() - lastYieldTime > 45) {
            if (onProgress) {
              onProgress({
                rowsParsed: store.count,
                pct: Math.min(99, Math.round((bytesRead / Math.max(1, file.size)) * 100)),
              });
            }
            await new Promise((r) => setTimeout(r, 0));
            if (signal?.aborted) {
              await reader.cancel();
              return { aborted: true };
            }
            lastYieldTime = performance.now();
          }
        }
      }

      if (onProgress) {
        onProgress({
          rowsParsed: store ? store.count : 0,
          pct: Math.min(99, Math.round((bytesRead / Math.max(1, file.size)) * 100)),
        });
      }
      await new Promise((r) => setTimeout(r, 0));
      lastYieldTime = performance.now();
    }

    // Flush trailing decoder buffer + last line
    const tail = remainder + decoder.decode();
    if (tail.trim()) {
      if (!mapping) {
        mapping = initHeaderMapping(tail);
        if (mapping.missingColumns.length > 0) {
          return { store: null, warning: "", missingColumns: mapping.missingColumns };
        }
        store = new AsteroidStore(16);
        cellsBuf = new Array(mapping.slotCount).fill("");
      } else if (store) {
        ingestParsedLine(tail, store, mapping, cellsBuf, diffStats);
      }
    }

    if (!store) {
      return { store: new AsteroidStore(16), warning: "", missingColumns: [] };
    }

    if (onProgress) {
      onProgress({ rowsParsed: store.count, pct: 100 });
    }

    return {
      store,
      warning: formatDiffWarning(diffStats),
      missingColumns: [],
    };
  } catch (err) {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
    throw err;
  }
}

/**
 * Serialize active non-deleted rows in 20,000-row chunks into a Blob
 * (supports 1.6M+ rows without creating one massive JS string).
 */
export function buildCsvBlobFromStore(store) {
  const cols = ["name", "neo", "pha", "H", "a", "e", "i", "om", "w", "ma", "q", "ad", "n", "per", "class"];
  const escapeCell = (val) => {
    if (val === null || val === undefined || val === "") return "";
    const s = String(val);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const parts = [`${cols.join(",")}\n`];
  const chunkLines = [];
  const fmtF = (val) => (Number.isFinite(val) ? String(val) : "");

  for (let idx = 0; idx < store.count; idx++) {
    const f = store.flags[idx];
    if (f & FLAG_DELETED) continue;
    const valid = Boolean(f & FLAG_VALID_ORBIT);
    const neo = valid ? (f & FLAG_NEO ? "1" : "0") : "";
    const pha = f & FLAG_HAS_PHA_CSV ? (f & FLAG_PHA_CSV ? "1" : "0") : "";
    const rowStr = [
      escapeCell(store.getName(idx)),
      neo,
      pha,
      fmtF(store.H[idx]),
      fmtF(store.a[idx]),
      fmtF(store.e[idx]),
      fmtF(store.i[idx]),
      fmtF(store.om[idx]),
      fmtF(store.w[idx]),
      fmtF(store.ma[idx]),
      valid ? fmtF(store.q[idx]) : "",
      valid ? fmtF(store.ad[idx]) : "",
      valid ? fmtF(store.n[idx]) : "",
      valid ? fmtF(store.per[idx]) : "",
      getClassName(store.classIds[idx]),
    ].join(",");

    chunkLines.push(rowStr);
    if (chunkLines.length >= 20000) {
      parts.push(`${chunkLines.join("\n")}\n`);
      chunkLines.length = 0;
    }
  }

  if (chunkLines.length > 0) {
    parts.push(chunkLines.join("\n"));
  }
  return new Blob(parts, { type: "text/csv" });
}

/**
 * Collect all non-deleted asteroid indices once before batch-wise inference.
 */
export function collectActiveIndices(store) {
  const out = new Uint32Array(store.activeCount);
  let w = 0;
  for (let idx = 0; idx < store.count && w < out.length; idx++) {
    if (!(store.flags[idx] & FLAG_DELETED)) {
      out[w++] = idx;
    }
  }
  return w === out.length ? out : out.subarray(0, w);
}

/**
 * Pack a batch slice [start .. start + batchCount) into a column-major Float64 + Uint8
 * binary buffer ("PHAB") containing the exact 13 model input columns (no CSV overhead).
 * Columns order: ["neo", "H", "e", "a", "q", "i", "om", "w", "ma", "ad", "n", "per"] + classIds(u8).
 */
export function buildBinaryBatchBuffer(store, activeIndices, start, batchCount) {
  const colFloatsBytes = 12 * 8 * batchCount;
  const buf = new ArrayBuffer(8 + colFloatsBytes + batchCount);
  const view = new DataView(buf);

  view.setUint8(0, 80); // P
  view.setUint8(1, 72); // H
  view.setUint8(2, 65); // A
  view.setUint8(3, 66); // B
  view.setUint32(4, batchCount, true);

  const cNeo = new Float64Array(buf, 8 + 0 * batchCount * 8, batchCount);
  const cH = new Float64Array(buf, 8 + 1 * batchCount * 8, batchCount);
  const cE = new Float64Array(buf, 8 + 2 * batchCount * 8, batchCount);
  const cA = new Float64Array(buf, 8 + 3 * batchCount * 8, batchCount);
  const cQ = new Float64Array(buf, 8 + 4 * batchCount * 8, batchCount);
  const cI = new Float64Array(buf, 8 + 5 * batchCount * 8, batchCount);
  const cOm = new Float64Array(buf, 8 + 6 * batchCount * 8, batchCount);
  const cW = new Float64Array(buf, 8 + 7 * batchCount * 8, batchCount);
  const cMa = new Float64Array(buf, 8 + 8 * batchCount * 8, batchCount);
  const cAd = new Float64Array(buf, 8 + 9 * batchCount * 8, batchCount);
  const cN = new Float64Array(buf, 8 + 10 * batchCount * 8, batchCount);
  const cPer = new Float64Array(buf, 8 + 11 * batchCount * 8, batchCount);
  const cCls = new Uint8Array(buf, 8 + colFloatsBytes, batchCount);

  for (let k = 0; k < batchCount; k++) {
    const idx = activeIndices[start + k];
    const valid = Boolean(store.flags[idx] & FLAG_VALID_ORBIT);
    const a = store.a[idx];
    const e = store.e[idx];

    cH[k] = store.H[idx];
    cE[k] = e;
    cA[k] = a;
    cI[k] = store.i[idx];
    cOm[k] = store.om[idx];
    cW[k] = store.w[idx];
    cMa[k] = store.ma[idx];
    cCls[k] = store.classIds[idx];

    if (valid) {
      const q = a * (1 - e);
      const ad = a * (1 + e);
      const per = SIDEREAL_YEAR_DAYS * Math.pow(a, 1.5);
      const n = 360 / per;
      cNeo[k] = q < 1.3 ? 1.0 : 0.0;
      cQ[k] = q;
      cAd[k] = ad;
      cN[k] = n;
      cPer[k] = per;
    } else {
      cNeo[k] = NaN;
      cQ[k] = NaN;
      cAd[k] = NaN;
      cN[k] = NaN;
      cPer[k] = NaN;
    }
  }
  return buf;
}

/**
 * Compact 7-column Float32 batch ("PHA2"): sends ONLY [H, a, e, i, om, w, ma] (28 bytes/row,
 * 71% smaller than PHAB) and optionally gzip-compresses via native CompressionStream for fast
 * uploads over Render / WAN.
 */
export async function buildCompactBinaryBatch(store, activeIndices, start, batchCount) {
  const buf = new ArrayBuffer(8 + 7 * 4 * batchCount);
  const view = new DataView(buf);

  view.setUint8(0, 80); // P
  view.setUint8(1, 72); // H
  view.setUint8(2, 65); // A
  view.setUint8(3, 50); // 2
  view.setUint32(4, batchCount, true);

  const cH = new Float32Array(buf, 8 + 0 * batchCount * 4, batchCount);
  const cA = new Float32Array(buf, 8 + 1 * batchCount * 4, batchCount);
  const cE = new Float32Array(buf, 8 + 2 * batchCount * 4, batchCount);
  const cI = new Float32Array(buf, 8 + 3 * batchCount * 4, batchCount);
  const cOm = new Float32Array(buf, 8 + 4 * batchCount * 4, batchCount);
  const cW = new Float32Array(buf, 8 + 5 * batchCount * 4, batchCount);
  const cMa = new Float32Array(buf, 8 + 6 * batchCount * 4, batchCount);

  for (let k = 0; k < batchCount; k++) {
    const idx = activeIndices[start + k];
    cH[k] = store.H[idx];
    cA[k] = store.a[idx];
    cE[k] = store.e[idx];
    cI[k] = store.i[idx];
    cOm[k] = store.om[idx];
    cW[k] = store.w[idx];
    cMa[k] = store.ma[idx];
  }

  if (typeof CompressionStream !== "undefined") {
    try {
      const stream = new Blob([buf]).stream().pipeThrough(new CompressionStream("gzip"));
      return await new Response(stream).arrayBuffer();
    } catch {
      // Fall back cleanly to raw uncompressed buffer
    }
  }
  return buf;
}
