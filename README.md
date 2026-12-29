# Sandshot

Arena 2D *top-down* de práctica de kiting, puntería y reflejos inspirada en [loldodgegame.com/skillshot](https://loldodgegame.com/skillshot/), construida sobre un motor propio en **C++20 + Vulkan 1.3 Compute** con simulación masiva de **pixel-sand (cellular automata)**, **fluidos/humo 2D (Navier-Stokes)** e **iluminación dinámica en GPU**.

El proyecto persigue dos objetivos en paralelo:
1. **Juego ágil e iterable:** replicar la sensación precisa de *kiting* + *skillshots* (click derecho + `Q`/`W`/`E`) y evolucionar progresivamente los hitboxes, las animaciones de poderes, la destrucción del terreno y el modelado visual de personaje y NPCs.
2. **Laboratorio y benchmark de GPU en Vulkan:** exprimir el paralelismo en compute shaders (millones de celdas, vórtices de fluido, partículas de impacto e iluminación 2D en tiempo real) midiendo cada *pass* con *GPU timestamp queries*.

---

## Diseño del juego

### Escenario y estética
- **Arena 2D vista desde arriba (*top-down*):** claro de bosque/jungla con caminos de tierra, pasto, rocas, charcos y elementos decorativos (calaveras, ruinas) inspirados en la Grieta del Invocador, pero representados como **materiales simulados a nivel de píxel** en GPU.
- **Personaje jugable:** guerrero/tirador de armadura azul con escudo, ubicado inicialmente en el centro de la arena.
- **Enemigos (NPCs):** oleadas de guerreros de armadura blanca y detalles rojos armados con lanzas/espadas que aparecen desde los bordes y persiguen continuamente al jugador.
- **HUD minimalista:** contador de puntuación en la parte superior central (sube con cada eliminación) e íconos con cooldowns de las tres habilidades en la parte inferior central, más un overlay opcional de debug/benchmark (Dear ImGui) para inspeccionar hitboxes y tiempos de GPU.

### Controles y habilidades
| Input | Mecánica | Simulación GPU acoplada |
|---|---|---|
| **Click derecho** | Movimiento continuo hacia el cursor (*kiting* / posicionamiento). | Pisadas que levantan polvo/chispas sobre tierra o pasto y dejan perturbación sutil en el fluido. |
| **`Q` — Bola de fuego** | Skillshot principal en línea recta hacia el cursor, enfriamiento bajo. | Núcleo incandescente que inyecta calor, fuego y **vórtices Navier-Stokes** en su estela; quema pasto en brasas/ceniza, evapora agua y al impactar detona al NPC en esquirlas pixeladas + onda de presión. |
| **`W` — Abanico de proyectiles** | Dispara múltiples proyectiles en cono frente al jugador para limpiar grupos. | Múltiples estelas paralelas que cortan el campo de velocidades generando turbulencia y empujando partículas/arena del suelo. |
| **`E` — Destello (*Flash / Arcane Shift*)** | Teletransporte instantáneo hacia el cursor (con rango máximo) para escapar cuando te rodean. | Anillo de choque (*vortex ring* + pulso de presión) y estallido de partículas doradas tanto en el punto de salida como en el de llegada. |

---

## Puesta en común del stack (basada en repositorios open-source)

El stack se definió combinando lo mejor de los proyectos open-source analizados para simulación pixel-sand, fluidos y motores Vulkan modernos:

### Qué aprendimos de la investigación open-source
| Referencia open-source | Aporte clave tomado para Sandshot |
|---|---|
| [`ojaskavathe/vulkan-sands`](https://github.com/ojaskavathe/vulkan-sands) y *Eruption* (Victor Roeck) | Pipeline **Vulkan 1.3 explícito** (Compute + Graphics) sin arrastrar boilerplate obsoleto de Vulkan 1.0, sincronizando compute shaders con entidades/cuerpos rígidos. |
| [`gelamisalami/GPU-Falling-Sand-CA`](https://github.com/gelamisalami/GPU-Falling-Sand-CA) | **Block Cellular Automata con vecindario de Margolus 2×2** y rotación de 4 offsets para eliminar *race conditions* y sesgos direccionales en GPU, más iluminación 2D con **Jump Flooding Algorithm (JFA)**. |
| [`flykiller13/ron-falling-sand`](https://github.com/flykiller13/ron-falling-sand) y [`Ealrann/VSand`](https://github.com/Ealrann/VSand) | Benchmarks de referencia (1M a 3.6M de celdas a 60 FPS en compute shaders) y comparación de métodos *pull* vs bloques 2×2. |
| [`yknishidate/vulkan-fluid`](https://github.com/yknishidate/vulkan-fluid) y [`The-Powder-Toy`](https://github.com/The-Powder-Toy/The-Powder-Toy) | **Navier-Stokes 2D (Stable Fluids)** en Vulkan Compute acoplado con partículas discretas: advección + *vorticity confinement* + proyección de presión para generar plumas y vórtices de humo reales. |
| [`ARez2/sandengine`](https://github.com/ARez2/sandengine), [`PieKing1215/FallingSandSurvival`](https://github.com/PieKing1215/FallingSandSurvival) y [`FallingSandEngine`](https://github.com/PieKing1215/FallingSandEngine) | Arquitectura **híbrida CPU + GPU**: la lógica de gameplay, colisiones y cuerpos rígidos corre de forma determinista en CPU (Box2D / analítico) y se proyecta bidireccionalmente contra la grilla GPU; para obstáculos destructibles se extrae geometría con *Marching Squares → Douglas-Peucker*. |
| [`dimforge/wgsparkl`](https://github.com/dimforge/wgsparkl) y [`superdump/MLS-MPM-2D`](https://github.com/superdump/MLS-MPM-2D) | Referencia para una futura escena de *stress-test* **MLS-MPM** 100% GPU sobre el mismo backend Vulkan para comparar Cellular Automata vs Material Point Method. |

### Stack elegido para Sandshot

- **Lenguaje:** **C++20** (`gcc` / `clang`), diseño orientado a datos (*Data-Oriented Design* / SoA para entidades y proyectiles).
- **API Gráfica y Compute:** **Vulkan 1.3**
  - `VK_KHR_dynamic_rendering` (sin `VkRenderPass`/`VkFramebuffer` legacy).
  - `VK_KHR_synchronization2` (`vkCmdPipelineBarrier2` para sincronizar Compute → Compute → Graphics de forma clara y auditada).
  - **GPU Timestamp Queries** nativas para medir el costo exacto en milisegundos de cada *pass* (CA, fluidos, partículas, iluminación, composición).
- **Bootstrap y Memoria GPU:**
  - **`vk-bootstrap`** — inicialización limpia de instancia, dispositivo físico, colas y swapchain sin ocultar Vulkan.
  - **`VulkanMemoryAllocator (VMA)`** — asignación eficiente de SSBOs, imágenes `storage` y buffers *staging/coherent* (aprovechando memoria unificada en APUs AMD).
- **Ventana, Input y Audio futuro:** **SDL3** — soporte nativo para **Wayland / Hyprland**, `SDL_Vulkan_CreateSurface`, input de mouse de baja latencia para *kiting* con click derecho y captura precisa de teclado (`Q`/`W`/`E`).
- **Shaders:** **GLSL 460 → SPIR-V** compilados vía **`glslc` / `shaderc`** (compilación en build y soporte posterior de *hot-reload* en runtime con `libshaderc` para iterar poderes y fluidos sin reiniciar).
- **Matemática:** **GLM** (alineación directa con layouts `std430`/`std140` de GLSL).
- **Debug UI y Telemetría:** **Dear ImGui** (backend SDL3 + Vulkan Dynamic Rendering) para editar hitboxes, cooldowns, constantes de fluido y visualizar métricas de GPU en vivo.
- **Colisiones y Física (evolutivo):**
  - **Fase inicial:** colisiones analíticas deterministas en CPU (círculos/cápsulas + spatial hash) con renderizado de hitboxes depurable en vivo, garantizando sensación competitiva de *dodge/skillshot*.
  - **Fase avanzada:** integración de **Box2D v3** + extracción de contornos pixelados (*Marching Squares → Douglas-Peucker*) para rocas/escudos/estructuras destructibles que se parten e interactúan con el campo de arena y fluidos.
- **Build y Tests:** **CMake + Ninja** (dependencias C++ gestionadas con `FetchContent`) + **Catch2** para tests unitarios de gameplay/hitboxes + **Vulkan Validation Layers** obligatorias en Debug.

---

## Arquitectura del frame (Pipeline híbrido CPU + Vulkan Compute)

```text
[CPU - Fixed Timestep 60/120 Hz]
  1. Input SDL3 (click derecho, Q, W, E, cursor en coordenadas de arena)
  2. Movimiento jugador + steering de oleadas NPC + cooldowns
  3. Detección de colisiones / hitboxes precisos (proyectil-NPC, NPC-jugador, terreno)
  4. Escritura de Emitter/Entity Buffer (proyectiles, explosiones, pisadas, cuerpos) -> GPU SSBO

[GPU - Vulkan 1.3 Compute & Graphics]
  Pass 1 (Compute): Inyección de emisores (Q/W/E, muertes NPC, pisadas) en grilla de celdas y fluido
  Pass 2 (Compute): Cellular Automata Top-Down (Margolus 2×2 / propagación de fuego, brasas, agua, ceniza)
  Pass 3 (Compute): Navier-Stokes 2D (advección -> vorticity confinement -> presión Jacobi -> gradiente)
  Pass 4 (Compute): Partículas libres (chispas, esquirlas de armadura, brasas con altura z) advectadas por el fluido
  Pass 5 (Compute, Fase 3+): Iluminación 2D dinámica (JFA / Radiance Cascades)
  Pass 6 (Graphics - Dynamic Rendering): Composición arena + fluido + sprites/píxeles de entidades + HUD + ImGui
```

> **Nota de diseño top-down:** A diferencia del falling-sand lateral clásico donde todo cae en `-Y`, en Sandshot la grilla de terreno simula reacciones químicas/térmicas, desplazamiento lateral por ondas de choque y erosión, mientras que una capa de partículas con altura (`z`, `vz`) y el solver Navier-Stokes 2D aportan volumen, humo con vórtices, fuego que sube y fragmentos que saltan y se depositan sobre el mapa.

---

## Hardware, build y benchmarks medidos (AMD Radeon 860M)

Probado con **0 errores de Vulkan Validation Layers** sobre:
- **GPU:** AMD Radeon 860M Graphics (`RADV KRACKAN1`, Mesa 26.3.1, Vulkan 1.4.363)
- **Compositor:** Hyprland (Wayland nativo vía SDL3)

### Compilar y jugar
```bash
sudo pacman -S --needed vulkan-headers vulkan-validation-layers vulkan-tools ninja
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/sandshot
```

Flags útiles de línea de comando:
- `./build/sandshot --preset 0|1|2` — arranca directo en `720p` (`0.92M` celdas), `1080p` (`2.07M`) o `1440p Ultra` (`3.69M`).
- `./build/sandshot --benchmark 120 --preset 2` — modo stress-test automático con reporte exacto de timestamps GPU por *pass*.
- `./build/sandshot --validate` — activa `VK_LAYER_KHRONOS_validation` incluso en build `Release`.

### Benchmarks reales medidos en AMD Radeon 860M (90 frames en modo Chaos)

| Preset | Grilla Pixel-Sand | Grilla Fluido NS | Partículas 2.5D | Fluid (Inj+Adv+Vort+Press) | Sand CA (Margolus) | Partículas | Composite + SDF Shadows | HDR Bloom + ACES | **GPU Total** |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **0 — 720p** | `1280×720` (0.92M) | `640×360` | 131,072 | 1.68 ms | 0.22 ms | 0.33 ms | 0.58 ms | 0.30 ms | **3.21 ms (~312 FPS)** |
| **1 — 1080p** | `1920×1080` (2.07M) | `960×540` | 262,144 | 3.85 ms | 0.48 ms | 0.73 ms | 1.41 ms | 0.72 ms | **7.35 ms (~136 FPS)** |
| **2 — 1440p Ultra** | `2560×1440` (3.69M) | `1280×720` | 524,288 | 6.83 ms | 1.22 ms | 1.04 ms | 3.35 ms | 1.24 ms | **13.91 ms (~72 FPS)** |

### Atajos dentro del juego
- **Click derecho:** moverse / kitear hacia el cursor
- **`Q` / `W` / `E`:** Bola de fuego / Abanico de 5 proyectiles / Destello (*Flash*)
- **`H`:** toggle de overlay de hitboxes exactos + rango de `E`
- **`V`:** vista debug del campo de velocidades Navier-Stokes
- **`C`:** *Chaos Burst* (dispara anillo de 12 proyectiles + oleada para probar la GPU)
- **`F1` o `Tab`:** abrir/cerrar el **Vulkan GPU Profiler** (timestamps en vivo, cambio de resolución en caliente, sliders de vorticidad/bloom/hitboxes y VSync)
- **`R` / `Space` (al perder):** reinicio instantáneo de partida y terreno
- **`Esc`:** salir

---

## Roadmap por iteraciones

- **Fase 0 — Esqueleto Vulkan 1.3 + SDL3:** ventana Wayland, swapchain, `vk-bootstrap` + VMA, validación en cero errores, compute shader básico escribiendo en imagen `storage` y panel ImGui con FPS + GPU timestamps.
- **Fase 1 — MVP Jugable (Skillshot Arena):** mapa base top-down, movimiento por click derecho, oleadas de NPCs, habilidades `Q` (fireball), `W` (abanico) y `E` (Flash), puntuación, reinicio instantáneo y modo debug de hitboxes.
- **Fase 2 — Pixel-Sand + Fluidos Navier-Stokes en Compute:** terreno reactivo por píxel (pasto quemable, tierra, agua, rocas), estelas de fuego/humo con vórtices reales, explosión de NPCs en esquirlas pixeladas y ondas expansivas en `E`.
- **Fase 3 — Hitboxes avanzados, iluminación 2D y modelado:** pulido de *game feel* (*coyote/buffer*, colisión precisa vs generosa configurable, telegraphs), iluminación 2D en GPU (JFA o Radiance Cascades), mejora visual de sprites/píxeles de personaje y NPCs, y obstáculos destructibles (Box2D v3).
- **Fase 4 — Modo Benchmark GPU:** controles de resolución de grilla (hasta multi-millón de celdas), estrés de partículas/oleadas y comparativa de tiempos por *pass* (incluyendo experimento opcional MLS-MPM).
