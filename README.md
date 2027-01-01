# Sandshot (2.5D)

Arena **2.5D Pixel-Voxel** de práctica de *kiting*, puntería y reflejos inspirada en [loldodgegame.com/skillshot](https://loldodgegame.com/skillshot/), construida **100% en [Blood](https://github.com/anomalyco/blood) (`v0.0.28`) + Vulkan 1.3 Compute** — cero C++, cero CMake, cero Dear ImGui — con simulación en GPU de **pixel-sand (Margolus 2×2)**, **fluidos/humo 2D (Navier-Stokes + *vorticity confinement*)**, **sombras suaves SDF (JFA)**, **partículas 2.5D**, **audio procedural sintetizado nativamente en Blood** (`pkg/audio` + `pkg/audio.sfx`), **persistencia SQLite pura en Blood** (`pkg/bsqlite`) y **núcleo WebAssembly compilado desde Blood** para la versión web.

---

## Instalación rápida (1 comando)

El script [`scripts/install.sh`](scripts/install.sh) instala dependencias (opcional, incluyendo Blood `v0.0.28` aislado), compila los 16 shaders SPIR-V y el binario nativo Release, valida Vulkan y registra **Sandshot** como aplicación de escritorio con ícono propio (`~/.local/share/applications/sandshot.desktop`, `~/Desktop` si existe, y el comando `sandshot` en `~/.local/bin/`).

```bash
git clone https://github.com/ottosilva/sandshot.git
cd sandshot
./scripts/install.sh --install-deps
```

> **Si ya tenés Vulkan 1.3 + SDL3 + FreeType2 + `clang` + `glslc` + Blood `v0.0.28`**, no necesitás `sudo`:
> ```bash
> ./scripts/install.sh
> ```

Para abrir el juego luego de instalar:
- Buscá **Sandshot** en tu launcher de aplicaciones (`Super + Space` en Omarchy/Hyprland).
- O desde terminal: `sandshot` (o `sandshot --windowed` para modo ventana).

Para recompilar tras hacer cambios:
```bash
./scripts/build.sh
```
*(Cerrá y volvé a abrir **Sandshot** desde el launcher o terminal; el acceso apunta directo a `build/sandshot`.)*

Para desinstalar los accesos del escritorio:
```bash
./scripts/install.sh --uninstall
```

### Flags útiles de línea de comando
- `sandshot` — arranca en **pantalla completa** (`F11` alterna ventana/fullscreen).
- `sandshot --windowed` — arranca en ventana `1280×720`.
- `sandshot --preset 0..4` — calidad de simulación (`Muy Bajo 360p`, `Bajo 540p`, `Medio 720p`, `Alto 1080p`, `Ultra 1440p`).
- `sandshot --sound-lab` — abre el **Laboratorio de Sonido** interactivo (`F2`) con sandbox y medición de micro-ducking en vivo.
- `sandshot --validate --smoke-frames 30` — verificación rápida con Vulkan Validation Layers + reporte GPU (`Validation Errors: 0`).
- `sandshot --benchmark 90 --preset 2` — stress-test GPU con timestamps exactos por *pass*.

---

## Controles y jugabilidad

Todos los controles son **remapeables desde el menú** (`ESC → CONTROLES Y AJUSTES`) y se guardan en `sandshot_settings.cfg`.

| Control (default) | Acción | Simulación GPU / Audio acoplado |
|---|---|---|
| **WASD** o **Click derecho** | Moverse / kitear | Pulso táctico en el suelo, polvo en pisadas y frenado inmediato al soltar WASD. |
| **`X`** | **Detenerse (*Stop*)** | Cancela el movimiento de click derecho al instante. |
| **`Q`** | **Bola de Fuego** *(Clásico)* / **Disparo de Agua** *(Cortocircuito)* | Proyectil 2.5D con luz dinámica, estela Navier-Stokes, hitmarker psicoacústico con escala pentatónica en Re Mayor y 5 variantes round-robin anti-fatiga. 25 aciertos seguidos activan **Overdrive x2**. |
| **`E`** | **Destello Arcano** | Teletransporte rápido con *i-frames*, detección *near-miss* y sombra residual. |
| **`F`** | **Flash** *(o **Castigo** contra el Jefe)* | Flash estilo LoL; durante el combate contra el Jefe se transforma en **Castigo [F]** para rematar los últimos 300 HP en rango. |
| **`R`** | **Caos Ultimate** / **Tormenta Cortocircuito** (30s CD) | Inhale de vacío de 45ms + detonación radial que evapora el arroyo en vapor o electrocuta a toda la bandada. |
| **`ESC`** | Menú de juego | Selección de modo (**A · Clásico** / **B · Cortocircuito**), 4 dificultades, Top 10 SQLite, controles y audio. |
| **`F1` / `Tab`** | **Vulkan GPU Profiler** | Tiempos por *pass* en ms, calidad en vivo, hitboxes (`H`), debug fluido (`V`) y prácticas de Jefe. |
| **`F2`** | **Laboratorio de Sonido** | Audición en vivo de los 51 cues sintetizados en Blood, medidores L/R y micro-ducking por bus. |
| **`F11` / `M`** | Pantalla completa / Mutear audio | Alterna modo pantalla o silencio al instante. |

---

## Arquitectura 100% Blood (`workspace.blood`)

- **`packages/game` (`sandshot_game`, `caps: []`)**: toda la lógica autoritativa de combate a 120 Hz (jugador, NPCs, proyectiles, Q/E/F/R, 10 orbes/buffs, arroyo evaporable, jefes **IGNIS REX** y **VOLT-REX MK.IX**, **Castigo [F]**, puntuación prorrateada) en Blood puro con 0 FFI.
- **`packages/game_wasm` (`sandshot_wasm`, `caps: []`)**: compila `sandshot_game` a `wasm32-unknown-unknown` (`web/public/sandshot_game.wasm`, 179 KB, 0 imports) para que el juego web ejecute exactamente el mismo código Blood.
- **`packages/sim` (`sandshot_sim`, `caps: []`)**: structs `@repr(C)` exactos `std140`/`std430` sincronizados byte a byte con `shaders/common/types.glsl` + 5 presets de calidad.
- **`packages/core` (`sandshot_core`)**: ajustes (`sandshot_settings.cfg`) y base de datos de puntajes (`sandshot_scores.db`) sobre **`pkg/bsqlite`** puro en Blood (100% compatible con bases existentes).
- **`packages/audio` (`sandshot_audio`, `caps: []`)**: motor de síntesis procedural y mezclador estéreo de 64 voces y 4 buses escrito 100% en Blood sobre **`pkg/audio`** + **`pkg/audio.sfx`** (51 cues psicoacústicos, anti-fatiga round-robin, micro-ducking, cama ambiental estéreo y soft-knee limiter).
- **`packages/app` (`sandshot`)**: orquestador Vulkan 1.3 (`vulkan_engine.blood`), renderizador 2D inmediato propio en Blood (`ui_renderer.blood`, `hud_draw.blood`, `hud_menus.blood`) sobre `ui_quad.vert/frag` + atlas dual FreeType2 (sin Dear ImGui), loop principal SDL3 (`main.blood`) y un shim C11 mínimo (`ffi/platform_shim.c`) para los enlaces ABI del sistema (`SDL3`, `vulkan`, `freetype`).

---

## Verificación y Tests

```bash
./scripts/blood.sh check                 # Chequeo completo del workspace Blood
./scripts/blood.sh test                  # Tests unitarios Blood (game, sim, core, audio)
./scripts/build.sh                       # Compila 16 shaders SPIR-V + binario nativo + WASM
./build/sandshot --validate --smoke-frames 30   # Debe reportar Validation Errors: 0
cd web && npm test && npm run build      # 14 tests Vitest sobre Blood WASM + build Vite
```

---

## Contribuir (Issues y Pull Requests)

- **Bugs o ideas:** abrí un [Issue](https://github.com/ottosilva/sandshot/issues/new/choose).
- **Pull Requests:** crealos desde y hacia **`development`** (leé [`CONTRIBUTING.md`](CONTRIBUTING.md)).
