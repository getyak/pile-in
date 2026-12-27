import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { host: "127.0.0.1", open: false },
  build: { outDir: "card-demo/dist", rollupOptions: { input: fileURLToPath(new URL("./demo.html", import.meta.url)) } },
});
