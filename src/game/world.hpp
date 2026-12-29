#pragma once

#include "game/types.hpp"

#include <cstdint>
#include <vector>

namespace sandshot::game {

class ArenaWorld {
public:
    explicit ArenaWorld(Difficulty diff = Difficulty::Medium, std::uint32_t seed = 0);

    void setDifficulty(Difficulty diff, bool resetNow = false);
    Difficulty difficulty() const { return m_difficulty; }

    void reset(std::uint32_t newSeed = 0);
    void step(float dt, const InputState& input);

    bool tryCastQ(Vec2 targetWorld);
    bool tryCastW(Vec2 targetWorld);
    bool tryCastE(Vec2 targetWorld);
    bool tryCastR(); // Chaos Ultimate Explosion (30s CD)

    void spawnNpcAt(Vec2 pos, float speedOverride = -1.0f);
    void triggerChaosBurst(); // Stress-test helper

    std::vector<VisualEvent> consumeEvents();
    std::vector<AudioCue> consumeAudioCues();
    std::vector<HitboxDebug> collectHitboxes() const;

    // Signals VulkanEngine to refresh obstacle SDF + terrain rubble/rocks
    bool consumeObstaclesDirty();

    const ArenaConfig& config() const { return m_config; }
    ArenaConfig& configMut() { return m_config; }
    const Player& player() const { return m_player; }
    const std::vector<Npc>& npcs() const { return m_npcs; }
    const std::vector<Projectile>& projectiles() const { return m_projectiles; }
    const std::vector<RockObstacle>& rocks() const { return m_rocks; }
    const HeartPickup& heartPickup() const { return m_heart; }

    bool isAlive() const { return m_alive; }
    bool isAwakened() const { return m_awakened; }
    bool heartSpawnedOnce() const { return m_heartSpawnedOnce; }
    int extraLives() const { return m_extraLives; }
    float activeRCooldownMax() const;
    std::uint32_t score() const { return m_score; }
    std::uint32_t bestScore() const { return m_bestScore; }
    void setBestScore(std::uint32_t best) { m_bestScore = best; }
    std::uint32_t rocksBrokenTotal() const { return m_rocksBrokenTotal; }
    float survivalTime() const { return m_survivalTime; }
    float screenShake() const { return m_screenShake; }
    float currentSpawnInterval() const;

    void setAutoSpawn(bool enabled) { m_autoSpawn = enabled; }
    bool autoSpawn() const { return m_autoSpawn; }
    void setGodMode(bool enabled) { m_godMode = enabled; }
    bool godMode() const { return m_godMode; }

private:
    void applyDifficultyConfig(Difficulty diff);
    void buildDefaultRocks();
    void spawnRandomRocks(int count);
    void checkHeartMilestone();
    void spawnHeartPickup();
    void triggerReviveAwakening();
    void damageRock(std::size_t rockIndex, int dmg, Vec2 hitPos, Vec2 hitDir);
    void updatePlayer(float dt, const InputState& input);
    void updateProjectiles(float dt);
    void updateNpcs(float dt);
    void updateRocks(float dt);
    void spawnWaveNpc();
    Vec2 resolveRockCollision(Vec2 pos, float radius) const;
    Vec2 clampToArena(Vec2 pos, float radius) const;
    float nextRandFloat();

    Difficulty m_difficulty{Difficulty::Medium};
    ArenaConfig m_config;
    Player m_player;
    std::vector<Npc> m_npcs;
    std::vector<Projectile> m_projectiles;
    std::vector<RockObstacle> m_rocks;
    std::vector<VisualEvent> m_events;
    std::vector<AudioCue> m_audioCues;
    HeartPickup m_heart{};

    bool m_alive{true};
    bool m_awakened{false};
    bool m_heartSpawnedOnce{false};
    int m_extraLives{0};
    bool m_autoSpawn{true};
    bool m_godMode{false};
    bool m_obstaclesDirty{false};
    std::uint32_t m_score{0};
    std::uint32_t m_bestScore{0};
    std::uint32_t m_rocksBrokenTotal{0};
    float m_survivalTime{0.0f};
    float m_spawnTimer{0.0f};
    float m_rockRespawnTimer{0.0f};
    float m_screenShake{0.0f};
    std::uint32_t m_nextEntityId{1};
    std::uint32_t m_seed{0x5A17D507u};
    std::uint32_t m_rngState{0x5A17D507u};
};

} // namespace sandshot::game
