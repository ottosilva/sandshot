#pragma once

#include "game/types.hpp"

#include <array>
#include <cstdint>
#include <vector>

namespace sandshot::game {

class ArenaWorld {
public:
    static constexpr std::size_t kWaterStations = 48;

    explicit ArenaWorld(Difficulty diff = Difficulty::Medium, std::uint32_t seed = 0, GameMode mode = GameMode::Classic);

    void setGameMode(GameMode mode, bool resetNow = false);
    GameMode gameMode() const { return m_gameMode; }
    bool isElectroCoop() const { return m_gameMode == GameMode::ElectroCoop; }

    void setDifficulty(Difficulty diff, bool resetNow = false);
    Difficulty difficulty() const { return m_difficulty; }

    void reset(std::uint32_t newSeed = 0);
    void step(float dt, const InputState& input);

    bool tryCastQ(Vec2 targetWorld);
    bool tryCastE(Vec2 targetWorld);
    bool tryCastF(Vec2 targetWorld); // Instant LoL-style Flash (OR Castigo True-Damage Execute during Boss!)
    bool tryCastR();                 // Chaos Ultimate Explosion (30s CD + evaporates water)

    // --- Boss Encounter & Castigo API ---
    const BossState& boss() const { return m_boss; }
    bool isBossActive() const { return m_boss.active; }
    bool isCastigoActive() const { return m_boss.active && m_boss.state != BossAttackState::Dying; }
    bool isPlayerInCastigoRange() const;
    const std::vector<BossHazard>& bossHazards() const { return m_bossHazards; }
    const std::vector<BossProjectile>& bossProjectiles() const { return m_bossProjectiles; }
    std::uint32_t bossesDefeated() const { return m_bossesDefeated; }
    void spawnBossNow();             // Practice/debug helper: ensures 5 hearts & summons active mode's Boss
    void setBossHpForTesting(float hp); // Practice/debug helper: sets Boss HP directly (e.g. 300 HP Castigo test)

    void spawnNpcAt(Vec2 pos, float speedOverride = -1.0f);
    void triggerChaosBurst(); // Stress-test helper

    // --- Shared Floor Floating-Orb Objectives API (identical in Classic & ElectroCoop!) ---
    void spawnPickup(PickupKind kind, bool applyDirectly = false);
    void spawnRandomPickup();
    void spawnPickupFromGroup(PickupGroup group, bool applyDirectly = false);
    void clearPickupsAndBuffs();
    void resetCooldowns();

    void setAutoPickups(bool enabled) { m_autoPickups = enabled; }
    bool autoPickups() const { return m_autoPickups; }
    void setAutoPickupInterval(float sec) { m_autoPickupInterval = std::max(4.0f, sec); }
    float autoPickupInterval() const { return m_autoPickupInterval; }
    float nextAutoPickupIn() const { return m_autoPickupTimer; }
    PickupGroup nextAutoPickupGroup() const;
    GamePhase currentGamePhase() const;

    const std::vector<FloorPickup>& floorPickups() const { return m_pickups; }
    const std::vector<PickupBurst>& pickupBursts() const { return m_pickupBursts; }
    const ActiveBuffs& activeBuffs() const { return m_buffs; }
    const std::array<PickupStats, static_cast<std::size_t>(PickupKind::Count)>& pickupStats() const { return m_pickupStats; }
    std::uint32_t coinsCollected() const { return m_coinsCollected; }

    std::vector<VisualEvent> consumeEvents();
    std::vector<AudioCue> consumeAudioCues();
    std::vector<HudNotice> consumeHudNotices();
    std::vector<HitboxDebug> collectHitboxes() const;

    // Signals VulkanEngine to refresh obstacle SDF
    bool consumeObstaclesDirty();

