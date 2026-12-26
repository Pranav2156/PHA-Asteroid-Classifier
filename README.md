# PHA Asteroid Classifier

Interactive 3D Solar System Explorer & Potentially Hazardous Asteroid (`pha`) classification workbench built with **React + Vite + Tailwind CSS + WebGL**, **Node.js + Express**, and **Python + FastAPI + scikit-learn**.

> **Live App:** `https://pha-asteroid-classifier-client.onrender.com/` *(replace with your Render Static Site URL)*  
> **Express API:** `https://pha-asteroid-classifier-server.onrender.com`  
> **FastAPI ML Service:** `https://pha-asteroid-classifier-ml-service.onrender.com`  
> *(Free Render backend instances sleep after inactivity and may take ~30–50s to wake up on the first request.)*

---

## Features

- **Interactive 3D Solar System Explorer (Main Interface):**
  - Real-time Keplerian simulation with the Sun, all 8 planets (including Saturn's rings), and loaded dataset asteroids.
  - Supports 3D camera rotation, zooming, panning (`Shift+drag`, right-drag, pan toggle, wheel zoom, and mobile 1-finger orbit / 2-finger pinch-pan), simulation playback controls (`1d/s`–`365d/s`, `Fwd`/`Rev`, `t=0`), `Balanced` vs `True AU` radial scale, `3D` / `Top` camera presets, object tracking, and direct click-to-select on bodies.
- **Scale to 1.6M+ Asteroids & Large NASA CSV Streaming (Up to 2 GB):**
  - Streams CSV uploads via `ReadableStream` into compact columnar TypedArrays (`Float64Array`/`Float32Array`/`Uint8Array` + packed UTF-8 names) and renders filtered asteroids smoothly on the GPU using a custom zero-dependency WebGL 1.0 Keplerian vertex shader (with Canvas 2D fallback).
  - Supports incremental catalog paging (`Show +200 more`), full-dataset search, orbital population filters (`All`, `PHA`, `NEO`, `Safe`), `←` / `→` row stepping, **Auto-predict**, and in-memory row deletion without modifying source CSV files.
- **7 Editable Inputs & JPL SBDB Auto-Derived Orbit Fields:**
  - Only `H`, `a`, `e`, `i`, `om`, `w`, and `ma` are required in CSVs or editable in the inspector; `q`, `ad`, `per`, `n`, `neo`, and JPL SBDB orbit `class` (`IEO`, `ATE`, `APO`, `AMO`, `MCA`, `IMB`, `MBA`, `OMB`, `TJN`, `CEN`, `TNO`, `AST`) are auto-computed on both frontend and backend (with non-blocking notices if CSV values differ noticeably).
  - Editing any CSV row detaches it into a **Custom Asteroid** draft cleanly; **New Asteroid** lets you enter custom parameters and watch the 3D orbit update live.
- **Model-Only Classification & Gzip Binary Batch Scoring:**
  - Asteroid hazard states come strictly from `model.pkl` predictions rather than CSV flags: `Non-NEO` asteroids appear `Green`, `NEO` asteroids stay `Orange` when unscored or predicted `Safe`, and any object predicted `PHA` turns `Red` (including inside the `NEO` filter, which displays both safe/unscored `NEO`s and `PHA` asteroids within `NEO`).
  - Batch scoring (`Score`) packs 7 inputs into gzipped `50,000`-row binary `PHA2` batches (`~1 MB` per batch) with concurrent pipelining and direct FastAPI routing (falling back automatically to Express `/api/predict-batch`), updating Solar System colors live per batch.
- **Live Decision Threshold (`0.010` – `0.999`), Inspector & Server Logs:**
  - Tune the threshold cutoff in real time across the verdict bar, catalog, and Solar System visualization without re-running inference; toggle raw `JSON` payload inspection, monitor Express/Store/Model status, reload `model.pkl`, and click **Logs** (MongoDB or local `server/data/predictions.json`) to restore any prediction onto the canvas.

---

## Project Structure

```text
pha-asteroid-classifier/
├── client/                              # React + Vite + Tailwind + WebGL frontend (port 5173)
│   ├── .env.example
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── components/
│       │   └── SolarSystemExplorer.jsx  # Main 3D Solar System Explorer & classifier UI
│       └── utils/
│           ├── asteroidStore.js         # Columnar TypedArray store, CSV stream parser & PHA2 batch packer
│           ├── csvAsteroids.js          # Sample CSV & form metadata helpers
│           ├── orbital.js               # Pure orbital derivations & JPL SBDB orbit classification
│           ├── solarSystemData.js       # Planet elements, starfield, Kepler & 3D projection math
│           └── webglAsteroids.js        # Zero-dependency WebGL 1.0 Keplerian point-cloud renderer
├── server/                              # Express API gateway (+ optional MongoDB) (port 5000)
│   ├── .env.example
│   ├── index.js                         # /api/predict, /api/predict-batch, /api/predict-csv, health & logs
│   └── models/Prediction.js
├── ml_service/                          # FastAPI + scikit-learn inference service (port 8000)
│   ├── main.py                          # /predict, /predict-batch (PHA2/PHAB), chunked /predict-csv
│   ├── orbital.py                       # Vectorized orbital field derivation & warnings
│   ├── requirements.txt
│   └── models/
│       └── model.pkl                    # Trained scikit-learn Pipeline / estimator
└── sample_asteroids.csv                 # Built-in sample CSV (MBA, NEO, and PHA objects)
```

---

## Run Locally (3 Terminals)

### 1. Python ML Service (port `8000`)
```bash
cd ml_service
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --port 8000 --reload
```
*(If using a custom `.pkl` filename instead of `ml_service/models/model.pkl`, set `MODEL_FILENAME=your_model.pkl`.)*

### 2. Express API Server (port `5000`)
```bash
cd server
cp .env.example .env             # Optional: set MONGO_URI if using MongoDB
npm install
npm run dev
```
*(If MongoDB is not running or `MONGO_URI` is unset, Express automatically uses local JSON persistence at `server/data/predictions.json`.)*

### 3. React Frontend (port `5173`)
```bash
cd client
npm install
npm run dev
```
Open **`http://localhost:5173`** in your browser.

---

## Deploy on Render (3 Services)

1. **FastAPI ML Service (`ml_service/` — Web Service):**
   - **Root Directory:** `ml_service`
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
2. **Express API (`server/` — Web Service):**
   - **Root Directory:** `server`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Environment Variables:**
     - `ML_SERVICE_URL` = your deployed Render ML service URL (e.g. `https://pha-asteroid-classifier-ml-service.onrender.com`)
     - `MONGO_URI` = *(optional)* leave unset to use `server/data/predictions.json`, or set a MongoDB Atlas URI for persistent history across restarts.
3. **React Frontend (`client/` — Static Site):**
   - **Root Directory:** `client`
   - **Build Command:** `npm install && npm run build`
   - **Publish Directory:** `dist`
   - **Environment Variable:**
     - `VITE_API_URL` = your deployed Render Express URL (e.g. `https://pha-asteroid-classifier-server.onrender.com`)
