# Contribuir a Sandshot

¡Gracias por querer aportar a **Sandshot**! Ya seas amigo/colaborador o alguien de la comunidad, tanto reportes de bugs como ideas y Pull Requests son bienvenidos.

---

## Flujo de ramas (muy importante)

- **`development`** *(rama por defecto)*: es la rama de integración donde entran todos los cambios nuevos. **Todos los Pull Requests deben salir de `development` y apuntar a `development`.**
- **`main`**: es la rama estable / de producción. Solo recibe cambios desde `development` cuando se publica una versión.

Ambas ramas están protegidas: los cambios se integran mediante **Pull Request** con **CI en verde** y **aprobación del mantenedor (`@ottosilva`)**.

---

## Cómo abrir un Issue

Podés crear un issue desde la pestaña **[Issues](https://github.com/ottosilva/sandshot/issues/new/choose)**:

- **Reportar un bug:** elegí la plantilla de bug e indicá si ocurre en **Desktop (Vulkan)** o **Web (navegador)**, pasos para reproducirlo y capturas/logs si tenés.
- **Sugerir una mejora o feature:** contá la idea y por qué mejoraría el juego. Si querés implementarla vos, avisalo en el mismo issue antes de arrancar cambios grandes para coordinar.

---

## Cómo enviar un Pull Request

### Si no tenés permisos de escritura en el repo (vía Fork)

1. Hacé **Fork** de `ottosilva/sandshot` desde GitHub.
2. Cloná tu fork y configurá `upstream`:
   ```bash
   git clone https://github.com/<tu-usuario>/sandshot.git
   cd sandshot
   git remote add upstream https://github.com/ottosilva/sandshot.git
   ```
3. Asegurate de partir desde `development` actualizado y creá una rama descriptiva:
   ```bash
   git fetch upstream
   git checkout -b feat/mi-mejora upstream/development
   ```
4. Hacé tus cambios, probalos localmente (ver sección siguiente) y commiteá con mensajes claros.
5. Pusheá tu rama a tu fork:
   ```bash
   git push -u origin feat/mi-mejora
   ```
6. Abrí un **Pull Request** en GitHub hacia **`ottosilva/sandshot` → rama `development`** (ya viene seleccionada por defecto).

### Si sos colaborador del repo

1. Actualizá `development` y creá una rama nueva (no pushees directo a `development` ni a `main`):
   ```bash
   git fetch origin
   git checkout -b fix/mi-fix origin/development
   ```
2. Hacé tus cambios, verificá que compilen y pasen los tests, y subí tu rama:
   ```bash
   git push -u origin fix/mi-fix
   ```
3. Abrí un **Pull Request** hacia **`development`**.

> **Convención sugerida de nombres de rama:** `feat/...`, `fix/...`, `vfx/...`, `web/...`, `docs/...`.

---

## Cómo compilar y probar localmente

### Versión Desktop (C++20 + Vulkan 1.3 + SDL3)

```bash
# Instalar dependencias y compilar la primera vez (Arch/Ubuntu/Fedora):
./scripts/install.sh --install-deps

# Compilar cambios y correr tests unitarios CPU:
cmake --build build --parallel
ctest --test-dir build --output-on-failure

# Smoke check de Vulkan con Validation Layers (debe dar Validation Errors: 0):
./build/sandshot --validate --smoke-frames 30
```

### Versión Web (`web/`, TypeScript + WebGL2 + Vite)

```bash
cd web
npm ci
npm run dev      # servidor local de desarrollo
npm run build    # chequeo de tipos TypeScript + build de producción
npm test         # tests unitarios con Vitest
```

---

## Reglas técnicas del proyecto

- **Cero warnings nuevos en C++20:** CI compila con `-Wall -Wextra -Wpedantic -Werror`.
- **Vulkan 1.3 limpio:** todos los shaders `.comp` deben compilar y pasar `spirv-val --target-env vulkan1.3` sin errores, y la ejecución con `--validate` debe mantener `Validation Errors: 0`.
- **Structs sincronizados CPU ↔ GPU:** si tocás `src/sim/gpu_types.hpp`, sincronizá `shaders/common/types.glsl` (y viceversa), así como las constantes de cámara 2.5D entre `src/vk/vulkan_engine.cpp` y `shaders/common/types.glsl`.
- **PRs enfocados:** procurá que cada PR resuelva una cosa concreta; así se revisa y mergea mucho más rápido.

---

## Revisión

Cuando abrís un PR hacia `development`:
1. GitHub Actions ejecuta automáticamente el build de **Desktop + SPIR-V + tests C++** y el build + tests de **Web**.
2. `@ottosilva` recibe la solicitud de revisión automáticamente vía `CODEOWNERS`.
3. Una vez que CI esté en verde y el PR esté aprobado, se integra a `development`.
