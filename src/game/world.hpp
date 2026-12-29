#pragma once

#include "game/types.hpp"

#include <cstdint>
#include <vector>

namespace sandshot::game {

class ArenaWorld {
public:
    explicit ArenaWorld(ArenaConfig config = {}, std::uint32_t seed = 0x5A17D507u);

    void reset(std::uint32_t newSeed = 0);
    void step(float dt, const InputState& input);

    bool tryCastQ(Vec2 targetWorld);
    bool tryCastW(Vec2 targetWorld);
    bool tryCastE(Vec2 targetWorld);

    void spawnNpcAt(Vec2 pos, float speedOverride = -1.0f);
    void triggerChaosBurst(); // Stress-test helper: spawns ring of fireballs + NPCs

    std::vector<VisualEvent> consumeEvents();
    std::vector<HitboxDebug> collectHitboxes() const;

    const ArenaConfig& config() const { return m_config; }
    ArenaConfig& configMut() { return m_config; }
    const Player& player() const { return m_player; }
    const std::vector<Npc>& npcs() const { return m_npcs; }
    const std::vector<Projectile>& projectiles() const { return m_projectiles; }
    const std::vector<RockObstacle>& rocks() const { return m_rocks; }

    bool isAlive() const { return m_alive; }
    std::uint32_t score() const { return m_score; }
    std::uint32_t bestScore() const { return m_bestScore; }
    float survivalTime() const { return m_survivalTime; }
    float screenShake() const { return m_screenShake; }
    float currentSpawnInterval() const;

    void setAutoSpawn(bool enabled) { m_autoSpawn = enabled; }
    bool autoSpawn() const { return m_autoSpawn; }
    void setGodMode(bool enabled) { m_godMode = enabled; }
    bool godMode() const { return m_godMode; }

private:
    void buildDefaultRocks();
    void updatePlayer(float dt, const InputState& input);
    void updateProjectiles(float dt);
    void updateNpcs(float dt);
    void spawnWaveNpc();
    Vec2 resolveRockCollision(Vec2 pos, float radius) const;
    Vec2 clampToArena(Vec2 pos, float radius) const;
    float nextRandFloat();

    ArenaConfig m_config;
    Player m_player;
    std::vector<Npc> m_npcs;
    std::vector<Projectile> m_projectiles;
    std::vector<RockObstacle> m_rocks;
    std::vector<VisualEvent> m_events;

    bool m_alive{true};
    bool m_autoSpawn{true};
    bool m_godMode{false};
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
