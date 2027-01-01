# Contribuir a Sandshot

¡Gracias por querer aportar a **Sandshot**! Reportes de bugs, ideas y Pull Requests son bienvenidos.

---

## Flujo de ramas

- **`development`** *(rama por defecto)*: rama de integración donde entran todos los cambios nuevos. **Todos los Pull Requests deben salir de `development` y apuntar a `development`.**
- **`main`**: rama estable / de producción.

---

## Cómo compilar y probar localmente

### Versión Desktop (Blood v0.0.28 + Vulkan 1.3 + SDL3)

```bash
# Instalar dependencias + Blood v0.0.28 aislado y compilar (Arch/Ubuntu/Fedora):
./scripts/install.sh --install-deps

# Chequear tipos y correr toda la suite de tests en Blood (game, sim, core, audio):
./scripts/blood.sh check
./scripts/blood.sh test

# Compilar los 16 shaders SPIR-V, binario nativo y núcleo Blood WASM:
./scripts/build.sh

# Smoke check de Vulkan con Validation Layers (debe dar Validation Errors: 0):
./build/sandshot --validate --smoke-frames 30
```

### Versión Web (`web/`, TypeScript + WebGL2 + Blood WASM)

```bash
cd web
npm ci
npm run dev      # servidor local de desarrollo
npm run build    # chequeo TypeScript + build de producción Vite
npm test         # tests Vitest ejecutados directamente sobre Blood WASM
```

---

## Reglas técnicas del proyecto

- **100% Blood, cero C++ / CMake:** lógica de juego, audio procedural, SQLite y UI viven en `packages/`.
- **Vulkan 1.3 limpio:** todos los shaders deben pasar `spirv-val --target-env vulkan1.3` y `--validate` debe mantener `Validation Errors: 0`.
- **Structs sincronizados CPU ↔ GPU:** si tocás `packages/sim/gpu_types.blood`, sincronizá `shaders/common/types.glsl` (y viceversa), así como las constantes de cámara 2.5D entre `packages/app/vulkan_engine.blood` y `shaders/common/types.glsl`.
