#pragma once

#include <cstdint>
#include <vector>
#include <glm/vec2.hpp>

namespace sandshot::game {

using Vec2 = glm::vec2;

enum class SkillKind : std::uint8_t {
    FireballQ = 0,
    VolleyW = 1,
    FlashE = 2,
};

enum class VisualEventKind : std::uint32_t {
    Footstep = 0,
    FireballTrail = 1,
    VolleyTrail = 2,
    FireballExplode = 3,
    VolleyHit = 4,
    NpcDeath = 5,
    FlashOrigin = 6,
    FlashDest = 7,
    RockHit = 8,
    PlayerHit = 9,
};

struct RockObstacle {
    Vec2 pos{0.0f, 0.0f};
    float radius{22.0f};
};

struct ArenaConfig {
    float width{960.0f};
    float height{540.0f};
    float borderMargin{26.0f};

    // Player tuning (snappy LoL-style kiting)
    float playerSpeed{225.0f};
    float playerRadius{13.5f};

    // Q: Fireball straight skillshot
    float qCooldown{0.50f};
    float qSpeed{680.0f};
    float qRadius{10.5f};
    float qRange{700.0f};
    float qSplashRadius{26.0f};

    // W: Volley fan of projectiles
    float wCooldown{2.50f};
    float wSpeed{590.0f};
    float wRadius{8.5f};
    float wRange{480.0f};
    int wCount{5};
    float wSpreadRadians{0.60f}; // ~34 deg cone

    // E: Flash / Arcane Shift
    float eCooldown{4.00f};
    float eMaxRange{180.0f};
    float eInvulnDuration{0.15f};

    // NPC wave & cadence tuning
    float npcBaseSpeed{88.0f};
    float npcMaxSpeed{165.0f};
    float npcRadius{13.5f};
    float baseSpawnInterval{1.85f};
    float minSpawnInterval{0.42f};
    float npcMinSpawnDist{380.0f};     // always spawn far away from player
    float npcSpawnOffscreen{24.0f};    // march in smoothly from beyond arena borders
    int maxActiveNpcs{18};
};

struct Player {
    Vec2 pos{480.0f, 270.0f};
    Vec2 prevPos{480.0f, 270.0f};
    Vec2 moveTarget{480.0f, 270.0f};
    Vec2 facing{1.0f, 0.0f};
    bool hasMoveTarget{false};
    float radius{13.5f};
    float animPhase{0.0f};
    float castAnimTimer{0.0f};
    float invulnTimer{0.0f};
    float footstepAccum{0.0f};
    float moveMarkerTimer{0.0f};
    Vec2 moveMarkerPos{480.0f, 270.0f};

    // Flash afterimage effect
    Vec2 flashGhostPos{480.0f, 270.0f};
    float flashGhostTimer{0.0f};

    float qCooldownLeft{0.0f};
    float wCooldownLeft{0.0f};
    float eCooldownLeft{0.0f};
};

struct Npc {
    std::uint32_t id{0};
    Vec2 pos{0.0f, 0.0f};
    Vec2 vel{0.0f, 0.0f};
    Vec2 facing{1.0f, 0.0f};
    float radius{13.5f};
    float speed{100.0f};
    float animPhase{0.0f};
    float stepAccum{0.0f};
};

struct Projectile {
    std::uint32_t id{0};
    SkillKind kind{SkillKind::FireballQ};
    Vec2 prevPos{0.0f, 0.0f};
    Vec2 pos{0.0f, 0.0f};
    Vec2 vel{0.0f, 0.0f};
    float radius{10.0f};
    float distanceLeft{600.0f};
    float age{0.0f};
};

struct VisualEvent {
    VisualEventKind kind{VisualEventKind::Footstep};
    Vec2 prevPos{0.0f, 0.0f};
    Vec2 pos{0.0f, 0.0f};
    Vec2 dir{1.0f, 0.0f};
    float radius{12.0f};
    float strength{1.0f};
};

struct InputState {
    Vec2 cursorWorld{480.0f, 270.0f};
    bool rightClickHeld{false};
    bool rightClickPressed{false};
    bool castQ{false};
    bool castW{false};
    bool castE{false};
    bool restart{false};
};

struct HitboxDebug {
    Vec2 center{0.0f, 0.0f};
    float radius{0.0f};
    std::uint32_t category{0}; // 0=player, 1=npc, 2=Q, 3=W, 4=rock
};

} // namespace sandshot::game