    const ArenaConfig& config() const { return m_config; }
    ArenaConfig& configMut() { return m_config; }
    const Player& player() const { return m_player; }
    const std::vector<Npc>& npcs() const { return m_npcs; }
    const std::vector<DyingNpc>& dyingNpcs() const { return m_dyingNpcs; }
    const std::vector<Projectile>& projectiles() const { return m_projectiles; }
    const std::vector<RainZone>& rainZones() const { return m_rainZones; }
    const std::vector<LightningArc>& lightningArcs() const { return m_lightningArcs; }
    const std::vector<RockObstacle>& rocks() const { return m_rocks; }
    const HeartPickup& heartPickup() const { return m_heart; }

    bool isAlive() const { return m_alive; }
    bool isVictory() const { return m_victory; }              // Boss executed: the run is won
    bool isRunOver() const { return !m_alive || m_victory; }  // Defeat or victory: simulation stops
    bool isAwakened() const { return false; } // Kept for interface simplicity; Q/E no longer gain Awakened buffs
    int extraLives() const { return m_extraLives; }
    int totalHearts() const { return m_alive ? (1 + m_extraLives) : 0; }
    std::uint32_t kills() const { return m_kills; }
    std::uint32_t heartBonus() const { return m_heartBonus; }
    std::uint32_t heartProgressTotal() const { return m_kills + m_heartBonus; }
    std::uint32_t heartProgressMod() const;
    std::uint32_t nextHeartKills() const { return m_nextHeartKills; }
    std::uint32_t skillshotStreak() const { return m_skillshotStreak; }
    std::uint32_t bestSkillshotStreak() const { return m_bestSkillshotStreak; }
    bool isDoubleScoreActive() const { return m_skillshotStreak >= m_config.skillshotStreakThreshold; }
    std::uint32_t pointsPerKill() const { return isDoubleScoreActive() ? 2u : 1u; }
    float distanceKm() const { return m_distanceUnits / std::max(1.0f, m_config.unitsPerKm); }
    FinalScoreBreakdown computeFinalScore() const;
    float effectiveQCooldown() const;
    float activeQCooldownMax() const { return effectiveQCooldown(); }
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
    void setSkillshotStreakForLab(std::uint32_t streak) {
        m_skillshotStreak = streak;
        m_bestSkillshotStreak = std::max(m_bestSkillshotStreak, streak);
    }
    Vec2 cameraKick() const { return m_cameraKick; }

private:
    void applyDifficultyConfig(Difficulty diff);
    void addCameraKick(Vec2 impulse);
    bool hasNearMissEnemyAt(Vec2 origin, float threshold = 48.0f) const;
    void spawnShortCircuitArcs(Vec2 center, Vec2 impactDir, int count, float reach, float duration = 0.22f);
    void registerNpcKill(const Npc& npc, Vec2 impactDir, float audioGain = 0.88f, bool emitDeathSfx = true, bool allowExplosiveChain = true, bool applyHitStop = false, bool isCollateral = false);
    void applyPickupEffect(PickupKind kind, Vec2 atPos, std::uint32_t groupId);
    void updatePickupsAndBuffs(float dt);
    void refillGroupBag(GamePhase phase);
    void addHeartBonus(std::uint32_t bonus);
    void triggerShieldPop();
    void updateDyingNpcs(float dt);
    void processRainZoneHits(RainZone& zone);
    void updateRainZones(float dt);
    void updateLightningArcs(float dt);
    void checkHeartMilestone();
    void spawnHeartPickup();
    void triggerReviveExplosion();
    void spawnBoss();
    void updateBoss(float dt);
    void updateBossClassic(float dt);
    void updateBossElectro(float dt);
    void updateBossHazards(float dt);
    void updateBossProjectiles(float dt);
    void damageBossNormal(float dmg, Vec2 hitPos, Vec2 hitDir, bool isWaterHit);
    bool tryCastCastigo();
    void handlePlayerBossHit(Vec2 hitDir);
    void triggerBossSafeRevive();
    Vec2 pickBossSafeRevivePos() const;
    bool pointInBossHazard(Vec2 pt, const BossHazard& h, float extraPad = 0.0f) const;
    void finishBossDeath();
    bool evaporateWaterInRadius(Vec2 center, float radius);
    void updateWater(float dt);
    void updatePlayer(float dt, const InputState& input);
    void registerQCastHit(std::uint32_t castId, bool& unlockedX2, int& milestoneTier);
    void resolveQCastBolt(std::uint32_t castId, Vec2 pos);
    void updateProjectiles(float dt);
    void updateNpcs(float dt);
    void spawnWaveNpc();
    Vec2 pickOpenSpawnPos(float minDist = 165.0f, float maxDist = 320.0f);
    Vec2 clampToArena(Vec2 pos, float radius) const;
    float nextRandFloat();

