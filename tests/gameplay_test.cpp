#include "game/world.hpp"

#include <cmath>
#include <initializer_list>
#include <iostream>
#include <glm/geometric.hpp>

using namespace sandshot::game;

namespace {

int gFailures = 0;

void check(bool cond, const char* msg) {
    if (!cond) {
        std::cerr << "[FAIL] " << msg << "\n";
        ++gFailures;
    }
}

void testNoRocks() {
    ArenaWorld w(Difficulty::Medium, 12345u);
    check(w.rocks().empty(), "No rocks should spawn on initial reset");
    w.setDifficulty(Difficulty::Hard, true);
    check(w.rocks().empty(), "No rocks should spawn on Hard difficulty");
}

void testWasdAndMouseMovement() {
    ArenaWorld w(Difficulty::Medium, 42u);
    w.setAutoSpawn(false);
    w.reset(42u);

    const Vec2 start = w.player().pos;
    // Right-click target to the right
    InputState in{};
    in.cursorWorld = start + Vec2{200.0f, 0.0f};
    in.rightClickPressed = true;
    w.step(1.0f / 60.0f, in);
    check(w.player().hasMoveTarget, "Right-click sets moveTarget");

    // Pressing WASD (up-left) cancels right-click target and moves directly
    InputState wasdIn{};
    wasdIn.moveAxis = {-1.0f, -1.0f};
    const Vec2 beforeWasd = w.player().pos;
    for (int i = 0; i < 15; ++i) {
        w.step(1.0f / 60.0f, wasdIn);
    }
    check(!w.player().hasMoveTarget, "WASD cancels right-click moveTarget");
    check(w.player().pos.x < beforeWasd.x - 10.0f && w.player().pos.y < beforeWasd.y - 10.0f,
          "WASD moves diagonally in the pressed direction");

    // Releasing WASD stops immediately!
    const Vec2 afterWasd = w.player().pos;
    InputState idle{};
    for (int i = 0; i < 10; ++i) {
        w.step(1.0f / 60.0f, idle);
    }
    check(glm::length(w.player().pos - afterWasd) < 0.001f, "Releasing WASD stops player immediately");
}

void testFInstantFlashAndEUnchanged() {
    ArenaWorld w(Difficulty::Medium, 77u);
    w.setAutoSpawn(false);
    w.reset(77u);

    const Vec2 start = w.player().pos;
    check(w.tryCastF(start + Vec2{300.0f, 0.0f}), "F Flash should succeed off cooldown");
    const float movedF = glm::length(w.player().pos - start);
    check(std::abs(movedF - w.config().fMaxRange) < 1.0f, "F Flash blinks by fMaxRange toward cursor");
    check(w.player().lolFlashTimer > 0.40f, "F Flash triggers LoL flash visual timer");
    check(w.player().invulnTimer <= w.config().fInvulnDuration + 0.01f, "F Flash only gives brief blink invuln");

    const auto cues = w.consumeAudioCues();
    bool hasCastF = false;
    for (const auto& c : cues) {
        if (c.kind == AudioCueKind::CastF) hasCastF = true;
    }
    check(hasCastF, "F Flash emits LoL Flash AudioCueKind::CastF");

    const auto evs = w.consumeEvents();
    bool hasLolEv = false;
    for (const auto& e : evs) {
        if (e.kind == VisualEventKind::LolFlash) hasLolEv = true;
    }
    check(hasLolEv, "F Flash emits VisualEventKind::LolFlash");

    // E still works identically without long invuln
    const Vec2 beforeE = w.player().pos;
    check(w.tryCastE(beforeE + Vec2{0.0f, 120.0f}), "E blink should succeed independently of F");
    check(std::abs(glm::length(w.player().pos - beforeE) - 120.0f) < 1.0f, "E blinks exact cursor distance when < eMaxRange");
    check(w.player().invulnTimer <= 0.20f, "E does not grant 4s invulnerability");
}

void testHeartEvery100AndReviveWithoutBuffs() {
    ArenaWorld w(Difficulty::Medium, 99u);
    w.setAutoSpawn(false);
    w.reset(99u);

    check(w.nextHeartKills() == 100u, "First Heart milestone is 100 kills");
    check(w.totalHearts() == 1, "Player starts with 1 base Heart");

    // 50 kills should NOT spawn a Heart yet
    for (int i = 0; i < 50; ++i) {
        const float a = static_cast<float>(i) * 0.12f;
        w.spawnNpcAt(w.player().pos + Vec2{std::cos(a), std::sin(a)} * 90.0f, 10.0f);
    }
    check(w.tryCastR(), "First R kills 50 NPCs");
    check(w.kills() == 50u && w.score() == 50u, "50 kills without 25 streak = 50 points");
    check(!w.heartPickup().active, "Heart does NOT spawn at 50 kills");

    // Advance R cooldown and kill 50 more NPCs -> 100 total kills -> Heart spawns!
    InputState idle{};
    for (int i = 0; i < 60 * 31; ++i) w.step(1.0f / 60.0f, idle);
    for (int i = 0; i < 50; ++i) {
        const float a = static_cast<float>(i) * 0.12f;
        w.spawnNpcAt(w.player().pos + Vec2{std::cos(a), std::sin(a)} * 90.0f, 10.0f);
    }
    check(w.tryCastR(), "Second R kills 50 more NPCs -> 100 kills");
    check(w.kills() == 100u, "Kills reach 100");
    check(w.heartPickup().active, "Heart spawns immediately at 100 accumulated kills");
    check(w.nextHeartKills() == 200u, "Next Heart milestone advances to 200 kills");

    // Move player to pick up the Heart
    const Vec2 hPos = w.heartPickup().pos;
    InputState in{};
    in.cursorWorld = hPos;
    in.rightClickPressed = true;
    for (int i = 0; i < 400 && w.heartPickup().active; ++i) {
        w.step(1.0f / 60.0f, in);
        in.rightClickPressed = false;
    }
    check(!w.heartPickup().active && w.extraLives() == 1 && w.totalHearts() == 2, "Picking up Heart grants +1 life (2 Hearts total)");

    // Expire any invuln and spawn an enemy directly on player to trigger Heart revive explosion!
    for (int i = 0; i < 60; ++i) w.step(1.0f / 60.0f, idle);
    w.spawnNpcAt(w.player().pos, 100.0f);
    w.spawnNpcAt(w.player().pos + Vec2{180.0f, 0.0f}, 100.0f);
    w.consumeEvents();
    w.step(1.0f / 60.0f, idle);

    check(w.isAlive(), "Player survives fatal hit by consuming Heart extra life");
    check(w.extraLives() == 0 && w.totalHearts() == 1, "Heart extra life is consumed on revive (back to 1 Heart)");
    check(!w.isAwakened(), "Revive no longer activates Awakened Q/E buffs");

    const auto revEvs = w.consumeEvents();
    bool hadReviveBlast = false;
    for (const auto& e : revEvs) {
        if (e.kind == VisualEventKind::ReviveExplosion) hadReviveBlast = true;
    }
    check(hadReviveBlast, "Revive still triggers electric-smoke explosion");
    check(w.npcs().empty(), "Revive explosion clears nearby NPCs");

    // Verify E after revive does NOT give 4s invulnerability
    for (int i = 0; i < 180; ++i) w.step(1.0f / 60.0f, idle);
    check(w.tryCastE(w.player().pos + Vec2{50.0f, 0.0f}), "E cast after revive succeeds");
    check(w.player().invulnTimer < 0.25f, "E after revive does NOT grant 4s invulnerability");

    // Verify Q after revive does NOT ricochet
    w.spawnNpcAt(w.player().pos + Vec2{80.0f, 0.0f}, 0.01f);
    w.spawnNpcAt(w.player().pos + Vec2{80.0f, 110.0f}, 0.01f);
    check(w.tryCastQ(w.player().pos + Vec2{100.0f, 0.0f}), "Q cast succeeds");
    for (int i = 0; i < 30; ++i) w.step(1.0f / 60.0f, idle);
    check(w.npcs().size() == 1u, "Q destroys first NPC and does NOT ricochet to second NPC");
}

void testSkillshotStreakX2AndMissReset() {
    ArenaWorld w(Difficulty::Medium, 2025u);
    w.setAutoSpawn(false);
    w.setGodMode(true);
    w.reset(2025u);

    InputState idle{};
    // Land 24 consecutive Q skillshots -> each gives +1 point (total 24)
    for (int k = 1; k <= 24; ++k) {
        w.spawnNpcAt(w.player().pos + Vec2{85.0f, 0.0f}, 0.01f);
        check(w.tryCastQ(w.player().pos + Vec2{120.0f, 0.0f}), "Q cast in streak succeeds");
        for (int s = 0; s < 36; ++s) w.step(1.0f / 60.0f, idle);
    }
    check(w.skillshotStreak() == 24u, "24 consecutive Q hits give streak 24");
    check(!w.isDoubleScoreActive(), "Streak 24 is NOT yet x2");
    check(w.kills() == 24u && w.score() == 24u, "Below 25 streak, kills count by 1 (24 pts)");

    // 25th consecutive Q hit -> unlocks x2! Kill #25 awards +2 points (score = 26)
    w.consumeHudNotices();
    w.spawnNpcAt(w.player().pos + Vec2{85.0f, 0.0f}, 0.01f);
    check(w.tryCastQ(w.player().pos + Vec2{120.0f, 0.0f}), "25th Q cast succeeds");
    for (int s = 0; s < 36; ++s) w.step(1.0f / 60.0f, idle);
    check(w.skillshotStreak() == 25u && w.isDoubleScoreActive(), "25 consecutive Q hits activate x2 mode");
    check(w.kills() == 25u && w.score() == 26u, "25th kill counts for +2 points");
    const auto notices25 = w.consumeHudNotices();
    bool sawX2Notice = false;
    for (const auto& n : notices25) {
        if (n.kind == HudNoticeKind::StreakX2Activated) sawX2Notice = true;
    }
    check(sawX2Notice, "Reaching 25 streak emits StreakX2Activated notice");

    // 26th hit also gives +2 points (score = 28)
    w.spawnNpcAt(w.player().pos + Vec2{85.0f, 0.0f}, 0.01f);
    check(w.tryCastQ(w.player().pos + Vec2{120.0f, 0.0f}), "26th Q cast succeeds");
    for (int s = 0; s < 36; ++s) w.step(1.0f / 60.0f, idle);
    check(w.skillshotStreak() == 26u && w.score() == 28u, "26th kill counts for +2 points");

    // Casting R (12 radial fireballs that fly off map) must NOT break the player's Q streak!
    check(w.tryCastR(), "R cast during streak succeeds");
    for (int s = 0; s < 90; ++s) w.step(1.0f / 60.0f, idle);
    check(w.skillshotStreak() == 26u && w.isDoubleScoreActive(), "R radial fireballs do NOT break Q streak");

    // Missing a player Q resets streak to 0 and returns kills to +1 point (preserving bestStreak = 26)
    w.consumeHudNotices();
    check(w.tryCastQ(w.player().pos + Vec2{0.0f, -200.0f}), "Missed Q fires into empty space");
    for (int s = 0; s < 90; ++s) w.step(1.0f / 60.0f, idle);
    check(w.skillshotStreak() == 0u && !w.isDoubleScoreActive(), "Missing a Q resets streak to 0");
    check(w.bestSkillshotStreak() == 26u, "Best skillshot streak is preserved at 26");
    const auto missNotices = w.consumeHudNotices();
    bool sawBroken = false;
    for (const auto& n : missNotices) {
        if (n.kind == HudNoticeKind::StreakBroken && n.value == 26u) sawBroken = true;
    }
    check(sawBroken, "Missing Q after streak emits StreakBroken notice");

    // Next kill after miss counts as +1 again (score = 29)
    w.spawnNpcAt(w.player().pos + Vec2{85.0f, 0.0f}, 0.01f);
    check(w.tryCastQ(w.player().pos + Vec2{120.0f, 0.0f}), "Post-miss Q hits");
    for (int s = 0; s < 36; ++s) w.step(1.0f / 60.0f, idle);
    check(w.skillshotStreak() == 1u && w.score() == 29u, "Kill after streak reset counts for +1 point");
}

// With TripleQ any of the 3 bolts keeps the streak: +1 per cast, reset only when all 3 miss.
void testTripleQStreakCountsAnyBolt(GameMode mode) {
    // Side bolts fly at +-0.22 rad; at 200u that is ~44u off the aim line.
    const Vec2 center{200.0f, 0.0f};
    const Vec2 left{200.0f * std::cos(0.22f), -200.0f * std::sin(0.22f)};
    const Vec2 right{left.x, -left.y};

    ArenaWorld w(Difficulty::Medium, 777u, mode);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(777u);

    auto cast = [&](std::initializer_list<Vec2> targets) {
        w.spawnPickup(PickupKind::TripleQ, true);
        for (const Vec2& t : targets) w.spawnNpcAt(w.player().pos + t, 0.01f);
        check(w.tryCastQ(w.player().pos + center), "TripleQ cast succeeds");
        for (int s = 0; s < 90; ++s) w.step(1.0f / 60.0f, InputState{});
        check(w.npcs().empty(), "TripleQ bolts kill every target in their path");
    };

    cast({center});
    check(w.skillshotStreak() == 1u, "TripleQ center-only hit adds +1");
    cast({left});
    check(w.skillshotStreak() == 2u, "TripleQ left-only hit adds +1 and keeps the streak");
    cast({right});
    check(w.skillshotStreak() == 3u, "TripleQ right-only hit adds +1 and keeps the streak");
    cast({left, center, right});
    check(w.skillshotStreak() == 4u, "TripleQ landing all 3 bolts still adds only +1");

    w.consumeHudNotices();
    cast({});
    check(w.skillshotStreak() == 0u, "TripleQ missing all 3 bolts resets the streak");
    int broken = 0;
    for (const auto& n : w.consumeHudNotices()) {
        if (n.kind == HudNoticeKind::StreakBroken) ++broken;
    }
    check(broken == 1, "TripleQ full miss emits StreakBroken exactly once");
}

void testDistanceKmAndProratedFinalScore() {
    // Run A: Stationary player (stands still and gets 20 kills)
    ArenaWorld staticW(Difficulty::Medium, 777u);
    staticW.setAutoSpawn(false);
    staticW.setGodMode(true);
    staticW.reset(777u);

    // Run B: Active kiter (moves continuously while getting the exact same 20 kills!)
    ArenaWorld kiterW(Difficulty::Medium, 777u);
    kiterW.setAutoSpawn(false);
    kiterW.setGodMode(true);
    kiterW.reset(777u);

    InputState idle{};
    for (int k = 0; k < 20; ++k) {
        staticW.spawnNpcAt(staticW.player().pos + Vec2{75.0f, 0.0f}, 0.01f);
        staticW.tryCastQ(staticW.player().pos + Vec2{120.0f, 0.0f});

        kiterW.spawnNpcAt(kiterW.player().pos + Vec2{75.0f, 0.0f}, 0.01f);
        kiterW.tryCastQ(kiterW.player().pos + Vec2{120.0f, 0.0f});

        InputState moveIn{};
        moveIn.moveAxis = ((k % 2) == 0) ? Vec2{0.0f, 1.0f} : Vec2{0.0f, -1.0f};
        for (int s = 0; s < 36; ++s) {
            staticW.step(1.0f / 60.0f, idle);
            kiterW.step(1.0f / 60.0f, moveIn);
        }
    }

    // Verify F blink does NOT count as walking km
    const float kmBeforeBlink = staticW.distanceKm();
    staticW.tryCastF(staticW.player().pos + Vec2{180.0f, 0.0f});
    check(std::abs(staticW.distanceKm() - kmBeforeBlink) < 0.0001f, "Instant F blink does not inflate walking km");

    const auto staticFinal = staticW.computeFinalScore();
    const auto kiterFinal  = kiterW.computeFinalScore();

    check(staticFinal.distanceKm < 0.01f, "Stationary player has ~0 km traveled");
    check(kiterFinal.distanceKm > 0.50f, "Active kiter accumulates meaningful km");
    check(staticFinal.kills == 20u && kiterFinal.kills == 20u, "Both runs have identical 20 kills");
    check(kiterFinal.mobilityMultiplier > staticFinal.mobilityMultiplier + 0.40f,
          "Active kiter receives higher mobility proration multiplier than stationary player");
    check(kiterFinal.finalScore > staticFinal.finalScore + 15u,
          "Active kiter achieves higher prorated final score than stationary turret");
}

void testWaterSlowEvaporationAndWaterfallRefill() {
    ArenaWorld w(Difficulty::Medium, 314u);
    w.setAutoSpawn(false);
    w.setGodMode(true);
    w.reset(314u);

    const Vec2 streamPt{520.0f, 138.0f};
    const Vec2 lowerPoolPt{692.0f, 404.0f};
    check(w.isWaterWetAt(streamPt), "Stream starts wet");
    check(w.isWaterWetAt(lowerPoolPt), "Lower pool starts wet");
    check(!w.isWaterWetAt({480.0f, 270.0f}), "Central dry sanctuary is not water");

    // NPC wading in wet water is slowed (~0.72x)
    w.spawnNpcAt(streamPt, 100.0f);
    InputState idle{};
    w.step(1.0f / 60.0f, idle);
    check(w.npcs().size() == 1u && w.npcs()[0].inWater, "NPC inside wet stream is marked inWater");
    const float wetSpd = glm::length(w.npcs()[0].vel);
    check(wetSpd > 68.0f && wetSpd < 76.0f, "NPC wading in wet water moves at ~72% speed");

    // Move player next to stream and cast R -> evaporates water!
    check(w.tryCastF(streamPt), "Flash to stream");
    w.consumeAudioCues();
    w.consumeEvents();
    check(w.tryCastR(), "Cast R over stream");

    check(!w.isWaterWetAt(streamPt), "R evaporates water in blast radius");
    const auto evs = w.consumeEvents();
    bool hadWaterEvap = false;
    for (const auto& e : evs) {
        if (e.kind == VisualEventKind::WaterEvaporate) hadWaterEvap = true;
    }
    check(hadWaterEvap, "R emits VisualEventKind::WaterEvaporate");

    const auto cues = w.consumeAudioCues();
    bool hadSteamSfx = false;
    for (const auto& c : cues) {
        if (c.kind == AudioCueKind::WaterSteam) hadSteamSfx = true;
    }
    check(hadSteamSfx, "R over water emits AudioCueKind::WaterSteam");

    // Advance 0.35s so the 12 radial R fireballs fly clear of streamPt (water stays dry while hot!)
    for (int i = 0; i < 21; ++i) {
        w.step(1.0f / 60.0f, idle);
    }

    // NPC over dry evaporated stream moves at full 100% speed!
    w.spawnNpcAt(streamPt, 100.0f);
    w.step(1.0f / 60.0f, idle);
    check(w.npcs().size() == 1u && !w.npcs()[0].inWater, "Evaporated riverbed does not slow NPCs");
    if (!w.npcs().empty()) {
        check(glm::length(w.npcs()[0].vel) > 95.0f, "NPC over dried riverbed moves at full speed");
    }

    // Simulate 10 seconds -> waterfall progressively refills the stream!
    for (int i = 0; i < 600; ++i) {
        w.step(1.0f / 60.0f, idle);
    }
    check(w.isWaterWetAt(streamPt), "Waterfall progressively refills evaporated stream");
    check(w.waterFillFraction() > 0.95f, "Full water channel refills back to ~100%");
}

void testGentlerLateGameCadence() {
    ArenaWorld w(Difficulty::Medium, 555u);
    check(w.currentSpawnInterval() >= 1.85f, "Opening Medium spawn interval is comfortable");
    // Even after long survival + 100 kills, interval stays >= minSpawnInterval (0.82s)
    w.setAutoSpawn(false);
    for (int i = 0; i < 100; ++i) {
        w.spawnNpcAt(w.player().pos + Vec2{60.0f, 0.0f}, 10.0f);
    }
    w.tryCastR();
    InputState idle{};
    for (int i = 0; i < 60 * 120; ++i) { // 120 seconds
        w.step(1.0f / 60.0f, idle);
    }
    check(w.currentSpawnInterval() >= w.config().minSpawnInterval - 0.001f, "Late-game Medium spawn interval never drops below its floor");
}

void testElectroCoopRainShortCircuitAndIdenticalEF() {
    ArenaWorld classicRef(Difficulty::Medium, 888u, GameMode::Classic);
    ArenaWorld w(Difficulty::Medium, 888u, GameMode::ElectroCoop);
    check(w.isElectroCoop(), "ElectroCoop mode is active");
    check(w.npcs().size() == classicRef.npcs().size(), "ElectroCoop opens with exact same enemy count as Classic (3)");
    check(w.config().maxActiveNpcs == classicRef.config().maxActiveNpcs, "ElectroCoop maxActiveNpcs matches Classic");
    check(std::abs(w.currentSpawnInterval() - classicRef.currentSpawnInterval()) < 0.001f,
          "ElectroCoop spawn cadence matches Classic identically");
    check(!w.isWaterWetAt({520.0f, 138.0f}), "ElectroCoop substation has no Mode A woodland river slow");

    w.setAutoSpawn(false);
    w.setGodMode(true);
    w.reset(888u);

    // Spawn 2 tight adjacent robot chickens (killed by 1 Q angle splash) + 1 far chicken on the left (survives!)
    const Vec2 p = w.player().pos;
    w.spawnNpcAt(p + Vec2{110.0f, 0.0f}, 0.01f);
    w.spawnNpcAt(p + Vec2{114.0f, 14.0f}, 0.01f); // within qSplashRadius (26u) of impact!
    w.spawnNpcAt(p + Vec2{-220.0f, 0.0f}, 0.01f); // far away -> must survive single-target Q!

    w.consumeEvents();
    w.consumeAudioCues();

    // Cast Q Water Skillshot straight at the first chicken!
    check(w.tryCastQ(p + Vec2{140.0f, 0.0f}), "Mode B Q Water skillshot cast succeeds");
    check(std::abs(w.player().qCooldownLeft - w.config().qCooldown) < 0.001f, "Mode B Q cooldown matches Classic (0.50s)");
    check(w.projectiles().size() == 1u && w.projectiles()[0].isWaterBolt, "Mode B Q fires a single water projectile");

    InputState idle{};
    bool sawShort = false;
    bool sawWaterTrail = false;
    bool sawShortSfx = false;
    bool sawWaterQCastSfx = false;
    bool sawArcs = false;
    for (int s = 0; s < 35; ++s) {
        w.step(1.0f / 60.0f, idle);
        if (!w.lightningArcs().empty()) sawArcs = true;
        for (const auto& e : w.consumeEvents()) {
            if (e.kind == VisualEventKind::WaterWaveTrail) sawWaterTrail = true;
            if (e.kind == VisualEventKind::ShortCircuitBlast) sawShort = true;
        }
        for (const auto& c : w.consumeAudioCues()) {
            if (c.kind == AudioCueKind::CastRainQ) sawWaterQCastSfx = true;
            if (c.kind == AudioCueKind::ShortCircuitBlast) sawShortSfx = true;
        }
    }

    check(w.kills() == 2u && w.npcs().size() == 1u, "Mode B Q kills 1-2 adjacent chickens via angle splash and leaves distant chicken alive");
    check(w.skillshotStreak() == 1u, "Hitting Mode B Q awards +1 consecutive Q streak");
    check(sawWaterTrail, "Mode B Q emits VisualEventKind::WaterWaveTrail");
    check(sawShort, "Mode B Q impact & climax emit VisualEventKind::ShortCircuitBlast");
    check(sawArcs, "Mode B Q short-circuit spawns high-voltage LightningArcs");
    check(sawWaterQCastSfx, "Mode B Q emits water cast SFX");
    check(sawShortSfx, "Mode B short-circuit emits ShortCircuitBlast SFX");

    // Verify E and F are 100% IDENTICAL to Mode A!
    const Vec2 beforeE = w.player().pos;
    check(w.tryCastE(beforeE + Vec2{0.0f, 120.0f}), "Mode B E blink succeeds identically");
    check(std::abs(glm::length(w.player().pos - beforeE) - 120.0f) < 1.0f, "Mode B E blinks exact cursor distance");
    check(std::abs(w.player().eCooldownLeft - w.config().eCooldown) < 0.01f, "Mode B E cooldown matches Mode A");
    check(w.player().invulnTimer <= w.config().eInvulnDuration + 0.01f, "Mode B E invuln matches Mode A");

    const Vec2 beforeF = w.player().pos;
    check(w.tryCastF(beforeF + Vec2{300.0f, 0.0f}), "Mode B F Flash succeeds identically");
    check(std::abs(glm::length(w.player().pos - beforeF) - w.config().fMaxRange) < 1.0f, "Mode B F Flash blinks fMaxRange");
    check(std::abs(w.player().fCooldownLeft - w.config().fCooldown) < 0.01f, "Mode B F cooldown matches Mode A");
    check(w.player().lolFlashTimer > 0.40f, "Mode B F Flash uses identical LoL flash starburst");

    // Missing Q into empty space resets consecutive streak to 0!
    for (int s = 0; s < 35; ++s) w.step(1.0f / 60.0f, idle);
    check(w.tryCastQ(w.player().pos + Vec2{0.0f, -240.0f}), "Missed Mode B Q fires into empty space");
    for (int s = 0; s < 90; ++s) w.step(1.0f / 60.0f, idle);
    check(w.skillshotStreak() == 0u, "Missing Mode B Q resets streak to 0");

    // Verify Mode B R Storm Ultimate clears surrounding chickens (leaving only the distant one outside rBlastRadius)
    const std::size_t beforeR = w.npcs().size();
    w.spawnNpcAt(w.player().pos + Vec2{85.0f, 0.0f}, 5.0f);
    w.spawnNpcAt(w.player().pos + Vec2{-85.0f, 0.0f}, 5.0f);
    w.consumeAudioCues();
    check(w.tryCastR(), "Mode B R Storm Ultimate succeeds");
    check(w.npcs().size() == beforeR, "Mode B R clears surrounding robot chickens inside rBlastRadius");
    bool hadStormSfx = false;
    for (const auto& c : w.consumeAudioCues()) {
        if (c.kind == AudioCueKind::CastStormR) hadStormSfx = true;
    }
    check(hadStormSfx, "Mode B R emits AudioCueKind::CastStormR");
}

void testSharedFloorObjectivesInMode(GameMode mode) {
    ArenaWorld w(Difficulty::Medium, 2026u, mode);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(2026u);

    InputState idle{};

    // 1. Early-game progression curve ONLY spawns Treasure (coins/jackpot) or SpeedHaste — NEVER combat buffs!
    check(w.currentGamePhase() == GamePhase::Early, "New match starts in Early phase");
    for (int i = 0; i < 8; ++i) {
        w.spawnRandomPickup();
    }
    bool earlyHadCombat = false;
    bool earlyHadTreasure = false;
    for (const auto& pk : w.floorPickups()) {
        if (pk.kind == PickupKind::GoldCoins || pk.kind == PickupKind::GoldJackpot) earlyHadTreasure = true;
        if (pk.kind == PickupKind::BounceQ || pk.kind == PickupKind::RapidQ ||
            pk.kind == PickupKind::TripleQ || pk.kind == PickupKind::ExplosiveKills ||
            pk.kind == PickupKind::ResetCooldowns) {
            earlyHadCombat = true;
        }
    }
    check(earlyHadTreasure && !earlyHadCombat,
          "Early phase focuses on Treasure/Points and Haste, never wasting combat buffs");

    // 2. Treasure orbs: 5-orb coin arc + GoldJackpot (+30 pts, +15 heart progress)
    w.reset(2026u);
    w.spawnPickup(PickupKind::GoldCoins, false);
    check(w.floorPickups().size() == 5u, "GoldCoins spawns 5 floating golden orbs in an arc");
    w.spawnPickup(PickupKind::GoldJackpot, true);
    check(w.score() == 30u && w.heartBonus() == 15u, "GoldJackpot awards +30 score and +15 heart progress");

    // 3. SlowMinions slows enemies ~45% and awards +15 pts
    w.reset(2026u);
    w.spawnPickup(PickupKind::SlowMinions, true);
    check(w.score() == 15u, "SlowMinions grants +15 bonus points");
    w.spawnNpcAt({200.0f, 270.0f}, 100.0f);
    w.step(1.0f / 60.0f, idle);
    check(w.npcs().size() == 1u && glm::length(w.npcs()[0].vel) < 60.0f, "SlowMinions slows enemies by ~45%");

    // 4. BounceQ bounces Q (Fireball in Classic OR WaterBolt in Cortocircuito!) to nearby enemy
    w.reset(2026u);
    w.spawnPickup(PickupKind::BounceQ, true);
    w.spawnNpcAt(w.player().pos + Vec2{85.0f, 0.0f}, 0.01f);
    w.spawnNpcAt(w.player().pos + Vec2{85.0f, 115.0f}, 0.01f);
    w.tryCastQ(w.player().pos + Vec2{120.0f, 0.0f});
    for (int s = 0; s < 45; ++s) w.step(1.0f / 60.0f, idle);
    check(w.npcs().empty(), "BounceQ bounces from first enemy to second enemy in both modes");

    // 5. ResetCooldowns resets Q, E, F AND ULTIMATE R strictly to 0.0s!
    w.reset(2026u);
    w.tryCastQ(w.player().pos + Vec2{100.0f, 0.0f});
    w.tryCastE(w.player().pos + Vec2{50.0f, 0.0f});
    w.tryCastF(w.player().pos + Vec2{50.0f, 0.0f});
    w.tryCastR();
    check(w.player().rCooldownLeft > 25.0f, "R enters 30s cooldown after casting");
    w.spawnPickup(PickupKind::ResetCooldowns, true);
    check(w.player().qCooldownLeft <= 0.001f && w.player().eCooldownLeft <= 0.001f &&
          w.player().fCooldownLeft <= 0.001f && w.player().rCooldownLeft <= 0.001f,
          "ResetCooldowns resets Q, E, F AND Ultimate R strictly to 0.0s");
    check(w.score() == 20u, "ResetCooldowns grants +20 bonus points");

    // 6. ArcaneShield absorbs 1 lethal hit and clears nearby enemies
    w.reset(2026u);
    w.setGodMode(false);
    w.spawnPickup(PickupKind::ArcaneShield, true);
    w.spawnNpcAt(w.player().pos, 100.0f);
    w.step(1.0f / 60.0f, idle);
    check(w.isAlive() && !w.activeBuffs().hasShield, "ArcaneShield absorbs lethal hit cleanly");

    // 7. RapidQ halves Q cooldown; TripleQ fires 3 bolts matching the mode's projectile type
    w.reset(2026u);
    w.spawnPickup(PickupKind::RapidQ, true);
    w.spawnPickup(PickupKind::TripleQ, true);
    check(std::abs(w.effectiveQCooldown() - 0.25f) < 0.001f, "RapidQ halves Q cooldown to 0.25s");
    w.tryCastQ(w.player().pos + Vec2{120.0f, 0.0f});
    check(w.projectiles().size() == 3u, "TripleQ spawns 3 projectiles in a fan");
    for (const auto& pr : w.projectiles()) {
        check(pr.isWaterBolt == (mode == GameMode::ElectroCoop), "TripleQ projectiles match active mode bolt type");
    }

    // 8. Reaching 60 kills transitions into Late phase with full combat pool!
    w.reset(2026u);
    for (int i = 0; i < 60; ++i) {
        w.spawnNpcAt(w.player().pos + Vec2{60.0f, 0.0f}, 5.0f);
    }
    w.tryCastR();
    check(w.currentGamePhase() == GamePhase::Late, "60 kills reaches Late phase in both modes");
}

void testBossSpawnsAtFiveHeartsInBothModes() {
    auto runForMode = [](GameMode mode, BossKind expectedKind) {
        ArenaWorld w(Difficulty::Medium, 3030u, mode);
        w.setAutoSpawn(false);
        w.setAutoPickups(false);
        w.setGodMode(true);
        w.reset(3030u);

        check(!w.isBossActive(), "No boss active at match start");
        check(w.totalHearts() == 1, "Starts with 1 heart");

        InputState idle{};
        // Earn and collect 4 Heart pickups -> totalHearts reaches 5 -> Boss MUST spawn automatically!
        for (int h = 1; h <= 4; ++h) {
            // 7 GoldJackpots = +105 heartBonus -> spawns 1 Heart pickup!
            for (int j = 0; j < 7; ++j) {
                w.spawnPickup(PickupKind::GoldJackpot, true);
            }
            check(w.heartPickup().active, "Heart pickup spawns at milestone");
            const Vec2 hPos = w.heartPickup().pos;
            InputState walk{};
            walk.cursorWorld = hPos;
            walk.rightClickPressed = true;
            for (int s = 0; s < 500 && w.heartPickup().active; ++s) {
                w.step(1.0f / 60.0f, walk);
                walk.rightClickPressed = false;
            }
            check(w.totalHearts() == 1 + h, "Heart pickup increments totalHearts");
            if (h < 4) {
                check(!w.isBossActive(), "Boss does NOT spawn before 5 hearts");
            }
        }

        check(w.totalHearts() == 5, "Player reached 5 total hearts");
        check(w.isBossActive(), "Boss spawns automatically upon reaching 5 hearts");
        check(w.boss().kind == expectedKind, "Active mode spawns its specific distinct BossKind");
        check(w.boss().maxHp >= 1400.0f && w.boss().hp == w.boss().maxHp, "Boss starts with full health bar");
        check(w.npcs().empty(), "Regular minions are cleared when Boss spawns");
        check(w.isCastigoActive(), "Castigo [F] replaces Flash while Boss is active");

        for (int s = 0; s < 10; ++s) w.step(1.0f / 60.0f, idle);
    };

    runForMode(GameMode::Classic, BossKind::SanctuaryWarlord);
    runForMode(GameMode::ElectroCoop, BossKind::VoltMechaRooster);
}

void testTwoBossesHaveDistinctMechanics() {
    InputState idle{};

    // Classic Boss (IGNIS REX): Individual Nidalee-Q style thin spears (1 at a time), sequential ground circles, Jhin-W fire line!
    {
        ArenaWorld wc(Difficulty::Medium, 4040u, GameMode::Classic);
        wc.setAutoSpawn(false);
        wc.setAutoPickups(false);
        wc.setGodMode(true);
        wc.reset(4040u);
        wc.spawnBossNow();

        bool sawThinSpear = false;
        bool sawAimSight = false;
        bool sawSnipeLine = false;
        bool sawCircle = false;
        bool sawElectroBeam = false;
        std::size_t maxSimultaneousProjs = 0;
        for (int s = 0; s < 60 * 16; ++s) {
            wc.step(1.0f / 60.0f, idle);
            maxSimultaneousProjs = std::max(maxSimultaneousProjs, wc.bossProjectiles().size());
            for (const auto& bp : wc.bossProjectiles()) {
                if (bp.style == 0u && bp.radius <= 6.5f) sawThinSpear = true;
            }
            for (const auto& hz : wc.bossHazards()) {
                if (hz.kind == BossHazardKind::AimSight && !hz.isElectro) sawAimSight = true;
                if (hz.kind == BossHazardKind::LineCharge) sawSnipeLine = true;
                if (hz.kind == BossHazardKind::MeteorZone && !hz.isElectro) sawCircle = true;
                if (hz.kind == BossHazardKind::TeslaBeam) sawElectroBeam = true;
            }
        }
        check(sawThinSpear && sawAimSight, "Classic Boss fires thin Nidalee-Q style Solar Javelins with AimSight telegraph");
        check(maxSimultaneousProjs <= 2u, "Classic Boss fires individual medium-cadence skillshots (no bullet-hell spam)");
        check(sawSnipeLine, "Classic Boss fires thin Jhin-W style Solar Snipe line");
        check(sawCircle, "Classic Boss summons sequential telegraphed ground circles");
        check(!sawElectroBeam, "Classic Boss does NOT use ElectroCoop TeslaBeam rail");
    }

    // Cortocircuito Boss (VOLT-REX MK.IX): Strafe Electric Needles (1 at a time), sequential electric circles, Xerath-Q straight rail!
    {
        ArenaWorld we(Difficulty::Medium, 4040u, GameMode::ElectroCoop);
        we.setAutoSpawn(false);
        we.setAutoPickups(false);
        we.setGodMode(true);
        we.reset(4040u);
        we.spawnBossNow();

        bool sawThinNeedle = false;
        bool sawElecSight = false;
        bool sawStraightRail = false;
        bool sawElecCircle = false;
        bool sawClassicLine = false;
        std::size_t maxSimultaneousProjs = 0;
        for (int s = 0; s < 60 * 16; ++s) {
            we.step(1.0f / 60.0f, idle);
            maxSimultaneousProjs = std::max(maxSimultaneousProjs, we.bossProjectiles().size());
            for (const auto& bp : we.bossProjectiles()) {
                if (bp.style == 3u && bp.radius <= 6.5f) sawThinNeedle = true;
            }
            for (const auto& hz : we.bossHazards()) {
                if (hz.kind == BossHazardKind::AimSight && hz.isElectro) sawElecSight = true;
                if (hz.kind == BossHazardKind::TeslaBeam && std::abs(hz.angularVel) < 0.01f) sawStraightRail = true;
                if (hz.kind == BossHazardKind::MeteorZone && hz.isElectro) sawElecCircle = true;
                if (hz.kind == BossHazardKind::LineCharge) sawClassicLine = true;
            }
        }
        check(sawThinNeedle && sawElecSight, "ElectroCoop Boss fires razor-thin Electric Needles with AimSight telegraph");
        check(maxSimultaneousProjs <= 2u, "ElectroCoop Boss fires individual medium-cadence skillshots (no orb spam)");
        check(sawStraightRail, "ElectroCoop Boss fires straight predictable Xerath-Q style Tesla Rail");
        check(sawElecCircle, "ElectroCoop Boss summons sequential telegraphed electric circles");
        check(!sawClassicLine, "ElectroCoop Boss does NOT use Classic Solar LineCharge");
    }
}

void testBossSafeZoneReviveAndBlinkingInvuln() {
    ArenaWorld w(Difficulty::Medium, 5050u, GameMode::Classic);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(false);
    w.reset(5050u);
    w.spawnBossNow(); // grants 5 hearts (4 extraLives) and spawns boss

    InputState idle{};
    // Wait out the 1.25s boss intro
    for (int s = 0; s < 90; ++s) w.step(1.0f / 60.0f, idle);

    const float hpBeforeHit = w.boss().hp;
    check(w.totalHearts() == 5, "Player enters Boss fight with 5 hearts");

    // Walk player right into Boss contact to trigger Boss Safe-Zone Revive!
    InputState walkToBoss{};
    for (int s = 0; s < 240 && w.totalHearts() == 5; ++s) {
        walkToBoss.moveAxis = glm::normalize(w.boss().pos - w.player().pos);
        w.step(1.0f / 60.0f, walkToBoss);
    }

    check(w.isAlive(), "Player survives Boss hit by consuming a Heart");
    check(w.totalHearts() == 4, "Consumed 1 Heart against Boss (4 hearts left)");
    check(std::abs(w.boss().hp - hpBeforeHit) < 0.01f, "Boss Heart revive does NOT deal revive-explosion damage to Boss");
    check(glm::length(w.player().pos - w.boss().pos) >= 260.0f,
          "Boss Heart revive teleports player to a safe zone far away from Boss");
    check(std::abs(w.player().invulnTimer - 1.5f) < 0.08f,
          "Boss Heart revive grants 1.5 seconds of invulnerability");
    check(w.player().bossReviveBlink, "Boss Heart revive activates blinking invulnerability flag");

    // After 1.6s, blinking invulnerability ends cleanly
    for (int s = 0; s < 100; ++s) w.step(1.0f / 60.0f, idle);
    check(w.player().invulnTimer <= 0.001f && !w.player().bossReviveBlink,
          "Blinking invulnerability ends cleanly after 1.5 seconds");
}

void testCastigoReplacesFAndExecutesLast300Hp() {
    ArenaWorld w(Difficulty::Medium, 6060u, GameMode::ElectroCoop);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(6060u);
    w.spawnBossNow();

    InputState idle{};
    for (int s = 0; s < 90; ++s) w.step(1.0f / 60.0f, idle);

    // 1. While Boss HP > 300, F is Castigo (does NOT Flash-blink player and does NOT execute early!)
    const Vec2 startPos = w.player().pos;
    check(!w.tryCastF(startPos + Vec2{200.0f, 0.0f}), "Castigo [F] cannot execute while Boss HP > 300");
    check(glm::length(w.player().pos - startPos) < 0.01f, "During Boss fight, F does NOT Flash-teleport the player");

    // 2. Normal Q damage lowers Boss HP cleanly and clamps at 300 HP (Final Execute Barrier)!
    w.setBossHpForTesting(330.0f);
    w.consumeEvents();
    check(w.tryCastQ(w.boss().pos), "Q aimed at Boss fires");
    for (int s = 0; s < 45; ++s) w.step(1.0f / 60.0f, idle);
    check(std::abs(w.boss().hp - 300.0f) < 0.01f && w.boss().executeReady,
          "Normal Q lowers Boss to 300 HP and activates Castigo execute threshold");

    // Additional Q shots cannot drop Boss below 300 HP (only Castigo True Damage executes!)
    for (int s = 0; s < 40; ++s) w.step(1.0f / 60.0f, idle);
    check(w.tryCastQ(w.boss().pos), "Follow-up Q at 300 HP fires");
    for (int s = 0; s < 45; ++s) w.step(1.0f / 60.0f, idle);
    check(std::abs(w.boss().hp - 300.0f) < 0.01f, "Normal Q cannot kill Boss past 300 HP Execute Barrier");

    // 3. Move FAR away (> castigoRange) -> Castigo [F] must fail until player approaches!
    InputState retreat{};
    for (int s = 0; s < 200 && glm::length(w.boss().pos - w.player().pos) <= w.config().castigoRange + 40.0f; ++s) {
        retreat.moveAxis = glm::normalize(w.player().pos - w.boss().pos);
        w.step(1.0f / 60.0f, retreat);
    }
    check(!w.isPlayerInCastigoRange(), "Player retreated outside Castigo range");
    check(!w.tryCastF(w.boss().pos), "Castigo [F] fails when player is outside acceptable range");
    check(std::abs(w.boss().hp - 300.0f) < 0.01f, "Boss remains at 300 HP when Castigo is out of range");

    // 4. Approach within acceptable Castigo range and press F -> 300 True Damage executes Boss!
    InputState approach{};
    for (int s = 0; s < 240 && !w.isPlayerInCastigoRange(); ++s) {
        approach.moveAxis = glm::normalize(w.boss().pos - w.player().pos);
        w.step(1.0f / 60.0f, approach);
    }
    check(w.isPlayerInCastigoRange(), "Player moved inside acceptable Castigo range");

    w.consumeEvents();
    w.consumeAudioCues();
    const std::uint32_t scoreBefore = w.score();
    check(w.tryCastF(w.boss().pos), "Castigo [F] executes Boss within range at 300 HP!");
    check(w.boss().hp <= 0.001f && w.boss().state == BossAttackState::Dying,
          "Castigo deals 300 True Damage and puts Boss into Dying state");
    check(w.score() >= scoreBefore + 300u, "Defeating Boss with Castigo awards victory score bonus");

    bool sawSmiteEv = false;
    for (const auto& e : w.consumeEvents()) {
        if (e.kind == VisualEventKind::CastigoSmite) sawSmiteEv = true;
    }
    bool sawSmiteSfx = false;
    for (const auto& c : w.consumeAudioCues()) {
        if (c.kind == AudioCueKind::CastigoSmite) sawSmiteSfx = true;
    }
    check(sawSmiteEv && sawSmiteSfx, "Castigo emits CastigoSmite visual & audio cues");

    check(!w.isRunOver(), "Run keeps going while the Boss death animation plays");
    // Wait out 0.95s death animation -> Boss clears and the run ends in victory!
    for (int s = 0; s < 75; ++s) w.step(1.0f / 60.0f, idle);
    check(!w.isBossActive() && w.bossesDefeated() == 1u, "Boss finishes death and increments bossesDefeated");
    check(w.isVictory() && w.isRunOver() && w.isAlive(), "Executing the Boss wins the run with the player alive");

    const float wonAt = w.survivalTime();
    for (int s = 0; s < 60; ++s) w.step(1.0f / 60.0f, idle);
    check(w.survivalTime() == wonAt, "Simulation and clock stop after victory");

    w.reset(5050u);
    check(!w.isVictory() && !w.isRunOver(), "Reset clears the victory");
    const Vec2 beforeFlash = w.player().pos;
    check(w.tryCastF(beforeFlash + Vec2{250.0f, 0.0f}), "F is Instant Flash again in the next run");
    check(glm::length(w.player().pos - beforeFlash) > 100.0f, "F blinks the player normally in the next run");
}

// Runs always reach their finale: the Boss also arrives by kills, without needing 5 Hearts.
void testBossArrivesAtKillLimit() {
    ArenaWorld w(Difficulty::Medium, 7070u);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(7070u);
    w.configMut().bossTriggerKills = 20u;
    for (int i = 0; i < 20; ++i) w.spawnNpcAt(w.player().pos + Vec2{60.0f, 0.0f}, 5.0f);
    check(!w.isBossActive(), "No Boss before the kill limit");
    w.tryCastR();
    w.step(1.0f / 60.0f, InputState{});
    check(w.isBossActive() && w.totalHearts() == 1, "Boss arrives at the kill limit with a single Heart");
}

void testDifficultyLevelsAreOrdered() {
    const Difficulty levels[] = {Difficulty::Easy, Difficulty::Medium, Difficulty::Hard, Difficulty::Hardcore};
    for (int i = 1; i < kDifficultyCount; ++i) {
        const ArenaWorld a(levels[i - 1], 1u);
        const ArenaWorld b(levels[i], 1u);
        check(b.config().minSpawnInterval < a.config().minSpawnInterval, "Harder level spawns faster");
        check(b.config().npcMaxSpeed > a.config().npcMaxSpeed, "Harder level has faster enemies");
        check(b.config().maxActiveNpcs > a.config().maxActiveNpcs, "Harder level allows more enemies");
        check(b.config().bossMaxHp >= a.config().bossMaxHp, "Harder level never has a weaker Boss");
        check(b.config().bossPaceMult > a.config().bossPaceMult, "Harder level has a faster Boss");
    }
    // Above ~2 enemies/s spawns outpace the 0.50s Q cooldown and the level becomes a wall.
    // Only Hardcore (the original Hard) is meant to go past that line.
    const ArenaWorld hard(Difficulty::Hard, 1u);
    check((1.0f + hard.config().pairChance) / hard.config().minSpawnInterval < 2.0f, "Hard stays beatable with Q");
}

void testDopamineAudioAndQFeel() {
    ArenaWorld w(Difficulty::Medium, 9001u, GameMode::Classic);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(9001u);

    InputState idle{};

    // 1. Q Cast + Unified Single-Event Impact/Kill + Collateral Hitmarker + Enemy Micro-Hitstop!
    const Vec2 p = w.player().pos;
    w.spawnNpcAt(p + Vec2{110.0f, 0.0f}, 0.01f);
    w.spawnNpcAt(p + Vec2{116.0f, 12.0f}, 0.01f); // inside splash radius -> collateral x2!
    w.consumeAudioCues();
    check(w.tryCastQ(p + Vec2{140.0f, 0.0f}), "Q cast succeeds");
    check(w.player().qMuzzleTimer > 0.04f, "Q cast triggers muzzle flash timer");

    bool sawHitmarker = false, sawCollateral = false, sawClimaxPop = false, sawHitStop = false, sawExtraDeathSfx = false;
    for (int s = 0; s < 40; ++s) {
        w.step(1.0f / 60.0f, idle);
        for (const auto& dn : w.dyingNpcs()) {
            if (dn.hitStopTimer > 0.0f) sawHitStop = true;
        }
        for (const auto& c : w.consumeAudioCues()) {
            if (c.kind == AudioCueKind::QHitmarker && c.stepIndex == 1) sawHitmarker = true;
            if (c.kind == AudioCueKind::QCollateral) sawCollateral = true;
            if (c.kind == AudioCueKind::DeathClimaxPop) sawClimaxPop = true;
            if (c.kind == AudioCueKind::NpcDeath) sawExtraDeathSfx = true;
        }
    }
    check(sawHitmarker, "Q hit emits dedicated pentatonic AudioCueKind::QHitmarker");
    check(sawCollateral, "Q multi-hit emits AudioCueKind::QCollateral");
    check(sawHitStop, "Q kill triggers enemy-only micro-hitstop freeze");
    check(!sawClimaxPop && !sawExtraDeathSfx, "Q impact+kill is ONE single smooth event (no delayed climax pop or extra death layer)");

    // 2. Q 85ms Input Buffer fires seamlessly on frame 0 when Q comes off cooldown!
    w.reset(9001u);
    w.tryCastQ(p + Vec2{120.0f, 0.0f});
    while (w.player().qCooldownLeft > 0.055f) w.step(1.0f / 120.0f, idle);
    InputState bufIn{};
    bufIn.cursorWorld = p + Vec2{150.0f, 0.0f};
    bufIn.castQ = true;
    w.step(1.0f / 120.0f, bufIn);
    check(w.player().qBufferTimer > 0.0f, "Pressing Q within 85ms of ready queues input buffer");
    bufIn.castQ = false;
    for (int s = 0; s < 12; ++s) w.step(1.0f / 120.0f, bufIn);
    check(w.projectiles().size() >= 2u, "Buffered Q fires automatically as soon as cooldown hits 0");

    // 3. Near-Miss Dodge on E & F + Split E Origin/Dest + SkillReadyE!
    w.reset(9001u);
    w.spawnNpcAt(w.player().pos + Vec2{28.0f, 0.0f}, 0.01f);
    w.consumeAudioCues();
    check(w.tryCastE(w.player().pos + Vec2{-140.0f, 0.0f}), "E cast near enemy succeeds");
    bool sawEOrig = false, sawEDest = false, sawNearMiss = false;
    for (const auto& c : w.consumeAudioCues()) {
        if (c.kind == AudioCueKind::CastEOrigin) sawEOrig = true;
        if (c.kind == AudioCueKind::CastEDest) sawEDest = true;
        if (c.kind == AudioCueKind::NearMissDodge) sawNearMiss = true;
    }
    check(sawEOrig && sawEDest, "E blink emits split CastEOrigin and CastEDest cues");
    check(sawNearMiss, "Escaping an enemy <48u away emits NearMissDodge cue");

    bool sawReadyE = false;
    for (int s = 0; s < 260; ++s) {
        w.step(1.0f / 60.0f, idle);
        for (const auto& c : w.consumeAudioCues()) {
            if (c.kind == AudioCueKind::SkillReadyE) sawReadyE = true;
        }
    }
    check(sawReadyE, "E cooldown completion emits AudioCueKind::SkillReadyE");

    // 4. Classic R caps NpcDeath SFX <= 2 and emits UltWipeChoir on >=5 kills!
    w.reset(9001u);
    for (int i = 0; i < 8; ++i) {
        const float a = static_cast<float>(i) * 0.78f;
        w.spawnNpcAt(w.player().pos + Vec2{std::cos(a), std::sin(a)} * 95.0f, 5.0f);
    }
    w.consumeAudioCues();
    check(w.tryCastR(), "Classic R kills 8 NPCs");
    int deathSfxCount = 0;
    bool sawUltChoir = false;
    for (const auto& c : w.consumeAudioCues()) {
        if (c.kind == AudioCueKind::NpcDeath) ++deathSfxCount;
        if (c.kind == AudioCueKind::UltWipeChoir) sawUltChoir = true;
    }
    check(deathSfxCount <= 2, "Classic R caps NpcDeath voice spam to <=2");
    check(sawUltChoir, "Classic R killing >=5 enemies emits UltWipeChoir");

    // 5. PickupSpawn is separated from HeartSpawn; ShieldBreak is separated from ReviveExplosion!
    w.reset(9001u);
    w.consumeAudioCues();
    w.spawnPickup(PickupKind::GoldCoins, false);
    bool sawPickupSpawn = false, sawHeartSpawn = false;
    for (const auto& c : w.consumeAudioCues()) {
        if (c.kind == AudioCueKind::PickupSpawn) sawPickupSpawn = true;
        if (c.kind == AudioCueKind::HeartSpawn) sawHeartSpawn = true;
    }
    check(sawPickupSpawn && !sawHeartSpawn, "Regular pickups emit PickupSpawn, keeping HeartSpawn exclusive");

    w.setGodMode(false);
    w.spawnPickup(PickupKind::ArcaneShield, true);
    w.consumeAudioCues();
    w.spawnNpcAt(w.player().pos, 100.0f);
    w.step(1.0f / 60.0f, idle);
    bool sawShieldBreak = false, sawRevive = false;
    for (const auto& c : w.consumeAudioCues()) {
        if (c.kind == AudioCueKind::ShieldBreak) sawShieldBreak = true;
        if (c.kind == AudioCueKind::ReviveExplosion) sawRevive = true;
    }
    check(sawShieldBreak && !sawRevive, "ArcaneShield emits dedicated ShieldBreak instead of ReviveExplosion");
}

} // namespace

