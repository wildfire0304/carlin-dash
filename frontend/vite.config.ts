import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

const PRECACHE_MARKER = '"__PRECACHE_ASSETS__"';

/**
 * Injects the hashed bundle files (JS/CSS/fonts) into dist/sw.js so the
 * service worker can precache the complete app shell on install. Without this
 * the first visit would only cache index.html and fail to boot offline.
 */
function pwaPrecacheAssets(): Plugin {
  let outDir = "";
  return {
    name: "carlin-pwa-precache-assets",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = path.join(outDir, "sw.js");
      if (!outDir || !existsSync(swPath)) {
        return;
      }
      const assetsDir = path.join(outDir, "assets");
      const assets = existsSync(assetsDir)
        ? readdirSync(assetsDir)
            .filter((file) => /\.(js|css|woff2?)$/.test(file))
            .sort()
            .map((file) => `/assets/${file}`)
        : [];
      const source = readFileSync(swPath, "utf8");
      if (!source.includes(PRECACHE_MARKER)) {
        return;
      }
      writeFileSync(swPath, source.replace(PRECACHE_MARKER, JSON.stringify(assets)), "utf8");
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pwaPrecacheAssets()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
