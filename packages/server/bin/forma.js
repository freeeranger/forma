#!/usr/bin/env node
// Runs the compiled server when present (published package); otherwise the
// TypeScript source through tsx (working in the repo).
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const compiled = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
if (existsSync(compiled)) {
  await import(compiled);
} else {
  const { spawn } = await import("node:child_process");
  const { createRequire } = await import("node:module");
  const tsx = createRequire(import.meta.url).resolve("tsx/cli");
  const entry = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const child = spawn(process.execPath, [tsx, entry, ...process.argv.slice(2)], { stdio: "inherit" });
  child.on("exit", (code) => process.exit(code ?? 0));
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
}
