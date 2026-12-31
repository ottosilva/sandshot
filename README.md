# Sandshot 2.5D

Arena **2.5D Pixel-Voxel** de práctica de *kiting*, puntería y reflejos inspirada en [loldodgegame.com/skillshot](https://loldodgegame.com/skillshot/), construida sobre un motor propio en **C++20 + Vulkan 1.3 Compute** con simulación en GPU de **pixel-sand (Margolus 2×2)**, **fluidos/humo 2D (Navier-Stokes + *vorticity confinement*)**, **sombras suaves SDF (JFA)**, **partículas 2.5D** y **audio procedural SDL3**.

---

## Instalación rápida (1 comando — Humanos y Agentes)

El script [`scripts/install.sh`](scripts/install.sh) instala dependencias (opcional), compila el binario `Release`, valida Vulkan y registra **Sandshot** como aplicación de escritorio con ícono propio (en el app launcher `~/.local/share/applications/sandshot.desktop`, en `~/Desktop` si existe, y el comando `sandshot` en `~/.local/bin/sandshot`).

```bash
git clone https://github.com/ottosilva/sandshot.git
cd sandshot
./scripts/install.sh --install-deps
```

> **Si ya tenés Vulkan 1.3 + SDL3 + CMake + Ninja + `glslc` instalados**, no necesitás `sudo`:
> ```bash
> ./scripts/install.sh
> ```

Para abrir el juego luego de instalar:
- Buscá **Sandshot** en tu launcher de aplicaciones (`Super + Space` en Omarchy/Hyprland) o en el escritorio.
- O desde terminal: `sandshot` (o `./build/sandshot --windowed` para modo ventana).

Para actualizar a una versión nueva luego de instalar:
```bash
git pull
cmake --build build   # o ./scripts/install.sh si hubo cambios en el instalador/ícono
```
*(Cerrá y volvé a abrir **Sandshot** desde el launcher o terminal; el acceso apunta directo a `build/sandshot`.)*

Para desinstalar los accesos del escritorio:
```bash
./scripts/install.sh --uninstall
```

### Flags útiles de línea de comando
- `sandshot` — arranca en **pantalla completa** (`F11` alterna ventana/fullscreen).
- `sandshot --windowed` — arranca en ventana `1280×720`.
- `sandshot --preset 0|1|2` — calidad de simulación (`720p` 0.92M celdas, `1080p` 2.07M celdas, `1440p Ultra` 3.69M celdas).
- `sandshot --validate --smoke-frames 30` — verificación rápida con Vulkan Validation Layers + reporte GPU.
- `sandshot --benchmark 90 --preset 2` — stress-test GPU con reporte exacto de timestamps por *pass*.

---

## Controles y jugabilidad

Todos los controles son **remapeables desde el menú** (`ESC → CONTROLES Y AJUSTES`) y se guardan en `sandshot_settings.cfg`.

| Control (default) | Acción | Simulación GPU / Audio acoplado |
|---|---|---|
| **Click derecho** | Moverse / kitear hacia el cursor | Pulso táctico en el suelo + polvo en pisadas + click estéreo sutil. |
| **`S`** | **Detenerse (*Stop*)** al instante | Cancela el movimiento en medio del recorrido al estilo LoL. |
| **`Q`** | **Bola de fuego** en línea recta (CD bajo) | Proyectil elevado en 2.5D que lanza luz con sombras SDF reales, estela de vórtices Navier-Stokes y quema el pasto en brasas/cenizas. |
| **`W`** | **Abanico** de 5 proyectiles en cono | Múltiples estelas paralelas ideales para limpiar grupos de lanceros. |
| **`E`** | **Destello (*Flash*)** hacia el cursor | Teletransporte instantáneo con *i-frames*, anillo de choque dorado y sombra residual. |
| **`R`** | **Caos Ultimate** (explosión masiva, **30s CD**) | Detonación radial gigante que barre NPCs, rompe rocas cercanas, libera 12 bolas de fuego radiales y levanta una tormenta de chispas + audio sísmico. |
| **`ESC`** | Menú de juego (Dificultad, Controles, Audio, Salir) | Permite elegir **Fácil / Medio / Difícil / Hardcore**, remapear teclas y salir limpiamente. |
| **`F1` / `Tab`** | **Vulkan GPU Profiler** en vivo | Muestra tiempos exactos en ms por *pass* GPU, cambio de resolución en vivo, hitboxes (`H`), debug fluido (`V`) y VSync. |
| **`F11` / `M`** | Pantalla completa / Mutear audio | Alterna modo pantalla o silencio al instante. |

### Mecánicas destacadas
- **Puntuación y Corazón de Vida Extra (30 pts):** eliminar un NPC suma **+1 punto** y romper una piedra suma **+2 puntos**. Al llegar a los **30 puntos** aparece un **corazón 2.5D flotante** lejos de tu posición en el suelo que podés recoger para ganar **1 vida extra**.
- **Segunda Oportunidad / Despertar Eléctrico:** al morir llevando el corazón, se consume con una **explosión de humo + rayos eléctricos + brasas de plasma cian** en el motor pixel-sand/Navier-Stokes y tu caballero despierta más fuerte:
  - Más velocidad de movimiento y `Q` ligeramente más rápida/grande.
  - **`Q` con rebote:** al impactar un NPC rebota cargada de electricidad hacia el enemigo más cercano.
  - **`W`:** se mantiene igual.
  - **`E` (Flash):** te vuelve **invulnerable durante 4 segundos** (con escudo visual y barra de cuenta regresiva).
  - **`R` (Caos):** el cooldown baja de **30s a 15s**.
- **Rocas voxel destructibles:** cada piedra aguanta `2 / 3 / 4` golpes según dificultad (Fácil / Medio / Difícil), muestra grietas incandescentes al recibir daño y explota en escombros voxel actualizando las sombras SDF en GPU sin tirones. Cuando se rompen **todas** las piedras, emergen 5 nuevas en posiciones aleatorias.
- **Jefe final y victoria:** el jefe del escenario aparece al juntar **5 corazones** o al llegar a **600 bajas**. Rematarlo con **Castigo `[F]`** gana la partida y la termina.
- **Spawns iniciales pseudoaleatorios y cadencia progresiva:** en cada partida los NPCs entran desde bordes distintos alejados del jugador con dificultad creciente.
- **Legibilidad en combate:** los vórtices de humo Navier-Stokes fluyen detrás de los personajes erguidos en 2.5D para que el humo de un poder errado nunca tape a los enemigos.

---

## Stack técnico (C++20 + Vulkan 1.3)

Definido a partir del análisis de 5 repositorios open-source (`GPU-Falling-Sand-CA`, `vulkan-fluid`, `vulkan-sands`, `ron-falling-sand`, `sandengine`):

- **Motor y Compute:** C++20, **Vulkan 1.3** (`VK_KHR_dynamic_rendering`, `VK_KHR_synchronization2`, **GPU Timestamp Queries**), **`vk-bootstrap`**, **`VulkanMemoryAllocator (VMA)`**, **GLM**.
- **Ventana, Input y Audio:** **SDL3** (Wayland/Hyprland nativo + audio procedural estéreo de baja latencia a 48 kHz / 256 frames sobre PipeWire).
- **UI:** **Dear ImGui v1.93** (Dynamic Rendering + fuentes TrueType NotoSans).
- **Shaders GLSL 460 → SPIR-V (`glslc`):**
  - `terrain_init.comp` + `jfa_sdf.comp` (Jump Flooding Algorithm para SDF de obstáculos en vivo).
  - `fluid_inject/advect/vorticity/divergence/pressure/gradient.comp` (Navier-Stokes 2D en `rg16f`/`rgba16f`/`r32f` con condiciones Neumann alrededor de rocas y *vorticity confinement*).
  - `sand_ca.comp` (Margolus 2×2 en 4 fases, 1 thread por bloque 2×2 sobre `R32_UINT` empaquetado con *carried grain shade*).
  - `particles.comp` (pool GPU de 131k–524k partículas 2.5D con gravedad `z`, acoplamiento al fluido y `imageAtomicMax`).
  - `composite.comp` + `bloom_h.comp` + `bloom_v.comp` (cámara perspectiva 2.5D, raymarch voxel escalonado, personajes 2.5D erguidos, sombras suaves SDF 2D, bloom separable half-res y tone-mapping ACES).

---

## Benchmarks reales medidos (AMD Radeon 860M — RADV Vulkan 1.4)

Probado con **`Validation Errors: 0`**:

| Preset | Grilla Pixel-Sand | Grilla Fluido NS | Partículas 2.5D | Modo 2.5D Voxel (Normal / Chaos) |
|---|---:|---:|---:|---:|
| **0 — 720p** *(default)* | `1280×720` (0.92M) | `640×360` | 131,072 | **3.5–5.2 ms GPU (~190–285 FPS)** |
| **1 — 1080p** | `1920×1080` (2.07M) | `960×540` | 262,144 | **~11.0 ms GPU (~91 FPS)** |
| **2 — 1440p Ultra** | `2560×1440` (3.69M) | `1280×720` | 524,288 | Stress-test multi-millón en GPU |

---

## Contribuir (Issues y Pull Requests)

¡Los aportes son bienvenidos!

- **Bugs o ideas:** abrí un [Issue](https://github.com/ottosilva/sandshot/issues/new/choose) usando las plantillas del repositorio.
- **Pull Requests:** todos los PRs deben crearse desde y apuntar a la rama **`development`** (rama por defecto). La rama **`main`** se reserva para versiones estables.
- Leé la guía completa en [`CONTRIBUTING.md`](CONTRIBUTING.md) para ver cómo levantar el entorno Desktop/Web y correr las validaciones antes de enviar tu PR.
