#include "game/world.hpp"

#include <cmath>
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

void testHeartEvery50AndReviveWithoutBuffs() {
    ArenaWorld w(Difficulty::Medium, 99u);
    w.setAutoSpawn(false);
    w.reset(99u);

    check(w.nextHeartScore() == 50u, "First Heart milestone is 50 kills");

    // Spawn 50 NPCs around player and obliterate with R
    for (int i = 0; i < 50; ++i) {
        const float a = static_cast<float>(i) * 0.12f;
        w.spawnNpcAt(w.player().pos + Vec2{std::cos(a), std::sin(a)} * 90.0f, 10.0f);
    }
    check(w.tryCastR(), "R kills 50 NPCs");
    check(w.score() == 50u, "Score reaches 50");
    check(w.heartPickup().active, "Heart spawns immediately at 50 accumulated kills");
    check(w.nextHeartScore() == 100u, "Next Heart milestone advances to 100 kills");

    // Move player to pick up the Heart (via F/E blinks or stepping right onto it)
    const Vec2 hPos = w.heartPickup().pos;
    InputState in{};
    in.cursorWorld = hPos;
    in.rightClickPressed = true;
    for (int i = 0; i < 400 && w.heartPickup().active; ++i) {
        w.step(1.0f / 60.0f, in);
        in.rightClickPressed = false;
    }
    check(!w.heartPickup().active && w.extraLives() == 1, "Picking up Heart grants +1 extra life");

    // Expire any invuln and spawn an enemy directly on player to trigger Heart revive explosion!
    InputState idle{};
    for (int i = 0; i < 60; ++i) w.step(1.0f / 60.0f, idle);
    w.spawnNpcAt(w.player().pos, 100.0f);
    w.spawnNpcAt(w.player().pos + Vec2{180.0f, 0.0f}, 100.0f);
    w.consumeEvents();
    w.step(1.0f / 60.0f, idle);

    check(w.isAlive(), "Player survives fatal hit by consuming Heart extra life");
    check(w.extraLives() == 0, "Heart extra life is consumed on revive");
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
    check(w.currentSpawnInterval() >= 0.80f, "Late-game Medium spawn interval never drops below 0.82s floor");
    check(w.config().maxActiveNpcs == 12, "Medium max active NPC cap is reduced to 12");
}

} // namespace

int main() {
    testNoRocks();
    testWasdAndMouseMovement();
    testFInstantFlashAndEUnchanged();
    testHeartEvery50AndReviveWithoutBuffs();
    testWaterSlowEvaporationAndWaterfallRefill();
    testGentlerLateGameCadence();

    if (gFailures == 0) {
        std::cout << "ALL GAMEPLAY TESTS PASSED!\n";
        return 0;
    }
    std::cerr << gFailures << " gameplay test(s) failed.\n";
    return 1;
}
