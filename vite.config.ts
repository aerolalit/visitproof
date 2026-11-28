import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname, "client"),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: resolve(__dirname, "web-dist"),
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/photos": "http://localhost:8787",
    },
  },
});
