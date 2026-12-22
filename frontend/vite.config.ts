import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  // Found only when the XSD Worker starts, it would be optimised late and reload the page,
  // losing the open document. It ships as ES modules and needs no pre-bundling.
  optimizeDeps: { exclude: ["libxml2-wasm"] },
  worker: {
    format: "es",
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
});
