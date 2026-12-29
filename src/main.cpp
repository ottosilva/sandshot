#include "audio/sound_engine.hpp"
#include "core/settings.hpp"
#include "game/world.hpp"
#include "sim/gpu_types.hpp"
#include "ui/hud.hpp"
#include "vk/vulkan_engine.hpp"

#include <SDL3/SDL.h>
#include <imgui.h>
#include <imgui_impl_sdl3.h>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

namespace {

struct CliOptions {
    int smokeFrames{0};
    int qualityPreset{0};
    bool enableValidation{false};
    bool startChaos{false};
    bool forceWindowed{false};
};

CliOptions parseArgs(int argc, char** argv) {
    CliOptions opts{};
#ifndef NDEBUG
    opts.enableValidation = true;
#endif
    for (int i = 1; i < argc; ++i) {
        if (std::strcmp(argv[i], "--smoke-frames") == 0 && i + 1 < argc) {
            opts.smokeFrames = std::atoi(argv[++i]);
            opts.forceWindowed = true;
        } else if (std::strcmp(argv[i], "--benchmark") == 0 && i + 1 < argc) {
            opts.smokeFrames = std::atoi(argv[++i]);
            opts.startChaos = true;
            opts.forceWindowed = true;
        } else if (std::strcmp(argv[i], "--preset") == 0 && i + 1 < argc) {
            opts.qualityPreset = std::clamp(std::atoi(argv[++i]), 0, 2);
        } else if (std::strcmp(argv[i], "--windowed") == 0) {
            opts.forceWindowed = true;
        } else if (std::strcmp(argv[i], "--validate") == 0) {
            opts.enableValidation = true;
        } else if (std::strcmp(argv[i], "--no-validate") == 0) {
            opts.enableValidation = false;
        }
    }
    return opts;
}

void assignRebind(sandshot::core::KeyBindings& keys, sandshot::ui::RebindAction action, SDL_Scancode sc) {
    using sandshot::ui::RebindAction;
    switch (action) {
        case RebindAction::CastQ:          keys.castQ = sc; break;
        case RebindAction::CastW:          keys.castW = sc; break;
        case RebindAction::CastE:          keys.castE = sc; break;
        case RebindAction::CastR:          keys.castR = sc; break;
        case RebindAction::StopMove:       keys.stopMove = sc; break;
        case RebindAction::ToggleHitboxes: keys.toggleHitboxes = sc; break;
        case RebindAction::ToggleMute:     keys.toggleMute = sc; break;
        case RebindAction::Restart:        keys.restart = sc; break;
        case RebindAction::None:           break;
    }
}

} // namespace

