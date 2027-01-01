# AGENTS.md — Sandshot (2.5D · Blood + Vulkan 1.3)

Juego 2.5D *Pixel-Voxel* de kiting y skillshots (estilo `loldodgegame.com/skillshot/`) construido **100% en Blood (`v0.0.28`) + Vulkan 1.3 Compute** (cero C++, cero CMake, cero Dear ImGui) con pixel-sand (Margolus 2×2), fluidos Navier-Stokes 2D, iluminación/sombras SDF (JFA), partículas 2.5D, audio procedural sintetizado en Blood (`pkg/audio` + `pkg/audio.sfx`), persistencia SQLite en Blood (`pkg/bsqlite`) y núcleo WebAssembly (`packages/game_wasm`) compartido con `web/`.

---

## Instalación rápida como aplicación de escritorio (para agentes)

```bash
./scripts/install.sh --install-deps
```

Qué hace [`scripts/install.sh`](scripts/install.sh):
1. Con `--install-deps`: instala dependencias del sistema (`clang`, `sdl3`, `freetype2`, `shaderc`, `spirv-tools`, `vulkan-headers`, `vulkan-icd-loader`, `vulkan-validation-layers`) y descarga Blood `v0.0.28` aislado en `~/.local/share/blood-0.0.28` (sin tocar otras instalaciones de Blood en el sistema).
2. Ejecuta [`scripts/build.sh`](scripts/build.sh) para compilar los 16 shaders SPIR-V en `build/shaders/` y el binario nativo Release en `build/sandshot`.
3. Ejecuta un smoke check rápido de 15 frames sobre Vulkan (se puede omitir en entornos headless con `--skip-verify`).
4. Instala el ícono (`assets/sandshot.svg` + PNG `256×256`), el comando `~/.local/bin/sandshot`, y el lanzador `~/.local/share/applications/sandshot.desktop` (`Name=Sandshot`).

Para desinstalar accesos del escritorio: `./scripts/install.sh --uninstall`.

---

## Pilares de diseño y reglas técnicas

1. **Híbrido estricto CPU gameplay (Blood) + GPU simulación (Vulkan 1.3 Compute):**
   - **CPU (`packages/game/`, `caps: []`, fixed timestep 120 Hz):** estado autoritativo de jugador, NPCs, proyectiles (`Q`), Flash (`E`/`F`), Ultimate (`R`, 30s CD), Stop (`X`), orbes/buffs, arroyo evaporable, dificultades (`Easy`/`Medium`/`Hard`/`Hardcore`), modos (`Classic` / `ElectroCoop`), jefes (`IGNIS REX`, `VOLT-REX MK.IX`) y `Castigo [F]`. Se compila tanto a nativo como a `wasm32-unknown-unknown` (`web/public/sandshot_game.wasm`).
   - **Audio (`packages/audio/`, `caps: []`):** 51 cues psicoacústicos sintetizados en Blood puro sobre `pkg/audio` + `pkg/audio.sfx` con 64 voces, 4 buses, round-robin anti-fatiga, micro-ducking, cama ambiental estéreo y soft-knee limiter, alimentado al stream push de SDL3 desde el loop principal.
   - **UI (`packages/app/{ui_renderer,hud_draw,hud_menus}.blood`):** renderizador 2D inmediato 100% en Blood sobre `shaders/render/ui_quad.{vert,frag}` + atlas dual FreeType2 (sin Dear ImGui). El fondo oscurecido del menú siempre se dibuja detrás del modal.
   - **GPU (`shaders/` + `packages/app/vulkan_engine.blood`):** simulación pixel-sand `R32_UINT` (Margolus 2×2), Navier-Stokes 2D (`rg16f`/`rgba16f`/`r32f`), JFA obstacle SDF en vivo (`uObstacleSdf ↔ uJfaScratch`, nunca toca `uDye`), partículas 2.5D con `imageAtomicMax`, cámara perspectiva 2.5D (~50°), personajes 2.5D erguidos, bloom HDR half-res y ACES.
2. **Legibilidad de combate:**
   - Los vórtices de humo Navier-Stokes se componen **detrás** de los personajes 2.5D para no tapar enemigos cercanos.
   - El HUD de combate es flotante sin cajas pesadas; los modales siempre se dibujan encima.
3. **Vulkan 1.3 moderno y cero errores de validación:**
   - `VK_KHR_dynamic_rendering`, `VK_KHR_synchronization2` (`vkCmdPipelineBarrier2`) y `VkQueryPool` de timestamps.
   - Mantener los structs `@repr(C)` sincronizados entre `packages/sim/gpu_types.blood` y `shaders/common/types.glsl`, y las constantes de cámara 2.5D (`kD0`, `kD1`, `kTopY`, `kBotY`, `kScaleX`, `kLiftZ`) sincronizadas entre `packages/app/vulkan_engine.blood` y `shaders/common/types.glsl`.
   - Mantener `./scripts/blood.sh` usando Blood `v0.0.28` aislado (`~/.local/share/blood-0.0.28`) para no interferir con otras versiones en el equipo.

---

## Estructura del repositorio

```text
sandshot/
├── workspace.blood          # Workspace Blood v0.0.28 (6 paquetes)
├── package.lock             # Dependencias oficiales bloqueadas (bsqlite, audio, audio.sfx)
├── README.md
├── AGENTS.md
├── assets/
│   └── sandshot.svg         # Ícono vectorial de la app
├── scripts/
│   ├── blood.sh             # Wrapper aislado para Blood v0.0.28 + wasm-ld
│   ├── blood_cc.sh          # Wrapper Clang (workaround Clang 23.1.5)
│   ├── build.sh             # Compila 16 SPIR-V + build/sandshot + web WASM
│   └── install.sh           # Instalador rápido (build + app de escritorio + CLI)
├── shaders/                 # GLSL 460 -> SPIR-V (--target-env=vulkan1.3)
│   ├── common/types.glsl    # Bindings set=0, cámara 2.5D, R32UI packing, PCG hash
│   ├── sim/                 # terrain_init, jfa_sdf, fluid_*, sand_ca, particles
│   └── render/              # sprite_bake, composite, bloom_h, bloom_v, ui_quad.{vert,frag}
├── packages/
│   ├── game/                # Lógica autoritativa 120 Hz + tests (caps: [], 0 FFI)
│   ├── game_wasm/           # Exports C-ABI -> web/public/sandshot_game.wasm
│   ├── sim/                 # Structs @repr(C) CPU<->GPU + presets de calidad
│   ├── core/                # Settings (.cfg) + SQLite Top 10 sobre pkg/bsqlite + tests
│   ├── audio/               # Motor de audio procedural 51 cues sobre pkg/audio + tests
│   └── app/                 # Vulkan 1.3, UI 2D pura Blood, HUD, menús, main + shim C11 ABI
└── web/                     # Versión WebGL2 + TypeScript usando Blood WASM (sandshot_game.wasm)
```

---

## Verificación antes de cerrar cambios

```bash
./scripts/blood.sh check
./scripts/blood.sh test
./scripts/build.sh
./build/sandshot --validate --smoke-frames 30
cd web && npm test && npm run build
```
Confirmar `ok: check`, todos los tests Blood y Web en verde, y `Validation Errors: 0`.
