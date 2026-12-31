#pragma once

#include <array>
#include <cstdint>
#include <string>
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
    Hardcore = 3,
};

inline constexpr int kDifficultyCount = 4;

inline const char* difficultyLabel(Difficulty d) {
    switch (d) {
        case Difficulty::Easy:   return "Facil";
        case Difficulty::Medium: return "Medio";
        case Difficulty::Hard:   return "Dificil";
        case Difficulty::Hardcore: return "Hardcore";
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
    PickupTreasure = 22,
    PickupAttack = 23,
    PickupControl = 24,
    PickupTempo = 25,
    BossSpawn = 26,
    BossImpact = 27,
    CastigoSmite = 28,
    BossDeath = 29,
    BossSafeRevive = 30,
};

enum class AudioCueKind : std::uint8_t {
    // --- Q Core, Unified Impact & Streak Escalation ---
    CastQ = 0,
    CastRainQ,
    QHitmarker,
    QCollateral,
    FireballImpact,
    NpcDeath,
    DeathClimaxPop,
    ShortCircuitBlast,
    RicochetQ,
    TripleQFan,
    StreakMilestone,
    StreakOverdriveX2,
    StreakBroken,

    // --- E, F, R & Combat Rhythm ---
    CastEOrigin,
    CastEDest,
    CastF,
    NearMissDodge,
    CastR,
    CastStormR,
    WaterSteam,
    UltWipeChoir,

    // --- Cooldowns & Tactile Feedback ---
    CooldownDeny,
    SkillReadyE,
    SkillReadyF,
    SkillReadyR,

    // --- Rewards, Pickups & Survival ---
    CoinStep,
    CoinArcJackpot,
    PickupSpawn,
    PickupTreasure,
    PickupAttack,
    PickupControl,
    PickupTempo,
    BuffExpire,
    ShieldBreak,
    HeartSpawn,
    HeartPickup,
    ReviveExplosion,

    // --- Boss Encounters & Castigo [F] ---
    BossSpawn,
    BossTelegraph,
    BossAttack,
    BossBarrierClang,
    CastigoSmite,
    BossDefeated,

    // --- Movement, Environment & UI ---
    MoveClick,
    StopBrake,
    WaterStep,
    PlayerDefeated,
    UiHover,
    UiClick,
    ScoreTallyTick,
    NewRecordFanfare,

    Count
};

namespace AudioCueFlag {
inline constexpr std::uint8_t OverdriveX2 = 1u << 0u;
inline constexpr std::uint8_t RapidQ      = 1u << 1u;
inline constexpr std::uint8_t StereoWide  = 1u << 2u;
inline constexpr std::uint8_t ElectroMode = 1u << 3u;
} // namespace AudioCueFlag

struct AudioCue {
    AudioCueKind kind{AudioCueKind::CastQ};
    Vec2 pos{0.0f, 0.0f};
    float gain{1.0f};
    float pitchScale{1.0f};
    std::int16_t stepIndex{0};
    std::uint8_t flags{0};
};

enum class HudNoticeKind : std::uint8_t {
    KillScore = 0,
    StreakX2Activated = 1,
    StreakBroken = 2,
    HeartSpawned = 3,
    HeartCollected = 4,
    ReviveTriggered = 5,
    PickupGrabbed = 6,
    BossSpawned = 7,
    BossPhase2 = 8,
    BossExecuteReady = 9,
    BossDefeated = 10,
    BossSafeRevive = 11,
    CastigoFeedback = 12,
};

enum class GamePhase : std::uint8_t {
    Early = 0, // 0-35s y <22 bajas: foco en Tesoro (monedas/estrellas) + Prisa ligera
    Mid   = 1, // 35-75s o 22-54 bajas: entran Control, Reset Total y primeros de Ataque
    Late  = 2, // 75s+ o 55+ bajas: arsenal completo con foco en combate pesado
};

inline const char* gamePhaseLabel(GamePhase ph) {
    switch (ph) {
        case GamePhase::Early: return "EARLY (Tesoro / Puntos)";
        case GamePhase::Mid:   return "MID (Mixto + Control)";
        case GamePhase::Late:  return "LATE (Combate Pesado)";
    }
    return "EARLY";
}

enum class PickupGroup : std::uint8_t {
    Treasure = 0, // Dorado: monedas, estrella tesoro, puntos y avance de Corazon
    Attack   = 1, // Fuego/Cian: mejoras explosivas de Q y bajas
    Control  = 2, // Hielo/Cristal: ralentizacion y escudo defensivo
    Tempo    = 3, // Esmeralda/Violeta: reset total de CDs (incl. Ulti R!) y velocidad
};

inline const char* pickupGroupLabel(PickupGroup g) {
    switch (g) {
        case PickupGroup::Treasure: return "TESORO";
        case PickupGroup::Attack:   return "ATAQUE";
        case PickupGroup::Control:  return "CONTROL";
        case PickupGroup::Tempo:    return "TEMPO";
    }
    return "TESORO";
}

struct HudNotice {
    HudNoticeKind kind{HudNoticeKind::KillScore};
    Vec2 worldPos{480.0f, 270.0f};
    std::uint32_t value{0};
    bool bonus{false};
    std::string title;
    std::string detail;
    PickupGroup group{PickupGroup::Treasure};
    bool isMajorBurst{false};
};

// ============================================================================
// Shared Floor Floating-Orb Objectives (identical across ALL arena scenarios!)
// ============================================================================
enum class PickupKind : std::uint8_t {
    None = 0,
    GoldCoins      = 1, // TESORO: 5 orbes dorados en arco (+5 pts & +3 Corazon c/u; +25 pts & +10 Corazon al completar)
    GoldJackpot    = 2, // TESORO: Estrella Dorada (+30 pts y +15 al Corazon al instante)
    BounceQ        = 3, // ATAQUE: Q rebota automaticamente al enemigo mas cercano (hasta 2 rebotes) 10s (+12 pts)
    RapidQ         = 4, // ATAQUE: CD de Q a la mitad (0.25s) 8s (+12 pts)
    TripleQ        = 5, // ATAQUE: Cada Q dispara 3 proyectiles en abanico 8s (+15 pts)
    ExplosiveKills = 6, // ATAQUE: Cada baja detona en area (r82u, sin danarte) 10s (+15 pts)
    SlowMinions    = 7, // CONTROL: Todos los enemigos 45% mas lentos 8s (+15 pts)
    ArcaneShield   = 8, // CONTROL: Absorbe 1 golpe letal y despeja enemigos cercanos (+15 pts)
    ResetCooldowns = 9, // TEMPO: Reset total de Q, E, F y ULTI R a 0.0s al instante (+20 pts)
    SpeedHaste     = 10,// TEMPO: +35% velocidad de movimiento 8s (+15 pts)
    Count          = 11,
};

struct PickupMeta {
    PickupKind kind;
    PickupGroup group;
    std::uint32_t basePoints;
    const char* shortTag;
    const char* name;
    const char* desc;
};

inline constexpr std::array<PickupMeta, 10> kPickupCatalog = {{
    {PickupKind::GoldCoins,      PickupGroup::Treasure,  5u, "MONEDA",     "Orbes Dorados (x5)",     "Arco de 5 orbes: +5 pts y +3 Corazon c/u (+25 pts y +10 Corazon al juntarlos)."},
    {PickupKind::GoldJackpot,    PickupGroup::Treasure, 30u, "TESORO +30", "Estrella de Tesoro",     "+30 puntos extra y +15 al progreso de Vida Extra al instante."},
    {PickupKind::BounceQ,        PickupGroup::Attack,   12u, "Q REBOTE",   "Q con Rebote (10s)",     "+12 pts · Cada Q rebota al enemigo mas cercano (hasta 2 rebotes)."},
    {PickupKind::RapidQ,         PickupGroup::Attack,   12u, "FRENESI Q",  "Frenesi de Q (8s)",      "+12 pts · Cooldown de Q a la mitad (0.25s) durante 8s."},
    {PickupKind::TripleQ,        PickupGroup::Attack,   15u, "TRIPLE Q",   "Triple Q Abanico (8s)",  "+15 pts · Cada Q dispara 3 proyectiles en abanico (la racha sigue si acierta cualquiera)."},
    {PickupKind::ExplosiveKills, PickupGroup::Attack,   15u, "EXPLOSIVO",  "Bajas Explosivas (10s)", "+15 pts · Cada baja detona en area (r82u) matando cercanos, sin danarte."},
    {PickupKind::SlowMinions,    PickupGroup::Control,  15u, "ESCARCHA",   "Escarcha (Lentos 8s)",   "+15 pts · Todos los enemigos van 45% mas lentos durante 8s."},
    {PickupKind::ArcaneShield,   PickupGroup::Control,  15u, "ESCUDO",     "Escudo Arcano",          "+15 pts · Absorbe 1 impacto letal y despeja enemigos cercanos."},
    {PickupKind::ResetCooldowns, PickupGroup::Tempo,    20u, "RESET ALL",  "Reset Total (Q/E/F/R)",  "+20 pts · Reinicia Q, E, F y la ULTI R a 0.0s al instante."},
    {PickupKind::SpeedHaste,     PickupGroup::Tempo,    15u, "PRISA",      "Prisa +35% Vel. (8s)",   "+15 pts · +35% velocidad de movimiento durante 8s."},
}};

inline const PickupMeta* findPickupMeta(PickupKind k) {
    for (const auto& m : kPickupCatalog) {
        if (m.kind == k) return &m;
    }
    return nullptr;
}

struct FloorPickup {
    std::uint32_t id{0};
    PickupKind kind{PickupKind::GoldCoins};
    Vec2 pos{480.0f, 270.0f};
    float radius{24.0f};
    float age{0.0f};
    float maxLife{18.0f};
    std::uint32_t groupId{0};
};

struct PickupBurst {
    std::uint32_t id{0};
    Vec2 pos{480.0f, 270.0f};
    PickupGroup group{PickupGroup::Treasure};
    float age{0.0f};
    float duration{0.38f};
    float scale{1.0f};
};

struct ActiveBuffs {
    float slowMinionsTimer{0.0f};
    float bounceQTimer{0.0f};
    float rapidQTimer{0.0f};
    float tripleQTimer{0.0f};
    float speedHasteTimer{0.0f};
    float explosiveKillsTimer{0.0f};
    bool hasShield{false};
    float shieldTimer{0.0f};
};

struct PickupStats {
    std::uint32_t spawned{0};
    std::uint32_t picked{0};
    std::uint32_t bonusKills{0};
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
    float spawnRampMult{1.0f};           // How fast the cadence closes in on minSpawnInterval

    // Boss encounter & Castigo (Smite) tuning
    int bossTriggerHearts{5};            // Boss spawns upon reaching 5 total Hearts...
    std::uint32_t bossTriggerKills{600}; // ...or at this many kills, so every run reaches its finale
    float bossMaxHp{1500.0f};
    float bossPaceMult{1.0f};            // Boss movement & attack tempo
    float bossReviveInvulnDuration{1.5f};// Safe-zone revive grants 1.5s blinking invulnerability
    float castigoExecuteHp{300.0f};      // True-damage execute threshold for Castigo [F]
    float castigoRange{235.0f};          // Acceptable approach range to execute with Castigo [F]
    float playerQBossDamage{45.0f};
    float playerRBossDamage{180.0f};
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
    bool bossReviveBlink{false};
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

    // Q directional muzzle flash & responsive input buffering (~85 ms)
    Vec2 qMuzzlePos{480.0f, 270.0f};
    Vec2 qMuzzleDir{1.0f, 0.0f};
    float qMuzzleTimer{0.0f};
    float qBufferTimer{0.0f};
    Vec2 qBufferTarget{480.0f, 270.0f};

    // Subtle movement/cooldown tactile helpers
    float waterStepAccum{0.0f};
    float cooldownDenyQuietTimer{0.0f};
    float prevECooldown{0.0f};
    float prevFCooldown{0.0f};
    float prevRCooldown{0.0f};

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
    float hitStopTimer{0.0f};
    float age{0.0f};
    float duration{0.25f};
    float skidAccum{0.0f};
    bool detonated{false};
    bool isCollateral{false};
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
    bool fromPlayerQ{false}; // Aimed (center) bolt of a player Q
    bool isWaterBolt{false};
    std::uint32_t qCastId{0}; // Player Q cast this bolt belongs to (0 = R / bounce, never affects the streak)
    int bouncesLeft{0};
    bool isBounceShot{false};
    std::vector<std::uint32_t> hitNpcIds;
};

// One player Q press (1 bolt, or 3 with TripleQ). The streak is judged per cast, not per bolt.
struct QCast {
    std::uint32_t id{0};
    int boltsLeft{1};
    bool hit{false};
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

// ============================================================================
// Mode-Specific Boss Encounters (Triggered at 5 Hearts; Executed via Castigo [F])
// ============================================================================
enum class BossKind : std::uint8_t {
    None = 0,
    SanctuaryWarlord = 1, // Mode A (Clásico): IGNIS REX · Señor del Crisol
    VoltMechaRooster = 2, // Mode B (Cortocircuito): VOLT-REX MK.IX · Mecha-Gallo Tesla
};

inline const char* bossName(BossKind k) {
    switch (k) {
        case BossKind::SanctuaryWarlord: return "IGNIS REX";
        case BossKind::VoltMechaRooster: return "VOLT-REX MK.IX";
        default:                         return "";
    }
}

inline const char* bossSubtitle(BossKind k) {
    switch (k) {
        case BossKind::SanctuaryWarlord: return "SEÑOR DEL CRISOL";
        case BossKind::VoltMechaRooster: return "MECHA-GALLO TESLA";
        default:                         return "";
    }
}

enum class BossAttackState : std::uint8_t {
    Intro = 0,
    IdleMove = 1,
    Telegraph = 2,
    Executing = 3,
    Recover = 4,
    Dying = 5,
};

enum class BossHazardKind : std::uint8_t {
    MeteorZone = 0, // Circular telegraph -> explosive impact (Magma Pillar / Volt Orbital Strike)
    LineCharge = 1, // Long thin straight skillshot beam (Classic: Jhin-W style Solar Snipe)
    TeslaBeam = 2,  // Long thin straight high-voltage rail beam (Electro: Xerath-Q style Rail Bolt)
    AimSight = 3,   // Pure visual pre-shot sightline for Nidalee-Q style spears (never deals damage)
};

struct BossHazard {
    std::uint32_t id{0};
    BossHazardKind kind{BossHazardKind::MeteorZone};
    Vec2 pos{480.0f, 270.0f};
    Vec2 dir{1.0f, 0.0f};
    float radius{46.0f};
    float length{360.0f};
    float angularVel{0.0f};
    float age{0.0f};
    float telegraphDuration{0.85f};
    float activeDuration{0.35f};
    bool impactEmitted{false};
    bool isElectro{false};
};

struct BossProjectile {
    std::uint32_t id{0};
    Vec2 prevPos{0.0f, 0.0f};
    Vec2 pos{0.0f, 0.0f};
    Vec2 vel{0.0f, 0.0f};
    float radius{10.5f};
    float age{0.0f};
    float maxLife{3.4f};
    float curveRate{0.0f}; // rad/s curvature for sinuous Mode B plasma orbs
    std::uint8_t style{0}; // 0=Classic Spear, 1=Classic Magma Orb, 2=Electro Plasma Orb, 3=Electro Volt Shard
};

struct BossState {
    bool active{false};
    BossKind kind{BossKind::None};
    BossAttackState state{BossAttackState::IdleMove};
    Vec2 pos{480.0f, 155.0f};
    Vec2 vel{0.0f, 0.0f};
    Vec2 facing{0.0f, 1.0f};
    Vec2 dashOrigin{480.0f, 155.0f};
    Vec2 dashTarget{480.0f, 270.0f};
    float radius{30.0f};
    float hp{1500.0f};
    float maxHp{1500.0f};
    float displayHp{1500.0f};
    float stateTimer{0.0f};
    float animPhase{0.0f};
    float hitFlash{0.0f};
    float castigoBeamTimer{0.0f};
    Vec2 castigoBeamPos{480.0f, 155.0f};
    float castigoDenyFlash{0.0f};
    int patternIndex{0};
    int subStep{0};
    float subTimer{0.0f};
    float beamAngle{0.0f};
    float beamSign{1.0f};
    bool phase2{false};
    bool executeReady{false};
    std::uint32_t tier{1};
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