int main(int argc, char** argv) {
    const CliOptions cli = parseArgs(argc, argv);

    // Low-latency audio buffer (~5.3 ms @ 48 kHz) so skillshot casts and impacts feel instantaneous
    SDL_SetHint(SDL_HINT_AUDIO_DEVICE_SAMPLE_FRAMES, "256");

    if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO)) {
        std::cerr << "SDL_Init failed: " << SDL_GetError() << "\n";
        return 1;
    }

    sandshot::core::UserSettings settings{};
    settings.load();

    const bool startFullscreen = !cli.forceWindowed && settings.fullscreen;
    SDL_WindowFlags winFlags = SDL_WINDOW_VULKAN | SDL_WINDOW_RESIZABLE | SDL_WINDOW_HIGH_PIXEL_DENSITY;
    if (startFullscreen) {
        winFlags |= SDL_WINDOW_FULLSCREEN;
    }
    SDL_Window* window = SDL_CreateWindow("Sandshot 2.5D — Vulkan 1.3 Voxel & Pixel-Sand Arena", 1280, 720, winFlags);
    if (!window) {
        std::cerr << "SDL_CreateWindow failed: " << SDL_GetError() << "\n";
        SDL_Quit();
        return 1;
    }

    sandshot::vk::VulkanEngine engine{};
    if (!engine.init(window, cli.enableValidation)) {
        std::cerr << "VulkanEngine initialization failed.\n";
        SDL_DestroyWindow(window);
        SDL_Quit();
        return 1;
    }

    sandshot::audio::SoundEngine sound{};
    sound.init(cli.smokeFrames > 0);
    sound.setMasterVolume(settings.masterVolume);
    sound.setMuted(settings.audioMuted);

    sandshot::game::ArenaWorld world{settings.difficulty};
    sandshot::vk::SimTuning tuning{};
    tuning.qualityPreset = cli.qualityPreset;
    tuning.activeParticles = static_cast<int>(sandshot::sim::kQualityPresets[cli.qualityPreset].particleCount);

    if (cli.qualityPreset != 0) {
        engine.setQualityPreset(cli.qualityPreset, world.rocks());
    } else {
        engine.resetTerrain(world.rocks());
    }

    sandshot::ui::HudState hudState{};
    hudState.showMainMenu = (cli.smokeFrames == 0); // start with clean menu for players; instant run in CLI benchmark
    hudState.hasStartedOnce = (cli.smokeFrames > 0);
    hudState.chaosLoop = cli.startChaos;

    if (cli.startChaos) {
        world.setGodMode(true);
        world.tryCastR();
    }

    bool running = true;
    constexpr double kFixedDt = 1.0 / 120.0;
    double accumulator = 0.0;
    double simClock = 0.0;
    double chaosTimer = 0.0;
    std::uint64_t prevTicks = SDL_GetPerformanceCounter();
    const double perfFreq = static_cast<double>(SDL_GetPerformanceFrequency());

    std::vector<sandshot::sim::GpuEmitter> gpuEmitters;
    std::vector<sandshot::sim::GpuEntity> gpuEntities;
    std::vector<sandshot::sim::GpuHitbox> gpuHitboxes;
    gpuEmitters.reserve(sandshot::vk::VulkanEngine::kMaxEmitters);
    gpuEntities.reserve(sandshot::vk::VulkanEngine::kMaxEntities);
    gpuHitboxes.reserve(sandshot::vk::VulkanEngine::kMaxHitboxes);

    int renderedFrames = 0;

    while (running) {
        sandshot::game::InputState frameInput{};
        SDL_Event ev{};
        while (SDL_PollEvent(&ev)) {
            ImGui_ImplSDL3_ProcessEvent(&ev);
            const ImGuiIO& io = ImGui::GetIO();

            switch (ev.type) {
                case SDL_EVENT_QUIT:
                    running = false;
                    break;
                case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED:
                case SDL_EVENT_WINDOW_RESIZED:
                    engine.onWindowResized();
                    break;
                case SDL_EVENT_KEY_DOWN: {
                    if (ev.key.repeat) break;
                    const SDL_Scancode sc = ev.key.scancode;

                    // Capture custom keybind when waiting in Menu
                    if (hudState.rebinding != sandshot::ui::RebindAction::None) {
                        if (sc != SDL_SCANCODE_ESCAPE) {
                            assignRebind(settings.keys, hudState.rebinding, sc);
                            settings.save();
                        }
                        hudState.rebinding = sandshot::ui::RebindAction::None;
                        break;
                    }

                    if (sc == SDL_SCANCODE_ESCAPE) {
                        if (hudState.showMainMenu && hudState.showSettingsSubmenu) {
                            hudState.showSettingsSubmenu = false;
                        } else {
                            hudState.showMainMenu = !hudState.showMainMenu;
                            if (!hudState.showMainMenu) hudState.hasStartedOnce = true;
                        }
                    } else if (hudState.showMainMenu && !hudState.showSettingsSubmenu &&
                               (sc == SDL_SCANCODE_RETURN || sc == SDL_SCANCODE_KP_ENTER)) {
                        hudState.showMainMenu = false;
                        hudState.hasStartedOnce = true;
                    } else if (sc == SDL_SCANCODE_F11) {
                        settings.fullscreen = !settings.fullscreen;
                        SDL_SetWindowFullscreen(window, settings.fullscreen);
                        settings.save();
                    } else if (sc == SDL_SCANCODE_F1 || sc == SDL_SCANCODE_TAB) {
                        hudState.showProfilerPanel = !hudState.showProfilerPanel;
                    } else if (sc == settings.keys.toggleHitboxes) {
                        tuning.showHitboxes = !tuning.showHitboxes;
                    } else if (sc == SDL_SCANCODE_V) {
                        tuning.showFluidDebug = !tuning.showFluidDebug;
                    } else if (sc == settings.keys.toggleMute) {
                        settings.audioMuted = !settings.audioMuted;
                        sound.setMuted(settings.audioMuted);
                        settings.save();
                    } else if (!hudState.showMainMenu && !io.WantCaptureKeyboard) {
                        if (sc == settings.keys.castQ)    frameInput.castQ = true;
                        if (sc == settings.keys.castW)    frameInput.castW = true;
                        if (sc == settings.keys.castE)    frameInput.castE = true;
                        if (sc == settings.keys.castR)    frameInput.castR = true;
                        if (sc == settings.keys.stopMove) frameInput.stopMove = true;
                        if (sc == settings.keys.restart ||
                            (!world.isAlive() && sc == SDL_SCANCODE_SPACE)) {
                            frameInput.restart = true;
                        }
                    }
                    break;
                }
                case SDL_EVENT_MOUSE_BUTTON_DOWN:
                    if (!hudState.showMainMenu && !io.WantCaptureMouse && ev.button.button == SDL_BUTTON_RIGHT) {
                        frameInput.rightClickPressed = true;
                    }
                    break;
                default:
                    break;
            }
        }

        const std::uint64_t nowTicks = SDL_GetPerformanceCounter();
        double rawDt = static_cast<double>(nowTicks - prevTicks) / perfFreq;
        prevTicks = nowTicks;
        rawDt = std::clamp(rawDt, 0.0005, 0.05);
        simClock += rawDt;

        const float instMs = static_cast<float>(rawDt * 1000.0);
        const float instFps = 1000.0f / std::max(0.05f, instMs);
        hudState.frameMsSmoothed = hudState.frameMsSmoothed * 0.90f + instMs * 0.10f;
        hudState.fpsSmoothed = hudState.fpsSmoothed * 0.90f + instFps * 0.10f;

        float mx = 0.0f, my = 0.0f;
        const SDL_MouseButtonFlags mouseBtns = SDL_GetMouseState(&mx, &my);
        const ImGuiIO& io = ImGui::GetIO();
        frameInput.cursorWorld = engine.screenToArena(mx, my, world.config().width, world.config().height);
        frameInput.rightClickHeld = !hudState.showMainMenu && !io.WantCaptureMouse && ((mouseBtns & SDL_BUTTON_RMASK) != 0);

        if (!hudState.showMainMenu) {
            if (hudState.chaosLoop) {
                chaosTimer += rawDt;
                if (chaosTimer >= 0.45) {
                    chaosTimer = 0.0;
                    world.triggerChaosBurst();
                }
            }

            if (frameInput.restart) {
                world.reset();
                engine.resetTerrain(world.rocks());
                frameInput.restart = false;
            }

            accumulator += rawDt;
            bool appliedOnce = false;
            while (accumulator >= kFixedDt) {
                sandshot::game::InputState stepIn = frameInput;
                if (appliedOnce) {
                    stepIn.castQ = false;
                    stepIn.castW = false;
                    stepIn.castE = false;
                    stepIn.castR = false;
                    stepIn.stopMove = false;
                    stepIn.rightClickPressed = false;
                }
                world.step(static_cast<float>(kFixedDt), stepIn);
                accumulator -= kFixedDt;
                appliedOnce = true;
            }
            if (!appliedOnce && (frameInput.castQ || frameInput.castW || frameInput.castE ||
                                 frameInput.castR || frameInput.stopMove || frameInput.rightClickPressed)) {
                world.step(0.0001f, frameInput);
            }
        } else {
            accumulator = 0.0;
        }

        // Play procedural stereo-panned SFX
        const auto audioCues = world.consumeAudioCues();
        for (const auto& cue : audioCues) {
            const float pan = (cue.pos.x / std::max(1.0f, world.config().width)) * 2.0f - 1.0f;
            sound.play(cue.kind, pan, cue.gain);
        }

        // Pack GPU buffers from authoritative CPU state
        gpuEmitters.clear();
        const auto events = world.consumeEvents();
        for (const auto& e : events) {
            if (gpuEmitters.size() >= sandshot::vk::VulkanEngine::kMaxEmitters) break;
            sandshot::sim::GpuEmitter ge{};
            ge.prevPos = e.prevPos;
            ge.pos = e.pos;
            ge.dir = e.dir;
            ge.radius = e.radius;
            ge.strength = e.strength;
            ge.kind = static_cast<std::uint32_t>(e.kind);
            gpuEmitters.push_back(ge);
        }

        gpuEntities.clear();
        {
            const auto& p = world.player();
            sandshot::sim::GpuEntity ge{};
            ge.pos = p.pos;
            ge.facing = p.facing;
            ge.radius = p.radius;
            ge.animPhase = p.animPhase;
            ge.kind = 0u;
            ge.flags = (p.castAnimTimer > 0.0f ? 1u : 0u) | (p.invulnTimer > 0.0f ? 2u : 0u);
            gpuEntities.push_back(ge);
        }
        for (const auto& npc : world.npcs()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity ge{};
            ge.pos = npc.pos;
            ge.facing = npc.facing;
            ge.radius = npc.radius;
            ge.animPhase = npc.animPhase;
            ge.kind = 1u;
            gpuEntities.push_back(ge);
        }
        for (const auto& proj : world.projectiles()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity ge{};
            ge.pos = proj.pos;
            const float vlen = std::hypot(proj.vel.x, proj.vel.y);
            ge.facing = (vlen > 1e-4f) ? (proj.vel / vlen) : sandshot::game::Vec2{1.0f, 0.0f};
            ge.radius = proj.radius;
            ge.animPhase = proj.age;
            ge.kind = (proj.kind == sandshot::game::SkillKind::FireballQ) ? 2u : 3u;
            gpuEntities.push_back(ge);
        }
        for (const auto& rock : world.rocks()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity ge{};
            ge.pos = rock.pos;
            ge.facing = {
                static_cast<float>(rock.hp) / static_cast<float>(std::max(1, rock.maxHp)),
                rock.hitFlash
            };
            ge.radius = rock.radius;
            ge.kind = 4u;
            ge.flags = rock.id;
            gpuEntities.push_back(ge);
        }

        gpuHitboxes.clear();
        if (tuning.showHitboxes) {
            for (const auto& hb : world.collectHitboxes()) {
                if (gpuHitboxes.size() >= sandshot::vk::VulkanEngine::kMaxHitboxes) break;
                gpuHitboxes.push_back({hb.center, hb.radius, hb.category});
            }
        }

        sandshot::sim::GpuSimParams params{};
        params.arenaWidth = world.config().width;
        params.arenaHeight = world.config().height;
        params.dt = static_cast<float>(std::min(rawDt, 0.033));
        params.time = static_cast<float>(simClock);
        params.playerAlive = world.isAlive() ? 1u : 0u;
        params.playerPos = world.player().pos;
        params.cursorPos = frameInput.cursorWorld;
        params.moveMarkerPos = world.player().moveMarkerPos;
        params.moveMarkerAlpha = std::clamp(world.player().moveMarkerTimer / 0.40f, 0.0f, 1.0f);
        params.eRange = world.config().eMaxRange;
        params.flashGhostPos = world.player().flashGhostPos;
        params.flashGhostAlpha = std::clamp(world.player().flashGhostTimer / 0.42f, 0.0f, 1.0f);
        params.playerInvuln = world.player().invulnTimer;
        params.chaosRingPos = world.player().chaosRingPos;
        params.chaosRingAlpha = std::clamp(world.player().chaosRingTimer / 0.72f, 0.0f, 1.0f);
        params.chaosBlastRadius = world.config().rBlastRadius;

        const float shake = world.screenShake();
        if (shake > 0.001f) {
            params.screenShakeX = std::sin(static_cast<float>(simClock) * 73.0f) * shake * 5.0f;
            params.screenShakeY = std::cos(static_cast<float>(simClock) * 89.0f) * shake * 5.0f;
        }

        const bool refreshObstacles = world.consumeObstaclesDirty();
        sandshot::ui::HudActions hudActions{};
        engine.renderFrame(params, gpuEmitters, gpuEntities, gpuHitboxes, tuning, refreshObstacles, [&]() {
            hudActions = sandshot::ui::drawGameHudAndProfiler(world, engine, tuning, settings, hudState);
        });

        sound.setMasterVolume(settings.masterVolume);
        sound.setMuted(settings.audioMuted);

        if (hudActions.settingsChanged) {
            settings.save();
        }
        if (hudActions.difficultyChanged) {
            world.setDifficulty(settings.difficulty, true);
            engine.resetTerrain(world.rocks());
        }
        if (hudActions.requestRestart) {
            world.reset();
            engine.resetTerrain(world.rocks());
        }
        if (hudActions.requestResetTerrain) {
            engine.resetTerrain(world.rocks());
        }
        if (hudActions.requestChaosBurst) {
            world.triggerChaosBurst();
        }
        if (hudActions.presetChanged) {
            engine.setQualityPreset(tuning.qualityPreset, world.rocks());
        }
        if (hudActions.vsyncChanged) {
            engine.setVsync(tuning.vsync);
        }
        if (hudActions.fullscreenChanged) {
            SDL_SetWindowFullscreen(window, settings.fullscreen);
        }
        if (hudActions.requestQuit) {
            running = false;
        }

        ++renderedFrames;
        if (cli.smokeFrames > 0 && renderedFrames >= cli.smokeFrames) {
            const auto& t = engine.gpuTimings();
            std::cout << "=== Sandshot 2.5D Vulkan 1.3 GPU Report (" << renderedFrames << " frames) ===\n"
                      << "GPU:                 " << engine.gpuName() << "\n"
                      << "Sim Grid:            " << engine.simWidth() << "x" << engine.simHeight()
                      << " (" << (engine.simWidth() * engine.simHeight() / 1e6) << "M cells)\n"
                      << "Fluid Grid:          " << engine.fluidWidth() << "x" << engine.fluidHeight() << "\n"
                      << "Particles:           " << tuning.activeParticles << "\n"
                      << "Fluid Inject+Advect: " << t.fluidInjectAdvectMs << " ms\n"
                      << "Fluid Vorticity:     " << t.fluidVorticityMs << " ms\n"
                      << "Fluid Pressure:      " << t.fluidPressureMs << " ms\n"
                      << "Sand CA (Margolus):  " << t.sandCaMs << " ms\n"
                      << "2.5D Particles:      " << t.particlesMs << " ms\n"
                      << "2.5D Voxel + SDF:    " << t.compositeLightMs << " ms\n"
                      << "HDR Bloom + ACES:    " << t.bloomToneMapMs << " ms\n"
                      << "ImGui HUD:           " << t.imguiHudMs << " ms\n"
                      << "TOTAL GPU TIME:      " << t.totalGpuMs << " ms\n"
                      << "Validation Errors:   " << engine.validationErrors() << "\n";
            running = false;
        }
    }

    const std::uint32_t valErrs = engine.validationErrors();
    sound.shutdown();
    engine.shutdown();
    SDL_DestroyWindow(window);
    SDL_Quit();
    return (valErrs == 0) ? 0 : 2;
}
