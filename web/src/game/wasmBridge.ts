// Bridge to the pure-Blood WebAssembly gameplay core (`packages/game_wasm` -> `public/sandshot_game.wasm`).
// Works identically in browsers (async fetch during boot) and Node/Vitest (synchronous fs load).

export interface BloodWasmExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc: (size: number, align: number) => number;
  blood_free: (ptr: number, size: number) => void;

  sand_wasm_version: () => number;
  sand_eval_water_sdf: (x: number, y: number) => number;
  sand_world_new: (diff: number, seed: number, mode: number) => bigint;
  sand_world_free: (h: bigint) => void;
  sand_world_reset: (h: bigint, seed: number) => void;
  sand_world_set_difficulty: (h: bigint, diff: number, resetNow: number) => void;
  sand_world_set_game_mode: (h: bigint, mode: number, resetNow: number) => void;
  sand_world_set_flags: (h: bigint, autoSpawn: number, godMode: number, autoPickups: number) => void;
  sand_world_set_best_score: (h: bigint, best: number) => void;
  sand_world_push_overrides: (h: bigint, px: number, py: number, invuln: number, qCd: number, rCd: number, bossKills: number) => void;
  sand_world_set_boss_hp: (h: bigint, hp: number) => void;
  sand_world_spawn_boss_now: (h: bigint) => void;
  sand_world_spawn_npc_at: (h: bigint, x: number, y: number, speedOverride: number) => void;
  sand_world_spawn_tank_at: (h: bigint, x: number, y: number, speedOverride: number) => void;
  sand_world_spawn_pickup: (h: bigint, kind: number, applyDirectly: number) => void;
  sand_world_spawn_pickup_at: (h: bigint, kind: number, x: number, y: number) => void;
  sand_world_spawn_pickup_group: (h: bigint, group: number, applyDirectly: number) => void;
  sand_world_reset_cooldowns: (h: bigint) => void;
  sand_world_trigger_chaos_burst: (h: bigint) => void;
  sand_world_try_cast_q: (h: bigint, tx: number, ty: number) => number;
  sand_world_try_cast_e: (h: bigint, tx: number, ty: number) => number;
  sand_world_try_cast_f: (h: bigint, tx: number, ty: number) => number;
  sand_world_try_cast_r: (h: bigint) => number;
  sand_world_is_water_wet_at: (h: bigint, x: number, y: number) => number;
  sand_world_is_player_in_castigo_range: (h: bigint) => number;
  sand_world_step: (h: bigint, dt: number, cx: number, cy: number, mx: number, my: number, flags: number) => void;
  sand_world_sync_snapshot: (h: bigint, outPtr: number, outLen: number) => number;
  sand_world_consume_events: (h: bigint, outPtr: number, outLen: number) => number;
  sand_world_consume_audio_cues: (h: bigint, outPtr: number, outLen: number) => number;
  sand_world_consume_hud_notices: (h: bigint, outPtr: number, outLen: number) => number;
}

export interface BloodWasmRuntime {
  exports: BloodWasmExports;
  scratchPtr: number;
  scratchSize: number;
  view: () => DataView;
  bytes: () => Uint8Array;
}

const SCRATCH_BYTES = 262144; // 256 KB reusable scratch buffer in WASM linear memory

let cachedRuntime: BloodWasmRuntime | null = null;
let initPromise: Promise<BloodWasmRuntime> | null = null;

function finalizeInstance(instance: WebAssembly.Instance): BloodWasmRuntime {
  const exports = instance.exports as unknown as BloodWasmExports;
  if (typeof exports.__wasm_call_ctors === "function") {
    exports.__wasm_call_ctors();
  }
  const scratchPtr = exports.blood_alloc(SCRATCH_BYTES, 16) >>> 0;
  if (!scratchPtr) {
    throw new Error("Blood WASM blood_alloc failed");
  }
  const rt: BloodWasmRuntime = {
    exports,
    scratchPtr,
    scratchSize: SCRATCH_BYTES,
    view: () => new DataView(exports.memory.buffer),
    bytes: () => new Uint8Array(exports.memory.buffer),
  };
  cachedRuntime = rt;
  return rt;
}

declare const __SANDSHOT_WASM_HASH__: string | undefined;

export async function initBloodWasm(url?: string): Promise<BloodWasmRuntime> {
  if (cachedRuntime) return cachedRuntime;
  if (initPromise) return initPromise;
  const wasmHash = typeof __SANDSHOT_WASM_HASH__ === "string" ? __SANDSHOT_WASM_HASH__ : "";
  const resolvedUrl = url ?? (wasmHash ? `./sandshot_game.wasm?v=${wasmHash}` : "./sandshot_game.wasm");
  initPromise = (async () => {
    const resp = await fetch(resolvedUrl, { cache: wasmHash ? "default" : "no-cache" });
    if (!resp.ok) {
      throw new Error(`Failed to fetch Blood WASM core (${resp.status}): ${resolvedUrl}`);
    }
    const buf = await resp.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(buf, {});
    return finalizeInstance(instance);
  })();
  return initPromise;
}

export function getBloodWasmSync(): BloodWasmRuntime {
  if (cachedRuntime) return cachedRuntime;
  // Node / Vitest synchronous path using Node 22+ builtin loader (zero static node: imports for Vite!)
  const proc = (globalThis as unknown as { process?: { getBuiltinModule?: (name: string) => unknown; cwd?: () => string } }).process;
  if (proc && typeof proc.getBuiltinModule === "function") {
    const fs = proc.getBuiltinModule("fs") as { existsSync: (p: string) => boolean; readFileSync: (p: string) => Uint8Array };
    const path = proc.getBuiltinModule("path") as { resolve: (...parts: string[]) => string };
    const cwd = proc.cwd ? proc.cwd() : ".";
    const candidates = [
      path.resolve(cwd, "public/sandshot_game.wasm"),
      path.resolve(cwd, "web/public/sandshot_game.wasm"),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        const wasmBytes = fs.readFileSync(p);
        const mod = new WebAssembly.Module(wasmBytes as unknown as BufferSource);
        const inst = new WebAssembly.Instance(mod, {});
        return finalizeInstance(inst);
      }
    }
  }
  throw new Error("Blood WASM core not initialized: call await initBloodWasm() before creating ArenaWorld in the browser.");
}
