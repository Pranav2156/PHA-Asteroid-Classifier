const mongoose = require("mongoose");

const PredictionSchema = new mongoose.Schema(
  {
    name: { type: String, default: "Custom Asteroid" },
    source: { type: String, enum: ["single", "csv"], default: "single" },
    features: {
      neo: Number,
      H: Number,
      e: Number,
      a: Number,
      q: Number,
      i: Number,
      om: Number,
      w: Number,
      ma: Number,
      ad: Number,
      n: Number,
      per: Number,
      class: String,
    },
    actualPha: { type: Number, default: null },
    probability: { type: Number, required: true },
    prediction: { type: Number, required: true },
    label: { type: String, required: true },
    threshold: { type: Number, default: 0.5 },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Prediction", PredictionSchema);
