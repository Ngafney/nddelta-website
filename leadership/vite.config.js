import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/** Served at nddelta.com/leadership/, built into the CRA site's public/ like the games. */
export default defineConfig({
  base: "/leadership/",
  plugins: [react()],
  build: { outDir: "../public/leadership", emptyOutDir: true },
  server: { port: 5193, proxy: { "/api": "http://localhost:8095" } },
});
