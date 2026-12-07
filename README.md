# PHA Asteroid Classifier (MERN + FastAPI)

Full-stack web workbench to test and serve a pickled scikit-learn Potentially Hazardous Asteroid (`pha`) classifier with direct CSV uploads, asteroid switching, live threshold tuning, and a 2D orbital visualizer.

## Project Structure

```text
pha-asteroid-classifier/
├── client/                  # React + Vite + Tailwind CSS (port 5173)
├── server/                  # Express + MongoDB + Multer API (port 5000)
├── ml_service/              # FastAPI Python model service (port 8000)
│   ├── main.py
│   ├── requirements.txt
│   └── models/              # <-- DROP YOUR TRAINED model.pkl HERE
└── sample_asteroids.csv     # Test CSV with MBA, NEO, and PHA rows
```

## 1. Add Your Pickled Model

Drop your trained `.pkl` file into:

```text
ml_service/models/model.pkl
```

- Both `pickle.dump` and `joblib.dump` files are supported automatically.
- If your filename is different, either rename it to `model.pkl` or set `MODEL_FILENAME=your_model.pkl` before starting FastAPI.
- If your pickled model/pipeline exposes `feature_names_in_` (standard in scikit-learn >= 1.0), `ml_service/main.py` automatically selects and orders those exact columns from incoming JSON or CSV files. Otherwise it falls back to `DEFAULT_FEATURES` in `ml_service/main.py` (line 32).

## 2. Run All 3 Services

### Terminal 1 — Python ML Service (port 8000)
```bash
cd ml_service
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --port 8000 --reload
```

### Terminal 2 — Express + MongoDB Backend (port 5000)
```bash
cd server
cp .env.example .env             # Optional: set MONGO_URI if using Atlas
npm install
npm run dev
```
*(If MongoDB is not running locally yet, Express automatically falls back to persistent local JSON storage at `server/data/predictions.json` so you can test right away.)*

### Terminal 3 — React Frontend (port 5173)
```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.
