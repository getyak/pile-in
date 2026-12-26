import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: { rollupOptions: { input: new URL("./demo.html", import.meta.url).pathname } },
});
