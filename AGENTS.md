# AGENTS.md — Sandshot

Proyecto personal en `/home/otto/Projects/personal/sandshot`: juego 2D *top-down* de kiting y skillshots (inspirado en `loldodgegame.com/skillshot/`) construido sobre un motor propio en **C++20 + Vulkan 1.3 Compute** con simulación de pixel-sand, fluidos 2D (Navier-Stokes) e iluminación GPU.

Lee este archivo y [README.md](README.md) antes de hacer cambios.

---

## Alcance y pilares de diseño

1. **Jugabilidad primero, simulación espectacular acoplada:**
   - El loop central (`click derecho` para moverse + `Q` bola de fuego en línea + `W` abanico en cono + `E` Flash/teleport hacia el cursor + oleadas de NPCs que persiguen al jugador + puntuación) debe mantenerse **responsivo y determinista** en todo momento.
   - Nunca sacrifiques precisión de input o claridad de hitboxes por ruido visual: el jugador siempre debe poder leer su posición, los enemigos y los proyectiles sobre los efectos de humo/fuego.
2. **Híbrido estricto CPU gameplay + GPU simulación:**
   - **CPU (fixed timestep 60/120 Hz):** estado autoritativo del jugador, NPCs, proyectiles, cooldowns, score y hitboxes/colisiones. Toda lógica de gameplay debe poder testearse sin abrir ventana ni crear contexto Vulkan.
   - **GPU (Vulkan 1.3 Compute):** grilla de materiales pixel-sand, campo de fluidos Navier-Stokes 2D, partículas libres (chispas, brasas, esquirlas de armadura), iluminación 2D y renderizado final.
3. **Objetivo de benchmark GPU:**
   - El motor existe también para explorar los límites de la GPU (**AMD Radeon 840M / 860M — RADV Vulkan**). Cada *compute pass* relevante debe poder medirse con **Vulkan Timestamp Queries** y escalar por tamaño de grilla o cantidad de partículas desde parámetros configurables.

---

## Stack y reglas técnicas obligatorias

- **C++20** con warnings estrictos (`-Wall -Wextra -Wpedantic`), sin extensiones no portables innecesarias.
- **Vulkan 1.3 moderno únicamente:**
  - Usar `VK_KHR_dynamic_rendering` y `VK_KHR_synchronization2` (`vkCmdPipelineBarrier2`). No introducir `VkRenderPass`/`VkFramebuffer` legacy salvo que una librería puntual lo exija (Dear ImGui soporta Dynamic Rendering).
  - Inicialización vía `vk-bootstrap` y asignaciones de memoria vía `VulkanMemoryAllocator (VMA)`.
  - **Cero errores y cero warnings de Vulkan Validation Layers** en builds `Debug`. Cualquier error de validación bloquea el cierre de una tarea.
- **Ventana e input:** **SDL3** (Wayland nativo en Hyprland). No migrar a GLFW ni X11-only APIs.
- **Shaders:** **GLSL 460** compilados a SPIR-V con `glslc` (o `libshaderc` para hot-reload).
  - Mantener los structs compartidos CPU/GPU en un único header/definición alineada (`alignas(16)` / `std430`) con `static_assert` de tamaños y offsets.
  - Para cellular automata en GPU usar esquemas libres de *race conditions* (vecindario de **Margolus 2×2** con offset rotativo o *pull* con ping-pong buffers).
- **Build:** **CMake + Ninja**, dependencias C++ vía `FetchContent` (fijadas por tag/commit reproducible). No commitear `build/` ni binarios compilados.

---

## Estructura actual del repositorio

```text
sandshot/
├── CMakeLists.txt
├── README.md
├── AGENTS.md
├── references/              # Repos open-source clonados para referencia (ignorado en Git)
├── shaders/                 # GLSL 460 -> SPIR-V (--target-env=vulkan1.3)
│   ├── common/types.glsl    # Bindings set=0, packing R32UI, PCG hash, sdSegment
│   ├── sim/                 # terrain_init, jfa_sdf, fluid_*, sand_ca (Margolus 2x2), particles
│   └── render/              # composite (SDF shadows + pixel sprites), bloom_h, bloom_v (ACES)
└── src/
    ├── main.cpp             # Loop SDL3, fixed timestep 120 Hz, CLI --benchmark/--preset/--validate
    ├── game/                # Lógica pura C++20 sin Vulkan (world.hpp/cpp, types.hpp)
    ├── sim/                 # Structs std140/std430 alineados CPU<->GPU (gpu_types.hpp)
    ├── vk/                  # Motor Vulkan 1.3 (vk-bootstrap, VMA, Sync2, Dynamic Rendering, Timestamps)
    └── ui/                  # HUD minimalista (score + íconos Q/W/E) + GPU Profiler ImGui [F1]
```

---

## Entorno local y comandos

```bash
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/sandshot                              # Jugar (720p sim, F1 para profiler/presets)
./build/sandshot --validate --benchmark 90    # Verificar 0 errores de validación + timestamps GPU
./build/sandshot --preset 2 --benchmark 90    # Stress test 1440p (3.69M celdas + 524k partículas)
```

---

## Política de iteración y verificación

- **Separación limpia:** al iterar hitboxes, balance de `Q`/`W`/`E` o movimiento de NPCs, mantener la lógica en `src/game/` desacoplada de Vulkan.
- **Debug visual de hitboxes:** mantener siempre funcional el toggle `H` para dibujar los hitboxes exactos de jugador, NPCs, proyectiles, rocas y rango de `E`.
- **Shaders:** cualquier cambio en `shaders/` debe compilar a SPIR-V sin warnings (`glslc`) y ejecutarse con `--validate` confirmando `Validation Errors: 0` (sin `SYNC-HAZARD-*`).
- **Antes de dar una tarea por terminada:**
  1. Compilar con `cmake --build build` sin warnings nuevos (`-Wall -Wextra -Wpedantic`).
  2. Ejecutar `./build/sandshot --validate --benchmark 60` y confirmar `Validation Errors: 0`.
