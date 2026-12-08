# PHA Asteroid Classifier (MERN + FastAPI)

Full-stack web workbench to test and serve a pickled scikit-learn Potentially Hazardous Asteroid (`pha`) classifier with direct CSV uploads, asteroid switching, live threshold tuning, and a 2D orbital visualizer.

## Project Structure

```text
pha-asteroid-classifier/
├── render.yaml             # Render Blueprint for server/ + ml_service/
├── client/                 # React + Vite + Tailwind CSS (port 5173)
├── server/                 # Express + Multer (+ optional MongoDB) API (port 5000)
├── ml_service/             # FastAPI Python model service (port 8000)
│   ├── main.py
│   ├── requirements.txt
│   └── models/             # <-- DROP YOUR TRAINED model.pkl HERE
└── sample_asteroids.csv    # Test CSV with MBA, NEO, and PHA rows
```

## 1. Add Your Pickled Model

Drop your trained `.pkl` file into:

```text
ml_service/models/model.pkl
```

- Both `pickle.dump` and `joblib.dump` files are supported automatically.
- If your filename is different, either rename it to `model.pkl` or set `MODEL_FILENAME=your_model.pkl` before starting FastAPI.
- If your pickled model/pipeline exposes `feature_names_in_` (standard in scikit-learn >= 1.0), `ml_service/main.py` automatically selects and orders those exact columns from incoming JSON or CSV files. Otherwise it falls back to `DEFAULT_FEATURES` in `ml_service/main.py`.

## 2. Run Locally (3 Terminals)

### Terminal 1 — Python ML Service (port 8000)
```bash
cd ml_service
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --port 8000 --reload
```

### Terminal 2 — Express Backend (port 5000)
```bash
cd server
cp .env.example .env             # Optional: set MONGO_URI if using MongoDB
npm install
npm run dev
```
*(If MongoDB is not running or `MONGO_URI` is unset, Express automatically uses persistent local JSON storage at `server/data/predictions.json`.)*

### Terminal 3 — React Frontend (port 5173)
```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## 3. Deploy (Render for Backend + GitHub Pages for Client)

### A. Deploy `ml_service/` and `server/` on Render
You can deploy using the included `render.yaml` Blueprint (or create two Web Services manually):

1. **FastAPI ML Service (`ml_service/`):**
   - **Root Directory:** `ml_service`
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
2. **Express API (`server/`):**
   - **Root Directory:** `server`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Environment Variables:**
     - `ML_SERVICE_URL` = your deployed Render ML service URL (e.g. `https://pha-ml-service.onrender.com`)
     - `MONGO_URI` = leave unset to skip MongoDB (uses local JSON store) or set a MongoDB Atlas URI.

### B. Deploy `client/` on GitHub Pages (Manual — No Workflow Needed)
1. In `client/vite.config.js`, replace `enter-repo-name` with your GitHub repository name (e.g. `"/pha-asteroid-classifier/"`).
2. Build with your deployed Render Express URL and publish `client/dist` to a `gh-pages` branch:
   ```bash
   cd client
   VITE_API_URL=https://your-express-api.onrender.com npm run build
   npx gh-pages -d dist
   ```
3. In your GitHub repo, go to **Settings → Pages → Build and deployment → Source**, select **Deploy from a branch**, and pick **`gh-pages`** (`/ (root)`).
*(If you build without `VITE_API_URL`, you can also paste your Render Express URL directly into the API input box in the app header — it saves to `localStorage`.)*
