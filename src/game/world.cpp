#include "game/world.hpp"

#include <algorithm>
#include <cmath>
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

// Segment-circle intersection test to prevent high-speed projectile tunneling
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

ArenaWorld::ArenaWorld(ArenaConfig config, std::uint32_t seed)
    : m_config(config), m_seed(seed ? seed : 0x5A17D507u) {
    buildDefaultRocks();
    reset(m_seed);
}

void ArenaWorld::buildDefaultRocks() {
    m_rocks.clear();
    // Forest clearing boulders matching the Summoner's Rift clearing feel
    const float w = m_config.width;
    const float h = m_config.height;
    m_rocks.push_back({{w * 0.625f, h * 0.455f}, 24.0f});
    m_rocks.push_back({{w * 0.555f, h * 0.365f}, 14.0f});
    m_rocks.push_back({{w * 0.255f, h * 0.285f}, 19.0f});
    m_rocks.push_back({{w * 0.220f, h * 0.760f}, 22.0f});
    m_rocks.push_back({{w * 0.765f, h * 0.720f}, 20.0f});
}

void ArenaWorld::reset(std::uint32_t newSeed) {
    if (newSeed != 0) {
        m_seed = newSeed;
    }
    m_rngState = m_seed;

    m_player = Player{};
    m_player.pos = {m_config.width * 0.48f, m_config.height * 0.48f};
    m_player.prevPos = m_player.pos;
    m_player.moveTarget = m_player.pos;
    m_player.radius = m_config.playerRadius;
    m_player.facing = {1.0f, 0.0f};

    m_npcs.clear();
    m_projectiles.clear();
    m_events.clear();

    m_alive = true;
    m_score = 0;
    m_survivalTime = 0.0f;
    m_spawnTimer = 1.65f;
    m_screenShake = 0.0f;
    m_nextEntityId = 1;

    // Opening lancers march in from the far outer edges so the player has clear reaction room
    if (m_autoSpawn) {
        const float off = m_config.npcSpawnOffscreen;
        spawnNpcAt({m_config.width * 0.14f, -off}, m_config.npcBaseSpeed);
        spawnNpcAt({m_config.width + off, m_config.height * 0.16f}, m_config.npcBaseSpeed * 0.98f);
        spawnNpcAt({m_config.width * 0.86f, m_config.height + off}, m_config.npcBaseSpeed * 1.02f);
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
    const float difficulty = m_survivalTime * 0.015f + static_cast<float>(m_score) * 0.012f;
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

bool ArenaWorld::tryCastQ(Vec2 targetWorld) {
    if (!m_alive || m_player.qCooldownLeft > 0.0f) {
        return false;
    }

    const Vec2 dir = safeNormalize(targetWorld - m_player.pos, m_player.facing);
    m_player.facing = dir;
    m_player.qCooldownLeft = m_config.qCooldown;
    m_player.castAnimTimer = 0.16f;

    Projectile proj{};
    proj.id = m_nextEntityId++;
    proj.kind = SkillKind::FireballQ;
    proj.pos = m_player.pos + dir * (m_player.radius + m_config.qRadius * 0.65f);
    proj.prevPos = m_player.pos + dir * (m_player.radius * 0.5f);
    proj.vel = dir * m_config.qSpeed;
    proj.radius = m_config.qRadius;
    proj.distanceLeft = m_config.qRange;
    m_projectiles.push_back(proj);

    m_events.push_back({VisualEventKind::FireballTrail, proj.prevPos, proj.pos, dir, 15.0f, 1.5f});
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
    m_player.invulnTimer = m_config.eInvulnDuration;

    m_events.push_back({VisualEventKind::FlashOrigin, origin, dest, dir, 38.0f, 1.9f});
    m_events.push_back({VisualEventKind::FlashDest, origin, dest, dir, 42.0f, 2.2f});
    m_screenShake = std::max(m_screenShake, 0.34f);
    return true;
}

void ArenaWorld::triggerChaosBurst() {
    // Fires 12 fireballs outward and spawns 8 perimeter NPCs for GPU stress testing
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
        m_projectiles.push_back(proj);
        m_events.push_back({VisualEventKind::FireballTrail, proj.prevPos, proj.pos, dir, 16.0f, 1.8f});
    }
    for (int i = 0; i < 8; ++i) {
        spawnWaveNpc();
    }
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
    // Soft progressive cap so the arena keeps clean rhythmic pacing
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
            case 0:  return {u * w, -off};           // beyond top edge
            case 1:  return {u * w, h + off};        // beyond bottom edge
            case 2:  return {-off, u * h};           // beyond left edge
            default: return {w + off, u * h};        // beyond right edge
        }
    };

    // Sample perimeter candidates and pick one strictly far from the player (and not stacked on another NPC)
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

        // Strongly prefer spots past minDist and separated from other incoming NPCs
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

    // Occasional flank pair at higher score, offset cleanly along the same outer edge
    if (m_score >= 8 && static_cast<int>(m_npcs.size()) < allowedNow && nextRandFloat() < 0.24f) {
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
    m_player.invulnTimer = std::max(0.0f, m_player.invulnTimer - dt);
    m_player.castAnimTimer = std::max(0.0f, m_player.castAnimTimer - dt);
    m_player.moveMarkerTimer = std::max(0.0f, m_player.moveMarkerTimer - dt);
    m_player.flashGhostTimer = std::max(0.0f, m_player.flashGhostTimer - dt);

    if (input.rightClickPressed || input.rightClickHeld) {
        m_player.moveTarget = clampToArena(input.cursorWorld, m_player.radius);
        m_player.hasMoveTarget = true;
        if (input.rightClickPressed) {
            m_player.moveMarkerPos = m_player.moveTarget;
            m_player.moveMarkerTimer = 0.40f;
        }
    }

    if (input.castE) tryCastE(input.cursorWorld);
    if (input.castQ) tryCastQ(input.cursorWorld);
    if (input.castW) tryCastW(input.cursorWorld);

    if (m_player.hasMoveTarget) {
        const Vec2 delta = m_player.moveTarget - m_player.pos;
        const float dist = glm::length(delta);
        const float stepDist = m_config.playerSpeed * dt;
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
            for (const auto& rock : m_rocks) {
                if (segmentCircleHit(proj.prevPos, proj.pos, rock.pos, proj.radius + rock.radius)) {
                    destroy = true;
                    m_events.push_back({VisualEventKind::RockHit, proj.prevPos, proj.pos, -dir, 20.0f, 1.3f});
                    m_screenShake = std::max(m_screenShake, 0.16f);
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
                        m_screenShake = std::max(m_screenShake, 0.35f);
                        for (std::size_t j = 0; j < m_npcs.size(); ++j) {
                            if (npcKilled[j]) continue;
                            const float sr = m_config.qSplashRadius + m_npcs[j].radius;
                            const Vec2 sd = proj.pos - m_npcs[j].pos;
                            if (glm::dot(sd, sd) <= sr * sr) {
                                npcKilled[j] = true;
                            }
                        }
                    } else {
                        m_events.push_back({VisualEventKind::VolleyHit, proj.prevPos, proj.pos, dir, 22.0f, 1.4f});
                        m_screenShake = std::max(m_screenShake, 0.22f);
                    }
                    break;
                }
            }
        }

        if (!destroy) {
            const auto trailKind = (proj.kind == SkillKind::FireballQ)
                ? VisualEventKind::FireballTrail
                : VisualEventKind::VolleyTrail;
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
        } else {
            survivingNpcs.push_back(m_npcs[i]);
        }
    }
    m_npcs = std::move(survivingNpcs);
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
        // Allow NPCs to enter smoothly from beyond the border without snapping inside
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
                m_alive = false;
                m_screenShake = 0.85f;
                m_events.push_back({VisualEventKind::PlayerHit, m_player.pos, m_player.pos, safeNormalize(d), 46.0f, 2.5f});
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
    updatePlayer(dt, input);
    updateProjectiles(dt);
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
    return out;
}

} // namespace sandshot::game
