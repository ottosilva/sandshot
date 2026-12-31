# AGENTS.md — Sandshot 2.5D

Juego 2.5D *Pixel-Voxel* de kiting y skillshots (estilo `loldodgegame.com/skillshot/`) construido en **C++20 + Vulkan 1.3 Compute** con pixel-sand (Margolus 2×2), fluidos Navier-Stokes 2D, iluminación/sombras SDF (JFA), partículas 2.5D y audio procedural SDL3.

---

## Instalación rápida como aplicación de escritorio (para agentes)

Si un usuario te pide instalar y dejar listo **Sandshot** en su máquina Linux (Arch/Omarchy, Ubuntu/Debian o Fedora):

```bash
./scripts/install.sh --install-deps
```

Qué hace [`scripts/install.sh`](scripts/install.sh):
1. Instala dependencias faltantes del sistema si se pasa `--install-deps` (`cmake`, `ninja`, `gcc`/`g++`, `glslc`/`shaderc`, `vulkan-headers`, `vulkan-icd-loader`, `vulkan-validation-layers`, `sdl3`). Sin `--install-deps`, compila sin usar `sudo`.
2. Compila el binario de producción en `build/sandshot` (`Release -O3`) y todos los shaders SPIR-V en `build/shaders/`.
3. Ejecuta un smoke check rápido de 15 frames sobre Vulkan (se puede omitir en entornos headless con `--skip-verify`).
4. Instala el ícono (`assets/sandshot.svg` + PNG `256×256` si hay `rsvg-convert`/`magick`), el comando `~/.local/bin/sandshot` y el lanzador `~/.local/share/applications/sandshot.desktop` (más acceso en `~/Desktop/sandshot.desktop` si existe).

Para desinstalar accesos del escritorio: `./scripts/install.sh --uninstall`.

---

## Pilares de diseño y reglas técnicas

1. **Híbrido estricto CPU gameplay + GPU simulación:**
   - **CPU (`src/game/`, fixed timestep 120 Hz):** estado autoritativo de jugador, NPCs, proyectiles (`Q`, `W`), Flash (`E`), Caos Ultimate (`R`, 30s CD), `S` Stop, rocas destructibles + respawn aleatorio cuando se rompen todas, dificultades (`Easy`/`Medium`/`Hard`/`Hardcore`), jefe final (5 corazones o 600 bajas; matarlo termina la partida en victoria) y colisiones.
   - **GPU (`shaders/` + `src/vk/`):** simulación pixel-sand `R32_UINT` (Margolus 2×2, 1 thread por bloque), Navier-Stokes 2D (`rg16f`/`rgba16f`/`r32f`), JFA obstacle SDF en vivo (`uObstacleSdf ↔ uJfaScratch`, nunca toca `uDye`), partículas 2.5D con `imageAtomicMax`, cámara perspectiva 2.5D (~50°) + raymarch voxel escalonado + personajes 2.5D erguidos + bloom HDR half-res + ACES.
2. **Legibilidad de combate:**
   - Los vórtices de humo Navier-Stokes deben componerse **detrás** de los personajes 2.5D para no tapar enemigos cercanos.
   - El fondo oscurecido del menú debe ir en `ImGui::GetBackgroundDrawList()` (nunca `ForegroundDrawList`).
3. **Vulkan 1.3 moderno y cero errores de validación:**
   - Usar `VK_KHR_dynamic_rendering`, `VK_KHR_synchronization2` (`vkCmdPipelineBarrier2`), `vk-bootstrap`, `VMA` y `VkQueryPool` de timestamps.
   - Mantener los structs `std140`/`std430` sincronizados entre `src/sim/gpu_types.hpp` y `shaders/common/types.glsl`, y las constantes de cámara 2.5D (`kCamD0`, `kCamD1`, `kCamTopY`, `kCamBotY`, `kCamScaleX`) sincronizadas entre `src/vk/vulkan_engine.cpp` (`screenToArena`) y `shaders/common/types.glsl`.
   - Compilar con `-Wall -Wextra -Wpedantic` sin warnings nuevos.

---

## Estructura del repositorio

```text
sandshot/
├── CMakeLists.txt
├── README.md
├── AGENTS.md
├── assets/
│   └── sandshot.svg         # Ícono vectorial de la app
├── scripts/
│   └── install.sh           # Instalador rápido (build + app de escritorio + CLI)
├── shaders/                 # GLSL 460 -> SPIR-V (--target-env=vulkan1.3)
│   ├── common/types.glsl    # Bindings set=0, cámara 2.5D, R32UI packing, PCG hash
│   ├── sim/                 # terrain_init, jfa_sdf, fluid_*, sand_ca, particles
│   └── render/              # composite (2.5D voxel + SDF shadows + sprites), bloom_h, bloom_v
└── src/
    ├── main.cpp             # Loop SDL3 (fullscreen por defecto, F11, keybinds, CLI)
    ├── core/settings.hpp    # Persistencia de dificultad, controles, audio y fullscreen
    ├── audio/               # Motor de audio procedural SDL3 (256 frames baja latencia)
    ├── game/                # Lógica pura C++20 sin Vulkan (world.hpp/cpp, types.hpp)
    ├── sim/                 # Structs alineados CPU<->GPU (gpu_types.hpp)
    ├── vk/                  # Motor Vulkan 1.3 + cámara unproject 2.5D + JFA inline
    └── ui/                  # Menú de juego en 2 pantallas + HUD Q/W/E/R + GPU Profiler [F1]
```

---

## Verificación antes de cerrar cambios

```bash
cmake --build build
./build/sandshot --validate --smoke-frames 30
```
Confirmar compilación limpia sin warnings y `Validation Errors: 0`.
