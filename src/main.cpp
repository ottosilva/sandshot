#include "audio/sound_engine.hpp"
#include "core/score_db.hpp"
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
    int qualityPreset{-1};
    bool enableValidation{false};
    bool startChaos{false};
    bool startBoss{false};
    bool startSoundLab{false};
    bool forceWindowed{false};
    std::string dbPathOverride;
    std::string dumpFramePath;
    std::string dumpScreenPath;
    std::string dumpAtlasPath;
    std::string demoScene; // "", "evap", "refill", "flash", "hud_x2", "gameover", "qburn", "electro_flock", "electro_short"
    int modeOverride{-1};  // -1 = use settings, 0 = Classic, 1 = ElectroCoop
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
            opts.qualityPreset = std::clamp(std::atoi(argv[++i]), 0, sandshot::sim::kQualityPresetCount - 1);
        } else if (std::strcmp(argv[i], "--windowed") == 0) {
            opts.forceWindowed = true;
        } else if (std::strcmp(argv[i], "--sound-lab") == 0) {
            opts.startSoundLab = true;
        } else if (std::strcmp(argv[i], "--validate") == 0) {
            opts.enableValidation = true;
        } else if (std::strcmp(argv[i], "--no-validate") == 0) {
            opts.enableValidation = false;
        } else if (std::strcmp(argv[i], "--boss") == 0) {
            opts.startBoss = true;
        } else if (std::strcmp(argv[i], "--db") == 0 && i + 1 < argc) {
            opts.dbPathOverride = argv[++i];
        } else if (std::strcmp(argv[i], "--dump-frame") == 0 && i + 1 < argc) {
            opts.dumpFramePath = argv[++i];
        } else if (std::strcmp(argv[i], "--dump-screen") == 0 && i + 1 < argc) {
            opts.dumpScreenPath = argv[++i];
        } else if (std::strcmp(argv[i], "--dump-atlas") == 0 && i + 1 < argc) {
            opts.dumpAtlasPath = argv[++i];
        } else if (std::strcmp(argv[i], "--demo-scene") == 0 && i + 1 < argc) {
            opts.demoScene = argv[++i];
            opts.forceWindowed = true;
        } else if (std::strcmp(argv[i], "--mode") == 0 && i + 1 < argc) {
            const char* m = argv[++i];
            if (std::strcmp(m, "electro") == 0 || std::strcmp(m, "b") == 0 || std::strcmp(m, "1") == 0) {
                opts.modeOverride = 1;
            } else {
                opts.modeOverride = 0;
            }
        }
    }
    return opts;
}

