## Resumen

<!-- Explicá brevemente qué cambia este PR y por qué. -->

<!-- Si resuelve un issue, linkealo así: Closes #12 -->

## Rama destino

- [ ] Este PR parte desde **`development`** y apunta a la rama **`development`** (no a `main`).

## Área afectada

- [ ] Desktop (C++20 / Vulkan 1.3 / SDL3)
- [ ] Shaders / Simulación GPU (`shaders/`)
- [ ] Web (`web/` / `api/`)
- [ ] Documentación / CI / Scripts

## Cómo se probó

- [ ] Desktop: `cmake --build build && ctest --test-dir build --output-on-failure`
- [ ] Desktop Vulkan smoke check: `./build/sandshot --validate --smoke-frames 30` (`Validation Errors: 0`)
- [ ] Web: `cd web && npm run build && npm test`
- [ ] Probado manualmente jugando

## Capturas / Video (opcional)

<!-- Si el cambio es visual, de UI o de VFX, agregá una captura o clip corto. -->
