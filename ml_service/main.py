import gzip
import json
import os
import pickle
import struct
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

try:
    from orbital import (
        REQUIRED_INPUT_FEATURES,
        apply_derived_fields_df,
        build_feature_df_from_7_arrays,
        format_derived_warning_counts,
    )
except ImportError:
    from .orbital import (
        REQUIRED_INPUT_FEATURES,
        apply_derived_fields_df,
        build_feature_df_from_7_arrays,
        format_derived_warning_counts,
    )

app = FastAPI(title="PHA Asteroid Classifier ML Service", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ==============================================================================
# MODEL CONFIGURATION — DROP YOUR TRAINED .pkl FILE INTO ml_service/models/
# ==============================================================================
MODEL_DIR = Path(__file__).parent / "models"
MODEL_FILENAME = os.getenv("MODEL_FILENAME", "model.pkl")
MODEL_PATH = MODEL_DIR / MODEL_FILENAME

# Fallback feature order if your pickled model does not store `feature_names_in_`
DEFAULT_FEATURES: List[str] = [
    "neo",
    "H",
    "e",
    "a",
    "q",
    "i",
    "om",
    "w",
    "ma",
    "ad",
    "n",
    "per",
]

CANONICAL_LOWER_MAP: Dict[str, str] = {
    "neo": "neo",
    "h": "H",
    "e": "e",
    "a": "a",
    "q": "q",
    "i": "i",
    "om": "om",
    "w": "w",
    "ma": "ma",
    "ad": "ad",
    "n": "n",
    "per": "per",
    "class": "class",
    "pha": "pha",
    "name": "name",
    "full_name": "full_name",
    "pdes": "pdes",
    "spkid": "spkid",
    "id": "id",
}

model: Any = None
model_load_error: Optional[str] = None


def load_model() -> None:
    """Load the pickled scikit-learn model/pipeline from ml_service/models/."""
    global model, model_load_error
    model = None
    model_load_error = None

    if not MODEL_PATH.exists():
        model_load_error = (
            f"Model file not found at '{MODEL_PATH}'. "
            f"Drop your trained .pkl file into ml_service/models/{MODEL_FILENAME} "
            "and call POST /reload-model (or restart uvicorn)."
        )
        print(f"[WARNING] {model_load_error}")
        return

    try:
        model = joblib.load(MODEL_PATH)
        print(f"[INFO] Loaded model via joblib from {MODEL_PATH}")
        return
    except Exception as joblib_err:
        try:
            with open(MODEL_PATH, "rb") as f:
                model = pickle.load(f)
            print(f"[INFO] Loaded model via pickle from {MODEL_PATH}")
            return
        except Exception as pickle_err:
            model_load_error = (
                f"Failed to load '{MODEL_PATH}'. "
                f"joblib error: {joblib_err} | pickle error: {pickle_err}"
            )
            print(f"[ERROR] {model_load_error}")


def get_expected_features() -> List[str]:
    """Use model.feature_names_in_ if available so column order always matches fit()."""
    if model is not None and hasattr(model, "feature_names_in_"):
        return [str(col) for col in model.feature_names_in_]
    return DEFAULT_FEATURES


def normalize_binary_series(series: pd.Series) -> pd.Series:
    """Convert Y/N, True/False, or numeric strings into 0/1 (preserving NaNs)."""
    if pd.api.types.is_numeric_dtype(series):
        num = pd.to_numeric(series, errors="coerce")
        return num.where(num.isin([0, 1]), np.nan)

    mapping = {
        "y": 1.0,
        "yes": 1.0,
        "true": 1.0,
        "1": 1.0,
        "1.0": 1.0,
        "n": 0.0,
        "no": 0.0,
        "false": 0.0,
        "0": 0.0,
        "0.0": 0.0,
    }
    cleaned = series.astype(str).str.strip().str.lower()
    mapped = cleaned.map(mapping)
    return pd.to_numeric(mapped, errors="coerce")


def canonicalize_columns(df: pd.DataFrame) -> pd.DataFrame:
    """Strip BOM/whitespace and map standard NASA asteroid column names consistently."""
    work = df.copy()
    stripped = [str(c).strip().lstrip("\ufeff") for c in work.columns]
    existing_exact = set(stripped)
    renamed: List[str] = []
    for col in stripped:
        canon = CANONICAL_LOWER_MAP.get(col.lower())
        if canon and (col == canon or canon not in existing_exact):
            renamed.append(canon)
            existing_exact.add(canon)
        else:
            renamed.append(col)
    work.columns = renamed
    # Drop duplicate columns if any resulted from normalization, keeping first
    if work.columns.duplicated().any():
        work = work.loc[:, ~work.columns.duplicated()]
    return work


def prepare_dataframe(
    df: pd.DataFrame, warning_counts: Optional[Dict[str, int]] = None
) -> tuple[pd.DataFrame, List[str]]:
    """
    Validate required input columns (H, a, e, i, om, w, ma), recompute derived
    fields (q, ad, per, n, neo, class) from (a, e), and align columns to model.
    """
    expected = get_expected_features()
    work = canonicalize_columns(df)

    missing = [c for c in REQUIRED_INPUT_FEATURES if c not in work.columns]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Missing required CSV/input columns: {missing}. Required: {REQUIRED_INPUT_FEATURES}",
        )

    work, derived_warnings = apply_derived_fields_df(work, normalize_binary_series, warning_counts)

    X = work[expected].copy()
    for col in X.columns:
        if col != "class":
            X[col] = pd.to_numeric(X[col], errors="coerce").replace([np.inf, -np.inf], np.nan)
        else:
            X[col] = X[col].fillna("UNK").astype(str)

    return X, derived_warnings


