import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Served at nddelta.com/ndtceg/, built into the CRA site's public/ so the
 * homepage deploy carries it along — same arrangement as the weekly games.
 * In dev, /api proxies to the local stand-in for the Vercel function.
 */
export default defineConfig({
  base: "/ndtceg/",
  plugins: [react()],
  build: { outDir: "../public/ndtceg", emptyOutDir: true },
  server: { port: 5190, proxy: { "/api": "http://localhost:3510" } },
});
