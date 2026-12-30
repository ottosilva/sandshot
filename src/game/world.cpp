#include "game/world.hpp"

#include <algorithm>
#include <cmath>
#include <random>
#include <glm/geometric.hpp>

namespace sandshot::game {

namespace {

Vec2 safeNormalize(Vec2 v, Vec2 fallback = {1.0f, 0.0f}) {
    const float lenSq = glm::dot(v, v);
    if (lenSq < 1e-8f) {
        return fallback;
    }
    return v / std::sqrt(lenSq);
}

Vec2 rotateVec(Vec2 v, float rad) {
    const float c = std::cos(rad);
    const float s = std::sin(rad);
    return {v.x * c - v.y * s, v.x * s + v.y * c};
}

bool segmentCircleHit(Vec2 a, Vec2 b, Vec2 c, float radius) {
    const Vec2 ab = b - a;
    const float abLenSq = glm::dot(ab, ab);
    float t = 0.0f;
    if (abLenSq > 1e-6f) {
        t = std::clamp(glm::dot(c - a, ab) / abLenSq, 0.0f, 1.0f);
    }
    const Vec2 closest = a + ab * t;
    const Vec2 d = c - closest;
    return glm::dot(d, d) <= radius * radius;
}

float sdSegmentCpu(Vec2 p, Vec2 a, Vec2 b) {
    const Vec2 pa = p - a;
    const Vec2 ba = b - a;
    const float h = std::clamp(glm::dot(pa, ba) / std::max(glm::dot(ba, ba), 1e-6f), 0.0f, 1.0f);
    return glm::length(pa - ba * h);
}

// Mirrors shaders/common/types.glsl evalWaterSdf(vec2 a) geometry (waterfall pool -> stream -> lower pool)
float evalWaterSdfCpu(Vec2 a) {
    const Vec2 pTop{(a.x - 268.0f) / 62.0f, (a.y - 96.0f) / 30.0f};
    const float dTop = (glm::length(pTop) - 1.0f) * 32.0f;

    const float dS0 = sdSegmentCpu(a, {298.0f, 102.0f}, {430.0f, 120.0f}) - 13.0f;
    const float dS1 = sdSegmentCpu(a, {430.0f, 120.0f}, {576.0f, 152.0f}) - 12.0f;
    const float dS2 = sdSegmentCpu(a, {576.0f, 152.0f}, {648.0f, 242.0f}) - 11.5f;
    const float dS3 = sdSegmentCpu(a, {648.0f, 242.0f}, {636.0f, 344.0f}) - 12.0f;
    const float dS4 = sdSegmentCpu(a, {636.0f, 344.0f}, {666.0f, 376.0f}) - 13.5f;

    const Vec2 pBot{(a.x - 692.0f) / 74.0f, (a.y - 404.0f) / 36.0f};
    const float dBot = (glm::length(pBot) - 1.0f) * 38.0f;

    float d = std::min(dTop, dBot);
    d = std::min(d, std::min(std::min(dS0, dS1), std::min(dS2, std::min(dS3, dS4))));
    return d;
}

// Downstream waterway centerline from waterfall plunge -> upper pool -> stream -> lower pool
constexpr Vec2 kWaterPath[] = {
    {238.0f,  74.0f},
    {268.0f,  96.0f},
    {298.0f, 102.0f},
    {430.0f, 120.0f},
    {576.0f, 152.0f},
    {648.0f, 242.0f},
    {636.0f, 344.0f},
    {666.0f, 376.0f},
    {692.0f, 404.0f},
    {748.0f, 414.0f},
};
constexpr std::size_t kWaterPathCount = sizeof(kWaterPath) / sizeof(kWaterPath[0]);

Vec2 waterStationPos(std::size_t idx) {
    float segLens[kWaterPathCount - 1]{};
    float totalLen = 0.0f;
    for (std::size_t i = 0; i + 1 < kWaterPathCount; ++i) {
        segLens[i] = glm::length(kWaterPath[i + 1] - kWaterPath[i]);
        totalLen += segLens[i];
    }
    const float frac = static_cast<float>(idx) / static_cast<float>(ArenaWorld::kWaterStations - 1);
    float target = frac * totalLen;
    for (std::size_t i = 0; i + 1 < kWaterPathCount; ++i) {
        if (target <= segLens[i] || i + 2 == kWaterPathCount) {
            const float u = (segLens[i] > 1e-4f) ? std::clamp(target / segLens[i], 0.0f, 1.0f) : 0.0f;
            return kWaterPath[i] + (kWaterPath[i + 1] - kWaterPath[i]) * u;
        }
        target -= segLens[i];
    }
    return kWaterPath[kWaterPathCount - 1];
}

std::size_t nearestWaterStation(Vec2 pos) {
    std::size_t bestIdx = 0;
    float bestDistSq = 1e20f;
    for (std::size_t i = 0; i < ArenaWorld::kWaterStations; ++i) {
        const Vec2 d = pos - waterStationPos(i);
        const float dSq = glm::dot(d, d);
        if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = i;
        }
    }
    return bestIdx;
}

} // namespace

ArenaWorld::ArenaWorld(Difficulty diff, std::uint32_t seed, GameMode mode)
    : m_gameMode(mode), m_difficulty(diff) {
    if (seed != 0) {
        m_seed = seed;
    } else {
        std::random_device rd;
        m_seed = rd() ^ 0x5A17D507u;
        if (m_seed == 0) m_seed = 0x5A17D507u;
    }
    applyDifficultyConfig(diff);
    reset(m_seed);
}

void ArenaWorld::setGameMode(GameMode mode, bool resetNow) {
    m_gameMode = mode;
    applyDifficultyConfig(m_difficulty);
    if (resetNow) {
        reset();
    }
}

void ArenaWorld::applyDifficultyConfig(Difficulty diff) {
    m_difficulty = diff;
    // Mode A and Mode B share the exact same balanced skillshot kiting pacing!
    switch (diff) {
        case Difficulty::Easy:
            m_config.playerSpeed       = 240.0f;
            m_config.npcBaseSpeed      = 66.0f;
            m_config.npcMaxSpeed       = 116.0f;
            m_config.baseSpawnInterval = 2.40f;
            m_config.minSpawnInterval  = 1.05f;
            m_config.npcMinSpawnDist   = 410.0f;
            m_config.maxActiveNpcs     = 9;
            m_config.pairChance        = 0.08f;
            break;
        case Difficulty::Medium:
            m_config.playerSpeed       = 225.0f;
            m_config.npcBaseSpeed      = 84.0f;
            m_config.npcMaxSpeed       = 144.0f;
            m_config.baseSpawnInterval = 1.95f;
            m_config.minSpawnInterval  = 0.82f;
            m_config.npcMinSpawnDist   = 385.0f;
            m_config.maxActiveNpcs     = 12;
            m_config.pairChance        = 0.14f;
            break;
        case Difficulty::Hard:
            m_config.playerSpeed       = 225.0f;
            m_config.npcBaseSpeed      = 104.0f;
            m_config.npcMaxSpeed       = 172.0f;
            m_config.baseSpawnInterval = 1.45f;
            m_config.minSpawnInterval  = 0.56f;
            m_config.npcMinSpawnDist   = 355.0f;
            m_config.maxActiveNpcs     = 17;
            m_config.pairChance        = 0.22f;
            break;
    }
}

void ArenaWorld::setDifficulty(Difficulty diff, bool resetNow) {
    applyDifficultyConfig(diff);
    if (resetNow) {
        reset();
    }
}

void ArenaWorld::reset(std::uint32_t newSeed) {
    if (newSeed != 0) {
        m_seed = newSeed;
        m_rngState = m_seed;
    } else {
        std::random_device rd;
        m_seed = (m_rngState ^ rd() ^ 0x9E3779B9u);
        if (m_seed == 0) m_seed = 0x5A17D507u;
        m_rngState = m_seed;
    }
    m_nextEntityId = 1;

    m_player = Player{};
    m_player.pos = {m_config.width * 0.48f, m_config.height * 0.50f};
    m_player.prevPos = m_player.pos;
    m_player.moveTarget = m_player.pos;
    m_player.radius = m_config.playerRadius;
    m_player.facing = {1.0f, 0.0f};

    m_npcs.clear();
    m_dyingNpcs.clear();
    m_projectiles.clear();
    m_rainZones.clear();
    m_lightningArcs.clear();
    m_rocks.clear();
    m_events.clear();
    m_audioCues.clear();
    m_hudNotices.clear();
    m_waterFill.fill(isElectroCoop() ? 0.0f : 1.0f);
    m_waterHeat.fill(0.0f);

    m_pickups.clear();
    m_pickupBursts.clear();
    m_buffs = ActiveBuffs{};
    m_lastPickedInGroup.fill(PickupKind::None);
    refillGroupBag(GamePhase::Early);
    m_autoPickupTimer = 3.0f;
    m_coinsCollected = 0;

    m_obstaclesDirty = false; // caller runs resetTerrain()

    m_alive = true;
    m_extraLives = 0;
    m_pendingHeartSpawns = 0;
    m_kills = 0;
    m_heartBonus = 0;
    m_nextHeartKills = m_config.heartKillsInterval;
    m_skillshotStreak = 0;
    m_bestSkillshotStreak = 0;
    m_distanceUnits = 0.0f;
    m_heart = HeartPickup{};
    m_score = 0;
    m_survivalTime = 0.0f;
    m_spawnTimer = 1.75f;
    m_screenShake = 0.0f;

    // Opening 3 enemies enter from shuffled distinct outer edges (same balanced feel in Mode A & Mode B!)
    if (m_autoSpawn) {
        const float off = m_config.npcSpawnOffscreen;
        int sides[4]{0, 1, 2, 3};
        for (int i = 3; i > 0; --i) {
            const int j = static_cast<int>(nextRandFloat() * static_cast<float>(i + 1)) % (i + 1);
            std::swap(sides[i], sides[j]);
        }
        for (int k = 0; k < 3; ++k) {
            const float u = 0.10f + nextRandFloat() * 0.80f;
            Vec2 pos{0.0f, 0.0f};
            switch (sides[k]) {
                case 0:  pos = {u * m_config.width, -off}; break;
                case 1:  pos = {u * m_config.width, m_config.height + off}; break;
                case 2:  pos = {-off, u * m_config.height}; break;
                default: pos = {m_config.width + off, u * m_config.height}; break;
            }
            const float spd = m_config.npcBaseSpeed * (0.94f + 0.12f * nextRandFloat());
            spawnNpcAt(pos, spd);
        }
    }
}