def run_inference(X: pd.DataFrame, threshold: float) -> tuple[np.ndarray, np.ndarray]:
    """Return (probabilities, binary_predictions) for a DataFrame X."""
    if model is None:
        raise HTTPException(
            status_code=503,
            detail=model_load_error
            or f"Model not loaded. Place your .pkl at ml_service/models/{MODEL_FILENAME}.",
        )

    if hasattr(model, "predict_proba"):
        probs = np.asarray(model.predict_proba(X)[:, 1], dtype=float)
        probs = np.nan_to_num(probs, nan=0.0, posinf=1.0, neginf=0.0)
        preds = (probs >= threshold).astype(int)
    elif hasattr(model, "decision_function"):
        scores = np.asarray(model.decision_function(X), dtype=float)
        probs = 1.0 / (1.0 + np.exp(-np.clip(scores, -50, 50)))
        preds = (probs >= threshold).astype(int)
    else:
        preds = np.asarray(model.predict(X), dtype=int)
        probs = preds.astype(float)

    return probs, preds


def update_histograms(
    pos_hist: np.ndarray, neg_hist: np.ndarray, probs: np.ndarray, actual_series: pd.Series
) -> None:
    valid_mask = actual_series.isin([0, 1]).to_numpy()
    if not np.any(valid_mask):
        return
    y_true = actual_series.to_numpy()[valid_mask].astype(int)
    y_prob = probs[valid_mask]
    bins = np.clip(np.floor(y_prob * 1000.0 + 1e-9).astype(int), 0, 999)
    pos_hist += np.bincount(bins[y_true == 1], minlength=1000)
    neg_hist += np.bincount(bins[y_true == 0], minlength=1000)


