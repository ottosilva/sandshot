#pragma once

#include "core/settings.hpp"
#include "game/world.hpp"
#include "vk/vulkan_engine.hpp"

namespace sandshot::ui {

enum class RebindAction : int {
    None = -1,
    CastQ = 0,
    CastW = 1,
    CastE = 2,
    CastR = 3,
    StopMove = 4,
    ToggleHitboxes = 5,
    ToggleMute = 6,
    Restart = 7,
};

struct HudActions {
    bool requestRestart{false};
    bool requestResetTerrain{false};
    bool requestChaosBurst{false};
    bool requestQuit{false};
    bool presetChanged{false};
    bool vsyncChanged{false};
    bool fullscreenChanged{false};
    bool difficultyChanged{false};
    bool settingsChanged{false};
};

struct HudState {
    bool showMainMenu{true};
    bool showSettingsSubmenu{false};
    bool hasStartedOnce{false};
    bool showProfilerPanel{false};
    bool chaosLoop{false};
    RebindAction rebinding{RebindAction::None};
    float fpsSmoothed{60.0f};
    float frameMsSmoothed{16.6f};
};

HudActions drawGameHudAndProfiler(
    game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    vk::SimTuning& tuning,
    core::UserSettings& settings,
    HudState& state
);

} // namespace sandshot::ui
