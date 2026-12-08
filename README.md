# PHA Asteroid Classifier

Full-stack Potentially Hazardous Asteroid (`pha`) classification workbench built with **React + Vite + Tailwind CSS**, **Node.js + Express**, and **Python + FastAPI + scikit-learn**.

> **Live App:** `https://pha-asteroid-classifier-client.onrender.com/` *(replace with your Render Static Site URL)*  
> **Express API:** `https://pha-asteroid-classifier-server.onrender.com`  
> **FastAPI ML Service:** `https://pha-asteroid-classifier-ml-service.onrender.com`  
> *(Free Render backend instances sleep after inactivity and may take ~30–50s to wake up on the first request.)*

---

## Features

- **Single & Custom Asteroid Prediction:**
  - Score an asteroid using 12 orbital parameters (`neo`, `H`, `e`, `a`, `q`, `i`, `om`, `w`, `ma`, `ad`, `n`, `per`).
  - Click **New Asteroid** (or edit an existing CSV row's parameters) to create a custom asteroid and add it to the in-memory **Loaded Asteroids** table without altering any original CSV file.
  - Inspect the raw request JSON (`JSON` toggle) and step through rows with `←` / `→` arrow keys or **Auto-predict**.
- **NASA Asteroid Dataset & Batch CSV Scoring:**
  - Includes a built-in `sample_asteroids.csv` (12 MBA, NEO, and PHA examples) and supports CSV uploads up to **250 MB**.
  - Designed for the NASA JPL Small-Body Database CSV format—ignores extra columns (`id`, `spkid`, `full_name`, `diameter`, `albedo`, `moid`, `sigma_*`, `rms`, etc.) and handles missing values (`SimpleImputer`) and missing/`NaN` `class` codes automatically.
  - Previews up to 25,000 rows in the browser table while allowing full-file batch prediction on the backend.
- **Loaded Asteroids Table:**
  - Search by asteroid name or orbital class, filter by `All` / `NEO Only` / `Predicted PHA`, view predicted probabilities and `PHA` / `Safe` badges, and remove rows from loaded memory without modifying the source CSV.
- **Live Decision Threshold (`0.010` – `0.999`):**
  - Tune the classification cutoff (`probability >= threshold`) in real time to balance false positives vs. missed PHAs—updating the verdict, probability bar marker, and table badges instantly without re-running the model.
- **2D Ecliptic Orbit Projection:**
  - Zoomable vector plot showing Earth (`1.0 AU`), Mars (`1.52 AU`), the Main Asteroid Belt (`2.2–3.2 AU`), and the selected asteroid's oriented orbit ellipse (`q`, `ad`, `i`, `om`, `w`) with an Earth-crossing indicator.
- **Clickable Prediction History:**
  - Persists recent single predictions to MongoDB when `MONGO_URI` is set, or automatically to a local JSON store (`server/data/predictions.json`) with zero database setup.
  - Clicking any card in **Recent Predictions** autofills the asteroid's parameters, verdict, and orbit plot back into the workspace.

---

## Project Structure

```text
PHA-Asteroid-Classifier/
├── client/                  # React + Vite + Tailwind CSS frontend (port 5173)
│   ├── .env.example
│   ├── vite.config.js
│   └── src/components/PHAAsteroidClassifier.jsx
├── server/                  # Express + Multer (+ optional MongoDB) gateway (port 5000)
│   ├── .env.example
│   ├── index.js
│   └── models/Prediction.js
├── ml_service/              # FastAPI + scikit-learn inference service (port 8000)
│   ├── main.py
│   ├── requirements.txt
│   └── models/
│       └── model.pkl        # Trained scikit-learn Pipeline
└── sample_asteroids.csv     # Built-in test CSV (MBA, NEO, PHA examples)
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
