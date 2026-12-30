#pragma once

#include <cstdint>
#include <vector>
#include <glm/vec2.hpp>

namespace sandshot::game {

using Vec2 = glm::vec2;

enum class GameMode : std::uint8_t {
    Classic = 0,     // Opción A: Santuario Clásico (Bola de Fuego Q + Lanceros)
    ElectroCoop = 1, // Opción B: Subestación Alta Tensión (Pollos Robot + Lluvia Q + Cortocircuito)
};

inline const char* gameModeLabel(GameMode m) {
    switch (m) {
        case GameMode::Classic:     return "Clásico";
        case GameMode::ElectroCoop: return "Cortocircuito";
    }
    return "Clásico";
}

enum class Difficulty : std::uint8_t {
    Easy = 0,
    Medium = 1,
    Hard = 2,
};

inline const char* difficultyLabel(Difficulty d) {
    switch (d) {
        case Difficulty::Easy:   return "Facil";
        case Difficulty::Medium: return "Medio";
        case Difficulty::Hard:   return "Dificil";
    }
    return "Medio";
}

enum class SkillKind : std::uint8_t {
    FireballQ = 0,
    FlashE = 1,
    FlashF = 2,
    ChaosR = 3,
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
    ChaosExplosion = 10,
    RockDestroy = 11,
    RockSpawn = 12,
    HeartSpawn = 13,
    HeartPickup = 14,
    ReviveExplosion = 15,
    RicochetTrail = 16,
    LolFlash = 17,
    WaterEvaporate = 18,
    RainFall = 19,
    ShortCircuitBlast = 20,
    WaterWaveTrail = 21,
};

enum class AudioCueKind : std::uint8_t {
    CastQ = 0,
    CastW = 1,
    CastE = 2,
    FireballImpact = 3,
    VolleyImpact = 4,
    NpcDeath = 5,
    RockImpact = 6,
    MoveClick = 7,
    PlayerDefeated = 8,
    CastR = 9,
    RockBreak = 10,
    RockSpawn = 11,
    HeartPickup = 12,
    ReviveExplosion = 13,
    RicochetQ = 14,
    HeartSpawn = 15,
    CastF = 16,
    WaterSteam = 17,
    CastRainQ = 18,
    ShortCircuitBlast = 19,
    CastStormR = 20,
};

struct AudioCue {
    AudioCueKind kind{AudioCueKind::CastQ};
    Vec2 pos{0.0f, 0.0f};
    float gain{1.0f};
};

enum class HudNoticeKind : std::uint8_t {
    KillScore = 0,
    StreakX2Activated = 1,
    StreakBroken = 2,
    HeartSpawned = 3,
    HeartCollected = 4,
    ReviveTriggered = 5,
};

struct HudNotice {
    HudNoticeKind kind{HudNoticeKind::KillScore};
    Vec2 worldPos{480.0f, 270.0f};
    std::uint32_t value{0};
    bool bonus{false};
};

struct FinalScoreBreakdown {
    std::uint32_t kills{0};
    std::uint32_t combatScore{0};
    std::uint32_t bestStreak{0};
    std::uint32_t streakBonus{0};
    float distanceKm{0.0f};
    float activeMoveRatio{0.0f};
    float mobilityMultiplier{1.0f};
    std::uint32_t finalScore{0};
};

struct RockObstacle {
    std::uint32_t id{0};
    Vec2 pos{0.0f, 0.0f};
    float radius{22.0f};
    int hp{5};
    int maxHp{5};
    float hitFlash{0.0f};
};

struct ArenaConfig {
    float width{960.0f};
    float height{540.0f};
    float borderMargin{28.0f};

    // Player tuning (snappy LoL-style kiting)
    float playerSpeed{225.0f};
    float playerRadius{13.5f};

    // Q: Fireball straight skillshot (Mode A)
    float qCooldown{0.50f};
    float qSpeed{680.0f};
    float qRadius{10.5f};
    float qRange{700.0f};
    float qSplashRadius{26.0f};

    // Q (Mode B - ElectroCoop): Same snappy single-target skillshot + splash as Mode A, firing pressurized water!
    // Keeps identical cadence, range, speed & 1-2 target angle splash with high-voltage short-circuit detonation.
    float shortCircuitArcRadius{78.0f};

    // E: Arcane Shift blink
    float eCooldown{4.00f};
    float eMaxRange{180.0f};
    float eInvulnDuration{0.15f};

