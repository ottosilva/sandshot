#pragma once

#include "core/score_db.hpp"
#include "core/settings.hpp"
#include "game/world.hpp"
#include "vk/vulkan_engine.hpp"

#include <cstdint>
#include <string>
#include <vector>

namespace sandshot::ui {

enum class RebindAction : int {
    None = -1,
    CastQ = 0,
    CastE = 1,
    CastF = 2,
    CastR = 3,
    StopMove = 4,
    ToggleHitboxes = 5,
    ToggleMute = 6,
    Restart = 7,
};

enum class MenuScreen : int {
    Main = 0,
    Settings = 1,
    Leaderboard = 2,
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
    bool aliasChanged{false};
    bool reassignLastRunAlias{false};
    bool leaderboardFilterChanged{false};
    std::string pendingAlias;
};

struct HudState {
    bool showMainMenu{true};
    MenuScreen menuScreen{MenuScreen::Main};
    bool showGameOverLeaderboard{false};
    bool hasStartedOnce{false};
    bool showProfilerPanel{false};
    bool chaosLoop{false};
    RebindAction rebinding{RebindAction::None};
    float fpsSmoothed{60.0f};
    float frameMsSmoothed{16.6f};

    // Active player alias & editing state
    bool needsInitialAlias{false};
    bool editingAlias{false};
    bool focusAliasInput{false};
    std::string activeAlias;
    char aliasDraft[48]{};
    std::string aliasError;

    // Feedback for the most recently finished match
    std::int64_t lastSavedRunId{0};
    std::string lastSavedRunAlias;
    int lastSavedRunRank{0};
    bool lastRunWasNewBest{false};
    bool lastRunWasPractice{false};

    // Cached SQLite Top 10 leaderboard & recent players
    int leaderboardFilter{-1}; // -1=All, 0=Easy, 1=Medium, 2=Hard
    std::vector<core::ScoreEntry> topScores;
    std::vector<std::string> recentAliases;
};

HudActions drawGameHudAndProfiler(
    game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    vk::SimTuning& tuning,
    core::UserSettings& settings,
    HudState& state
);

} // namespace sandshot::ui
