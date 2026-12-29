#pragma once

#include "game/world.hpp"
#include "vk/vulkan_engine.hpp"

namespace sandshot::ui {

struct HudActions {
    bool requestRestart{false};
    bool requestResetTerrain{false};
    bool requestChaosBurst{false};
    bool presetChanged{false};
    bool vsyncChanged{false};
};

struct HudState {
    bool showProfilerPanel{false};
    bool chaosLoop{false};
    float fpsSmoothed{60.0f};
    float frameMsSmoothed{16.6f};
};

HudActions drawGameHudAndProfiler(
    game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    vk::SimTuning& tuning,
    HudState& state
);

} // namespace sandshot::ui
