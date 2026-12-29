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

Vec2 rotateVec(Vec2 v, float angleRad) {
    const float c = std::cos(angleRad);
    const float s = std::sin(angleRad);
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

} // namespace

ArenaWorld::ArenaWorld(Difficulty diff, std::uint32_t seed)
    : m_difficulty(diff) {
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

void ArenaWorld::applyDifficultyConfig(Difficulty diff) {
    m_difficulty = diff;
    switch (diff) {
        case Difficulty::Easy:
            m_config.playerSpeed       = 240.0f;
            m_config.npcBaseSpeed      = 68.0f;
            m_config.npcMaxSpeed       = 128.0f;
            m_config.baseSpawnInterval = 2.35f;
            m_config.minSpawnInterval  = 0.72f;
            m_config.npcMinSpawnDist   = 410.0f;
            m_config.maxActiveNpcs     = 11;
            m_config.pairChance        = 0.12f;
            m_config.rockMaxHp         = 2;
            break;
        case Difficulty::Medium:
            m_config.playerSpeed       = 225.0f;
            m_config.npcBaseSpeed      = 88.0f;
            m_config.npcMaxSpeed       = 165.0f;
            m_config.baseSpawnInterval = 1.80f;
            m_config.minSpawnInterval  = 0.42f;
            m_config.npcMinSpawnDist   = 380.0f;
            m_config.maxActiveNpcs     = 18;
            m_config.pairChance        = 0.24f;
            m_config.rockMaxHp         = 3;
            break;
        case Difficulty::Hard:
            m_config.playerSpeed       = 225.0f;
            m_config.npcBaseSpeed      = 114.0f;
            m_config.npcMaxSpeed       = 208.0f;
            m_config.baseSpawnInterval = 1.15f;
            m_config.minSpawnInterval  = 0.25f;
            m_config.npcMinSpawnDist   = 350.0f;
            m_config.maxActiveNpcs     = 28;
            m_config.pairChance        = 0.42f;
            m_config.rockMaxHp         = 4;
            break;
    }
}

void ArenaWorld::setDifficulty(Difficulty diff, bool resetNow) {
    applyDifficultyConfig(diff);
    if (resetNow) {
        reset();
    } else {
        for (auto& r : m_rocks) {
            r.maxHp = m_config.rockMaxHp;
            r.hp = std::min(r.hp, r.maxHp);
        }
    }
}

void ArenaWorld::buildDefaultRocks() {
    m_rocks.clear();
    const float w = m_config.width;
    const float h = m_config.height;
    const int hp = m_config.rockMaxHp;
    m_rocks.push_back({m_nextEntityId++, {w * 0.635f, h * 0.455f}, 24.0f, hp, hp, 0.0f});
    m_rocks.push_back({m_nextEntityId++, {w * 0.555f, h * 0.340f}, 17.0f, hp, hp, 0.0f});
    m_rocks.push_back({m_nextEntityId++, {w * 0.255f, h * 0.295f}, 20.0f, hp, hp, 0.0f});
    m_rocks.push_back({m_nextEntityId++, {w * 0.220f, h * 0.745f}, 22.0f, hp, hp, 0.0f});
    m_rocks.push_back({m_nextEntityId++, {w * 0.765f, h * 0.720f}, 21.0f, hp, hp, 0.0f});
}

void ArenaWorld::spawnRandomRocks(int count) {
    m_rocks.clear();
    const float w = m_config.width;
    const float h = m_config.height;
    const float marginX = 95.0f;
    const float marginY = 82.0f;
    const int hp = m_config.rockMaxHp;

    for (int i = 0; i < count; ++i) {
        const float radius = 17.0f + nextRandFloat() * 8.0f;
        Vec2 chosen{w * 0.25f + nextRandFloat() * w * 0.5f, h * 0.25f + nextRandFloat() * h * 0.5f};

        for (int attempt = 0; attempt < 40; ++attempt) {
            Vec2 cand{
                marginX + nextRandFloat() * (w - 2.0f * marginX),
                marginY + nextRandFloat() * (h - 2.0f * marginY)
            };
            if (glm::length(cand - m_player.pos) < 105.0f + radius) continue;
            if (m_heart.active && glm::length(cand - m_heart.pos) < 42.0f + radius) continue;

            bool tooClose = false;
            for (const auto& other : m_rocks) {
                if (glm::length(cand - other.pos) < (radius + other.radius + 58.0f)) {
                    tooClose = true;
                    break;
                }
            }
            if (!tooClose) {
                chosen = cand;
                break;
            }
        }

        m_rocks.push_back({m_nextEntityId++, chosen, radius, hp, hp, 0.35f});
        m_events.push_back({VisualEventKind::RockSpawn, chosen, chosen, {0.0f, -1.0f}, radius * 1.45f, 1.5f});
        m_audioCues.push_back({AudioCueKind::RockSpawn, chosen, 0.65f});
    }

    // Push any NPCs cleanly out of newly emerged rocks
    for (auto& npc : m_npcs) {
        npc.pos = resolveRockCollision(npc.pos, npc.radius);
    }
    m_screenShake = std::max(m_screenShake, 0.38f);
    m_obstaclesDirty = true;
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
    m_projectiles.clear();
    m_events.clear();
    m_audioCues.clear();

    buildDefaultRocks();
    m_obstaclesDirty = false; // caller runs resetTerrain()

    m_alive = true;
    m_awakened = false;
    m_heartSpawnedOnce = false;
    m_extraLives = 0;
    m_heart = HeartPickup{};
    m_score = 0;
    m_rocksBrokenTotal = 0;
    m_survivalTime = 0.0f;
    m_spawnTimer = 1.65f;
    m_rockRespawnTimer = 0.0f;
    m_screenShake = 0.0f;

    // Opening 3 lancers enter from shuffled distinct outer edges so every run feels fresh & unpredictable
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
    const float rampMult = (m_difficulty == Difficulty::Hard) ? 1.35f : (m_difficulty == Difficulty::Easy ? 0.70f : 1.0f);
    const float difficulty = (m_survivalTime * 0.015f + static_cast<float>(m_score) * 0.012f) * rampMult;
    return std::max(m_config.minSpawnInterval, m_config.baseSpawnInterval / (1.0f + difficulty));
}

Vec2 ArenaWorld::clampToArena(Vec2 pos, float radius) const {
    const float margin = m_config.borderMargin + radius;
    pos.x = std::clamp(pos.x, margin, m_config.width - margin);
    pos.y = std::clamp(pos.y, margin, m_config.height - margin);
    return pos;
}

Vec2 ArenaWorld::resolveRockCollision(Vec2 pos, float radius) const {
    for (const auto& rock : m_rocks) {
        const Vec2 delta = pos - rock.pos;
        const float minDist = radius + rock.radius;
        const float distSq = glm::dot(delta, delta);
        if (distSq < minDist * minDist) {
            const Vec2 n = safeNormalize(delta, {1.0f, 0.0f});
            pos = rock.pos + n * minDist;
        }
    }
    return pos;
}

float ArenaWorld::activeRCooldownMax() const {
    return m_awakened ? m_config.rAwakenedCooldown : m_config.rCooldown;
}

void ArenaWorld::checkHeartMilestone() {
    if (!m_heartSpawnedOnce && m_score >= m_config.heartScoreThreshold) {
        m_heartSpawnedOnce = true;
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

    // Pick a spot strictly far from the player's current position and clear of boulders
    for (int attempt = 0; attempt < 48; ++attempt) {
        Vec2 cand{
            marginX + nextRandFloat() * (w - 2.0f * marginX),
            marginY + nextRandFloat() * (h - 2.0f * marginY)
        };
        bool insideRock = false;
        for (const auto& r : m_rocks) {
            if (glm::length(cand - r.pos) < r.radius + 32.0f) {
                insideRock = true;
                break;
            }
        }
        if (insideRock) continue;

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

    bestPos = resolveRockCollision(bestPos, 24.0f);
    bestPos = clampToArena(bestPos, 24.0f);

    m_heart.active = true;
    m_heart.pos = bestPos;
    m_heart.radius = m_config.heartPickupRadius;
    m_heart.age = 0.0f;
    m_heart.shimmerAccum = 0.0f;

    m_events.push_back({VisualEventKind::HeartSpawn, bestPos, bestPos, {0.0f, -1.0f}, 44.0f, 2.0f});
    m_audioCues.push_back({AudioCueKind::HeartSpawn, bestPos, 0.85f});
}

void ArenaWorld::triggerReviveAwakening() {
    m_extraLives = std::max(0, m_extraLives - 1);
    m_awakened = true;
    m_alive = true;

    const Vec2 center = m_player.pos;
    m_player.invulnTimer = std::max(m_player.invulnTimer, 1.65f);
    m_player.revivePos = center;
    m_player.reviveAnimTimer = 0.95f;
    m_player.castAnimTimer = 0.45f;

    // Immediately shorten R cooldown to the 15s Awakened cap and grant brief breathing room
    m_player.rCooldownLeft = std::min(m_player.rCooldownLeft, m_config.rAwakenedCooldown);
    m_spawnTimer = std::max(m_spawnTimer, 2.2f);

    // Huge electric-smoke sand shockwave wipes out a wide radius so the player has time to feel Awakened!
    constexpr float kReviveBlastR = 460.0f;
    m_events.push_back({VisualEventKind::ReviveExplosion, center, center, m_player.facing, kReviveBlastR * 0.45f, 3.4f});
    m_audioCues.push_back({AudioCueKind::ReviveExplosion, center, 1.0f});
    m_screenShake = std::max(m_screenShake, 1.25f);

    std::vector<Npc> surviving;
    surviving.reserve(m_npcs.size());
    for (const auto& npc : m_npcs) {
        const Vec2 d = npc.pos - center;
        const float r = kReviveBlastR + npc.radius;
        if (glm::dot(d, d) <= r * r) {
            ++m_score;
            m_bestScore = std::max(m_bestScore, m_score);
            m_events.push_back({VisualEventKind::NpcDeath, npc.pos, npc.pos, safeNormalize(d), 30.0f, 2.0f});
        } else {
            surviving.push_back(npc);
        }
    }
    m_npcs = std::move(surviving);
}

void ArenaWorld::damageRock(std::size_t rockIndex, int dmg, Vec2 hitPos, Vec2 hitDir) {
    if (rockIndex >= m_rocks.size()) return;
    auto& rock = m_rocks[rockIndex];
    rock.hp -= dmg;
    rock.hitFlash = 0.20f;

    if (rock.hp <= 0) {
        const Vec2 rpos = rock.pos;
        const float rrad = rock.radius;
        m_events.push_back({VisualEventKind::RockDestroy, rpos, rpos, hitDir, rrad * 1.55f, 2.2f});
        m_audioCues.push_back({AudioCueKind::RockBreak, rpos, 0.96f});
        m_screenShake = std::max(m_screenShake, 0.42f);

        m_rocks.erase(m_rocks.begin() + static_cast<std::ptrdiff_t>(rockIndex));
        ++m_rocksBrokenTotal;

        // Breaking a boulder awards +2 points!
        m_score += 2;
        m_bestScore = std::max(m_bestScore, m_score);
        checkHeartMilestone();

        m_obstaclesDirty = true;

        if (m_rocks.empty()) {
            m_rockRespawnTimer = m_config.rockRespawnDelay;
        }
    } else {
        m_events.push_back({VisualEventKind::RockHit, hitPos, hitPos, hitDir, 20.0f, 1.35f});
        m_audioCues.push_back({AudioCueKind::RockImpact, hitPos, 0.80f});
        m_screenShake = std::max(m_screenShake, 0.16f);
    }
}

bool ArenaWorld::tryCastQ(Vec2 targetWorld) {
    if (!m_alive || m_player.qCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 dir = safeNormalize(targetWorld - m_player.pos, m_player.facing);
    m_player.facing = dir;
    m_player.qCooldownLeft = m_config.qCooldown;
    m_player.castAnimTimer = 0.16f;

    const float qSpeed  = m_awakened ? (m_config.qSpeed  * m_config.awakenedQSpeedMult)  : m_config.qSpeed;
    const float qRadius = m_awakened ? (m_config.qRadius * m_config.awakenedQRadiusMult) : m_config.qRadius;

    Projectile proj{};
    proj.id = m_nextEntityId++;
    proj.kind = SkillKind::FireballQ;
    proj.pos = m_player.pos + dir * (m_player.radius + qRadius * 0.65f);
    proj.prevPos = m_player.pos + dir * (m_player.radius * 0.5f);
    proj.vel = dir * qSpeed;
    proj.radius = qRadius;
    proj.distanceLeft = m_config.qRange;
    proj.bouncesLeft = m_awakened ? 1 : 0; // Awakened Q ricochets to the nearest enemy!
    m_projectiles.push_back(proj);

    m_events.push_back({VisualEventKind::FireballTrail, proj.prevPos, proj.pos, dir, 15.0f, 1.5f});
    m_audioCues.push_back({AudioCueKind::CastQ, m_player.pos, 0.90f});
    m_screenShake = std::max(m_screenShake, 0.14f);
    return true;
}

bool ArenaWorld::tryCastW(Vec2 targetWorld) {
    if (!m_alive || m_player.wCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 baseDir = safeNormalize(targetWorld - m_player.pos, m_player.facing);
    m_player.facing = baseDir;
    m_player.wCooldownLeft = m_config.wCooldown;
    m_player.castAnimTimer = 0.22f;

    const int count = std::max(1, m_config.wCount);
    const float halfSpread = m_config.wSpreadRadians * 0.5f;

    for (int i = 0; i < count; ++i) {
        const float t = (count == 1) ? 0.5f : static_cast<float>(i) / static_cast<float>(count - 1);
        const float angle = -halfSpread + t * m_config.wSpreadRadians;
        const Vec2 dir = rotateVec(baseDir, angle);

        Projectile proj{};
        proj.id = m_nextEntityId++;
        proj.kind = SkillKind::VolleyW;
        proj.pos = m_player.pos + dir * (m_player.radius + m_config.wRadius * 0.6f);
        proj.prevPos = m_player.pos + dir * (m_player.radius * 0.4f);
        proj.vel = dir * m_config.wSpeed;
        proj.radius = m_config.wRadius;
        proj.distanceLeft = m_config.wRange;
        m_projectiles.push_back(proj);

        m_events.push_back({VisualEventKind::VolleyTrail, proj.prevPos, proj.pos, dir, 11.0f, 1.15f});
    }
    m_audioCues.push_back({AudioCueKind::CastW, m_player.pos, 0.92f});
    m_screenShake = std::max(m_screenShake, 0.26f);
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

    Vec2 dest = origin + dir * travel;
    dest = clampToArena(dest, m_player.radius);
    dest = resolveRockCollision(dest, m_player.radius);
    dest = clampToArena(dest, m_player.radius);

    m_player.flashGhostPos = origin;
    m_player.flashGhostTimer = 0.42f;
    m_player.prevPos = origin;
    m_player.pos = dest;
    m_player.facing = dir;
    m_player.hasMoveTarget = false;
    m_player.moveTarget = dest;
    m_player.eCooldownLeft = m_config.eCooldown;
    const float eInvuln = m_awakened ? m_config.awakenedEInvulnDuration : m_config.eInvulnDuration;
    m_player.invulnTimer = std::max(m_player.invulnTimer, eInvuln);

    m_events.push_back({VisualEventKind::FlashOrigin, origin, dest, dir, 38.0f, 1.9f});
    m_events.push_back({VisualEventKind::FlashDest, origin, dest, dir, 42.0f, 2.2f});
    m_audioCues.push_back({AudioCueKind::CastE, dest, 0.95f});
    m_screenShake = std::max(m_screenShake, 0.34f);
    return true;
}

bool ArenaWorld::tryCastR() {
    if (!m_alive || m_player.rCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 center = m_player.pos;
    const float blastR = m_config.rBlastRadius;

    m_player.rCooldownLeft = activeRCooldownMax();
    m_player.invulnTimer = std::max(m_player.invulnTimer, m_config.rInvulnDuration);
    m_player.castAnimTimer = 0.36f;
    m_player.chaosRingPos = center;
    m_player.chaosRingTimer = 0.72f;

    // Massive GPU chaos detonation (shockwave + vortex fire + thousands of sparks)
    m_events.push_back({VisualEventKind::ChaosExplosion, center, center, m_player.facing, blastR * 0.48f, 3.0f});
    m_audioCues.push_back({AudioCueKind::CastR, center, 1.0f});
    m_screenShake = std::max(m_screenShake, 0.95f);

    // 1. Obliterate every NPC caught inside the primary chaos blast
    std::vector<Npc> surviving;
    surviving.reserve(m_npcs.size());
    for (const auto& npc : m_npcs) {
        const Vec2 d = npc.pos - center;
        const float r = blastR + npc.radius;
        if (glm::dot(d, d) <= r * r) {
            ++m_score;
            m_bestScore = std::max(m_bestScore, m_score);
            m_events.push_back({VisualEventKind::NpcDeath, npc.pos, npc.pos, safeNormalize(d), 30.0f, 2.0f});
            m_audioCues.push_back({AudioCueKind::NpcDeath, npc.pos, 0.72f});
        } else {
            surviving.push_back(npc);
        }
    }
    m_npcs = std::move(surviving);
    checkHeartMilestone();

    // 2. Crack or shatter rocks inside the blast wave (iterate backward to allow safe erase)
    for (int i = static_cast<int>(m_rocks.size()) - 1; i >= 0; --i) {
        const auto& rock = m_rocks[static_cast<std::size_t>(i)];
        const Vec2 d = rock.pos - center;
        const float r = blastR + rock.radius;
        if (glm::dot(d, d) <= r * r) {
            damageRock(static_cast<std::size_t>(i), m_config.rRockDamage, rock.pos, safeNormalize(d));
        }
    }

    // 3. Unleash 12 radial blazing chaos fireballs outward across the entire clearing!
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
        proj.castShadow = ((i % 3) == 0); // 4 cardinal fireballs cast SDF shadows; all 12 illuminate!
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
        proj.kind = (i % 2 == 0) ? SkillKind::FireballQ : SkillKind::VolleyW;
        proj.prevPos = m_player.pos;
        proj.pos = m_player.pos + dir * 20.0f;
        proj.vel = dir * m_config.qSpeed;
        proj.radius = m_config.qRadius;
        proj.distanceLeft = m_config.qRange;
        proj.castShadow = ((i % 3) == 0);
        m_projectiles.push_back(proj);
        m_events.push_back({VisualEventKind::FireballTrail, proj.prevPos, proj.pos, dir, 16.0f, 1.8f});
    }
    for (int i = 0; i < 8; ++i) {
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
        const float ramp = std::min(1.0f, m_survivalTime / 85.0f + static_cast<float>(m_score) / 130.0f);
        const float jitter = 0.90f + 0.20f * nextRandFloat();
        npc.speed = (m_config.npcBaseSpeed + ramp * (m_config.npcMaxSpeed - m_config.npcBaseSpeed)) * jitter;
    }
    npc.facing = safeNormalize(m_player.pos - npc.pos);
    npc.animPhase = nextRandFloat() * 6.283185f;
    m_npcs.push_back(npc);
}

void ArenaWorld::spawnWaveNpc() {
    const int allowedNow = std::min(m_config.maxActiveNpcs, 5 + static_cast<int>(m_score / 2));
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

    if (m_score >= 6 && static_cast<int>(m_npcs.size()) < allowedNow && nextRandFloat() < m_config.pairChance) {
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
    m_player.wCooldownLeft = std::max(0.0f, m_player.wCooldownLeft - dt);
    m_player.eCooldownLeft = std::max(0.0f, m_player.eCooldownLeft - dt);
    m_player.rCooldownLeft = std::max(0.0f, m_player.rCooldownLeft - dt);
    m_player.invulnTimer = std::max(0.0f, m_player.invulnTimer - dt);
    m_player.castAnimTimer = std::max(0.0f, m_player.castAnimTimer - dt);
    m_player.moveMarkerTimer = std::max(0.0f, m_player.moveMarkerTimer - dt);
    m_player.flashGhostTimer = std::max(0.0f, m_player.flashGhostTimer - dt);
    m_player.chaosRingTimer = std::max(0.0f, m_player.chaosRingTimer - dt);
    m_player.reviveAnimTimer = std::max(0.0f, m_player.reviveAnimTimer - dt);
    m_player.heartGrabAnimTimer = std::max(0.0f, m_player.heartGrabAnimTimer - dt);

    if (input.stopMove) {
        if (m_player.hasMoveTarget) {
            m_events.push_back({VisualEventKind::Footstep, m_player.prevPos, m_player.pos, -m_player.facing, 7.5f, 0.55f});
        }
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
    if (input.castQ) tryCastQ(input.cursorWorld);
    if (input.castW) tryCastW(input.cursorWorld);

    if (m_player.hasMoveTarget) {
        const Vec2 delta = m_player.moveTarget - m_player.pos;
        const float dist = glm::length(delta);
        const float moveSpeed = m_awakened ? (m_config.playerSpeed * m_config.awakenedSpeedMult) : m_config.playerSpeed;
        const float stepDist = moveSpeed * dt;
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

    m_player.pos = resolveRockCollision(m_player.pos, m_player.radius);
    m_player.pos = clampToArena(m_player.pos, m_player.radius);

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
            m_extraLives = 1;
            m_player.heartGrabPos = m_heart.pos;
            m_player.heartGrabAnimTimer = 1.30f;
            m_screenShake = std::max(m_screenShake, 0.24f);
            m_events.push_back({VisualEventKind::HeartPickup, m_heart.pos, m_heart.pos, {0.0f, -1.0f}, 68.0f, 2.8f});
            m_audioCues.push_back({AudioCueKind::HeartPickup, m_heart.pos, 1.0f});
        }
    }
}

void ArenaWorld::updateProjectiles(float dt) {
    std::vector<bool> npcKilled(m_npcs.size(), false);
    std::vector<Projectile> survivingProjectiles;
    survivingProjectiles.reserve(m_projectiles.size());

    for (auto& proj : m_projectiles) {
        proj.prevPos = proj.pos;
        const Vec2 step = proj.vel * dt;
        const float stepLen = glm::length(step);
        proj.pos += step;
        proj.distanceLeft -= stepLen;
        proj.age += dt;

        const Vec2 dir = safeNormalize(proj.vel);
        bool destroy = (proj.distanceLeft <= 0.0f) ||
                       proj.pos.x < 6.0f || proj.pos.x > m_config.width - 6.0f ||
                       proj.pos.y < 6.0f || proj.pos.y > m_config.height - 6.0f;

        if (!destroy) {
            for (std::size_t rIdx = 0; rIdx < m_rocks.size(); ++rIdx) {
                const auto& rock = m_rocks[rIdx];
                if (segmentCircleHit(proj.prevPos, proj.pos, rock.pos, proj.radius + rock.radius)) {
                    destroy = true;
                    damageRock(rIdx, 1, proj.pos, -dir);
                    break;
                }
            }
        }

        if (!destroy) {
            for (std::size_t i = 0; i < m_npcs.size(); ++i) {
                if (npcKilled[i]) continue;
                if (segmentCircleHit(proj.prevPos, proj.pos, m_npcs[i].pos, proj.radius + m_npcs[i].radius)) {
                    npcKilled[i] = true;
                    destroy = true;

                    if (proj.kind == SkillKind::FireballQ) {
                        m_events.push_back({VisualEventKind::FireballExplode, proj.prevPos, proj.pos, dir, 34.0f, 2.0f});
                        m_audioCues.push_back({AudioCueKind::FireballImpact, proj.pos, 1.0f});
                        m_screenShake = std::max(m_screenShake, 0.35f);
                        for (std::size_t j = 0; j < m_npcs.size(); ++j) {
                            if (npcKilled[j]) continue;
                            const float sr = m_config.qSplashRadius + m_npcs[j].radius;
                            const Vec2 sd = proj.pos - m_npcs[j].pos;
                            if (glm::dot(sd, sd) <= sr * sr) {
                                npcKilled[j] = true;
                            }
                        }

                        // Awakened Q Ricochet: bounces from hit target straight to the nearest surviving NPC!
                        if (proj.bouncesLeft > 0) {
                            int bestIdx = -1;
                            float bestDistSq = m_config.qBounceRange * m_config.qBounceRange;
                            for (std::size_t j = 0; j < m_npcs.size(); ++j) {
                                if (npcKilled[j]) continue;
                                const Vec2 toNext = m_npcs[j].pos - proj.pos;
                                const float dSq = glm::dot(toNext, toNext);
                                if (dSq < bestDistSq) {
                                    bestDistSq = dSq;
                                    bestIdx = static_cast<int>(j);
                                }
                            }
                            if (bestIdx >= 0) {
                                const Vec2 bounceDir = safeNormalize(m_npcs[static_cast<std::size_t>(bestIdx)].pos - proj.pos, dir);
                                const float bounceSpd = glm::length(proj.vel) * 1.16f;
                                proj.bouncesLeft -= 1;
                                proj.hasBounced = true;
                                proj.prevPos = proj.pos;
                                proj.pos += bounceDir * 6.0f;
                                proj.vel = bounceDir * bounceSpd;
                                proj.distanceLeft = m_config.qBounceRange;
                                destroy = false;
                                m_events.push_back({VisualEventKind::RicochetTrail, proj.prevPos, proj.pos, bounceDir, 13.0f, 1.6f});
                                m_audioCues.push_back({AudioCueKind::RicochetQ, proj.pos, 0.92f});
                            }
                        }
                    } else {
                        m_events.push_back({VisualEventKind::VolleyHit, proj.prevPos, proj.pos, dir, 22.0f, 1.4f});
                        m_audioCues.push_back({AudioCueKind::VolleyImpact, proj.pos, 0.82f});
                        m_screenShake = std::max(m_screenShake, 0.22f);
                    }
                    break;
                }
            }
        }

        if (!destroy) {
            VisualEventKind trailKind = VisualEventKind::VolleyTrail;
            if (proj.kind == SkillKind::FireballQ) {
                trailKind = proj.hasBounced ? VisualEventKind::RicochetTrail : VisualEventKind::FireballTrail;
            }
            const float trailRadius = (proj.kind == SkillKind::FireballQ) ? 11.5f : 7.5f;
            const float trailStrength = (proj.kind == SkillKind::FireballQ) ? 1.35f : 0.90f;
            m_events.push_back({trailKind, proj.prevPos, proj.pos, dir, trailRadius, trailStrength});
            survivingProjectiles.push_back(proj);
        }
    }

    m_projectiles = std::move(survivingProjectiles);

    std::vector<Npc> survivingNpcs;
    survivingNpcs.reserve(m_npcs.size());
    for (std::size_t i = 0; i < m_npcs.size(); ++i) {
        if (npcKilled[i]) {
            ++m_score;
            m_bestScore = std::max(m_bestScore, m_score);
            const Vec2 awayDir = safeNormalize(m_npcs[i].pos - m_player.pos);
            m_events.push_back({VisualEventKind::NpcDeath, m_npcs[i].pos, m_npcs[i].pos, awayDir, 28.0f, 1.85f});
            m_audioCues.push_back({AudioCueKind::NpcDeath, m_npcs[i].pos, 0.88f});
        } else {
            survivingNpcs.push_back(m_npcs[i]);
        }
    }
    m_npcs = std::move(survivingNpcs);
    checkHeartMilestone();
}

void ArenaWorld::updateNpcs(float dt) {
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

        const Vec2 moveDir = safeNormalize(desired + sep * 0.95f, desired);
        npc.vel = moveDir * npc.speed;
        npc.pos += npc.vel * dt;
        npc.pos = resolveRockCollision(npc.pos, npc.radius);
        const float outerPad = m_config.npcSpawnOffscreen + 20.0f;
        npc.pos.x = std::clamp(npc.pos.x, -outerPad, m_config.width + outerPad);
        npc.pos.y = std::clamp(npc.pos.y, -outerPad, m_config.height + outerPad);
        npc.facing = safeNormalize(m_player.pos - npc.pos, moveDir);
        npc.animPhase += dt * 9.0f;

        npc.stepAccum += npc.speed * dt;
        if (npc.stepAccum >= 32.0f) {
            npc.stepAccum = 0.0f;
            m_events.push_back({VisualEventKind::Footstep, prevPos, npc.pos, -moveDir, 4.5f, 0.25f});
        }

        if (!m_godMode && m_player.invulnTimer <= 0.0f) {
            const float hitDist = (m_player.radius + npc.radius) * 0.85f;
            const Vec2 d = m_player.pos - npc.pos;
            if (glm::dot(d, d) <= hitDist * hitDist) {
                if (m_extraLives > 0) {
                    // Consume the Heart -> Electric-Smoke Second Wind Revive + Awakening!
                    triggerReviveAwakening();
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

void ArenaWorld::updateRocks(float dt) {
    for (auto& rock : m_rocks) {
        rock.hitFlash = std::max(0.0f, rock.hitFlash - dt);
    }

    if (m_rocks.empty() && m_rockRespawnTimer > 0.0f) {
        m_rockRespawnTimer -= dt;
        if (m_rockRespawnTimer <= 0.0f) {
            spawnRandomRocks(m_config.rockWaveCount);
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
    updatePlayer(dt, input);
    updateProjectiles(dt);
    updateNpcs(dt);
    updateRocks(dt);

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

bool ArenaWorld::consumeObstaclesDirty() {
    const bool dirty = m_obstaclesDirty;
    m_obstaclesDirty = false;
    return dirty;
}

std::vector<HitboxDebug> ArenaWorld::collectHitboxes() const {
    std::vector<HitboxDebug> out;
    out.reserve(1 + m_npcs.size() + m_projectiles.size() + m_rocks.size());
    out.push_back({m_player.pos, m_player.radius, 0u});
    for (const auto& npc : m_npcs) {
        out.push_back({npc.pos, npc.radius, 1u});
    }
    for (const auto& proj : m_projectiles) {
        out.push_back({proj.pos, proj.radius, proj.kind == SkillKind::FireballQ ? 2u : 3u});
    }
    for (const auto& rock : m_rocks) {
        out.push_back({rock.pos, rock.radius, 4u});
    }
    if (m_heart.active) {
        out.push_back({m_heart.pos, m_heart.radius, 5u});
    }
    return out;
}

} // namespace sandshot::game