def finalize_histogram_evaluation(
    pos_hist: np.ndarray, neg_hist: np.ndarray, threshold: float
) -> Optional[Dict[str, Any]]:
    """Compute exact confusion counts, 1000-bin probability histograms, and F1-optimal threshold."""
    total_pos = int(pos_hist.sum())
    total_neg = int(neg_hist.sum())
    total = total_pos + total_neg
    if total == 0:
        return None

    # Cumulative counts from threshold bin k..999 for all 1000 bins (0.000..0.999)
    tp_curve = np.cumsum(pos_hist[::-1])[::-1]
    fp_curve = np.cumsum(neg_hist[::-1])[::-1]

    th_idx = int(np.clip(round(float(threshold) * 1000), 0, 999))
    tp = int(tp_curve[th_idx])
    fp = int(fp_curve[th_idx])
    fn = total_pos - tp
    tn = total_neg - fp

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall) / (precision + recall) if (precision + recall) > 0 else 0.0
    accuracy = (tp + tn) / total if total > 0 else 0.0

    # Find F1-optimal threshold across bins 10..999 (0.010..0.999)
    denom_p = tp_curve[10:] + fp_curve[10:]
    p_arr = np.divide(tp_curve[10:], denom_p, out=np.zeros_like(denom_p, dtype=float), where=denom_p > 0)
    r_arr = tp_curve[10:] / total_pos if total_pos > 0 else np.zeros_like(p_arr)
    denom_f1 = p_arr + r_arr
    f1_arr = np.divide(2 * p_arr * r_arr, denom_f1, out=np.zeros_like(denom_f1, dtype=float), where=denom_f1 > 0)

    best_offset = int(np.argmax(f1_arr))
    best_bin = 10 + best_offset
    best_tp = int(tp_curve[best_bin])
    best_fp = int(fp_curve[best_bin])
    best_tn = total_neg - best_fp

    return {
        "total": total,
        "positives": total_pos,
        "negatives": total_neg,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "precision": round(precision, 6),
        "recall": round(recall, 6),
        "f1": round(f1, 6),
        "accuracy": round(accuracy, 6),
        "pos_hist": pos_hist.tolist(),
        "neg_hist": neg_hist.tolist(),
        "best_f1": {
            "threshold": round(best_bin / 1000.0, 3),
            "f1": round(float(f1_arr[best_offset]), 6),
            "precision": round(float(p_arr[best_offset]), 6),
            "recall": round(float(r_arr[best_offset]), 6),
            "accuracy": round(float((best_tp + best_tn) / total), 6) if total > 0 else 0.0,
        },
    }


def extract_display_names(df: pd.DataFrame) -> List[str]:
    """Resolve display names using NASA/JPL identifier priority: name -> full_name -> pdes -> spkid -> id."""
    n_rows = len(df)
    out = pd.Series([""] * n_rows, index=df.index, dtype="object")
    for col in ("name", "full_name", "pdes", "spkid", "id"):
        if col in df.columns:
            vals = df[col].fillna("").astype(str).str.strip()
            vals = vals.replace({"nan": "", "NaN": "", "None": ""})
            missing = out == ""
            out = out.where(~missing, vals)
    fallback = pd.Series([f"Asteroid #{i + 1}" for i in range(n_rows)], index=df.index, dtype="object")
    out = out.where(out != "", fallback)
    return out.tolist()


# Load model at startup (non-fatal if empty so you can verify the stack first)
load_model()


class AsteroidPayload(BaseModel):
    neo: Optional[float] = None
    H: Optional[float] = None
    e: Optional[float] = None
    a: Optional[float] = None
    q: Optional[float] = None
    i: Optional[float] = None
    om: Optional[float] = None
    w: Optional[float] = None
    ma: Optional[float] = None
    ad: Optional[float] = None
    n: Optional[float] = None
    per: Optional[float] = None
    class_code: Optional[str] = None
    name: Optional[str] = None
    pha: Optional[int] = None
    threshold: float = 0.5


@app.get("/")
def root() -> Dict[str, Any]:
    return {
        "service": "pha-asteroid-ml",
        "status": "ok",
        "model_loaded": model is not None,
        "health": "/health",
    }


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "model_loaded": model is not None,
        "model_path": str(MODEL_PATH),
        "expected_features": get_expected_features(),
        "model_type": type(model).__name__ if model is not None else None,
        "error": model_load_error,
    }


@app.post("/reload-model")
def reload_model() -> Dict[str, Any]:
    load_model()
    return health()


@app.post("/predict")
def predict_single(payload: AsteroidPayload) -> Dict[str, Any]:
    row = payload.model_dump()
    threshold = float(row.pop("threshold", 0.5))
    class_code = row.pop("class_code", None)
    if class_code is not None and str(class_code).strip() != "":
        row["class"] = str(class_code).strip()

    df = pd.DataFrame([row])
    X, derived_warnings = prepare_dataframe(df)
    probs, preds = run_inference(X, threshold)

    prob = float(probs[0])
    pred = int(preds[0])
    return {
        "prediction": pred,
        "label": "PHA (Potentially Hazardous)" if pred == 1 else "Non-PHA (Safe)",
        "probability": round(prob, 6),
        "threshold": threshold,
        "features_used": get_expected_features(),
        "warnings": derived_warnings,
    }