    GameMode m_gameMode{GameMode::Classic};
    Difficulty m_difficulty{Difficulty::Medium};
    ArenaConfig m_config;
    Player m_player;
    std::vector<Npc> m_npcs;
    std::vector<DyingNpc> m_dyingNpcs;
    std::vector<Projectile> m_projectiles;
    std::vector<QCast> m_qCasts; // Player Q casts with bolts still in flight
    std::vector<RainZone> m_rainZones;
    std::vector<LightningArc> m_lightningArcs;
    std::vector<RockObstacle> m_rocks; // Intentionally empty (destructible rocks removed)
    std::vector<VisualEvent> m_events;
    std::vector<AudioCue> m_audioCues;
    std::vector<HudNotice> m_hudNotices;
    HeartPickup m_heart{};

    // Mode-specific Boss encounter state
    BossState m_boss{};
    std::vector<BossHazard> m_bossHazards;
    std::vector<BossProjectile> m_bossProjectiles;
    std::uint32_t m_bossesDefeated{0};

    // Shared Floor Floating-Orb Objectives & Kinetic Detonations (mode-agnostic!)
    std::vector<FloorPickup> m_pickups;
    std::vector<PickupBurst> m_pickupBursts;
    ActiveBuffs m_buffs{};
    std::array<PickupStats, static_cast<std::size_t>(PickupKind::Count)> m_pickupStats{};
    std::array<PickupGroup, 4> m_groupBag{
        PickupGroup::Treasure, PickupGroup::Treasure, PickupGroup::Treasure, PickupGroup::Tempo
    };
    std::size_t m_groupBagPos{0};
    GamePhase m_bagPhase{GamePhase::Early};
    bool m_autoPickups{true};
    float m_autoPickupInterval{7.5f};
    float m_autoPickupTimer{3.0f};
    std::uint32_t m_nextCoinGroupId{1};
    std::uint32_t m_coinsCollected{0};
    std::array<PickupKind, 4> m_lastPickedInGroup{
        PickupKind::None, PickupKind::None, PickupKind::None, PickupKind::None
    };

    std::array<float, kWaterStations> m_waterFill{};
    std::array<float, kWaterStations> m_waterHeat{};

    bool m_alive{true};
    bool m_victory{false};
    int m_extraLives{0};
    int m_pendingHeartSpawns{0};
    std::uint32_t m_kills{0};
    std::uint32_t m_heartBonus{0};
    std::uint32_t m_nextHeartKills{100};
    std::uint32_t m_skillshotStreak{0};
    std::uint32_t m_bestSkillshotStreak{0};
    float m_distanceUnits{0.0f};
    bool m_autoSpawn{true};
    bool m_godMode{false};
    bool m_obstaclesDirty{false};
    std::uint32_t m_score{0};
    std::uint32_t m_bestScore{0};
    float m_survivalTime{0.0f};
    float m_spawnTimer{0.0f};
    float m_screenShake{0.0f};
    Vec2 m_cameraKick{0.0f, 0.0f};
    Vec2 m_cameraKickVel{0.0f, 0.0f};
    std::uint32_t m_nextEntityId{1};
    std::uint32_t m_seed{0x5A17D507u};
    std::uint32_t m_rngState{0x5A17D507u};
};

} // namespace sandshot::game
