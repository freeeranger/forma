import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const server = `http://127.0.0.1:${process.env.DESIGN_PORT ?? 7777}`;
// Everything except the editor's own files belongs to the design server (local or hosted mode).
const proxied = [
  "/api",
  "/mcp",
  "/assets",
  "/plugins",
  "/s",
  "/login",
  "/signup",
  "/logout",
  "/oauth",
  "/.well-known",
  "/authorize",
  "/token",
  "/register",
  "/revoke",
];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // /assets/ is the design's image folder (served by the design server), so the editor's own files go elsewhere.
  build: { assetsDir: "_editor" },
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: server, ws: true },
      // Hosted files: their API and live sync; the editor page itself (/d/<id>) is served by Vite.
      "^/d/[^/]+/.+": { target: server, ws: true },
      // Whole path segments only: a plain "/s" key would match by prefix and send the editor's own /src/ to the server.
      ...Object.fromEntries(proxied.map((p) => [`^${p.replaceAll(".", "\\.")}(?:[/?]|$)`, server])),
    },
  },
});
