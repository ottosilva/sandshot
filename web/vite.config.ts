import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

function computeWasmHash(): string {
  const wasmPath = resolve(process.cwd(), "public/sandshot_game.wasm");
  if (!existsSync(wasmPath)) return "";
  return createHash("sha256").update(readFileSync(wasmPath)).digest("hex").slice(0, 12);
}

export default defineConfig({
  base: "./",
  define: {
    __SANDSHOT_WASM_HASH__: JSON.stringify(computeWasmHash()),
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    target: "es2022",
    sourcemap: false,
  },
});