float ArenaWorld::nextRandFloat() {
    std::uint32_t x = m_rngState;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    m_rngState = x;
    return static_cast<float>(x & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
}

float ArenaWorld::currentSpawnInterval() const {
    const float rampMult = (m_difficulty == Difficulty::Hard) ? 1.25f : (m_difficulty == Difficulty::Easy ? 0.65f : 1.0f);
    // Logarithmic late-game saturation so high-score runs stay intense and playable instead of an impossible wall
    const float rawProg = (m_survivalTime * 0.0065f + static_cast<float>(m_score) * 0.0055f) * rampMult;
    const float difficulty = std::log1p(rawProg * 1.45f) * 1.15f;
    return std::max(m_config.minSpawnInterval, m_config.baseSpawnInterval / (1.0f + difficulty));
}

Vec2 ArenaWorld::clampToArena(Vec2 pos, float radius) const {
    const float margin = m_config.borderMargin + radius;
    pos.x = std::clamp(pos.x, margin, m_config.width - margin);
    pos.y = std::clamp(pos.y, margin, m_config.height - margin);
    return pos;
}

std::uint32_t ArenaWorld::heartProgressMod() const {
    const std::uint32_t interval = std::max<std::uint32_t>(1u, m_config.heartKillsInterval);
    return heartProgressTotal() % interval;
}

float ArenaWorld::effectiveQCooldown() const {
    return (m_buffs.rapidQTimer > 0.0f) ? (m_config.qCooldown * 0.50f) : m_config.qCooldown;
}

void ArenaWorld::clearPickupsAndBuffs() {
    m_pickups.clear();
    m_pickupBursts.clear();
    m_buffs = ActiveBuffs{};
}

void ArenaWorld::resetCooldowns() {
    m_player.qCooldownLeft = 0.0f;
    m_player.eCooldownLeft = 0.0f;
    m_player.fCooldownLeft = 0.0f;
    m_player.rCooldownLeft = 0.0f;
}

Vec2 ArenaWorld::pickOpenSpawnPos(float minDist, float maxDist) {
    const float marginX = 95.0f;
    const float marginY = 82.0f;
    Vec2 best{m_config.width * 0.5f, m_config.height * 0.5f};
    float bestScore = -1e9f;

    for (int attempt = 0; attempt < 36; ++attempt) {
        Vec2 cand{
            marginX + nextRandFloat() * (m_config.width - 2.0f * marginX),
            marginY + nextRandFloat() * (m_config.height - 2.0f * marginY)
        };
        const float dPlayer = glm::length(cand - m_player.pos);
        float minOther = 1e6f;
        for (const auto& pk : m_pickups) {
            minOther = std::min(minOther, glm::length(cand - pk.pos));
        }
        if (dPlayer >= minDist && dPlayer <= maxDist && minOther >= 72.0f) {
            return clampToArena(cand, 24.0f);
        }
        const float score = -std::abs(dPlayer - (minDist + maxDist) * 0.5f) + std::min(minOther, 120.0f);
        if (score > bestScore) {
            bestScore = score;
            best = cand;
        }
    }
    return clampToArena(best, 24.0f);
}

GamePhase ArenaWorld::currentGamePhase() const {
    if (m_survivalTime >= 75.0f || m_kills >= 55u) {
        return GamePhase::Late;
    }
    if (m_survivalTime >= 35.0f || m_kills >= 22u) {
        return GamePhase::Mid;
    }
    return GamePhase::Early;
}

PickupGroup ArenaWorld::nextAutoPickupGroup() const {
    return m_groupBag[m_groupBagPos % m_groupBag.size()];
}

void ArenaWorld::refillGroupBag(GamePhase phase) {
    m_bagPhase = phase;
    if (phase == GamePhase::Early) {
        // Early game (low cadence): 75% Treasure (gold orbs / treasure stars) + 25% light mobility (Haste)
        m_groupBag = {PickupGroup::Treasure, PickupGroup::Treasure, PickupGroup::Treasure, PickupGroup::Tempo};
        if (m_survivalTime > 5.0f) {
            for (std::size_t i = 3; i > 0; --i) {
                const std::size_t j = static_cast<std::size_t>(nextRandFloat() * static_cast<float>(i + 1)) % (i + 1);
                std::swap(m_groupBag[i], m_groupBag[j]);
            }
        }
    } else if (phase == GamePhase::Mid) {
        // Mid game: balanced 4-group rotation (Treasure, Control, Tempo, Attack)
        m_groupBag = {PickupGroup::Treasure, PickupGroup::Control, PickupGroup::Tempo, PickupGroup::Attack};
        for (std::size_t i = 3; i > 0; --i) {
            const std::size_t j = static_cast<std::size_t>(nextRandFloat() * static_cast<float>(i + 1)) % (i + 1);
            std::swap(m_groupBag[i], m_groupBag[j]);
        }
    } else {
        // Late game: high-impact Attack, Control & Tempo + occasional Treasure
        m_groupBag = {PickupGroup::Attack, PickupGroup::Attack, PickupGroup::Control, PickupGroup::Tempo};
        if (nextRandFloat() < 0.45f) {
            m_groupBag[1] = PickupGroup::Treasure;
        }
        for (std::size_t i = 3; i > 0; --i) {
            const std::size_t j = static_cast<std::size_t>(nextRandFloat() * static_cast<float>(i + 1)) % (i + 1);
            std::swap(m_groupBag[i], m_groupBag[j]);
        }
    }
    m_groupBagPos = 0;
}

void ArenaWorld::spawnPickupFromGroup(PickupGroup group, bool applyDirectly) {
    const GamePhase phase = currentGamePhase();
    std::vector<PickupKind> pool;
    for (const auto& m : kPickupCatalog) {
        if (m.group != group) continue;
        if (phase == GamePhase::Early && m.kind == PickupKind::ResetCooldowns) continue;
        if (phase == GamePhase::Mid && (m.kind == PickupKind::TripleQ || m.kind == PickupKind::ExplosiveKills)) continue;
        pool.push_back(m.kind);
    }
    if (pool.empty()) {
        for (const auto& m : kPickupCatalog) {
            if (m.group == group) pool.push_back(m.kind);
        }
    }
    if (pool.empty()) return;

    const std::size_t gIdx = static_cast<std::size_t>(group);
    int idx = static_cast<int>(nextRandFloat() * static_cast<float>(pool.size())) % static_cast<int>(pool.size());
    PickupKind kind = pool[static_cast<std::size_t>(idx)];
    if (pool.size() > 1 && kind == m_lastPickedInGroup[gIdx]) {
        kind = pool[static_cast<std::size_t>((idx + 1) % static_cast<int>(pool.size()))];
    }
    m_lastPickedInGroup[gIdx] = kind;
    spawnPickup(kind, applyDirectly);
}

void ArenaWorld::spawnRandomPickup() {
    const GamePhase phase = currentGamePhase();
    if (m_groupBagPos >= m_groupBag.size() || m_bagPhase != phase) {
        refillGroupBag(phase);
    }
    const PickupGroup grp = m_groupBag[m_groupBagPos++];
    spawnPickupFromGroup(grp, false);
}

void ArenaWorld::spawnPickup(PickupKind kind, bool applyDirectly) {
    if (kind == PickupKind::None || kind >= PickupKind::Count) return;
    ++m_pickupStats[static_cast<std::size_t>(kind)].spawned;

    if (applyDirectly && kind != PickupKind::GoldCoins) {
        applyPickupEffect(kind, m_player.pos, 0u);
        return;
    }

    if (m_pickups.size() > 14) {
        m_pickups.erase(m_pickups.begin(), m_pickups.begin() + 4);
    }

    if (kind == PickupKind::GoldCoins) {
        const Vec2 center = pickOpenSpawnPos(165.0f, 300.0f);
        const Vec2 dir = safeNormalize(rotateVec(center - m_player.pos, 1.35f));
        const Vec2 perp{-dir.y, dir.x};
        const std::uint32_t grp = m_nextCoinGroupId++;
        for (int i = 0; i < 5; ++i) {
            const float u = static_cast<float>(i) - 2.0f;
            const Vec2 pos = clampToArena(center + dir * (u * 40.0f) + perp * (u * u * 7.5f), 22.0f);
            FloorPickup fp{};
            fp.id = m_nextEntityId++;
            fp.kind = PickupKind::GoldCoins;
            fp.pos = pos;
            fp.radius = 23.0f;
            fp.age = 0.0f;
            fp.maxLife = 18.0f;
            fp.groupId = grp;
            m_pickups.push_back(fp);
        }
        m_events.push_back({VisualEventKind::PickupTreasure, center, center, {0.0f, -1.0f}, 34.0f, 1.0f});
        m_audioCues.push_back({AudioCueKind::HeartSpawn, center, 0.55f});
        return;
    }

    const Vec2 pos = pickOpenSpawnPos(155.0f, 315.0f);
    FloorPickup fp{};
    fp.id = m_nextEntityId++;
    fp.kind = kind;
    fp.pos = pos;
    fp.radius = (kind == PickupKind::GoldJackpot) ? 26.0f : 24.0f;
    fp.age = 0.0f;
    fp.maxLife = 18.0f;
    m_pickups.push_back(fp);

    const PickupMeta* meta = findPickupMeta(kind);
    VisualEventKind spawnEv = VisualEventKind::HeartSpawn;
    if (meta) {
        switch (meta->group) {
            case PickupGroup::Treasure: spawnEv = VisualEventKind::PickupTreasure; break;
            case PickupGroup::Attack:   spawnEv = VisualEventKind::PickupAttack;   break;
            case PickupGroup::Control:  spawnEv = VisualEventKind::PickupControl;  break;
            case PickupGroup::Tempo:    spawnEv = VisualEventKind::PickupTempo;    break;
        }
    }
    m_events.push_back({spawnEv, pos, pos, {0.0f, -1.0f}, 32.0f, 1.05f});
    m_audioCues.push_back({AudioCueKind::HeartSpawn, pos, 0.62f});
}

void ArenaWorld::applyPickupEffect(PickupKind kind, Vec2 atPos, std::uint32_t groupId) {
    ++m_pickupStats[static_cast<std::size_t>(kind)].picked;
    const PickupMeta* meta = findPickupMeta(kind);
    const PickupGroup group = meta ? meta->group : PickupGroup::Treasure;
    const std::uint32_t mult = isDoubleScoreActive() ? 2u : 1u;

    if (kind == PickupKind::GoldCoins) {
        ++m_coinsCollected;
        const std::uint32_t coinPts = 5u * mult;
        addHeartBonus(3u);
        m_score += coinPts;
        m_bestScore = std::max(m_bestScore, m_score);

        bool completedArc = false;
        if (groupId > 0u) {
            bool anyLeft = false;
            for (const auto& pk : m_pickups) {
                if (pk.kind == PickupKind::GoldCoins && pk.groupId == groupId) {
                    anyLeft = true;
                    break;
                }
            }
            completedArc = !anyLeft;
        }

        if (completedArc) {
            const std::uint32_t bonusPts = 25u * mult;
            addHeartBonus(10u);
            m_score += bonusPts;
            m_bestScore = std::max(m_bestScore, m_score);
            m_pickupBursts.push_back({m_nextEntityId++, atPos, PickupGroup::Treasure, 0.0f, 0.40f, 1.15f});
            m_events.push_back({VisualEventKind::PickupTreasure, atPos, atPos, {0.0f, -1.0f}, 44.0f, 2.35f});
            m_audioCues.push_back({AudioCueKind::PickupTreasure, atPos, 1.0f});
            m_screenShake = std::max(m_screenShake, 0.24f);
            m_hudNotices.push_back({HudNoticeKind::PickupGrabbed, atPos, coinPts + bonusPts, mult >= 2u,
                                    "¡ARCO DORADO COMPLETO!", "+10 CORAZON · ESTALLIDO DORADO",
                                    PickupGroup::Treasure, true});
        } else {
            m_pickupBursts.push_back({m_nextEntityId++, atPos, PickupGroup::Treasure, 0.0f, 0.26f, 0.62f});
            m_events.push_back({VisualEventKind::PickupTreasure, atPos, atPos, {0.0f, -1.0f}, 24.0f, 1.25f});
            m_audioCues.push_back({AudioCueKind::PickupTreasure, atPos, 0.62f});
            m_hudNotices.push_back({HudNoticeKind::PickupGrabbed, atPos, coinPts, mult >= 2u,
                                    "", "", PickupGroup::Treasure, false});
        }
        return;
    }

    const std::uint32_t ptsAwarded = (meta ? meta->basePoints : 15u) * mult;
    m_score += ptsAwarded;
    m_bestScore = std::max(m_bestScore, m_score);

    const char* title = "PODER ACTIVO";
    const char* detail = "";
    VisualEventKind burstEv = VisualEventKind::PickupTreasure;
    AudioCueKind burstSfx = AudioCueKind::PickupTreasure;

    switch (group) {
        case PickupGroup::Treasure: burstEv = VisualEventKind::PickupTreasure; burstSfx = AudioCueKind::PickupTreasure; break;
        case PickupGroup::Attack:   burstEv = VisualEventKind::PickupAttack;   burstSfx = AudioCueKind::PickupAttack;   break;
        case PickupGroup::Control:  burstEv = VisualEventKind::PickupControl;  burstSfx = AudioCueKind::PickupControl;  break;
        case PickupGroup::Tempo:    burstEv = VisualEventKind::PickupTempo;    burstSfx = AudioCueKind::PickupTempo;    break;
    }

    switch (kind) {
        case PickupKind::GoldJackpot:
            addHeartBonus(15u);
            title = "ESTRELLA DE TESORO";
            detail = "+15 AL CORAZON · BONO DE PUNTOS";
            break;
        case PickupKind::SlowMinions:
            m_buffs.slowMinionsTimer = std::max(m_buffs.slowMinionsTimer, 8.0f);
            title = "ESCARCHA · ENEMIGOS LENTOS";
            detail = "HORDA 45% MAS LENTA POR 8s";
            break;
        case PickupKind::BounceQ:
            m_buffs.bounceQTimer = std::max(m_buffs.bounceQTimer, 10.0f);
            title = "Q CON REBOTE";
            detail = "TUS Q REBOTAN HASTA 2 VECES POR 10s";
            break;
        case PickupKind::ResetCooldowns:
            m_player.qCooldownLeft = 0.0f;
            m_player.eCooldownLeft = 0.0f;
            m_player.fCooldownLeft = 0.0f;
            m_player.rCooldownLeft = 0.0f;
            title = "RESET TOTAL DE COOLDOWNS";
            detail = "Q, E, F Y ULTI R LISTAS AL INSTANTE";
            break;
        case PickupKind::RapidQ:
            m_buffs.rapidQTimer = std::max(m_buffs.rapidQTimer, 8.0f);
            title = "FRENESI DE Q";
            detail = "DOBLE CADENCIA DE DISPARO (0.25s) POR 8s";
            break;
        case PickupKind::TripleQ:
            m_buffs.tripleQTimer = std::max(m_buffs.tripleQTimer, 8.0f);
            title = "TRIPLE Q EN ABANICO";
            detail = "3 PROYECTILES POR DISPARO DURANTE 8s";
            break;
        case PickupKind::ArcaneShield:
            m_buffs.hasShield = true;
            m_buffs.shieldTimer = 25.0f;
            title = "ESCUDO ARCANO";
            detail = "ABSORBE 1 GOLPE Y LIMPIA ALREDEDOR";
            break;
        case PickupKind::SpeedHaste:
            m_buffs.speedHasteTimer = std::max(m_buffs.speedHasteTimer, 8.0f);
            title = "PRISA DEL VIENTO";
            detail = "+35% VELOCIDAD DE MOVIMIENTO POR 8s";
            break;
        case PickupKind::ExplosiveKills:
            m_buffs.explosiveKillsTimer = std::max(m_buffs.explosiveKillsTimer, 10.0f);
            title = "BAJAS EXPLOSIVAS";
            detail = "CADA BAJA DETONA EN AREA (SIN DANARTE) 10s";
            break;
        default:
            break;
    }

    m_pickupBursts.push_back({m_nextEntityId++, atPos, group, 0.0f, 0.38f, 1.05f});
    m_events.push_back({burstEv, atPos, atPos, {0.0f, -1.0f}, 38.0f, 2.15f});
    m_audioCues.push_back({burstSfx, atPos, 0.96f});
    m_screenShake = std::max(m_screenShake, 0.26f);
    m_hudNotices.push_back({HudNoticeKind::PickupGrabbed, atPos, ptsAwarded, mult >= 2u, title, detail, group, true});
}

void ArenaWorld::updatePickupsAndBuffs(float dt) {
    if (!m_pickupBursts.empty()) {
        std::vector<PickupBurst> aliveBursts;
        aliveBursts.reserve(m_pickupBursts.size());
        for (auto& b : m_pickupBursts) {
            b.age += dt;
            if (b.age < b.duration) aliveBursts.push_back(b);
        }
        m_pickupBursts = std::move(aliveBursts);
    }

    const GamePhase curPhase = currentGamePhase();
    if (m_bagPhase != curPhase) {
        refillGroupBag(curPhase);
    }

    m_buffs.slowMinionsTimer    = std::max(0.0f, m_buffs.slowMinionsTimer - dt);
    m_buffs.bounceQTimer        = std::max(0.0f, m_buffs.bounceQTimer - dt);
    m_buffs.rapidQTimer         = std::max(0.0f, m_buffs.rapidQTimer - dt);
    m_buffs.tripleQTimer        = std::max(0.0f, m_buffs.tripleQTimer - dt);
    m_buffs.speedHasteTimer     = std::max(0.0f, m_buffs.speedHasteTimer - dt);
    m_buffs.explosiveKillsTimer = std::max(0.0f, m_buffs.explosiveKillsTimer - dt);
    if (m_buffs.hasShield) {
        m_buffs.shieldTimer = std::max(0.0f, m_buffs.shieldTimer - dt);
        if (m_buffs.shieldTimer <= 0.0f) {
            m_buffs.hasShield = false;
        }
    }

    std::vector<FloorPickup> collected;
    std::vector<FloorPickup> remaining;
    remaining.reserve(m_pickups.size());
    for (auto& pk : m_pickups) {
        pk.age += dt;
        const float grabR = m_player.radius + pk.radius;
        const Vec2 d = m_player.pos - pk.pos;
        if (glm::dot(d, d) <= grabR * grabR) {
            collected.push_back(pk);
        } else if (pk.age < pk.maxLife) {
            remaining.push_back(pk);
        }
    }
    m_pickups = std::move(remaining);

    for (const auto& pk : collected) {
        applyPickupEffect(pk.kind, pk.pos, pk.groupId);
    }

    if (m_autoPickups && m_alive) {
        m_autoPickupTimer -= dt;
        if (m_autoPickupTimer <= 0.0f) {
            spawnRandomPickup();
            m_autoPickupTimer = m_autoPickupInterval;
        }
    }
}

void ArenaWorld::triggerShieldPop() {
    m_buffs.hasShield = false;
    m_buffs.shieldTimer = 0.0f;
    m_player.invulnTimer = std::max(m_player.invulnTimer, 0.90f);
    m_screenShake = std::max(m_screenShake, 0.55f);

    const Vec2 c = m_player.pos;
    m_pickupBursts.push_back({m_nextEntityId++, c, PickupGroup::Control, 0.0f, 0.42f, 1.35f});
    m_events.push_back({VisualEventKind::PickupControl, c, c, m_player.facing, 62.0f, 2.4f});
    m_audioCues.push_back({AudioCueKind::ReviveExplosion, c, 0.85f});
    m_hudNotices.push_back({HudNoticeKind::PickupGrabbed, c, 0u, false,
                            "¡ESCUDO ABSORBIO EL GOLPE!", "ENEMIGOS CERCANOS DESPEJADOS",
                            PickupGroup::Control, true});

    std::vector<Npc> cleared;
    std::vector<Npc> keep;
    for (const auto& n : m_npcs) {
        if (glm::length(n.pos - c) <= 145.0f + n.radius) cleared.push_back(n);
        else keep.push_back(n);
    }
    m_npcs = std::move(keep);
    for (const auto& v : cleared) {
        ++m_pickupStats[static_cast<std::size_t>(PickupKind::ArcaneShield)].bonusKills;
        registerNpcKill(v, safeNormalize(v.pos - c), 0.72f, false, false);
    }
    checkHeartMilestone();
}

void ArenaWorld::addHeartBonus(std::uint32_t bonus) {
    m_heartBonus += bonus;
    checkHeartMilestone();
}

bool ArenaWorld::isWaterWetAt(Vec2 pos) const {
    if (isElectroCoop()) {
        return false; // Mode B is the dry High-Voltage Substation yard (no woodland stream!)
    }
    if (evalWaterSdfCpu(pos) > 0.0f) {
        return false;
    }
    const std::size_t st = nearestWaterStation(pos);
    return m_waterFill[st] > 0.35f;
}

float ArenaWorld::waterFillFraction() const {
    if (isElectroCoop()) {
        return m_rainZones.empty() ? 0.0f : 1.0f;
    }
    float sum = 0.0f;
    for (float f : m_waterFill) sum += f;
    return sum / static_cast<float>(kWaterStations);
}

bool ArenaWorld::evaporateWaterInRadius(Vec2 center, float radius) {
    bool anyWetEvaporated = false;
    const float reach = radius + 22.0f;
    for (std::size_t i = 0; i < kWaterStations; ++i) {
        if (glm::length(waterStationPos(i) - center) <= reach) {
            if (m_waterFill[i] > 0.25f) {
                anyWetEvaporated = true;
            }
            m_waterFill[i] = 0.0f;
            m_waterHeat[i] = 1.0f;
        }
    }
    return anyWetEvaporated;
}

void ArenaWorld::updateWater(float dt) {
    for (std::size_t i = 0; i < kWaterStations; ++i) {
        m_waterHeat[i] = std::max(0.0f, m_waterHeat[i] - dt * 1.15f);
    }
    // Station 0 is fed directly by the upper-left waterfall plunge
    if (m_waterHeat[0] < 0.32f) {
        m_waterFill[0] = std::min(1.0f, m_waterFill[0] + dt * 1.35f);
    }
    // Progressive downstream flow: waterfall -> upper pool -> winding stream -> lower pool (~6-8s full refill)
    for (std::size_t i = 1; i < kWaterStations; ++i) {
        if (m_waterHeat[i] < 0.25f && m_waterFill[i - 1] > 0.65f) {
            m_waterFill[i] = std::min(1.0f, m_waterFill[i] + dt * 5.8f);
        }
    }
}

FinalScoreBreakdown ArenaWorld::computeFinalScore() const {
    FinalScoreBreakdown out{};
    out.kills = m_kills;
    out.combatScore = m_score;
    out.bestStreak = m_bestSkillshotStreak;
    out.streakBonus = m_bestSkillshotStreak * 2u;
    out.distanceKm = distanceKm();

    const float maxPossibleDist = std::max(1.0f, m_survivalTime * m_config.playerSpeed);
    out.activeMoveRatio = std::clamp(m_distanceUnits / maxPossibleDist, 0.0f, 1.0f);
    // Proration multiplier: 0.65x if completely stationary, ~1.00x average kiting, up to 1.25x constant kiting
    out.mobilityMultiplier = 0.65f + 0.60f * out.activeMoveRatio;

    if (m_kills == 0u) {
        out.finalScore = 0u;
    } else {
        const double raw = static_cast<double>(out.combatScore + out.streakBonus) * static_cast<double>(out.mobilityMultiplier);
        out.finalScore = static_cast<std::uint32_t>(std::max(0L, std::lround(raw)));
    }
    return out;
}

void ArenaWorld::spawnShortCircuitArcs(Vec2 center, Vec2 impactDir, int count, float reach, float duration) {
    const float baseAng = std::atan2(impactDir.y, impactDir.x);
    for (int k = 0; k < count && m_lightningArcs.size() < 48u; ++k) {
        const float spread = (static_cast<float>(k) / static_cast<float>(std::max(1, count))) * 6.2831853f
                           + (nextRandFloat() - 0.5f) * 0.65f;
        const float ang = baseAng + spread;
        const float len = reach * (0.58f + 0.58f * nextRandFloat());
        Vec2 endPt = clampToArena(center + Vec2{std::cos(ang), std::sin(ang)} * len, 6.0f);
        m_lightningArcs.push_back({center, endPt, 0.0f, duration * (0.80f + 0.35f * nextRandFloat()), m_nextEntityId++});
    }
}

void ArenaWorld::registerNpcKill(const Npc& npc, Vec2 impactDir, float audioGain, bool emitDeathSfx, bool allowExplosiveChain) {
    ++m_kills;
    const std::uint32_t pts = pointsPerKill();
    m_score += pts;
    m_bestScore = std::max(m_bestScore, m_score);

    const Vec2 dir = safeNormalize(impactDir, safeNormalize(npc.pos - m_player.pos));
    const bool electro = isElectroCoop();
    if (m_dyingNpcs.size() < 28u) {
        DyingNpc dn{};
        dn.id = npc.id;
        dn.pos = npc.pos;
        // Mode B keeps crisp in-place electric stagger (low knockback) & 0.36s duration so the X-ray internal circuits read clearly!
        dn.vel = dir * (electro ? 52.0f : 295.0f);
        dn.facing = npc.facing;
        dn.impactDir = dir;
        dn.radius = npc.radius;
        dn.animPhase = npc.animPhase;
        dn.age = 0.0f;
        dn.duration = electro ? 0.36f : 0.25f;
        dn.skidAccum = 0.0f;
        dn.detonated = false;
        m_dyingNpcs.push_back(dn);
    } else {
        m_events.push_back({
            electro ? VisualEventKind::ShortCircuitBlast : VisualEventKind::NpcDeath,
            npc.pos, npc.pos, dir, electro ? 15.0f : 26.0f, electro ? 1.25f : 1.85f
        });
    }

    if (emitDeathSfx) {
        m_audioCues.push_back({
            electro ? AudioCueKind::ShortCircuitBlast : AudioCueKind::NpcDeath,
            npc.pos, audioGain
        });
    }
    m_hudNotices.push_back({HudNoticeKind::KillScore, npc.pos, pts, pts >= 2u, {}, {}, PickupGroup::Treasure, false});

    // Shared "Bajas Explosivas" passive buff (works identically in Classic & Cortocircuito, zero self-damage!)
    if (allowExplosiveChain && m_buffs.explosiveKillsTimer > 0.0f) {
        constexpr float kBlastR = 82.0f;
        std::vector<Npc> chained;
        std::vector<Npc> rest;
        rest.reserve(m_npcs.size());
        for (const auto& other : m_npcs) {
            if (other.id == npc.id) continue;
            const Vec2 d = other.pos - npc.pos;
            const float r = kBlastR + other.radius;
            if (glm::dot(d, d) <= r * r) chained.push_back(other);
            else rest.push_back(other);
        }
        if (!chained.empty()) {
            m_npcs = std::move(rest);
            m_pickupBursts.push_back({m_nextEntityId++, npc.pos, PickupGroup::Attack, 0.0f, 0.34f, 0.95f});
            m_events.push_back({
                electro ? VisualEventKind::ShortCircuitBlast : VisualEventKind::FireballExplode,
                npc.pos, npc.pos, dir, electro ? 26.0f : 42.0f, 2.0f
            });
            m_audioCues.push_back({
                electro ? AudioCueKind::ShortCircuitBlast : AudioCueKind::FireballImpact,
                npc.pos, 0.78f
            });
            for (const auto& v : chained) {
                ++m_pickupStats[static_cast<std::size_t>(PickupKind::ExplosiveKills)].bonusKills;
                if (electro && m_lightningArcs.size() < 48u) {
                    m_lightningArcs.push_back({npc.pos, v.pos, 0.0f, 0.22f, m_nextEntityId++});
                }
                registerNpcKill(v, safeNormalize(v.pos - npc.pos, dir), 0.65f, false, false);
            }
        }
    }
}

void ArenaWorld::updateDyingNpcs(float dt) {
    if (m_dyingNpcs.empty()) return;
    const float friction = std::exp(-8.5f * dt);
    const float pad = m_config.borderMargin * 0.65f;
    const bool electro = isElectroCoop();
    std::vector<DyingNpc> alive;
    alive.reserve(m_dyingNpcs.size());

    for (auto& d : m_dyingNpcs) {
        const Vec2 prev = d.pos;
        d.age += dt;
        d.vel *= friction;
        d.pos += d.vel * dt;
        d.pos.x = std::clamp(d.pos.x, pad, m_config.width - pad);
        d.pos.y = std::clamp(d.pos.y, pad, m_config.height - pad);

        const float moved = glm::length(d.pos - prev);
        d.skidAccum += moved;
        if (!d.detonated && d.skidAccum >= 11.0f) {
            d.skidAccum = 0.0f;
            m_events.push_back({VisualEventKind::Footstep, prev, d.pos, d.impactDir, 7.0f, 0.70f});
        }

        // Mode A climax at 0.165s; Mode B climax at 0.255s right after the X-ray internal circuits flash!
        const float climaxAt = electro ? 0.255f : 0.165f;
        if (!d.detonated && d.age >= climaxAt) {
            d.detonated = true;
            if (electro) {
                // Compact short-circuit pop: tight pitch-black smoke puff & crisp micro-sparks right at chicken scale!
                m_events.push_back({VisualEventKind::ShortCircuitBlast, prev, d.pos, d.impactDir, 15.0f, 1.25f});
                m_screenShake = std::max(m_screenShake, 0.20f);
            } else {
                m_events.push_back({VisualEventKind::NpcDeath, prev, d.pos, d.impactDir, 27.0f, 1.85f});
                m_screenShake = std::max(m_screenShake, 0.22f);
            }
        }

        if (d.age < d.duration) {
            alive.push_back(d);
        }
    }
    m_dyingNpcs = std::move(alive);
}

void ArenaWorld::processRainZoneHits(RainZone& zone) {
    if (m_npcs.empty()) return;

    std::vector<bool> hit(m_npcs.size(), false);
    std::vector<std::size_t> frontier;
    frontier.reserve(m_npcs.size());

    // 1. Direct drench hits inside the Q Rain Downpour AoE circle
    for (std::size_t i = 0; i < m_npcs.size(); ++i) {
        const float r = zone.radius + m_npcs[i].radius;
        const Vec2 d = m_npcs[i].pos - zone.pos;
        if (glm::dot(d, d) <= r * r) {
            hit[i] = true;
            frontier.push_back(i);
        }
    }
    if (frontier.empty()) return;

    // 2. High-voltage wet-floor conductivity chain for R Storm zones
    const float chainR = 42.0f;
    std::vector<std::size_t> nextFrontier;
    for (int hop = 0; hop < 2 && !frontier.empty(); ++hop) {
        nextFrontier.clear();
        for (std::size_t srcIdx : frontier) {
            const Vec2 srcPos = m_npcs[srcIdx].pos;
            for (std::size_t j = 0; j < m_npcs.size(); ++j) {
                if (hit[j]) continue;
                const float r = chainR + m_npcs[j].radius;
                const Vec2 diff = m_npcs[j].pos - srcPos;
                if (glm::dot(diff, diff) <= r * r) {
                    hit[j] = true;
                    nextFrontier.push_back(j);
                    if (m_lightningArcs.size() < 40u) {
                        m_lightningArcs.push_back({srcPos, m_npcs[j].pos, 0.0f, 0.24f, m_nextEntityId++});
                    }
                }
            }
        }
        frontier.swap(nextFrontier);
    }

    // 3. Connect nearby electrocuted chickens inside the puddle with crackling cross-arcs!
    std::vector<std::size_t> killedIndices;
    killedIndices.reserve(m_npcs.size());
    for (std::size_t i = 0; i < m_npcs.size(); ++i) {
        if (hit[i]) killedIndices.push_back(i);
    }
    for (std::size_t a = 0; a < killedIndices.size() && m_lightningArcs.size() < 40u; ++a) {
        const Vec2 pa = m_npcs[killedIndices[a]].pos;
        if (a == 0u || (a % 3u) == 0u) {
            // Vertical-ish strike arc from cloud center into the flock
            m_lightningArcs.push_back({zone.pos + Vec2{0.0f, -12.0f}, pa, 0.0f, 0.20f, m_nextEntityId++});
        }
        if (a + 1u < killedIndices.size()) {
            const Vec2 pb = m_npcs[killedIndices[a + 1u]].pos;
            if (glm::length(pb - pa) <= 135.0f) {
                m_lightningArcs.push_back({pa, pb, 0.0f, 0.24f, m_nextEntityId++});
            }
        }
    }

    // 4. Award Q consecutive hit streak immediately on the first kill of a player Q Rain cast!
    const bool firstHitOfZone = (zone.kills == 0u);
    zone.kills += static_cast<std::uint32_t>(killedIndices.size());
    if (zone.fromPlayerQ && firstHitOfZone) {
        const bool wasX2 = isDoubleScoreActive();
        ++m_skillshotStreak;
        m_bestSkillshotStreak = std::max(m_bestSkillshotStreak, m_skillshotStreak);
        if (!wasX2 && isDoubleScoreActive()) {
            m_hudNotices.push_back({HudNoticeKind::StreakX2Activated, m_player.pos, m_skillshotStreak, true, {}, {}, PickupGroup::Attack, false});
        }
    }

    // 5. Register all short-circuit kills (cap SFX voices per tick so mega-group detonations sound punchy!)
    int sfxEmitted = 0;
    std::vector<Npc> killedList;
    std::vector<Npc> surviving;
    surviving.reserve(m_npcs.size());
    for (std::size_t i = 0; i < m_npcs.size(); ++i) {
        if (hit[i]) killedList.push_back(m_npcs[i]);
        else surviving.push_back(m_npcs[i]);
    }
    m_npcs = std::move(surviving);
    for (const auto& victim : killedList) {
        const Vec2 outDir = safeNormalize(victim.pos - zone.pos, {1.0f, 0.0f});
        const bool emitSfx = (sfxEmitted < 2);
        if (emitSfx) ++sfxEmitted;
        const float gain = (sfxEmitted == 1) ? 1.0f : 0.72f;
        registerNpcKill(victim, outDir, gain, emitSfx, true);
    }
    m_screenShake = std::max(m_screenShake, std::min(0.75f, 0.24f + 0.07f * static_cast<float>(killedIndices.size())));
    checkHeartMilestone();
}

void ArenaWorld::updateRainZones(float dt) {
    if (m_rainZones.empty()) return;
    std::vector<RainZone> active;
    active.reserve(m_rainZones.size());

    for (auto& z : m_rainZones) {
        z.age += dt;
        z.emitAccum += dt;
        if (z.emitAccum >= 0.032f) {
            z.emitAccum = 0.0f;
            const float env = std::clamp(1.0f - (z.age / std::max(0.05f, z.duration)) * 0.35f, 0.35f, 1.0f);
            m_events.push_back({VisualEventKind::RainFall, z.pos, z.pos, {0.0f, 1.0f}, z.radius, env});
        }

        processRainZoneHits(z);

        if (z.age < z.duration) {
            active.push_back(z);
        } else if (z.fromPlayerQ && z.kills == 0u && m_skillshotStreak > 0u) {
            // Missed Q Rain (hit zero robot chickens) -> reset streak back to 0!
            const std::uint32_t lostStreak = m_skillshotStreak;
            const bool lostX2 = isDoubleScoreActive();
            m_skillshotStreak = 0u;
            if (lostStreak >= 3u) {
                m_hudNotices.push_back({HudNoticeKind::StreakBroken, z.pos, lostStreak, lostX2, {}, {}, PickupGroup::Attack, false});
            }
        }
    }
    m_rainZones = std::move(active);
}

void ArenaWorld::updateLightningArcs(float dt) {
    if (m_lightningArcs.empty()) return;
    std::vector<LightningArc> alive;
    alive.reserve(m_lightningArcs.size());
    for (auto& arc : m_lightningArcs) {
        arc.age += dt;
        if (arc.age < arc.duration) {
            alive.push_back(arc);
        }
    }
    m_lightningArcs = std::move(alive);
}

void ArenaWorld::checkHeartMilestone() {
    const std::uint32_t interval = std::max<std::uint32_t>(1u, m_config.heartKillsInterval);
    const std::uint32_t totalProg = heartProgressTotal();
    while (totalProg >= m_nextHeartKills) {
        ++m_pendingHeartSpawns;
        m_nextHeartKills += interval;
    }
    if (!m_heart.active && m_pendingHeartSpawns > 0) {
        --m_pendingHeartSpawns;
        spawnHeartPickup();
    }
}

void ArenaWorld::spawnHeartPickup() {
    const float w = m_config.width;
    const float h = m_config.height;
    const float marginX = 85.0f;
    const float marginY = 75.0f;

    Vec2 bestPos{w - m_player.pos.x, h - m_player.pos.y};
    bestPos.x = std::clamp(bestPos.x, marginX, w - marginX);
    bestPos.y = std::clamp(bestPos.y, marginY, h - marginY);
    float bestScore = -1.0f;

    // Pick a spot strictly far from the player's current position
    for (int attempt = 0; attempt < 48; ++attempt) {
        Vec2 cand{
            marginX + nextRandFloat() * (w - 2.0f * marginX),
            marginY + nextRandFloat() * (h - 2.0f * marginY)
        };
        const float distPlayer = glm::length(cand - m_player.pos);
        if (distPlayer >= 310.0f) {
            bestPos = cand;
            break;
        }
        if (distPlayer > bestScore) {
            bestScore = distPlayer;
            bestPos = cand;
        }
    }

    bestPos = clampToArena(bestPos, 24.0f);

    m_heart.active = true;
    m_heart.pos = bestPos;
    m_heart.radius = m_config.heartPickupRadius;
    m_heart.age = 0.0f;
    m_heart.shimmerAccum = 0.0f;

    m_events.push_back({VisualEventKind::HeartSpawn, bestPos, bestPos, {0.0f, -1.0f}, 44.0f, 2.0f});
    m_audioCues.push_back({AudioCueKind::HeartSpawn, bestPos, 0.85f});
    m_hudNotices.push_back({HudNoticeKind::HeartSpawned, bestPos, m_kills, false, {}, {}, PickupGroup::Treasure, false});
}

void ArenaWorld::triggerReviveExplosion() {
    m_extraLives = std::max(0, m_extraLives - 1);
    m_alive = true;

    const Vec2 center = m_player.pos;
    m_player.invulnTimer = std::max(m_player.invulnTimer, 1.65f);
    m_player.revivePos = center;
    m_player.reviveAnimTimer = 0.95f;
    m_player.castAnimTimer = 0.45f;

    m_spawnTimer = std::max(m_spawnTimer, 2.1f);

    // Huge electric-smoke sand shockwave wipes out nearby NPCs (no Q bounce or E 4s invuln buffs)
    constexpr float kReviveBlastR = 460.0f;
    m_events.push_back({VisualEventKind::ReviveExplosion, center, center, m_player.facing, kReviveBlastR * 0.45f, 3.4f});
    m_audioCues.push_back({AudioCueKind::ReviveExplosion, center, 1.0f});
    m_hudNotices.push_back({HudNoticeKind::ReviveTriggered, center, static_cast<std::uint32_t>(1 + m_extraLives), false, {}, {}, PickupGroup::Control, false});
    m_screenShake = std::max(m_screenShake, 1.25f);

    std::vector<Npc> victims;
    std::vector<Npc> surviving;
    surviving.reserve(m_npcs.size());
    for (const auto& npc : m_npcs) {
        const Vec2 d = npc.pos - center;
        const float r = kReviveBlastR + npc.radius;
        if (glm::dot(d, d) <= r * r) victims.push_back(npc);
        else surviving.push_back(npc);
    }
    m_npcs = std::move(surviving);
    for (const auto& v : victims) {
        registerNpcKill(v, safeNormalize(v.pos - center), 0.70f, false, false);
    }
    checkHeartMilestone();
}

bool ArenaWorld::tryCastQ(Vec2 targetWorld) {
    if (!m_alive || m_player.qCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 baseDir = safeNormalize(targetWorld - m_player.pos, m_player.facing);
    m_player.facing = baseDir;
    m_player.qCooldownLeft = effectiveQCooldown();
    m_player.castAnimTimer = 0.16f;

    const bool electro   = isElectroCoop();
    const bool hasTriple = (m_buffs.tripleQTimer > 0.0f);
    const int bounces    = (m_buffs.bounceQTimer > 0.0f) ? 2 : 0;

    // ONE shared Q emitter for BOTH Classic (Fireball) & Cortocircuito (Water Bolt) + TripleQ + BounceQ!
    auto spawnQShot = [&](Vec2 dir, bool trackStreak) {
        Projectile proj{};
        proj.id = m_nextEntityId++;
        proj.kind = SkillKind::FireballQ;
        proj.pos = m_player.pos + dir * (m_player.radius + m_config.qRadius * 0.65f);
        proj.prevPos = m_player.pos + dir * (m_player.radius * 0.5f);
        proj.vel = dir * m_config.qSpeed;
        proj.radius = m_config.qRadius;
        proj.distanceLeft = m_config.qRange;
        proj.fromPlayerQ = trackStreak;
        proj.isWaterBolt = electro;
        proj.bouncesLeft = bounces;
        m_projectiles.push_back(proj);

        if (electro) {
            m_events.push_back({VisualEventKind::WaterWaveTrail, proj.prevPos, proj.pos, dir, 15.0f, 1.55f});
        } else {
            m_events.push_back({(bounces > 0) ? VisualEventKind::RicochetTrail : VisualEventKind::FireballTrail,
                                proj.prevPos, proj.pos, dir, 15.0f, 1.5f});
        }
    };

    spawnQShot(baseDir, true);
    if (hasTriple) {
        spawnQShot(rotateVec(baseDir, -0.22f), false);
        spawnQShot(rotateVec(baseDir, +0.22f), false);
    }

    if (electro) {
        m_audioCues.push_back({AudioCueKind::CastRainQ, m_player.pos, 0.90f});
    } else {
        m_audioCues.push_back({(bounces > 0) ? AudioCueKind::RicochetQ : AudioCueKind::CastQ, m_player.pos, 0.90f});
    }
    m_screenShake = std::max(m_screenShake, 0.14f);
    return true;
}

bool ArenaWorld::tryCastE(Vec2 targetWorld) {
    if (!m_alive || m_player.eCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 origin = m_player.pos;
    const Vec2 toTarget = targetWorld - origin;
    const float dist = glm::length(toTarget);
    const Vec2 dir = safeNormalize(toTarget, m_player.facing);
    const float travel = std::min(dist, m_config.eMaxRange);

    Vec2 dest = clampToArena(origin + dir * travel, m_player.radius);

    m_player.flashGhostPos = origin;
    m_player.flashGhostTimer = 0.42f;
    m_player.prevPos = origin;
    m_player.pos = dest;
    m_player.facing = dir;
    m_player.hasMoveTarget = false;
    m_player.moveTarget = dest;
    m_player.eCooldownLeft = m_config.eCooldown;
    m_player.invulnTimer = std::max(m_player.invulnTimer, m_config.eInvulnDuration);

    m_events.push_back({VisualEventKind::FlashOrigin, origin, dest, dir, 38.0f, 1.9f});
    m_events.push_back({VisualEventKind::FlashDest, origin, dest, dir, 42.0f, 2.2f});
    m_audioCues.push_back({AudioCueKind::CastE, dest, 0.95f});
    m_screenShake = std::max(m_screenShake, 0.34f);
    return true;
}

bool ArenaWorld::tryCastF(Vec2 targetWorld) {
    if (!m_alive || m_player.fCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 origin = m_player.pos;
    const Vec2 toTarget = targetWorld - origin;
    const float dist = glm::length(toTarget);
    const Vec2 dir = safeNormalize(toTarget, m_player.facing);
    const float travel = std::min(dist, m_config.fMaxRange);

    Vec2 dest = clampToArena(origin + dir * travel, m_player.radius);

    m_player.lolFlashOriginPos = origin;
    m_player.lolFlashDestPos = dest;
    m_player.lolFlashTimer = 0.46f;
    m_player.prevPos = origin;
    m_player.pos = dest;
    m_player.facing = dir;
    m_player.hasMoveTarget = false;
    m_player.moveTarget = dest;
    m_player.fCooldownLeft = m_config.fCooldown;
    m_player.invulnTimer = std::max(m_player.invulnTimer, m_config.fInvulnDuration);

    m_events.push_back({VisualEventKind::LolFlash, origin, dest, dir, 44.0f, 2.3f});
    m_audioCues.push_back({AudioCueKind::CastF, dest, 0.98f});
    m_screenShake = std::max(m_screenShake, 0.30f);
    return true;
}

bool ArenaWorld::tryCastR() {
    if (!m_alive || m_player.rCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 center = m_player.pos;
    const float blastR = m_config.rBlastRadius;

    m_player.rCooldownLeft = m_config.rCooldown;
    m_player.invulnTimer = std::max(m_player.invulnTimer, m_config.rInvulnDuration);
    m_player.castAnimTimer = 0.36f;

    if (isElectroCoop()) {
        // Mode B Ultimate: Sudden Torrential Downpour / Thunderstorm (NO bomb crater, NO radial shockwave ring!)
        m_events.push_back({VisualEventKind::RainFall, center, center, {0.0f, 1.0f}, blastR, 1.5f});
        m_audioCues.push_back({AudioCueKind::CastStormR, center, 1.0f});
        m_screenShake = std::max(m_screenShake, 0.42f);

        // Spawn a full torrential rainstorm zone covering rBlastRadius for 1.85s (drenches & short-circuits enemies!)
        RainZone storm{};
        storm.id = m_nextEntityId++;
        storm.pos = center;
        storm.radius = blastR;
        storm.age = 0.0f;
        storm.duration = 1.85f;
        storm.fromPlayerQ = false;
        m_rainZones.push_back(storm);

        std::vector<Npc> caught;
        std::vector<Npc> surviving;
        surviving.reserve(m_npcs.size());
        for (const auto& npc : m_npcs) {
            const Vec2 d = npc.pos - center;
            const float r = blastR + npc.radius;
            if (glm::dot(d, d) <= r * r) {
                caught.push_back(npc);
            } else {
                surviving.push_back(npc);
            }
        }
        m_npcs = std::move(surviving);

        // Short-circuit every caught robot chicken cleanly (compact X-ray + black smoke; only chain-arc nearby pairs!)
        int sfxCount = 0;
        for (std::size_t i = 0; i < caught.size(); ++i) {
            if (i + 1u < caught.size() && m_lightningArcs.size() < 24u) {
                const float pairDist = glm::length(caught[i + 1u].pos - caught[i].pos);
                if (pairDist <= 115.0f) {
                    m_lightningArcs.push_back({caught[i].pos, caught[i + 1u].pos, 0.0f, 0.22f, m_nextEntityId++});
                }
            }
            const bool emitSfx = (sfxCount < 2);
            if (emitSfx) ++sfxCount;
            registerNpcKill(caught[i], safeNormalize(caught[i].pos - center), 0.85f, emitSfx);
        }
        checkHeartMilestone();
        return true;
    }

    m_player.chaosRingPos = center;
    m_player.chaosRingTimer = 0.72f;

    // Evaporate all water inside the full R blast radius FIRST (waterfall will progressively refill it!)
    m_events.push_back({VisualEventKind::WaterEvaporate, center, center, m_player.facing, blastR, 2.6f});
    // Massive GPU chaos detonation (shockwave + vortex fire + thousands of sparks)
    m_events.push_back({VisualEventKind::ChaosExplosion, center, center, m_player.facing, blastR * 0.48f, 3.0f});
    m_audioCues.push_back({AudioCueKind::CastR, center, 1.0f});
    if (evaporateWaterInRadius(center, blastR)) {
        m_audioCues.push_back({AudioCueKind::WaterSteam, center, 0.92f});
    }
    m_screenShake = std::max(m_screenShake, 0.95f);

    // 1. Obliterate every NPC caught inside the primary chaos blast
    std::vector<Npc> victims;
    std::vector<Npc> surviving;
    surviving.reserve(m_npcs.size());
    for (const auto& npc : m_npcs) {
        const Vec2 d = npc.pos - center;
        const float r = blastR + npc.radius;
        if (glm::dot(d, d) <= r * r) victims.push_back(npc);
        else surviving.push_back(npc);
    }
    m_npcs = std::move(surviving);
    for (const auto& v : victims) {
        registerNpcKill(v, safeNormalize(v.pos - center), 0.72f, true, false);
    }
    checkHeartMilestone();

    // 2. Unleash 12 radial blazing chaos fireballs outward across the entire clearing!
    for (int i = 0; i < 12; ++i) {
        const float a = static_cast<float>(i) * (6.2831853f / 12.0f);
        const Vec2 dir{std::cos(a), std::sin(a)};
        Projectile proj{};
        proj.id = m_nextEntityId++;
        proj.kind = SkillKind::FireballQ;
        proj.prevPos = center + dir * 10.0f;
        proj.pos = center + dir * 24.0f;
        proj.vel = dir * (m_config.qSpeed * 0.92f);
        proj.radius = m_config.qRadius * 1.15f;
        proj.distanceLeft = m_config.qRange * 0.85f;
        proj.castShadow = ((i % 3) == 0);
        m_projectiles.push_back(proj);
        m_events.push_back({VisualEventKind::FireballTrail, proj.prevPos, proj.pos, dir, 16.0f, 1.9f});
    }

    return true;
}

void ArenaWorld::triggerChaosBurst() {
    for (int i = 0; i < 12; ++i) {
        const float a = static_cast<float>(i) * (6.2831853f / 12.0f);
        const Vec2 dir{std::cos(a), std::sin(a)};
        Projectile proj{};
        proj.id = m_nextEntityId++;
        proj.kind = SkillKind::FireballQ;
        proj.prevPos = m_player.pos;
        proj.pos = m_player.pos + dir * 20.0f;
        proj.vel = dir * m_config.qSpeed;
        proj.radius = m_config.qRadius;
        proj.distanceLeft = m_config.qRange;
        proj.castShadow = ((i % 3) == 0);
        m_projectiles.push_back(proj);
        m_events.push_back({VisualEventKind::FireballTrail, proj.prevPos, proj.pos, dir, 16.0f, 1.8f});
    }
    for (int i = 0; i < 6; ++i) {
        spawnWaveNpc();
    }
    m_audioCues.push_back({AudioCueKind::CastR, m_player.pos, 0.85f});
    m_screenShake = std::max(m_screenShake, 0.45f);
}

void ArenaWorld::spawnNpcAt(Vec2 pos, float speedOverride) {
    Npc npc{};
    npc.id = m_nextEntityId++;
    npc.pos = pos;
    npc.radius = m_config.npcRadius;
    if (speedOverride > 0.0f) {
        npc.speed = speedOverride;
    } else {
        const float ramp = std::min(1.0f, m_survivalTime / 155.0f + static_cast<float>(m_score) / 220.0f);
        const float jitter = 0.92f + 0.16f * nextRandFloat();
        npc.speed = (m_config.npcBaseSpeed + ramp * (m_config.npcMaxSpeed - m_config.npcBaseSpeed)) * jitter;
    }
    npc.facing = safeNormalize(m_player.pos - npc.pos);
    npc.animPhase = nextRandFloat() * 6.283185f;
    npc.inWater = isWaterWetAt(npc.pos);
    m_npcs.push_back(npc);
}

void ArenaWorld::spawnWaveNpc() {
    const int allowedNow = std::min(m_config.maxActiveNpcs, 4 + static_cast<int>(m_score / 7));
    if (static_cast<int>(m_npcs.size()) >= allowedNow) {
        return;
    }

    const float w = m_config.width;
    const float h = m_config.height;
    const float off = m_config.npcSpawnOffscreen;
    const float minDist = m_config.npcMinSpawnDist;

    auto sampleEdge = [&](int side, float u) -> Vec2 {
        switch (side) {
            case 0:  return {u * w, -off};
            case 1:  return {u * w, h + off};
            case 2:  return {-off, u * h};
            default: return {w + off, u * h};
        }
    };

    Vec2 bestPos = sampleEdge(0, 0.5f);
    int bestSide = 0;
    float bestScore = -1.0f;

    for (int attempt = 0; attempt < 20; ++attempt) {
        const int side = static_cast<int>(nextRandFloat() * 4.0f) % 4;
        const float u = 0.06f + nextRandFloat() * 0.88f;
        const Vec2 cand = sampleEdge(side, u);
        const float distPlayer = glm::length(cand - m_player.pos);

        float minNpcDist = 1e6f;
        for (const auto& existing : m_npcs) {
            minNpcDist = std::min(minNpcDist, glm::length(cand - existing.pos));
        }

        const float score = distPlayer + std::min(minNpcDist, 140.0f) * 0.85f;
        if (distPlayer >= minDist && minNpcDist >= 72.0f) {
            bestPos = cand;
            bestSide = side;
            break;
        }
        if (score > bestScore) {
            bestScore = score;
            bestPos = cand;
            bestSide = side;
        }
    }

    spawnNpcAt(bestPos);

    if (m_score >= 10 && static_cast<int>(m_npcs.size()) < allowedNow && nextRandFloat() < m_config.pairChance) {
        const Vec2 edgeTangent = (bestSide == 0 || bestSide == 1) ? Vec2{1.0f, 0.0f} : Vec2{0.0f, 1.0f};
        const float sign = (nextRandFloat() < 0.5f) ? -1.0f : 1.0f;
        Vec2 pairPos = bestPos + edgeTangent * (sign * 48.0f);
        if (bestSide == 0 || bestSide == 1) {
            pairPos.x = std::clamp(pairPos.x, 20.0f, w - 20.0f);
        } else {
            pairPos.y = std::clamp(pairPos.y, 20.0f, h - 20.0f);
        }
        if (glm::length(pairPos - m_player.pos) >= minDist * 0.85f) {
            spawnNpcAt(pairPos);
        }
    }
}

void ArenaWorld::updatePlayer(float dt, const InputState& input) {
    m_player.prevPos = m_player.pos;
    m_player.qCooldownLeft = std::max(0.0f, m_player.qCooldownLeft - dt);
    m_player.eCooldownLeft = std::max(0.0f, m_player.eCooldownLeft - dt);
    m_player.fCooldownLeft = std::max(0.0f, m_player.fCooldownLeft - dt);
    m_player.rCooldownLeft = std::max(0.0f, m_player.rCooldownLeft - dt);
    m_player.invulnTimer = std::max(0.0f, m_player.invulnTimer - dt);
    m_player.castAnimTimer = std::max(0.0f, m_player.castAnimTimer - dt);
    m_player.moveMarkerTimer = std::max(0.0f, m_player.moveMarkerTimer - dt);
    m_player.flashGhostTimer = std::max(0.0f, m_player.flashGhostTimer - dt);
    m_player.lolFlashTimer = std::max(0.0f, m_player.lolFlashTimer - dt);
    m_player.chaosRingTimer = std::max(0.0f, m_player.chaosRingTimer - dt);
    m_player.reviveAnimTimer = std::max(0.0f, m_player.reviveAnimTimer - dt);
    m_player.heartGrabAnimTimer = std::max(0.0f, m_player.heartGrabAnimTimer - dt);

    const bool hasWasd = (glm::dot(input.moveAxis, input.moveAxis) > 0.01f);

    if (input.stopMove) {
        if (m_player.hasMoveTarget) {
            m_events.push_back({VisualEventKind::Footstep, m_player.prevPos, m_player.pos, -m_player.facing, 7.5f, 0.55f});
        }
        m_player.hasMoveTarget = false;
        m_player.moveTarget = m_player.pos;
        m_player.moveMarkerTimer = 0.0f;
    } else if (hasWasd) {
        // Direct WASD movement takes immediate priority and cancels any right-click target (releasing WASD stops!)
        m_player.hasMoveTarget = false;
        m_player.moveTarget = m_player.pos;
        m_player.moveMarkerTimer = 0.0f;
    } else if (input.rightClickPressed || input.rightClickHeld) {
        m_player.moveTarget = clampToArena(input.cursorWorld, m_player.radius);
        m_player.hasMoveTarget = true;
        if (input.rightClickPressed) {
            m_player.moveMarkerPos = m_player.moveTarget;
            m_player.moveMarkerTimer = 0.40f;
            m_audioCues.push_back({AudioCueKind::MoveClick, m_player.moveTarget, 0.55f});
        }
    }

    if (input.castR) tryCastR();
    if (input.castE) tryCastE(input.cursorWorld);
    if (input.castF) tryCastF(input.cursorWorld);
    if (input.castQ) tryCastQ(input.cursorWorld);

    const float effPlayerSpeed = (m_buffs.speedHasteTimer > 0.0f)
        ? (m_config.playerSpeed * 1.35f)
        : m_config.playerSpeed;

    const Vec2 walkStart = m_player.pos;
    if (hasWasd && !input.stopMove) {
        const Vec2 dir = safeNormalize(input.moveAxis, m_player.facing);
        const float stepDist = effPlayerSpeed * dt;
        m_player.pos += dir * stepDist;
        if (m_player.castAnimTimer <= 0.0f) {
            m_player.facing = dir;
        }
        m_player.animPhase += dt * 12.0f;
        m_player.footstepAccum += stepDist;
        if (m_player.footstepAccum >= 20.0f) {
            m_player.footstepAccum = 0.0f;
            m_events.push_back({VisualEventKind::Footstep, m_player.prevPos, m_player.pos, -dir, 7.0f, 0.55f});
        }
    } else if (m_player.hasMoveTarget) {
        const Vec2 delta = m_player.moveTarget - m_player.pos;
        const float dist = glm::length(delta);
        const float stepDist = effPlayerSpeed * dt;
        if (dist <= stepDist || dist < 1.5f) {
            m_player.pos = m_player.moveTarget;
            m_player.hasMoveTarget = false;
        } else {
            const Vec2 dir = delta / dist;
            m_player.pos += dir * stepDist;
            if (m_player.castAnimTimer <= 0.0f) {
                m_player.facing = dir;
            }
            m_player.animPhase += dt * 12.0f;
            m_player.footstepAccum += stepDist;
            if (m_player.footstepAccum >= 20.0f) {
                m_player.footstepAccum = 0.0f;
                m_events.push_back({VisualEventKind::Footstep, m_player.prevPos, m_player.pos, -dir, 7.0f, 0.55f});
            }
        }
    }

    m_player.pos = clampToArena(m_player.pos, m_player.radius);
    m_distanceUnits += glm::length(m_player.pos - walkStart);

    // Heart pickup check + continuous shimmering beacon motes while on the ground!
    if (m_heart.active) {
        m_heart.age += dt;
        m_heart.shimmerAccum += dt;
        if (m_heart.shimmerAccum >= 0.16f) {
            m_heart.shimmerAccum = 0.0f;
            m_events.push_back({VisualEventKind::HeartSpawn, m_heart.pos, m_heart.pos, {0.0f, -1.0f}, 24.0f, 0.75f});
        }
        const float grabR = m_player.radius + m_heart.radius;
        const Vec2 dh = m_player.pos - m_heart.pos;
        if (glm::dot(dh, dh) <= grabR * grabR) {
            m_heart.active = false;
            ++m_extraLives;
            m_player.heartGrabPos = m_heart.pos;
            m_player.heartGrabAnimTimer = 1.30f;
            m_screenShake = std::max(m_screenShake, 0.24f);
            m_events.push_back({VisualEventKind::HeartPickup, m_heart.pos, m_heart.pos, {0.0f, -1.0f}, 68.0f, 2.8f});
            m_audioCues.push_back({AudioCueKind::HeartPickup, m_heart.pos, 1.0f});
            m_hudNotices.push_back({HudNoticeKind::HeartCollected, m_heart.pos, static_cast<std::uint32_t>(1 + m_extraLives), false, {}, {}, PickupGroup::Treasure, false});
            checkHeartMilestone();
        }
    }

    updatePickupsAndBuffs(dt);
}

void ArenaWorld::updateProjectiles(float dt) {
    std::vector<bool> npcKilled(m_npcs.size(), false);
    std::vector<Vec2> npcKillDir(m_npcs.size(), Vec2{1.0f, 0.0f});
    std::vector<Projectile> survivingProjectiles;
    std::vector<Projectile> spawnedBounces;
    survivingProjectiles.reserve(m_projectiles.size());

    for (auto& proj : m_projectiles) {
        proj.prevPos = proj.pos;
        const Vec2 step = proj.vel * dt;
        const float stepLen = glm::length(step);
        proj.pos += step;
        proj.distanceLeft -= stepLen;
        proj.age += dt;

        const Vec2 dir = safeNormalize(proj.vel);
        bool hitNpc = false;
        bool destroy = (proj.distanceLeft <= 0.0f) ||
                       proj.pos.x < 6.0f || proj.pos.x > m_config.width - 6.0f ||
                       proj.pos.y < 6.0f || proj.pos.y > m_config.height - 6.0f;

        if (!destroy) {
            for (std::size_t i = 0; i < m_npcs.size(); ++i) {
                if (npcKilled[i]) continue;
                if (std::find(proj.hitNpcIds.begin(), proj.hitNpcIds.end(), m_npcs[i].id) != proj.hitNpcIds.end()) {
                    continue;
                }
                if (segmentCircleHit(proj.prevPos, proj.pos, m_npcs[i].pos, proj.radius + m_npcs[i].radius)) {
                    npcKilled[i] = true;
                    npcKillDir[i] = dir;
                    proj.hitNpcIds.push_back(m_npcs[i].id);
                    hitNpc = true;
                    destroy = true;

                    if (proj.isBounceShot) {
                        ++m_pickupStats[static_cast<std::size_t>(PickupKind::BounceQ)].bonusKills;
                    }

                    // Consecutive Q skillshot hit streak! Reaching 25 unlocks x2 points per kill!
                    if (proj.fromPlayerQ && !proj.countedStreak) {
                        proj.countedStreak = true;
                        const bool wasX2 = isDoubleScoreActive();
                        ++m_skillshotStreak;
                        m_bestSkillshotStreak = std::max(m_bestSkillshotStreak, m_skillshotStreak);
                        if (!wasX2 && isDoubleScoreActive()) {
                            m_hudNotices.push_back({HudNoticeKind::StreakX2Activated, m_player.pos, m_skillshotStreak, true, {}, {}, PickupGroup::Attack, false});
                        }
                    }

                    // Tight kinetic hit-impact flash at contact point (climax blast fires after X-ray/burn!)
                    if (proj.isWaterBolt) {
                        m_events.push_back({VisualEventKind::WaterWaveTrail, proj.prevPos, proj.pos, dir, 13.0f, 1.15f});
                        m_audioCues.push_back({AudioCueKind::ShortCircuitBlast, proj.pos, 1.0f});
                    } else {
                        m_events.push_back({VisualEventKind::FireballExplode, proj.prevPos, proj.pos, dir, 22.0f, 1.50f});
                        m_audioCues.push_back({AudioCueKind::FireballImpact, proj.pos, 1.0f});
                    }
                    m_screenShake = std::max(m_screenShake, 0.36f);

                    // Shared BounceQ buff: spawn a homing bounce shot (preserving isWaterBolt for Mode B!)
                    if (proj.bouncesLeft > 0) {
                        float bestDistSq = 285.0f * 285.0f;
                        int bestIdx = -1;
                        for (std::size_t k = 0; k < m_npcs.size(); ++k) {
                            if (npcKilled[k]) continue;
                            const Vec2 dv = m_npcs[k].pos - m_npcs[i].pos;
                            const float dSq = glm::dot(dv, dv);
                            if (dSq < bestDistSq) {
                                bestDistSq = dSq;
                                bestIdx = static_cast<int>(k);
                            }
                        }
                        if (bestIdx >= 0) {
                            const Vec2 targetPos = m_npcs[static_cast<std::size_t>(bestIdx)].pos;
                            const Vec2 bDir = safeNormalize(targetPos - m_npcs[i].pos);
                            Projectile bp{};
                            bp.id = m_nextEntityId++;
                            bp.kind = SkillKind::FireballQ;
                            bp.prevPos = m_npcs[i].pos;
                            bp.pos = m_npcs[i].pos + bDir * 8.0f;
                            bp.vel = bDir * (m_config.qSpeed * 1.15f);
                            bp.radius = m_config.qRadius * 1.05f;
                            bp.distanceLeft = 320.0f;
                            bp.fromPlayerQ = false; // never breaks streak on miss!
                            bp.isWaterBolt = proj.isWaterBolt;
                            bp.bouncesLeft = proj.bouncesLeft - 1;
                            bp.isBounceShot = true;
                            bp.hitNpcIds = proj.hitNpcIds;
                            spawnedBounces.push_back(std::move(bp));
                            m_events.push_back({
                                proj.isWaterBolt ? VisualEventKind::WaterWaveTrail : VisualEventKind::RicochetTrail,
                                m_npcs[i].pos, targetPos, bDir, 14.0f, 1.8f
                            });
                            m_audioCues.push_back({AudioCueKind::RicochetQ, m_npcs[i].pos, 0.85f});
                        }
                    }

                    // Exact same 1-to-2 target splash radius (qSplashRadius = 26u) across both modes!
                    for (std::size_t j = 0; j < m_npcs.size(); ++j) {
                        if (npcKilled[j]) continue;
                        const float sr = m_config.qSplashRadius + m_npcs[j].radius;
                        const Vec2 sd = m_npcs[j].pos - proj.pos;
                        if (glm::dot(sd, sd) <= sr * sr) {
                            npcKilled[j] = true;
                            npcKillDir[j] = safeNormalize(sd + dir * 18.0f, dir);
                            if (proj.isWaterBolt && m_lightningArcs.size() < 48u) {
                                m_lightningArcs.push_back({m_npcs[i].pos, m_npcs[j].pos, 0.0f, 0.24f, m_nextEntityId++});
                            }
                        }
                    }
                    break;
                }
            }
        }

        // Missed a player Q skillshot -> reset consecutive streak back to 0!
        const bool anyHit = proj.countedStreak || hitNpc;
        if (destroy && !anyHit && proj.fromPlayerQ && m_skillshotStreak > 0u) {
            const std::uint32_t lostStreak = m_skillshotStreak;
            const bool lostX2 = isDoubleScoreActive();
            m_skillshotStreak = 0u;
            if (lostStreak >= 3u) {
                m_hudNotices.push_back({HudNoticeKind::StreakBroken, proj.pos, lostStreak, lostX2, {}, {}, PickupGroup::Attack, false});
            }
        }

        if (!destroy) {
            const VisualEventKind trailKind = proj.isWaterBolt
                ? VisualEventKind::WaterWaveTrail
                : ((proj.isBounceShot || proj.bouncesLeft > 0) ? VisualEventKind::RicochetTrail : VisualEventKind::FireballTrail);
            m_events.push_back({trailKind, proj.prevPos, proj.pos, dir, proj.isWaterBolt ? 12.0f : 11.5f, 1.35f});
            survivingProjectiles.push_back(std::move(proj));
        }
    }

    for (auto& bp : spawnedBounces) {
        survivingProjectiles.push_back(std::move(bp));
    }
    m_projectiles = std::move(survivingProjectiles);

    std::vector<Npc> killedNpcs;
    std::vector<Vec2> killedDirs;
    std::vector<Npc> survivingNpcs;
    survivingNpcs.reserve(m_npcs.size());
    for (std::size_t i = 0; i < m_npcs.size(); ++i) {
        if (npcKilled[i]) {
            killedNpcs.push_back(m_npcs[i]);
            killedDirs.push_back(npcKillDir[i]);
        } else {
            survivingNpcs.push_back(m_npcs[i]);
        }
    }
    m_npcs = std::move(survivingNpcs);

    for (std::size_t i = 0; i < killedNpcs.size(); ++i) {
        // In Mode B, impact already emitted the primary ShortCircuitBlast SFX so avoid double-stacking on single kills
        registerNpcKill(killedNpcs[i], killedDirs[i], 0.88f, !isElectroCoop(), true);
    }
    checkHeartMilestone();
}

void ArenaWorld::updateNpcs(float dt) {
    const float frostMult = (m_buffs.slowMinionsTimer > 0.0f) ? 0.55f : 1.0f;

    for (std::size_t i = 0; i < m_npcs.size(); ++i) {
        auto& npc = m_npcs[i];
        const Vec2 prevPos = npc.pos;
        Vec2 desired = safeNormalize(m_player.pos - npc.pos, npc.facing);

        Vec2 sep{0.0f, 0.0f};
        for (std::size_t j = 0; j < m_npcs.size(); ++j) {
            if (i == j) continue;
            const Vec2 diff = npc.pos - m_npcs[j].pos;
            const float minSep = (npc.radius + m_npcs[j].radius) * 1.15f;
            const float dSq = glm::dot(diff, diff);
            if (dSq > 1e-5f && dSq < minSep * minSep) {
                const float d = std::sqrt(dSq);
                sep += (diff / d) * ((minSep - d) / minSep);
            }
        }

        // Enemies wading through wet water are slowed slightly (~28% slow); Escarcha frost slows BOTH modes 45%!
        npc.inWater = isWaterWetAt(npc.pos);
        float effSpeed = npc.inWater ? (npc.speed * m_config.waterNpcSlowMult) : npc.speed;
        effSpeed *= frostMult;

        const Vec2 moveDir = safeNormalize(desired + sep * 0.95f, desired);
        npc.vel = moveDir * effSpeed;
        npc.pos += npc.vel * dt;
        const float outerPad = m_config.npcSpawnOffscreen + 20.0f;
        npc.pos.x = std::clamp(npc.pos.x, -outerPad, m_config.width + outerPad);
        npc.pos.y = std::clamp(npc.pos.y, -outerPad, m_config.height + outerPad);
        npc.facing = safeNormalize(m_player.pos - npc.pos, moveDir);
        npc.animPhase += dt * ((npc.inWater || frostMult < 0.99f) ? 6.2f : 9.0f);

        npc.stepAccum += effSpeed * dt;
        if (npc.stepAccum >= 32.0f) {
            npc.stepAccum = 0.0f;
            m_events.push_back({VisualEventKind::Footstep, prevPos, npc.pos, -moveDir, 4.5f, 0.25f});
        }

        if (!m_godMode && m_player.invulnTimer <= 0.0f) {
            const float hitDist = (m_player.radius + npc.radius) * 0.85f;
            const Vec2 d = m_player.pos - npc.pos;
            if (glm::dot(d, d) <= hitDist * hitDist) {
                if (m_buffs.hasShield) {
                    triggerShieldPop();
                    return;
                }
                if (m_extraLives > 0) {
                    // Consume 1 Heart -> big electric-smoke blast + brief revive safety
                    triggerReviveExplosion();
                    return;
                }
                m_alive = false;
                m_screenShake = 0.85f;
                m_events.push_back({VisualEventKind::PlayerHit, m_player.pos, m_player.pos, safeNormalize(d), 46.0f, 2.5f});
                m_audioCues.push_back({AudioCueKind::PlayerDefeated, m_player.pos, 1.0f});
                break;
            }
        }
    }
}

void ArenaWorld::step(float dt, const InputState& input) {
    m_screenShake = std::max(0.0f, m_screenShake - dt * 2.2f);

    if (input.restart) {
        reset();
        return;
    }

    if (!m_alive) {
        return;
    }

    m_survivalTime += dt;
    if (!isElectroCoop()) {
        updateWater(dt);
    }
    updatePlayer(dt, input);
    updateRainZones(dt);
    updateProjectiles(dt);
    updateDyingNpcs(dt);
    updateLightningArcs(dt);
    updateNpcs(dt);

    if (m_alive && m_autoSpawn) {
        m_spawnTimer -= dt;
        if (m_spawnTimer <= 0.0f) {
            spawnWaveNpc();
            m_spawnTimer = currentSpawnInterval();
        }
    }
}

std::vector<VisualEvent> ArenaWorld::consumeEvents() {
    std::vector<VisualEvent> out;
    out.swap(m_events);
    return out;
}

std::vector<AudioCue> ArenaWorld::consumeAudioCues() {
    std::vector<AudioCue> out;
    out.swap(m_audioCues);
    return out;
}

std::vector<HudNotice> ArenaWorld::consumeHudNotices() {
    std::vector<HudNotice> out;
    out.swap(m_hudNotices);
    return out;
}

bool ArenaWorld::consumeObstaclesDirty() {
    const bool dirty = m_obstaclesDirty;
    m_obstaclesDirty = false;
    return dirty;
}

std::vector<HitboxDebug> ArenaWorld::collectHitboxes() const {
    std::vector<HitboxDebug> out;
    out.reserve(1 + m_npcs.size() + m_projectiles.size() + 1);
    out.push_back({m_player.pos, m_player.radius, 0u});
    for (const auto& npc : m_npcs) {
        out.push_back({npc.pos, npc.radius, 1u});
    }
    for (const auto& proj : m_projectiles) {
        out.push_back({proj.pos, proj.radius, 2u});
    }
    for (const auto& rz : m_rainZones) {
        out.push_back({rz.pos, rz.radius, 6u});
    }
    if (m_heart.active) {
        out.push_back({m_heart.pos, m_heart.radius, 5u});
    }
    return out;
}

} // namespace sandshot::game
