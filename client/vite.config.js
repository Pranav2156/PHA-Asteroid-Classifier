import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// For GitHub Pages, replace "enter-repo-name" with your GitHub repository name (e.g. "/pha-asteroid-classifier/").
export default defineConfig(({ mode }) => ({
  base: mode === "production" ? process.env.VITE_BASE_PATH || "/enter-repo-name/" : "/",
  plugins: [react()],
  server: {
    port: 5173,
  },
}));