void assignRebind(sandshot::core::KeyBindings& keys, sandshot::ui::RebindAction action, SDL_Scancode sc) {
    using sandshot::ui::RebindAction;
    switch (action) {
        case RebindAction::CastQ:          keys.castQ = sc; break;
        case RebindAction::CastE:          keys.castE = sc; break;
        case RebindAction::CastF:          keys.castF = sc; break;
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
    SDL_WindowFlags winFlags = SDL_WINDOW_VULKAN | SDL_WINDOW_HIGH_PIXEL_DENSITY;
    if (cli.smokeFrames == 0) {
        winFlags |= SDL_WINDOW_RESIZABLE;
    }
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
    sound.setHitmarkerVolume(settings.hitmarkerVolume);
    sound.setAmbientVolume(settings.ambientVolume);
    sound.setAmbientEnabled(settings.ambientEnabled);
    sound.setMuted(settings.audioMuted);

    if (cli.modeOverride >= 0) {
        settings.gameMode = static_cast<sandshot::game::GameMode>(cli.modeOverride);
    } else if (cli.demoScene == "electro_flock" || cli.demoScene == "electro_short" ||
               cli.demoScene == "boss_electro" || cli.demoScene == "boss_electro_exec") {
        settings.gameMode = sandshot::game::GameMode::ElectroCoop;
    } else if (cli.demoScene == "boss_classic" || cli.demoScene == "boss_classic_exec") {
        settings.gameMode = sandshot::game::GameMode::Classic;
    }

    sandshot::game::ArenaWorld world{settings.difficulty, 0u, settings.gameMode};
    const int initialPreset = (cli.qualityPreset >= 0)
        ? cli.qualityPreset
        : std::clamp(settings.qualityPreset, 0, sandshot::sim::kQualityPresetCount - 1);
    const auto& presetCfg = sandshot::sim::kQualityPresets[initialPreset];

    sandshot::vk::SimTuning tuning{};
    tuning.qualityPreset = initialPreset;
    tuning.activeParticles = static_cast<int>(presetCfg.particleCount);
    tuning.pressureIters = presetCfg.pressureIters;
    tuning.sandPasses = presetCfg.sandPasses;

    if (initialPreset != sandshot::sim::kDefaultQualityPreset) {
        engine.setQualityPreset(initialPreset, world.rocks(), world.gameMode());
    } else {
        engine.resetTerrain(world.rocks(), world.gameMode());
    }

    sandshot::core::ScoreDb scoreDb{};
    const bool useScoreDb = (cli.smokeFrames == 0) || !cli.dbPathOverride.empty();
    const std::string dbPath = cli.dbPathOverride.empty() ? "sandshot_scores.db" : cli.dbPathOverride;
    if (useScoreDb) {
        scoreDb.open(dbPath);
    }

    sandshot::ui::HudState hudState{};
    hudState.showMainMenu = (cli.smokeFrames == 0) && !cli.startBoss && !cli.startSoundLab;
    hudState.hasStartedOnce = (cli.smokeFrames > 0) || cli.startBoss || cli.startSoundLab;
    hudState.showSoundLab = cli.startSoundLab;
    hudState.chaosLoop = cli.startChaos;

    auto refreshLeaderboard = [&]() {
        if (!scoreDb.isOpen()) return;
        hudState.topScores = scoreDb.topScores(10, hudState.leaderboardFilter, hudState.leaderboardModeFilter);
        hudState.recentAliases = scoreDb.recentAliases(8);
        world.setBestScore(std::max(world.bestScore(), scoreDb.bestScore(-1, {}, static_cast<int>(world.gameMode()))));
    };

    if (scoreDb.isOpen()) {
        hudState.activeAlias = scoreDb.loadLastAlias();
        refreshLeaderboard();
    }
    if (cli.smokeFrames == 0 && !cli.startSoundLab && hudState.activeAlias.empty()) {
        hudState.needsInitialAlias = true;
        hudState.focusAliasInput = true;
    }

    if (cli.startSoundLab) {
        world.setGodMode(true);
        world.setAutoSpawn(false);
        world.reset();
        const auto p0 = world.player().pos;
        world.spawnNpcAt(p0 + sandshot::game::Vec2{150.0f, 0.0f}, 0.01f);
        world.spawnNpcAt(p0 + sandshot::game::Vec2{135.0f, -95.0f}, 0.01f);
        world.spawnNpcAt(p0 + sandshot::game::Vec2{148.0f, -82.0f}, 0.01f);
        world.spawnNpcAt(p0 + sandshot::game::Vec2{-155.0f, 35.0f}, 0.01f);
    }

    if (cli.startChaos) {
        world.setGodMode(true);
        world.tryCastR();
    }
    if (cli.startBoss) {
        world.spawnBossNow();
    }
    if (!cli.demoScene.empty()) {
        if (cli.demoScene == "evap" || cli.demoScene == "refill") {
            world.setGodMode(true);
            world.tryCastF({545.0f, 165.0f});
            world.tryCastR();
        } else if (cli.demoScene == "qburn") {
            world.setAutoSpawn(false);
            world.setGodMode(true);
            world.reset(1337u);
            world.spawnNpcAt({268.0f, 170.0f}, 0.01f);
            world.spawnNpcAt({775.0f, 216.0f}, 0.01f);
            world.tryCastQ({268.0f, 170.0f});
        } else if (cli.demoScene == "electro_flock" || cli.demoScene == "electro_short" || cli.demoScene == "electro_storm") {
            world.setAutoSpawn(false);
            world.setGodMode(true);
            world.setGameMode(sandshot::game::GameMode::ElectroCoop, true);
            world.reset(1337u);
            // Spawn unobstructed target grey robot chicken on the right + nearby intact chickens for visual comparison!
            world.spawnNpcAt({595.0f, 265.0f}, 0.01f);
            world.spawnNpcAt({655.0f, 295.0f}, 0.01f);
            world.spawnNpcAt({325.0f, 225.0f}, 0.01f);
            world.spawnNpcAt({355.0f, 320.0f}, 0.01f);
            world.spawnNpcAt({685.0f, 185.0f}, 0.01f);
            engine.resetTerrain(world.rocks(), world.gameMode());
        } else if (cli.demoScene == "boss_classic" || cli.demoScene == "boss_classic_exec" ||
                   cli.demoScene == "boss_electro" || cli.demoScene == "boss_electro_exec" ||
                   cli.demoScene == "boss_smite") {
            const bool isElec = (cli.demoScene == "boss_electro" || cli.demoScene == "boss_electro_exec");
            const bool isExec = (cli.demoScene == "boss_classic_exec" || cli.demoScene == "boss_electro_exec" || cli.demoScene == "boss_smite");
            world.setAutoSpawn(false);
            world.setGodMode(true);
            world.setGameMode(isElec ? sandshot::game::GameMode::ElectroCoop : sandshot::game::GameMode::Classic, true);
            world.reset(1337u);
            world.spawnBossNow();
            sandshot::game::InputState idle{};
            // Advance past intro & right into Nidalee-Q spear mid-flight!
            for (int s = 0; s < 146; ++s) {
                world.step(1.0f / 60.0f, idle);
            }
            if (isExec) {
                world.setBossHpForTesting(300.0f);
                world.step(1.0f / 60.0f, idle);
            }
            if (cli.demoScene == "boss_smite") {
                world.tryCastE(world.boss().pos);
                world.tryCastF(world.boss().pos);
            }
            engine.resetTerrain(world.rocks(), world.gameMode());
        } else if (cli.demoScene == "flash") {
            world.setGodMode(true);
            world.tryCastF({650.0f, 210.0f});
        } else if (cli.demoScene == "hud_x2" || cli.demoScene == "gameover") {
            // Deterministic showcase: 28 consecutive Q skillshots (x2 active!), walking km, + 100 kills Heart!
            world.setAutoSpawn(false);
            world.setGodMode(true);
            world.reset(1337u);
            sandshot::game::InputState moveIn{};
            for (int k = 0; k < 27; ++k) {
                world.spawnNpcAt(world.player().pos + sandshot::game::Vec2{75.0f, 0.0f}, 0.01f);
                world.tryCastQ(world.player().pos + sandshot::game::Vec2{120.0f, 0.0f});
                moveIn.moveAxis = ((k % 2) == 0) ? sandshot::game::Vec2{0.0f, 1.0f} : sandshot::game::Vec2{0.0f, -1.0f};
                for (int s = 0; s < 36; ++s) {
                    world.step(1.0f / 60.0f, moveIn);
                }
            }
            // Spawn 75 more and clear with R -> crosses 100 kills -> Heart spawns on arena!
            for (int i = 0; i < 75; ++i) {
                const float a = static_cast<float>(i) * 0.08f;
                world.spawnNpcAt(world.player().pos + sandshot::game::Vec2{std::cos(a), std::sin(a)} * 95.0f, 5.0f);
            }
            world.tryCastR();
            if (cli.demoScene == "hud_x2") {
                // Collect the Heart so 2 ruby hearts show, then fire 1 more Q so Overdrive x25 + Heart are live!
                sandshot::game::InputState toHeart{};
                toHeart.cursorWorld = world.heartPickup().pos;
                toHeart.rightClickPressed = true;
                for (int s = 0; s < 300 && world.heartPickup().active; ++s) {
                    world.step(1.0f / 60.0f, toHeart);
                    toHeart.rightClickPressed = false;
                }
                world.consumeEvents();
                world.consumeAudioCues();
                for (const auto& n : world.consumeHudNotices()) {
                    sandshot::ui::pushHudNotice(hudState, n);
                }
                // Re-push Overdrive x25 callout so the screenshot showcases the callout banner too!
                sandshot::ui::pushHudNotice(hudState, {sandshot::game::HudNoticeKind::StreakX2Activated, world.player().pos, 27u, true, {}, {}, sandshot::game::PickupGroup::Attack, false});
                world.setAutoSpawn(true);
            } else {
                // Trigger Game Over cleanly so we can inspect the prorated final score card!
                world.setGodMode(false);
                sandshot::game::InputState idle{};
                for (int s = 0; s < 40; ++s) world.step(1.0f / 60.0f, idle);
                world.spawnNpcAt(world.player().pos, 100.0f);
                world.step(1.0f / 60.0f, idle);
                hudState.activeAlias = "Otto";
                hudState.lastRunBreakdown = world.computeFinalScore();
                world.setBestScore(std::max(world.bestScore(), hudState.lastRunBreakdown.finalScore));
                hudState.lastRunWasPractice = false;
                hudState.lastRunWasNewBest = true;
                hudState.lastSavedRunRank = 1;
                hudState.wasRunningLastFrame = false;
                hudState.gameOverRevealTimer = 1.0f;
            }
        }
    }

    bool wasRunning = !world.isRunOver();
    bool runRecorded = false;
    bool runUsedPractice = cli.startChaos || cli.startBoss || world.godMode() || hudState.chaosLoop;

    auto clearRunRecordState = [&]() {
        wasRunning = true;
        runRecorded = false;
        runUsedPractice = world.godMode() || hudState.chaosLoop;
        hudState.lastSavedRunId = 0;
        hudState.lastSavedRunAlias.clear();
        hudState.lastSavedRunRank = 0;
        hudState.lastRunWasNewBest = false;
        hudState.lastRunWasPractice = false;
        hudState.lastRunBreakdown = {};
        hudState.showGameOverLeaderboard = false;
        hudState.editingAlias = false;
        hudState.aliasError.clear();
        sandshot::ui::resetHudRunAnimations(hudState);
    };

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
    bool deferredObstacleRefresh = false;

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

                    const bool textInputActive = io.WantTextInput || hudState.editingAlias || hudState.needsInitialAlias;

                    if (sc == SDL_SCANCODE_ESCAPE) {
                        if (hudState.needsInitialAlias) {
                            // Require player alias on first launch (user can still click Salir)
                        } else if (hudState.editingAlias) {
                            hudState.editingAlias = false;
                            hudState.aliasError.clear();
                        } else if (hudState.showMainMenu && hudState.menuScreen != sandshot::ui::MenuScreen::Main) {
                            hudState.menuScreen = sandshot::ui::MenuScreen::Main;
                        } else if (!hudState.showMainMenu && world.isRunOver() && hudState.showGameOverLeaderboard) {
                            hudState.showGameOverLeaderboard = false;
                        } else {
                            hudState.showMainMenu = !hudState.showMainMenu;
                            if (hudState.showMainMenu) {
                                hudState.menuScreen = sandshot::ui::MenuScreen::Main;
                                hudState.showGameOverLeaderboard = false;
                            } else {
                                hudState.hasStartedOnce = true;
                            }
                        }
                    } else if (sc == SDL_SCANCODE_F11) {
                        settings.fullscreen = !settings.fullscreen;
                        SDL_SetWindowFullscreen(window, settings.fullscreen);
                        settings.save();
                    } else if (textInputActive) {
                        // Do not let gameplay or menu hotkeys intercept alias text entry
                    } else if (hudState.showMainMenu && hudState.menuScreen == sandshot::ui::MenuScreen::Main &&
                               (sc == SDL_SCANCODE_RETURN || sc == SDL_SCANCODE_KP_ENTER)) {
                        hudState.showMainMenu = false;
                        hudState.hasStartedOnce = true;
                    } else if (sc == SDL_SCANCODE_F1 || sc == SDL_SCANCODE_TAB) {
                        hudState.showProfilerPanel = !hudState.showProfilerPanel;
                    } else if (sc == SDL_SCANCODE_F2) {
                        hudState.showSoundLab = !hudState.showSoundLab;
                        sound.play(sandshot::game::AudioCueKind::UiClick, 0.0f, 0.72f);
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
                        if (sc == settings.keys.castE)    frameInput.castE = true;
                        if (sc == settings.keys.castF)    frameInput.castF = true;
                        if (sc == settings.keys.castR)    frameInput.castR = true;
                        if (sc == settings.keys.stopMove) frameInput.stopMove = true;
                        if (sc == settings.keys.restart ||
                            (world.isRunOver() && !hudState.showGameOverLeaderboard && sc == SDL_SCANCODE_SPACE)) {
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
        if (cli.demoScene == "qburn" || cli.demoScene == "electro_short") {
            rawDt = 1.0 / 120.0;
        }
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
        if (cli.demoScene == "qburn" && renderedFrames == 68) {
            frameInput.cursorWorld = {812.0f, 212.0f};
            frameInput.castQ = true;
        }
        if (cli.demoScene == "electro_short" && renderedFrames == 12) {
            frameInput.cursorWorld = {595.0f, 265.0f};
            frameInput.castQ = true;
        }
        if (cli.demoScene == "electro_storm" && renderedFrames == 12) {
            frameInput.castR = true;
        }
        frameInput.rightClickHeld = !hudState.showMainMenu && !io.WantCaptureMouse && ((mouseBtns & SDL_BUTTON_RMASK) != 0);

        // WASD direct movement (works alongside right-click mouse movement; releasing WASD stops immediately!)
        const bool kbBlocked = hudState.showMainMenu || io.WantCaptureKeyboard || io.WantTextInput ||
                               hudState.editingAlias || hudState.needsInitialAlias ||
                               (hudState.rebinding != sandshot::ui::RebindAction::None);
        if (!kbBlocked) {
            const bool* kb = SDL_GetKeyboardState(nullptr);
            if (kb[SDL_SCANCODE_W]) frameInput.moveAxis.y -= 1.0f;
            if (kb[SDL_SCANCODE_S]) frameInput.moveAxis.y += 1.0f;
            if (kb[SDL_SCANCODE_A]) frameInput.moveAxis.x -= 1.0f;
            if (kb[SDL_SCANCODE_D]) frameInput.moveAxis.x += 1.0f;
        }

        if (!hudState.showMainMenu) {
            if (world.godMode() || hudState.chaosLoop || hudState.showSoundLab) {
                runUsedPractice = true;
            }
            if (hudState.chaosLoop) {
                chaosTimer += rawDt;
                if (chaosTimer >= 0.45) {
                    chaosTimer = 0.0;
                    world.triggerChaosBurst();
                }
            }

            if (frameInput.restart) {
                world.reset();
                engine.resetTerrain(world.rocks(), world.gameMode());
                clearRunRecordState();
                frameInput.restart = false;
            }

            accumulator += rawDt;
            bool appliedOnce = false;
            while (accumulator >= kFixedDt) {
                sandshot::game::InputState stepIn = frameInput;
                if (appliedOnce) {
                    stepIn.castQ = false;
                    stepIn.castE = false;
                    stepIn.castF = false;
                    stepIn.castR = false;
                    stepIn.stopMove = false;
                    stepIn.rightClickPressed = false;
                }
                world.step(static_cast<float>(kFixedDt), stepIn);
                accumulator -= kFixedDt;
                appliedOnce = true;
            }
            if (!appliedOnce && (frameInput.castQ || frameInput.castE || frameInput.castF ||
                                 frameInput.castR || frameInput.stopMove || frameInput.rightClickPressed)) {
                world.step(0.0001f, frameInput);
            }

            if (wasRunning && world.isRunOver() && !runRecorded) {
                runRecorded = true;
                hudState.showGameOverLeaderboard = false;
                hudState.editingAlias = false;
                hudState.lastRunWasPractice = runUsedPractice;
                hudState.lastRunBreakdown = world.computeFinalScore();
                world.setBestScore(std::max(world.bestScore(), hudState.lastRunBreakdown.finalScore));

                if (!runUsedPractice && cli.smokeFrames == 0 && scoreDb.isOpen()) {
                    const std::uint32_t prevBest = scoreDb.bestScore(-1, {}, static_cast<int>(world.gameMode()));
                    const auto& br = hudState.lastRunBreakdown;
                    const std::int64_t runId = scoreDb.recordRun(
                        hudState.activeAlias,
                        br.finalScore,
                        world.survivalTime(),
                        world.difficulty(),
                        0u,
                        br.kills,
                        br.bestStreak,
                        br.distanceKm,
                        world.gameMode()
                    );
                    hudState.lastSavedRunId = runId;
                    hudState.lastSavedRunAlias = hudState.activeAlias;
                    hudState.lastSavedRunRank = (runId > 0) ? scoreDb.rankOfRun(runId, -1, static_cast<int>(world.gameMode())) : 0;
                    hudState.lastRunWasNewBest = (runId > 0 && br.finalScore > prevBest && br.finalScore > 0);
                    refreshLeaderboard();
                }
            }
            wasRunning = !world.isRunOver();

            for (const auto& notice : world.consumeHudNotices()) {
                sandshot::ui::pushHudNotice(hudState, notice);
            }
        } else {
            accumulator = 0.0;
        }

        // Play procedural stereo-panned SFX & track purely visual cast pose state for the sprite atlas!
        static std::uint32_t sCastSkill = 0u;
        static float sCastTimer = 0.0f;
        static float sCastDur = 0.18f;
        static sandshot::game::Vec2 sPrevRenderPlayerPos = world.player().pos;
        static float sMovingSmooth = 0.0f;

        sCastTimer = std::max(0.0f, sCastTimer - static_cast<float>(rawDt));
        const auto audioCues = world.consumeAudioCues();
        for (const auto& cue : audioCues) {
            const float pan = (cue.pos.x / std::max(1.0f, world.config().width)) * 2.0f - 1.0f;
            sound.playCue(cue, pan);
            if (cue.kind == sandshot::game::AudioCueKind::CastQ ||
                cue.kind == sandshot::game::AudioCueKind::CastRainQ) {
                sCastSkill = 1u; sCastDur = 0.18f; sCastTimer = 0.18f;
            } else if (cue.kind == sandshot::game::AudioCueKind::CastR ||
                       cue.kind == sandshot::game::AudioCueKind::CastStormR ||
                       cue.kind == sandshot::game::AudioCueKind::CastigoSmite) {
                sCastSkill = 3u; sCastDur = 0.38f; sCastTimer = 0.38f;
            } else if (cue.kind == sandshot::game::AudioCueKind::CastEDest ||
                       cue.kind == sandshot::game::AudioCueKind::CastF) {
                sCastSkill = 0u; sCastTimer = 0.0f;
            }
        }

        // Pack GPU buffers from authoritative CPU state
        // Coalesce multi-tick swept projectile trails and cap footsteps to avoid 120 Hz emitter snowballing
        gpuEmitters.clear();
        const auto events = world.consumeEvents();
        bool hasBigExplosion = false;
        std::uint32_t footstepCount = 0;
        for (const auto& e : events) {
            if (e.kind == sandshot::game::VisualEventKind::ChaosExplosion ||
                e.kind == sandshot::game::VisualEventKind::ReviveExplosion) {
                hasBigExplosion = true;
            }
            if (e.kind == sandshot::game::VisualEventKind::Footstep) {
                if (footstepCount >= 6u) continue;
                ++footstepCount;
            }

            const std::uint32_t kindU32 = static_cast<std::uint32_t>(e.kind);
            const bool isTrail = (e.kind == sandshot::game::VisualEventKind::FireballTrail ||
                                  e.kind == sandshot::game::VisualEventKind::VolleyTrail ||
                                  e.kind == sandshot::game::VisualEventKind::RicochetTrail ||
                                  e.kind == sandshot::game::VisualEventKind::WaterWaveTrail);
            if (isTrail) {
                bool merged = false;
                for (auto& existing : gpuEmitters) {
                    if (existing.kind != kindU32) continue;
                    const float dx = existing.pos.x - e.prevPos.x;
                    const float dy = existing.pos.y - e.prevPos.y;
                    const float dirDot = existing.dir.x * e.dir.x + existing.dir.y * e.dir.y;
                    if ((dx * dx + dy * dy) <= 2.25f && dirDot > 0.995f) {
                        existing.pos = e.pos;
                        existing.radius = std::max(existing.radius, e.radius);
                        existing.strength = std::max(existing.strength, e.strength);
                        merged = true;
                        break;
                    }
                }
                if (merged) continue;
            }

            if (gpuEmitters.size() >= sandshot::vk::VulkanEngine::kMaxEmitters) break;
            sandshot::sim::GpuEmitter ge{};
            ge.prevPos = e.prevPos;
            ge.pos = e.pos;
            ge.dir = e.dir;
            ge.radius = e.radius;
            ge.strength = e.strength;
            ge.kind = kindU32;
            gpuEmitters.push_back(ge);
        }

        gpuEntities.clear();
        {
            const auto& p = world.player();
            const float moveStep = std::hypot(p.pos.x - sPrevRenderPlayerPos.x, p.pos.y - sPrevRenderPlayerPos.y);
            sPrevRenderPlayerPos = p.pos;
            if (moveStep > 0.06f && moveStep < 65.0f) {
                sMovingSmooth = 0.10f;
            } else {
                sMovingSmooth = std::max(0.0f, sMovingSmooth - static_cast<float>(rawDt));
            }
            const bool isMoving = (sMovingSmooth > 0.0f) && !hudState.showMainMenu;
            const bool isCasting = (p.castAnimTimer > 0.0f) || (sCastTimer > 0.0f);
            const float castProg01 = (sCastTimer > 0.0f && sCastDur > 1e-4f)
                ? std::clamp(1.0f - (sCastTimer / sCastDur), 0.0f, 1.0f)
                : 0.0f;
            const std::uint32_t castProgBits = static_cast<std::uint32_t>(std::round(castProg01 * 15.0f)) & 15u;

            sandshot::sim::GpuEntity ge{};
            ge.pos = p.pos;
            ge.facing = p.facing;
            ge.radius = p.radius;
            ge.animPhase = p.animPhase;
            ge.kind = 0u;
            ge.flags = (isCasting ? 1u : 0u)
                     | (p.invulnTimer > 0.0f ? 2u : 0u)
                     | ((isCasting ? (sCastSkill & 3u) : 0u) << 2u)
                     | (castProgBits << 4u)
                     | (isMoving ? 256u : 0u);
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
            ge.flags = (npc.id % 3u) | (((npc.id * 37u) & 63u) << 2u) | (npc.inWater ? 256u : 0u);
            gpuEntities.push_back(ge);
        }
        for (const auto& dn : world.dyingNpcs()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            const std::uint32_t deathByte = static_cast<std::uint32_t>(
                std::clamp(std::lround((dn.age / std::max(0.01f, dn.duration)) * 255.0f), 0L, 255L)
            );
            sandshot::sim::GpuEntity ge{};
            ge.pos = dn.pos;
            ge.facing = dn.facing;
            ge.radius = dn.radius;
            ge.animPhase = dn.animPhase;
            ge.kind = 1u;
            ge.flags = (dn.id % 3u) | (((dn.id * 37u) & 63u) << 2u) | 512u | (deathByte << 10u)
                     | (dn.hitStopTimer > 0.0f ? 262144u : 0u);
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
            ge.kind = 2u;
            ge.flags = (proj.castShadow ? 0u : 2u) | (proj.isWaterBolt ? 4u : 0u);
            gpuEntities.push_back(ge);
        }
        for (const auto& rz : world.rainZones()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity ge{};
            ge.pos = rz.pos;
            ge.facing = {1.0f, static_cast<float>(rz.id & 255u)};
            ge.radius = rz.radius;
            ge.animPhase = std::clamp(rz.age / std::max(0.01f, rz.duration), 0.0f, 1.0f);
            ge.kind = 6u; // Mode B Q Rain Storm Zone
            ge.flags = rz.id;
            gpuEntities.push_back(ge);
        }
        for (const auto& arc : world.lightningArcs()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity ge{};
            ge.pos = arc.startPos;
            ge.facing = arc.endPos;
            ge.radius = 1.0f;
            ge.animPhase = std::clamp(arc.age / std::max(0.01f, arc.duration), 0.0f, 1.0f);
            ge.kind = 7u; // Mode B High-Voltage Chain Lightning Arc
            ge.flags = arc.seed;
            gpuEntities.push_back(ge);
        }
        if (world.heartPickup().active && gpuEntities.size() < sandshot::vk::VulkanEngine::kMaxEntities) {
            sandshot::sim::GpuEntity he{};
            he.pos = world.heartPickup().pos;
            he.radius = world.heartPickup().radius;
            he.animPhase = world.heartPickup().age;
            he.kind = 5u; // floating 2.5D ruby heart pickup
            gpuEntities.push_back(he);
        }
        // Upload shared floating 2.5D volumetric energy orbs (kind = 8) across Classic & Cortocircuito!
        for (const auto& pk : world.floorPickups()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            const auto* meta = sandshot::game::findPickupMeta(pk.kind);
            const std::uint32_t grpU = meta ? static_cast<std::uint32_t>(meta->group) : 0u;
            const std::uint32_t kindU = static_cast<std::uint32_t>(pk.kind);
            sandshot::sim::GpuEntity oe{};
            oe.pos = pk.pos;
            oe.facing = {pk.maxLife, static_cast<float>(pk.id & 63u)};
            oe.radius = (pk.kind == sandshot::game::PickupKind::GoldCoins)
                ? 8.2f
                : ((pk.kind == sandshot::game::PickupKind::GoldJackpot) ? 14.5f : 12.6f);
            oe.animPhase = pk.age;
            oe.kind = 8u;
            oe.flags = (grpU & 3u) | ((kindU & 15u) << 2u);
            gpuEntities.push_back(oe);
        }
        // Upload active enemy-death-style kinetic orb detonations (kind = 9) across both modes!
        for (const auto& burst : world.pickupBursts()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity be{};
            be.pos = burst.pos;
            be.facing = {burst.scale, static_cast<float>(burst.id & 63u)};
            be.radius = 28.0f * burst.scale;
            be.animPhase = std::clamp(burst.age / std::max(0.01f, burst.duration), 0.0f, 1.0f);
            be.kind = 9u;
            be.flags = static_cast<std::uint32_t>(burst.group) & 3u;
            gpuEntities.push_back(be);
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

        // Upload active Boss (kind = 10), Boss Projectiles (kind = 11), and Boss Hazards (kind = 12)!
        if (world.isBossActive() && gpuEntities.size() < sandshot::vk::VulkanEngine::kMaxEntities) {
            const auto& b = world.boss();
            const std::uint32_t hitByte = static_cast<std::uint32_t>(std::clamp(std::lround(b.hitFlash * 255.0f), 0L, 255L));
            const float deathProg = (b.state == sandshot::game::BossAttackState::Dying)
                ? std::clamp(1.0f - (b.stateTimer / 0.95f), 0.0f, 1.0f)
                : 0.0f;
            const std::uint32_t deathByte = static_cast<std::uint32_t>(std::clamp(std::lround(deathProg * 255.0f), 0L, 255L));

            sandshot::sim::GpuEntity be{};
            be.pos = b.pos;
            be.facing = b.facing;
            be.radius = b.radius;
            be.animPhase = b.animPhase;
            be.kind = 10u;
            be.flags = (static_cast<std::uint32_t>(b.kind) & 3u)
                     | ((static_cast<std::uint32_t>(b.state) & 7u) << 2u)
                     | (b.phase2 ? 32u : 0u)
                     | (b.executeReady ? 64u : 0u)
                     | ((hitByte & 255u) << 7u)
                     | ((deathByte & 255u) << 15u);
            gpuEntities.push_back(be);
        }
        for (const auto& bp : world.bossProjectiles()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity pe{};
            pe.pos = bp.pos;
            const float vlen = std::hypot(bp.vel.x, bp.vel.y);
            pe.facing = (vlen > 1e-4f) ? (bp.vel / vlen) : sandshot::game::Vec2{1.0f, 0.0f};
            pe.radius = bp.radius;
            pe.animPhase = bp.age;
            pe.kind = 11u;
            pe.flags = static_cast<std::uint32_t>(bp.style);
            gpuEntities.push_back(pe);
        }
        for (const auto& hz : world.bossHazards()) {
            if (gpuEntities.size() >= sandshot::vk::VulkanEngine::kMaxEntities) break;
            sandshot::sim::GpuEntity he{};
            he.pos = hz.pos;
            he.facing = hz.dir;
            he.radius = hz.radius;
            if (hz.age < hz.telegraphDuration) {
                he.animPhase = std::clamp(hz.age / std::max(0.01f, hz.telegraphDuration), 0.0f, 0.999f);
            } else {
                he.animPhase = 1.0f + std::clamp((hz.age - hz.telegraphDuration) / std::max(0.01f, hz.activeDuration), 0.0f, 1.0f);
            }
            const std::uint32_t lenBits = static_cast<std::uint32_t>(std::clamp(std::lround(hz.length), 0L, 4095L));
            he.kind = 12u;
            he.flags = (static_cast<std::uint32_t>(hz.kind) & 7u)
                     | (hz.isElectro ? 8u : 0u)
                     | (lenBits << 4u);
            gpuEntities.push_back(he);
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
        params.revivePos = world.player().revivePos;
        params.reviveAlpha = std::clamp(world.player().reviveAnimTimer / 0.95f, 0.0f, 1.0f);
        params.playerAwakened = world.isAwakened() ? 1u : 0u;
        params.heartGrabPos = world.player().heartGrabPos;
        params.heartGrabAlpha = std::clamp(world.player().heartGrabAnimTimer / 1.30f, 0.0f, 1.0f);
        params.lolFlashOriginPos = world.player().lolFlashOriginPos;
        params.lolFlashDestPos = world.player().lolFlashDestPos;
        params.lolFlashAlpha = std::clamp(world.player().lolFlashTimer / 0.46f, 0.0f, 1.0f);
        params.fRange = world.config().fMaxRange;
        params.gameMode = static_cast<std::uint32_t>(world.gameMode());
        params.bossActive = world.isBossActive() ? 1u : 0u;
        params.bossPos = world.boss().pos;
        params.bossExecuteReady = (world.isBossActive() && world.boss().executeReady) ? 1.0f : 0.0f;
        params.castigoRange = world.config().castigoRange;
        params.castigoBeamPos = world.boss().castigoBeamPos;
        params.castigoBeamAlpha = std::clamp(world.boss().castigoBeamTimer / 0.95f, 0.0f, 1.0f);
        params.castigoDenyAlpha = std::clamp(world.boss().castigoDenyFlash / 0.65f, 0.0f, 1.0f);
        params.playerBossBlink = world.player().bossReviveBlink ? 1u : 0u;
        params.bossHpFrac = world.isBossActive()
            ? std::clamp(world.boss().hp / std::max(1.0f, world.boss().maxHp), 0.0f, 1.0f)
            : 0.0f;
        params.qMuzzlePos = world.player().qMuzzlePos;
        params.qMuzzleDir = world.player().qMuzzleDir;
        params.qMuzzleAlpha = std::clamp(world.player().qMuzzleTimer / 0.055f, 0.0f, 1.0f);
        params.qStreakNorm = std::clamp(static_cast<float>(world.skillshotStreak()) /
                                        static_cast<float>(std::max<std::uint32_t>(1u, world.config().skillshotStreakThreshold)),
                                        0.0f, 1.0f);
        params.qOverdrive = world.isDoubleScoreActive() ? 1u : 0u;

        const float shake = world.screenShake();
        const auto kick = world.cameraKick();
        params.screenShakeX = kick.x;
        params.screenShakeY = kick.y;
        if (shake > 0.001f) {
            params.screenShakeX += std::sin(static_cast<float>(simClock) * 73.0f) * shake * 4.2f;
            params.screenShakeY += std::cos(static_cast<float>(simClock) * 89.0f) * shake * 4.2f;
        }

        bool refreshObstacles = world.consumeObstaclesDirty() || deferredObstacleRefresh;
        deferredObstacleRefresh = false;
        if (refreshObstacles && hasBigExplosion) {
            // Defer the 10-pass JFA rebuild by 1 frame so it never stacks onto the Chaos/Revive burst frame
            deferredObstacleRefresh = true;
            refreshObstacles = false;
        }
        sandshot::ui::HudActions hudActions{};
        engine.renderFrame(params, gpuEmitters, gpuEntities, gpuHitboxes, tuning, refreshObstacles, [&]() {
            hudActions = sandshot::ui::drawGameHudAndProfiler(world, engine, tuning, settings, sound, hudState);
        });

        sound.setMasterVolume(settings.masterVolume);
        sound.setHitmarkerVolume(settings.hitmarkerVolume);
        sound.setAmbientVolume(settings.ambientVolume);
        sound.setAmbientEnabled(settings.ambientEnabled);
        sound.setAmbientMode(world.gameMode());
        sound.setAmbientActive(!hudState.showMainMenu || hudState.showSoundLab);
        sound.setMuted(settings.audioMuted);

        if (hudActions.settingsChanged) {
            settings.save();
        }
        if (hudActions.aliasChanged) {
            hudState.activeAlias = hudActions.pendingAlias;
            if (scoreDb.isOpen()) {
                scoreDb.saveLastAlias(hudState.activeAlias);
                refreshLeaderboard();
            }
        }
        if (hudActions.reassignLastRunAlias) {
            if (scoreDb.isOpen() && hudState.lastSavedRunId > 0 && !hudState.activeAlias.empty()) {
                if (scoreDb.updateRunAlias(hudState.lastSavedRunId, hudState.activeAlias)) {
                    hudState.lastSavedRunAlias = hudState.activeAlias;
                    refreshLeaderboard();
                }
            }
        }
        if (hudActions.leaderboardFilterChanged) {
            refreshLeaderboard();
        }
        if (hudActions.gameModeChanged) {
            world.setGameMode(settings.gameMode, true);
            engine.resetTerrain(world.rocks(), world.gameMode());
            hudState.leaderboardModeFilter = static_cast<int>(settings.gameMode);
            clearRunRecordState();
            refreshLeaderboard();
        }
        if (hudActions.difficultyChanged) {
            world.setDifficulty(settings.difficulty, true);
            engine.resetTerrain(world.rocks(), world.gameMode());
            clearRunRecordState();
        }
        if (hudActions.requestRestart) {
            world.reset();
            engine.resetTerrain(world.rocks(), world.gameMode());
            clearRunRecordState();
        }
        if (hudActions.requestResetTerrain) {
            engine.resetTerrain(world.rocks(), world.gameMode());
        }
        if (hudActions.requestChaosBurst) {
            runUsedPractice = true;
            world.triggerChaosBurst();
        }
        if (hudActions.requestSpawnBossPractice) {
            world.reset();
            engine.resetTerrain(world.rocks(), world.gameMode());
            clearRunRecordState();
            runUsedPractice = true;
            world.spawnBossNow();
        }
        if (hudActions.presetChanged) {
            engine.setQualityPreset(tuning.qualityPreset, world.rocks(), world.gameMode());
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
            if (!cli.dumpFramePath.empty()) {
                engine.dumpOutputToPpm(cli.dumpFramePath);
            }
            if (!cli.dumpScreenPath.empty()) {
                engine.dumpScreenToPpm(cli.dumpScreenPath);
            }
            if (!cli.dumpAtlasPath.empty()) {
                engine.dumpSpriteAtlasToPpm(cli.dumpAtlasPath);
            }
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
