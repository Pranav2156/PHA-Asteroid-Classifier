"""Shared pure orbital mechanics derivation and JPL SBDB orbit-class logic."""

import math
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

SIDEREAL_YEAR_DAYS = 365.25636
REQUIRED_INPUT_FEATURES: List[str] = ["H", "a", "e", "i", "om", "w", "ma"]
DERIVED_FEATURES: List[str] = ["neo", "q", "ad", "n", "per", "class"]


def derive_jpl_orbit_class(
    a: float, q: float, ad: float, e: Optional[float] = None
) -> str:
    """Derive official JPL SBDB orbit-class code from (a, q, ad, e)."""
    if not (math.isfinite(a) and math.isfinite(q) and math.isfinite(ad)):
        return "UNK"

    ecc = e if (e is not None and math.isfinite(e)) else (1.0 - q / a if a > 0 else math.nan)

    # 1. Near-Earth Objects (q < 1.3 AU)
    if q < 1.3:
        if a < 1.0:
            return "IEO" if ad < 0.983 else "ATE"
        return "APO" if q < 1.017 else "AMO"

    # 2. Mars-Crossing & Main Belt
    if a < 3.2 and q < 1.666:
        return "MCA"
    if a < 2.0 and q >= 1.666:
        return "IMB"
    if 2.0 <= a <= 3.2 and q >= 1.666:
        return "MBA"
    if 3.2 < a < 4.6:
        return "OMB"

    # 3. Outer Solar System & Catch-all
    if 4.6 <= a <= 5.5:
        return "TJN" if (math.isfinite(ecc) and ecc < 0.3) else "AST"
    if 5.5 < a <= 30.1:
        return "CEN"
    if a > 30.1:
        return "TNO"
    return "AST"


def derive_orbital_fields(a_val: Any, e_val: Any) -> Dict[str, Any]:
    """Compute derived orbital features exclusively from `a` and `e`."""
    try:
        a = float(a_val)
        e = float(e_val)
    except (TypeError, ValueError):
        return {"q": None, "ad": None, "per": None, "n": None, "neo": None, "class": "UNK"}

    if not (math.isfinite(a) and math.isfinite(e)) or a <= 0.0 or e < 0.0 or e >= 1.0:
        return {"q": None, "ad": None, "per": None, "n": None, "neo": None, "class": "UNK"}

    q = a * (1.0 - e)
    ad = a * (1.0 + e)
    per = SIDEREAL_YEAR_DAYS * (a ** 1.5)
    n = 360.0 / per
    neo = 1 if q < 1.3 else 0
    orbit_class = derive_jpl_orbit_class(a, q, ad, e)

    return {
        "q": q,
        "ad": ad,
        "per": per,
        "n": n,
        "neo": neo,
        "class": orbit_class,
    }


def _derive_jpl_orbit_class_series(
    a: pd.Series, q: pd.Series, ad: pd.Series, e: pd.Series, valid: pd.Series
) -> pd.Series:
    """Vectorized JPL SBDB orbit-class derivation matching derive_jpl_orbit_class()."""
    conditions = [
        valid & (q < 1.3) & (a < 1.0) & (ad < 0.983),
        valid & (q < 1.3) & (a < 1.0) & (ad >= 0.983),
        valid & (q < 1.3) & (a >= 1.0) & (q < 1.017),
        valid & (q < 1.3),
        valid & (a < 3.2) & (q < 1.666),
        valid & (a < 2.0) & (q >= 1.666),
        valid & (a >= 2.0) & (a <= 3.2) & (q >= 1.666),
        valid & (a > 3.2) & (a < 4.6),
        valid & (a >= 4.6) & (a <= 5.5) & (e < 0.3),
        valid & (a >= 4.6) & (a <= 5.5) & (e >= 0.3),
        valid & (a > 5.5) & (a <= 30.1),
        valid & (a > 30.1),
        valid,
    ]
    choices = [
        "IEO",
        "ATE",
        "APO",
        "AMO",
        "MCA",
        "IMB",
        "MBA",
        "OMB",
        "TJN",
        "AST",
        "CEN",
        "TNO",
        "AST",
    ]
    return pd.Series(np.select(conditions, choices, default="UNK"), index=a.index, dtype="object")


def format_derived_warning_counts(counts: Dict[str, int]) -> List[str]:
    warnings: List[str] = []
    for col in ("q", "ad", "per", "n"):
        cnt = counts.get(col, 0)
        if cnt > 0:
            warnings.append(
                f"Provided '{col}' differed from recomputed value in {cnt:,} row(s); using recomputed values from a and e."
            )
    if counts.get("neo", 0) > 0:
        warnings.append(
            f"Provided 'neo' differed from q < 1.3 rule in {counts['neo']:,} row(s); using recomputed values."
        )
    if counts.get("class", 0) > 0:
        warnings.append(
            f"Provided 'class' differed from JPL SBDB derivation in {counts['class']:,} row(s); using recomputed values."
        )
    return warnings


