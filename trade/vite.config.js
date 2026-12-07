import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Served at nddelta.com/trade/, built into the CRA site's public/ so the
 * homepage deploy carries it along, the same arrangement as the weekly games.
 * In dev, /api proxies to the local stand-in for the Vercel function.
 */
export default defineConfig({
  base: "/trade/",
  plugins: [react()],
  build: { outDir: "../public/trade", emptyOutDir: true },
  server: { port: 5192, proxy: { "/api": "http://localhost:3512" } },
});
