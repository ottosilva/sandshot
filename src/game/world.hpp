#pragma once

#include "game/types.hpp"

#include <array>
#include <cstdint>
#include <vector>

namespace sandshot::game {

class ArenaWorld {
public:
    static constexpr std::size_t kWaterStations = 48;

    explicit ArenaWorld(Difficulty diff = Difficulty::Medium, std::uint32_t seed = 0);

    void setDifficulty(Difficulty diff, bool resetNow = false);
    Difficulty difficulty() const { return m_difficulty; }

    void reset(std::uint32_t newSeed = 0);
    void step(float dt, const InputState& input);

    bool tryCastQ(Vec2 targetWorld);
    bool tryCastE(Vec2 targetWorld);
    bool tryCastF(Vec2 targetWorld); // Instant LoL-style Flash
    bool tryCastR();                 // Chaos Ultimate Explosion (30s CD + evaporates water)

    void spawnNpcAt(Vec2 pos, float speedOverride = -1.0f);
    void triggerChaosBurst(); // Stress-test helper

    std::vector<VisualEvent> consumeEvents();
    std::vector<AudioCue> consumeAudioCues();
    std::vector<HitboxDebug> collectHitboxes() const;

    // Signals VulkanEngine to refresh obstacle SDF
    bool consumeObstaclesDirty();

    const ArenaConfig& config() const { return m_config; }
    ArenaConfig& configMut() { return m_config; }
    const Player& player() const { return m_player; }
    const std::vector<Npc>& npcs() const { return m_npcs; }
    const std::vector<Projectile>& projectiles() const { return m_projectiles; }
    const std::vector<RockObstacle>& rocks() const { return m_rocks; }
    const HeartPickup& heartPickup() const { return m_heart; }

    bool isAlive() const { return m_alive; }
    bool isAwakened() const { return false; } // Kept for interface simplicity; Q/E no longer gain Awakened buffs
    int extraLives() const { return m_extraLives; }
    std::uint32_t nextHeartScore() const { return m_nextHeartScore; }
    float activeRCooldownMax() const { return m_config.rCooldown; }
    std::uint32_t score() const { return m_score; }
    std::uint32_t bestScore() const { return m_bestScore; }
    void setBestScore(std::uint32_t best) { m_bestScore = best; }
    std::uint32_t rocksBrokenTotal() const { return 0u; }
    float survivalTime() const { return m_survivalTime; }
    float screenShake() const { return m_screenShake; }
    float currentSpawnInterval() const;

    // CPU-side water presence check (matches GPU waterfall -> stream -> lower pool & R evaporation)
    bool isWaterWetAt(Vec2 pos) const;
    float waterFillFraction() const;

    void setAutoSpawn(bool enabled) { m_autoSpawn = enabled; }
    bool autoSpawn() const { return m_autoSpawn; }
    void setGodMode(bool enabled) { m_godMode = enabled; }
    bool godMode() const { return m_godMode; }

private:
    void applyDifficultyConfig(Difficulty diff);
    void checkHeartMilestone();
    void spawnHeartPickup();
    void triggerReviveExplosion();
    bool evaporateWaterInRadius(Vec2 center, float radius);
    void updateWater(float dt);
    void updatePlayer(float dt, const InputState& input);
    void updateProjectiles(float dt);
    void updateNpcs(float dt);
    void spawnWaveNpc();
    Vec2 clampToArena(Vec2 pos, float radius) const;
    float nextRandFloat();

    Difficulty m_difficulty{Difficulty::Medium};
    ArenaConfig m_config;
    Player m_player;
    std::vector<Npc> m_npcs;
    std::vector<Projectile> m_projectiles;
    std::vector<RockObstacle> m_rocks; // Intentionally empty (destructible rocks removed)
    std::vector<VisualEvent> m_events;
    std::vector<AudioCue> m_audioCues;
    HeartPickup m_heart{};

    std::array<float, kWaterStations> m_waterFill{};
    std::array<float, kWaterStations> m_waterHeat{};

    bool m_alive{true};
    int m_extraLives{0};
    int m_pendingHeartSpawns{0};
    std::uint32_t m_nextHeartScore{50};
    bool m_autoSpawn{true};
    bool m_godMode{false};
    bool m_obstaclesDirty{false};
    std::uint32_t m_score{0};
    std::uint32_t m_bestScore{0};
    float m_survivalTime{0.0f};
    float m_spawnTimer{0.0f};
    float m_screenShake{0.0f};
    std::uint32_t m_nextEntityId{1};
    std::uint32_t m_seed{0x5A17D507u};
    std::uint32_t m_rngState{0x5A17D507u};
};

} // namespace sandshot::game
