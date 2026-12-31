#pragma once

#include "audio/sound_engine.hpp"
#include "core/score_db.hpp"
#include "core/settings.hpp"
#include "game/world.hpp"
#include "vk/vulkan_engine.hpp"

#include <array>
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

enum class CalloutKind : int {
    None = 0,
    StreakBroken = 1,
    PickupGrabbed = 2,
    HeartCollected = 3,
    HeartSpawned = 4,
    Overdrive25 = 5,
    HeartRevive = 6,
    CastigoHint = 7,
    BossAlert = 8,
    BossExecute = 9,
    BossVictory = 10,
};

struct ScorePip {
    int delta{0};
    float age{0.0f};
    float jitterX{0.0f};
    bool active{false};
};

struct WorldPointPop {
    game::Vec2 worldPos{480.0f, 270.0f};
    std::uint32_t points{0};
    game::PickupGroup group{game::PickupGroup::Treasure};
    float age{0.0f};
    float duration{1.22f};
    float jitterX{0.0f};
    bool isBig{true};
    bool isX2{false};
    bool active{false};
};

struct HudCallout {
    CalloutKind kind{CalloutKind::None};
    std::string title;
    std::string sub;
    float age{0.0f};
    float duration{2.0f};
    game::PickupGroup group{game::PickupGroup::Treasure};
};

struct HudActions {
    bool requestRestart{false};
    bool requestResetTerrain{false};
    bool requestChaosBurst{false};
    bool requestSpawnBossPractice{false};
    bool requestQuit{false};
    bool presetChanged{false};
    bool vsyncChanged{false};
    bool fullscreenChanged{false};
    bool difficultyChanged{false};
    bool gameModeChanged{false};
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
    bool showSoundLab{false};
    bool chaosLoop{false};
    RebindAction rebinding{RebindAction::None};
    float fpsSmoothed{60.0f};
    float frameMsSmoothed{16.6f};

    // Sound Lab interactive audition state
    int labStreak{1};
    int labCoinStep{0};
    float labPan{0.0f};
    bool labOverdrivePreview{false};
    bool labRapidPreview{false};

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
    game::FinalScoreBreakdown lastRunBreakdown{};

    // Cached SQLite Top 10 leaderboard & recent players
    int leaderboardFilter{-1}; // -1=All, 0=Easy, 1=Medium, 2=Hard, 3=Hardcore
    int leaderboardModeFilter{-1}; // -1=All, 0=Classic, 1=ElectroCoop
    std::vector<core::ScoreEntry> topScores;
    std::vector<std::string> recentAliases;

    // Live Twilight Sanctuary HUD micro-animation state (zero heap churn)
    std::uint32_t prevScore{0};
    float scorePopTimer{0.0f};
    std::array<ScorePip, 6> scorePips{};
    int nextScorePip{0};

    std::array<WorldPointPop, 16> worldPointPops{};
    int nextWorldPointPop{0};

    int prevTotalHearts{1};
    int brokenHeartSlot{0};
    float heartGainTimer{0.0f};
    float heartBreakTimer{0.0f};

    std::uint32_t prevStreak{0};
    std::uint32_t brokenStreakCount{0};
    float streakHitTimer{0.0f};
    float streakBreakTimer{0.0f};
    float overdriveBlend{0.0f};

    HudCallout activeCallout{};
    HudCallout pendingCallout{};

    float prevCooldowns[4]{0.0f, 0.0f, 0.0f, 0.0f};
    float slotReadyFlash[4]{0.0f, 0.0f, 0.0f, 0.0f};
    float prevDistanceKm{0.0f};
    float moveActivitySmoothed{0.0f};
    float gameOverRevealTimer{0.0f};
    int lastTallyTickIdx{-1};
    bool playedNewRecordFanfare{false};
    bool wasRunningLastFrame{true};
};

void resetHudRunAnimations(HudState& state);
void pushHudNotice(HudState& state, const game::HudNotice& notice);

HudActions drawGameHudAndProfiler(
    game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    vk::SimTuning& tuning,
    core::UserSettings& settings,
    audio::SoundEngine& sound,
    HudState& state
);

} // namespace sandshot::ui
