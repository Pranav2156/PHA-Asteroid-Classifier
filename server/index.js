require("dotenv").config();
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const axios = require("axios");
const multer = require("multer");
const FormData = require("form-data");
const Prediction = require("./models/Prediction");

function normalizeServiceUrl(rawUrl, fallback) {
  const trimmed = (rawUrl || fallback || "").trim().replace(/\/+$/, "");
  if (!trimmed) return fallback;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return /^(127\.0\.0\.1|localhost)(:|\/|$)/i.test(trimmed)
    ? `http://${trimmed}`
    : `https://${trimmed}`;
}

const app = express();
const PORT = process.env.PORT || 5000;
const MONGO_URI = (process.env.MONGO_URI || "").trim();
const ML_SERVICE_URL = normalizeServiceUrl(process.env.ML_SERVICE_URL, "http://127.0.0.1:8000");

const DATA_DIR = path.join(__dirname, "data");
const LOCAL_HISTORY_FILE = path.join(DATA_DIR, "predictions.json");
const MAX_HISTORY_ITEMS = 200;

app.use(cors());
app.use(express.json({ limit: "25mb" }));

const csvStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, os.tmpdir()),
  filename: (_req, _file, cb) => {
    const uid = crypto.randomBytes(8).toString("hex");
    cb(null, `pha_upload_${Date.now()}_${uid}.csv`);
  },
});

const upload = multer({
  storage: csvStorage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2 GB CSV limit (supports 1.6M+ NASA dataset)
});

let mongoConnected = false;

function readLocalHistory() {
  try {
    if (!fs.existsSync(LOCAL_HISTORY_FILE)) return [];
    const raw = fs.readFileSync(LOCAL_HISTORY_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalHistory(items) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(LOCAL_HISTORY_FILE, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS), null, 2));
  } catch (err) {
    console.error(`[Store] Failed to write local history: ${err.message}`);
  }
}

let localHistory = readLocalHistory();

function probeTcpPort(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(ok);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function initDatabase() {
  if (!MONGO_URI) {
    console.log(`[Store] Using local JSON persistence (${LOCAL_HISTORY_FILE})`);
    return;
  }

  // Fast pre-check for local MongoDB so missing local mongod doesn't stall or emit ECONNREFUSED warnings
  const localMatch = MONGO_URI.match(/^mongodb:\/\/(?:[^@]+@)?(127\.0\.0\.1|localhost)(?::(\d+))?/i);
  if (localMatch) {
    const host = localMatch[1];
    const port = Number(localMatch[2] || 27017);
    const reachable = await probeTcpPort(host, port);
    if (!reachable) {
      console.log(`[Store] Local MongoDB not running; using JSON persistence (${LOCAL_HISTORY_FILE})`);
      return;
    }
  }

  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 3000 });
    mongoConnected = true;
    console.log(`[MongoDB] Connected to ${MONGO_URI}`);
  } catch (err) {
    mongoConnected = false;
    console.log(`[Store] MongoDB unavailable (${err.message}); using JSON persistence (${LOCAL_HISTORY_FILE})`);
  }
}

initDatabase();

