import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const server = `http://127.0.0.1:${process.env.DESIGN_PORT ?? 7777}`;

export default defineConfig({
  plugins: [react()],
  // /assets/ is the design's image folder (served by the design server), so the editor's own files go elsewhere.
  build: { assetsDir: "_editor" },
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: server, ws: true },
      "/mcp": server,
      "/assets": server,
    },
  },
});