int main() {
    testNoRocks();
    testWasdAndMouseMovement();
    testFInstantFlashAndEUnchanged();
    testHeartEvery100AndReviveWithoutBuffs();
    testSkillshotStreakX2AndMissReset();
    testTripleQStreakCountsAnyBolt(GameMode::Classic);
    testTripleQStreakCountsAnyBolt(GameMode::ElectroCoop);
    testDistanceKmAndProratedFinalScore();
    testWaterSlowEvaporationAndWaterfallRefill();
    testGentlerLateGameCadence();
    testElectroCoopRainShortCircuitAndIdenticalEF();
    testSharedFloorObjectivesInMode(GameMode::Classic);
    testSharedFloorObjectivesInMode(GameMode::ElectroCoop);
    testBossSpawnsAtFiveHeartsInBothModes();
    testTwoBossesHaveDistinctMechanics();
    testBossSafeZoneReviveAndBlinkingInvuln();
    testCastigoReplacesFAndExecutesLast300Hp();
    testBossArrivesAtKillLimit();
    testDifficultyLevelsAreOrdered();
    testDopamineAudioAndQFeel();

    if (gFailures == 0) {
        std::cout << "ALL GAMEPLAY TESTS PASSED!\n";
        return 0;
    }
    std::cerr << gFailures << " gameplay test(s) failed.\n";
    return 1;
}