def apply_derived_fields_df(
    df: pd.DataFrame, norm_binary_fn: Any = None, warning_counts: Optional[Dict[str, int]] = None
) -> Tuple[pd.DataFrame, List[str]]:
    """
    Recompute q, ad, per, n, neo, class from `a` and `e` on a DataFrame.
    Returns (updated_df, non_blocking_warnings) if provided CSV columns differ noticeably.
    """
    work = df.copy()
    a = pd.to_numeric(work["a"], errors="coerce")
    e = pd.to_numeric(work["e"], errors="coerce")
    valid = a.notna() & e.notna() & np.isfinite(a) & np.isfinite(e) & (a > 0) & (e >= 0) & (e < 1)

    q_calc = pd.Series(np.nan, index=work.index, dtype=float)
    ad_calc = pd.Series(np.nan, index=work.index, dtype=float)
    per_calc = pd.Series(np.nan, index=work.index, dtype=float)
    n_calc = pd.Series(np.nan, index=work.index, dtype=float)
    neo_calc = pd.Series(np.nan, index=work.index, dtype=float)

    q_calc.loc[valid] = a.loc[valid] * (1.0 - e.loc[valid])
    ad_calc.loc[valid] = a.loc[valid] * (1.0 + e.loc[valid])
    per_calc.loc[valid] = SIDEREAL_YEAR_DAYS * np.power(a.loc[valid], 1.5)
    n_calc.loc[valid] = 360.0 / per_calc.loc[valid]
    neo_calc.loc[valid] = np.where(q_calc.loc[valid] < 1.3, 1.0, 0.0)
    class_calc = _derive_jpl_orbit_class_series(a, q_calc, ad_calc, e, valid)

    local_counts: Dict[str, int] = {}
    checks = [
        ("q", q_calc, 0.005, 0.005),
        ("ad", ad_calc, 0.005, 0.005),
        ("per", per_calc, 1.0, 0.005),
        ("n", n_calc, 0.002, 0.005),
    ]
    for col, calc, abs_tol, rel_tol in checks:
        if col in work.columns:
            prov = pd.to_numeric(work[col], errors="coerce")
            diff = (prov - calc).abs()
            bad = valid & prov.notna() & (diff > abs_tol) & (diff > calc.abs() * rel_tol)
            bad_count = int(bad.sum())
            if bad_count > 0:
                local_counts[col] = local_counts.get(col, 0) + bad_count

    if "neo" in work.columns and norm_binary_fn is not None:
        prov_neo = norm_binary_fn(work["neo"])
        bad_neo = valid & prov_neo.notna() & (prov_neo != neo_calc)
        bad_count = int(bad_neo.sum())
        if bad_count > 0:
            local_counts["neo"] = local_counts.get("neo", 0) + bad_count

    if "class" in work.columns:
        prov_cls = work["class"].fillna("").astype(str).str.strip().str.upper()
        has_cls = (prov_cls != "") & (~prov_cls.isin(["NAN", "NONE", "NULL", "UNK"]))
        bad_cls = valid & has_cls & (prov_cls != class_calc)
        bad_count = int(bad_cls.sum())
        if bad_count > 0:
            local_counts["class"] = local_counts.get("class", 0) + bad_count

    if warning_counts is not None:
        for k, v in local_counts.items():
            warning_counts[k] = warning_counts.get(k, 0) + v

    work["q"] = q_calc
    work["ad"] = ad_calc
    work["per"] = per_calc
    work["n"] = n_calc
    work["neo"] = neo_calc
    work["class"] = class_calc

    return work, format_derived_warning_counts(local_counts)


def build_feature_df_from_7_arrays(
    H: np.ndarray,
    a: np.ndarray,
    e: np.ndarray,
    i: np.ndarray,
    om: np.ndarray,
    w: np.ndarray,
    ma: np.ndarray,
) -> pd.DataFrame:
    """Derive neo, q, ad, per, n, class cleanly in vectorized NumPy from 7 input arrays."""
    valid = np.isfinite(a) & np.isfinite(e) & (a > 0.0) & (e >= 0.0) & (e < 1.0)
    n_rows = len(a)

    q = np.full(n_rows, np.nan, dtype=np.float64)
    ad = np.full(n_rows, np.nan, dtype=np.float64)
    per = np.full(n_rows, np.nan, dtype=np.float64)
    n_val = np.full(n_rows, np.nan, dtype=np.float64)
    neo = np.full(n_rows, np.nan, dtype=np.float64)

    a_v = a[valid]
    e_v = e[valid]
    q_v = a_v * (1.0 - e_v)
    ad_v = a_v * (1.0 + e_v)
    per_v = SIDEREAL_YEAR_DAYS * np.power(a_v, 1.5)
    n_v = 360.0 / per_v

    q[valid] = q_v
    ad[valid] = ad_v
    per[valid] = per_v
    n_val[valid] = n_v
    neo[valid] = np.where(q_v < 1.3, 1.0, 0.0)

    cls_arr = np.select(
        [
            valid & (q < 1.3) & (a < 1.0) & (ad < 0.983),
            valid & (q < 1.3) & (a < 1.0) & (ad >= 0.983),
            valid & (q < 1.3) & (a >= 1.0) & (q < 1.017),
            valid & (q < 1.3),
            valid & (a < 3.2) & (q < 1.666),
            valid & (a < 2.0) & (q >= 1.666),
            valid & (a >= 2.0) & (a <= 3.2) & (q >= 1.666),
            valid & (a > 3.2) & (a < 4.6),
            valid & (a >= 4.6) & (a <= 5.5) & (e < 0.3),
            valid & (a >= 4.6) & (a <= 5.5) & (e >= 0.3),
            valid & (a > 5.5) & (a <= 30.1),
            valid & (a > 30.1),
            valid,
        ],
        ["IEO", "ATE", "APO", "AMO", "MCA", "IMB", "MBA", "OMB", "TJN", "AST", "CEN", "TNO", "AST"],
        default="UNK",
    ).astype(object)

    return pd.DataFrame(
        {
            "neo": neo,
            "H": H,
            "e": e,
            "a": a,
            "q": q,
            "i": i,
            "om": om,
            "w": w,
            "ma": ma,
            "ad": ad,
            "n": n_val,
            "per": per,
            "class": cls_arr,
        }
    )