@app.post("/predict-csv")
async def predict_csv(
    file: UploadFile = File(...),
    threshold: float = Form(0.5),
    max_results: int = Form(25000),
    response_mode: str = Form("json"),
) -> Any:
    await file.seek(0)
    needed_lower = set(CANONICAL_LOWER_MAP.keys()) | {f.lower() for f in get_expected_features()}
    is_binary = str(response_mode).strip().lower() == "binary"
    chunk_size = 200000

    try:
        reader = pd.read_csv(
            file.file,
            low_memory=False,
            usecols=lambda col: str(col).strip().lstrip("\ufeff").lower() in needed_lower,
            chunksize=chunk_size,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not parse CSV: {exc}")

    prob_chunks: List[np.ndarray] = []
    warning_counts: Dict[str, int] = {}
    pos_hist = np.zeros(1000, dtype=np.int64)
    neg_hist = np.zeros(1000, dtype=np.int64)
    total_count = 0
    pha_detected = 0

    preview_limit = max(1, min(int(max_results), 100000))
    preview_names: List[str] = []
    preview_probs: List[float] = []
    preview_preds: List[int] = []
    preview_actual: List[Optional[int]] = []

    try:
        first_chunk = True
        for chunk in reader:
            if first_chunk:
                first_chunk = False
                if len(chunk.columns) == 0:
                    raise HTTPException(
                        status_code=400,
                        detail="Uploaded CSV does not contain any recognized orbital columns (H, a, e, i, om, w, ma).",
                    )

            chunk = canonicalize_columns(chunk)
            chunk = chunk.dropna(how="all").reset_index(drop=True)
            if chunk.empty:
                continue

            X, _ = prepare_dataframe(chunk, warning_counts)
            probs, preds = run_inference(X, float(threshold))

            total_count += len(chunk)
            pha_detected += int(np.sum(preds == 1))

            actual_series = normalize_binary_series(chunk["pha"]) if "pha" in chunk.columns else None
            if actual_series is not None:
                update_histograms(pos_hist, neg_hist, probs, actual_series)

            if is_binary:
                prob_chunks.append(np.asarray(probs, dtype=np.float32))
            elif len(preview_names) < preview_limit:
                need = preview_limit - len(preview_names)
                take = min(need, len(chunk))
                preview_names.extend(extract_display_names(chunk.iloc[:take]))
                preview_probs.extend(np.round(probs[:take], 6).tolist())
                preview_preds.extend(preds[:take].tolist())
                if actual_series is not None:
                    preview_actual.extend(
                        [int(v) if pd.notna(v) else None for v in actual_series.iloc[:take].tolist()]
                    )
                else:
                    preview_actual.extend([None] * take)

            del chunk, X, probs, preds
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not parse CSV: {exc}")

    if total_count == 0:
        raise HTTPException(status_code=400, detail="Uploaded CSV has no non-empty rows.")

    derived_warnings = format_derived_warning_counts(warning_counts)
    evaluation = finalize_histogram_evaluation(pos_hist, neg_hist, float(threshold))

    if is_binary:
        all_probs = np.concatenate(prob_chunks) if prob_chunks else np.empty(0, dtype=np.float32)
        header_obj = {
            "count": total_count,
            "threshold": float(threshold),
            "pha_detected": pha_detected,
            "features_used": get_expected_features(),
            "warnings": derived_warnings,
            "evaluation": evaluation,
        }
        header_bytes = json.dumps(header_obj).encode("utf-8")
        pad_len = (-len(header_bytes)) % 4
        if pad_len:
            header_bytes += b" " * pad_len
        payload = struct.pack("<I", len(header_bytes)) + header_bytes + all_probs.tobytes()
        return Response(content=payload, media_type="application/octet-stream")

    returned_count = len(preview_names)
    results = [
        {
            "index": idx,
            "name": preview_names[idx],
            "probability": float(preview_probs[idx]),
            "prediction": int(preview_preds[idx]),
            "actual_pha": preview_actual[idx],
        }
        for idx in range(returned_count)
    ]

    return {
        "count": total_count,
        "returned_count": returned_count,
        "truncated": total_count > returned_count,
        "threshold": float(threshold),
        "pha_detected": pha_detected,
        "features_used": get_expected_features(),
        "warnings": derived_warnings,
        "evaluation": evaluation,
        "results": results,
    }


BINARY_NUM_COLS: List[str] = ["neo", "H", "e", "a", "q", "i", "om", "w", "ma", "ad", "n", "per"]
BINARY_CLASS_NAMES = np.array(
    ["UNK", "AMO", "APO", "AST", "ATE", "CEN", "IEO", "IMB", "MBA", "MCA", "OMB", "TJN", "TNO"],
    dtype=object,
)


@app.post("/predict-batch")
async def predict_batch(request: Request, threshold: float = 0.5) -> Response:
    """
    Fast binary-columnar inference endpoint supporting both:
    - "PHA2": 7 Float32 editable inputs [H, a, e, i, om, w, ma] -> vectorized NumPy derivation
    - "PHAB": 12 Float64 columns + Uint8 classIds
    Transparently decompresses gzipped payloads (magic 0x1f 0x8b) for fast WAN / Render uploads.
    """
    raw = await request.body()
    if len(raw) >= 2 and raw[:2] == b"\x1f\x8b":
        try:
            raw = gzip.decompress(raw)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid gzip batch payload: {exc}")

    if len(raw) < 8:
        raise HTTPException(status_code=400, detail="Invalid binary batch header.")

    magic = raw[:4]
    count = struct.unpack("<I", raw[4:8])[0]
    if count == 0:
        return Response(content=b"", media_type="application/octet-stream")

    if magic == b"PHA2":
        expected_len = 8 + count * 28
        if len(raw) != expected_len:
            raise HTTPException(
                status_code=400,
                detail=f"PHA2 payload length mismatch: expected {expected_len}, got {len(raw)}.",
            )
        arrays: List[np.ndarray] = []
        offset = 8
        stride = count * 4
        for _ in range(7):
            arr = np.frombuffer(raw, dtype="<f4", count=count, offset=offset).astype(np.float64)
            if not np.all(np.isfinite(arr)):
                arr = np.where(np.isinf(arr), np.nan, arr)
            arrays.append(arr)
            offset += stride
        df = build_feature_df_from_7_arrays(*arrays)
    elif magic == b"PHAB":
        expected_len = 8 + count * 97
        if len(raw) != expected_len:
            raise HTTPException(
                status_code=400,
                detail=f"Batch payload length mismatch: expected {expected_len}, got {len(raw)}.",
            )

        cols: Dict[str, Any] = {}
        offset = 8
        stride_bytes = count * 8
        for col in BINARY_NUM_COLS:
            arr = np.frombuffer(raw, dtype="<f8", count=count, offset=offset)
            if not np.all(np.isfinite(arr)):
                arr = np.where(np.isinf(arr), np.nan, arr)
            cols[col] = arr
            offset += stride_bytes

        class_ids = np.frombuffer(raw, dtype=np.uint8, count=count, offset=offset)
        safe_ids = np.clip(class_ids, 0, len(BINARY_CLASS_NAMES) - 1)
        cols["class"] = BINARY_CLASS_NAMES[safe_ids]
        df = pd.DataFrame(cols)
    else:
        raise HTTPException(status_code=400, detail="Unsupported binary batch magic header.")

    expected = get_expected_features()
    missing = [c for c in expected if c not in df.columns]
    if missing:
        raise HTTPException(status_code=400, detail=f"Model expects missing feature(s): {missing}")

    X = df[expected]
    probs, _ = run_inference(X, float(threshold))
    return Response(content=np.asarray(probs, dtype="<f4").tobytes(), media_type="application/octet-stream")