    // F: Instant LoL-style Flash blink
    float fCooldown{9.00f};
    float fMaxRange{210.0f};
    float fInvulnDuration{0.15f};

    // R: Chaos Ultimate Explosion (evaporates water in blast radius)
    float rCooldown{30.0f};
    float rBlastRadius{265.0f};
    float rInvulnDuration{0.28f};

    // Heart Milestone (spawns every 100 accumulated kills; grants +1 Heart life + electric revive blast)
    std::uint32_t heartKillsInterval{100};
    float heartPickupRadius{28.0f};

    // Consecutive Q skillshot streak threshold for x2 points per kill
    std::uint32_t skillshotStreakThreshold{25};

    // Arena units corresponding to 1.0 km of walking/kiting distance
    float unitsPerKm{4000.0f};

    // Water wading slow for NPCs passing through wet water
    float waterNpcSlowMult{0.72f};

    // NPC wave & cadence tuning (smoother late-game curve)
    float npcBaseSpeed{84.0f};
    float npcMaxSpeed{144.0f};
    float npcRadius{13.5f};
    float baseSpawnInterval{1.95f};
    float minSpawnInterval{0.82f};
    float npcMinSpawnDist{385.0f};
    float npcSpawnOffscreen{24.0f};
    float pairChance{0.14f};
    int maxActiveNpcs{12};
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

    Vec2 flashGhostPos{480.0f, 270.0f};
    float flashGhostTimer{0.0f};

    // LoL-style F Flash visual starburst state
    Vec2 lolFlashOriginPos{480.0f, 270.0f};
    Vec2 lolFlashDestPos{480.0f, 270.0f};
    float lolFlashTimer{0.0f};

    // Chaos R shockwave ring visual state
    Vec2 chaosRingPos{480.0f, 270.0f};
    float chaosRingTimer{0.0f};

    // Second Wind electric-smoke revive animation state
    Vec2 revivePos{480.0f, 270.0f};
    float reviveAnimTimer{0.0f};

    // Glorious environmental wave animation when grabbing the Heart
    Vec2 heartGrabPos{480.0f, 270.0f};
    float heartGrabAnimTimer{0.0f};

    float qCooldownLeft{0.0f};
    float eCooldownLeft{0.0f};
    float fCooldownLeft{0.0f};
    float rCooldownLeft{0.0f};
};

struct HeartPickup {
    bool active{false};
    Vec2 pos{480.0f, 270.0f};
    float radius{28.0f};
    float age{0.0f};
    float shimmerAccum{0.0f};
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
    bool inWater{false};
};

// Non-colliding visual death state: kinetic knockback -> fiery burn-through -> climax detonation
struct DyingNpc {
    std::uint32_t id{0};
    Vec2 pos{0.0f, 0.0f};
    Vec2 vel{0.0f, 0.0f};
    Vec2 facing{1.0f, 0.0f};
    Vec2 impactDir{1.0f, 0.0f};
    float radius{13.5f};
    float animPhase{0.0f};
    float age{0.0f};
    float duration{0.25f};
    float skidAccum{0.0f};
    bool detonated{false};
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
    bool castShadow{true};
    bool fromPlayerQ{false};
    bool isWaterBolt{false};
};

// Mode B (ElectroCoop): Active Q Rain Downpour zone drenching & short-circuiting groups of robot chickens
struct RainZone {
    std::uint32_t id{0};
    Vec2 pos{480.0f, 270.0f};
    float radius{102.0f};
    float age{0.0f};
    float duration{0.62f};
    float emitAccum{0.0f};
    std::uint32_t kills{0};
    bool fromPlayerQ{true};
};

// Mode B (ElectroCoop): High-voltage chain-lightning arc jumping between electrocuted robot chickens
struct LightningArc {
    Vec2 startPos{0.0f, 0.0f};
    Vec2 endPos{0.0f, 0.0f};
    float age{0.0f};
    float duration{0.22f};
    std::uint32_t seed{0};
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
    Vec2 moveAxis{0.0f, 0.0f};
    bool rightClickHeld{false};
    bool rightClickPressed{false};
    bool castQ{false};
    bool castE{false};
    bool castF{false};
    bool castR{false};
    bool stopMove{false};
    bool restart{false};
};

struct HitboxDebug {
    Vec2 center{0.0f, 0.0f};
    float radius{0.0f};
    std::uint32_t category{0}; // 0=player, 1=npc, 2=Q, 5=heart
};

} // namespace sandshot::game