function toNullableNum(val) {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

app.get("/", (_req, res) => {
  res.json({
    service: "pha-asteroid-server",
    status: "ok",
    health: "/api/health",
  });
});

function isTransientMlError(err) {
  const code = err?.code;
  const status = err?.response?.status;
  return (
    code === "ECONNREFUSED" ||
    code === "ECONNRESET" ||
    code === "ECONNABORTED" ||
    code === "ETIMEDOUT" ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

async function withMlRetry(fn, retries = 2, delayMs = 2500) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries && isTransientMlError(err)) {
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// Health check (Express + Store + FastAPI model status)
app.get("/api/health", async (_req, res) => {
  let mlStatus = { reachable: false, model_loaded: false };
  try {
    const { data } = await axios.get(`${ML_SERVICE_URL}/health`, { timeout: 8000 });
    mlStatus = { reachable: true, ...data };
  } catch (err) {
    mlStatus = {
      reachable: false,
      model_loaded: false,
      error: err.message,
    };
  }

  res.json({
    express: "ok",
    mongoConnected,
    storageMode: mongoConnected ? "mongodb" : "local-json",
    mlServiceUrl: ML_SERVICE_URL,
    ml: mlStatus,
  });
});

// Trigger FastAPI model reload after dropping a new .pkl into ml_service/models/
app.post("/api/reload-model", async (_req, res) => {
  try {
    const { data } = await withMlRetry(() =>
      axios.post(`${ML_SERVICE_URL}/reload-model`, {}, { timeout: 30000 })
    );
    res.json(data);
  } catch (err) {
    const status = err.response?.status || 502;
    res.status(status).json({
      error: err.response?.data?.detail || err.message || "Failed to contact ML service",
    });
  }
});

// Single asteroid prediction
app.post("/api/predict", async (req, res) => {
  try {
    const payload = req.body;
    const { data } = await withMlRetry(() =>
      axios.post(`${ML_SERVICE_URL}/predict`, payload, { timeout: 60000 })
    );

    const record = {
      name: payload.name || "Custom Asteroid",
      source: "single",
      features: {
        neo: toNullableNum(payload.neo) ?? 0,
        H: toNullableNum(payload.H),
        e: toNullableNum(payload.e),
        a: toNullableNum(payload.a),
        q: toNullableNum(payload.q),
        i: toNullableNum(payload.i),
        om: toNullableNum(payload.om),
        w: toNullableNum(payload.w),
        ma: toNullableNum(payload.ma),
        ad: toNullableNum(payload.ad),
        n: toNullableNum(payload.n),
        per: toNullableNum(payload.per),
        class: payload.class || payload.class_code || "UNK",
      },
      actualPha: toNullableNum(payload.pha),
      probability: data.probability,
      prediction: data.prediction,
      label: data.label,
      threshold: data.threshold,
      createdAt: new Date().toISOString(),
    };

    if (mongoConnected) {
      const saved = await Prediction.create(record);
      return res.json({ ...data, _id: saved._id, createdAt: saved.createdAt });
    }

    const memRecord = { ...record, _id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` };
    localHistory.unshift(memRecord);
    if (localHistory.length > MAX_HISTORY_ITEMS) localHistory.length = MAX_HISTORY_ITEMS;
    writeLocalHistory(localHistory);
    return res.json({ ...data, _id: memRecord._id, createdAt: memRecord.createdAt });
  } catch (err) {
    const status = err.response?.status || 502;
    const detail = err.response?.data?.detail || err.message || "Prediction failed";
    return res.status(status).json({ error: detail });
  }
});

// Binary columnar batch scoring (high-throughput chunked inference for 1.6M+ rows)
app.post(
  "/api/predict-batch",
  express.raw({ type: "application/octet-stream", limit: "25mb" }),
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length < 8) {
        return res.status(400).json({ error: "Empty or invalid binary batch payload." });
      }
      const threshold = Number(req.query.threshold ?? 0.5);
      const { data } = await withMlRetry(() =>
        axios.post(
          `${ML_SERVICE_URL}/predict-batch?threshold=${encodeURIComponent(Number.isFinite(threshold) ? threshold : 0.5)}`,
          req.body,
          {
            headers: { "Content-Type": "application/octet-stream" },
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
            timeout: 120000,
            responseType: "arraybuffer",
          }
        )
      );
      res.setHeader("Content-Type", "application/octet-stream");
      return res.send(Buffer.from(data));
    } catch (err) {
      const status = err.response?.status || 502;
      let detail = err.message || "Batch prediction failed";
      if (Buffer.isBuffer(err.response?.data)) {
        try {
          const parsed = JSON.parse(err.response.data.toString("utf8"));
          if (parsed?.detail) detail = parsed.detail;
        } catch {
          // ignore parse issues
        }
      } else if (typeof err.response?.data?.detail === "string") {
        detail = err.response.data.detail;
      }
      return res.status(status).json({ error: detail });
    }
  }
);

// Bulk CSV upload prediction (streams large CSVs up to 2 GB / 1.6M+ rows)
app.post("/api/predict-csv", upload.single("file"), async (req, res) => {
  const uploadedPath = req.file?.path;
  try {
    if (!req.file || !uploadedPath) {
      return res.status(400).json({ error: "No CSV file uploaded under field 'file'." });
    }

    const wantBinary = String(req.body.response_mode || "").toLowerCase() === "binary";
    const response = await withMlRetry(() => {
      const form = new FormData();
      form.append("file", fs.createReadStream(uploadedPath), {
        filename: req.file.originalname || "asteroids.csv",
        contentType: "text/csv",
        knownLength: req.file.size,
      });
      form.append("threshold", String(req.body.threshold ?? 0.5));
      if (req.body.max_results !== undefined) {
        form.append("max_results", String(req.body.max_results));
      }
      if (wantBinary) {
        form.append("response_mode", "binary");
      }
      return axios.post(`${ML_SERVICE_URL}/predict-csv`, form, {
        headers: form.getHeaders(),
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        timeout: 1800000,
        responseType: wantBinary ? "stream" : "json",
      });
    });

    if (wantBinary) {
      res.setHeader("Content-Type", "application/octet-stream");
      await new Promise((resolve, reject) => {
        response.data.on("error", reject);
        res.on("finish", resolve);
        res.on("close", resolve);
        response.data.pipe(res);
      });
      return undefined;
    }

    return res.json(response.data);
  } catch (err) {
    const status = err.response?.status || 502;
    let detail = err.message || "CSV prediction failed";
    if (err.response?.data) {
      if (typeof err.response.data.detail === "string") {
        detail = err.response.data.detail;
      } else if (typeof err.response.data.on === "function") {
        try {
          const chunks = [];
          for await (const chunk of err.response.data) {
            chunks.push(chunk);
            if (chunks.reduce((acc, c) => acc + c.length, 0) > 8192) break;
          }
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (parsed?.detail) detail = parsed.detail;
        } catch {
          // keep default message
        }
      }
    }
    return res.status(status).json({ error: detail });
  } finally {
    if (uploadedPath) {
      fs.promises.unlink(uploadedPath).catch(() => {});
    }
  }
});

// Fetch prediction history
app.get("/api/predictions", async (_req, res) => {
  try {
    if (mongoConnected) {
      const docs = await Prediction.find().sort({ createdAt: -1 }).limit(100).lean();
      return res.json(docs);
    }
    return res.json(localHistory.slice(0, 100));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Clear prediction history
app.delete("/api/predictions", async (_req, res) => {
  try {
    if (mongoConnected) {
      await Prediction.deleteMany({});
    } else {
      localHistory = [];
      writeLocalHistory(localHistory);
    }
    return res.json({ cleared: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.use((err, _req, res, next) => {
  if (err && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "Uploaded CSV exceeds the 2 GB limit." });
  }
  return next(err);
});

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`[Express] PHA Asteroid API running on http://0.0.0.0:${PORT}`);
  console.log(`[Express] Forwarding ML requests to ${ML_SERVICE_URL}`);
  // Wake ML service in background so cold-starting services warm up immediately
  axios.get(`${ML_SERVICE_URL}/health`, { timeout: 25000 }).catch(() => {});
});
server.requestTimeout = 1800000;
server.headersTimeout = 60000;
