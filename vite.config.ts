import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import dotenv from "dotenv";
import { defineConfig, type Plugin } from "vite";
import {
  handleHealth,
  handleToSinhala,
  handleTranscribe,
  handleTranslateAndSuggest,
  handleWarmup
} from "./lib/api/handlers.js";

function localApiPlugin(): Plugin {
  return {
    name: "local-api-dev-middleware",
    configureServer(server) {
      dotenv.config({ path: path.resolve(".env.local") });
      dotenv.config({ path: path.resolve(".env") });

      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url || "").split("?")[0];
        if (pathname === "/api/health") {
          await handleHealth(req, res);
          return;
        }
        if (pathname === "/api/warmup") {
          await handleWarmup(req, res);
          return;
        }
        if (pathname === "/api/transcribe") {
          await handleTranscribe(req, res);
          return;
        }
        if (pathname === "/api/translate-and-suggest") {
          await handleTranslateAndSuggest(req, res);
          return;
        }
        if (pathname === "/api/to-sinhala") {
          await handleToSinhala(req, res);
          return;
        }
        next();
      });
    }
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApiPlugin()]
});
