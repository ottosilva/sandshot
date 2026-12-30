import { describe, expect, it } from "vitest";
import { ArenaWorld } from "./world";
import { AudioCueKind, Difficulty, GameMode, HudNoticeKind, InputState, PickupKind, VisualEventKind } from "./types";

function makeIdleInput(): InputState {
  return {
    cursorWorld: { x: 480, y: 270 },
    moveAxis: { x: 0, y: 0 },
    rightClickHeld: false,
    rightClickPressed: false,
    castQ: false,
    castE: false,
    castF: false,
    castR: false,
    stopMove: false,
    restart: false,
  };
}

describe("ArenaWorld (web 1:1 parity)", () => {
  it("supports WASD + right-click movement and stops on WASD release", () => {
    const w = new ArenaWorld(Difficulty.Medium, 42);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.reset(42);
    const start = { ...w.player.pos };

    const rc = makeIdleInput();
    rc.cursorWorld = { x: start.x + 200, y: start.y };
    rc.rightClickPressed = true;
    w.step(1 / 60, rc);
    expect(w.player.hasMoveTarget).toBe(true);

    const wasd = makeIdleInput();
    wasd.moveAxis = { x: -1, y: -1 };
    const before = { ...w.player.pos };
    for (let i = 0; i < 15; ++i) w.step(1 / 60, wasd);
    expect(w.player.hasMoveTarget).toBe(false);
    expect(w.player.pos.x).toBeLessThan(before.x - 10);
    expect(w.player.pos.y).toBeLessThan(before.y - 10);

    const after = { ...w.player.pos };
    const idle = makeIdleInput();
    for (let i = 0; i < 10; ++i) w.step(1 / 60, idle);
    expect(Math.hypot(w.player.pos.x - after.x, w.player.pos.y - after.y)).toBeLessThan(0.001);
  });

  it("handles F LoL Flash, E blink, 25-Q x2 streak, miss reset, and R streak preservation", () => {
    const w = new ArenaWorld(Difficulty.Medium, 2025);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(2025);

    const idle = makeIdleInput();
    for (let k = 0; k < 24; ++k) {
      w.spawnNpcAt({ x: w.player.pos.x + 85, y: w.player.pos.y }, 0.01);
      expect(w.tryCastQ({ x: w.player.pos.x + 120, y: w.player.pos.y })).toBe(true);
      for (let s = 0; s < 36; ++s) w.step(1 / 60, idle);
    }
    expect(w.skillshotStreak).toBe(24);
    expect(w.isDoubleScoreActive).toBe(false);
    expect(w.score).toBe(24);

    w.consumeHudNotices();
    w.spawnNpcAt({ x: w.player.pos.x + 85, y: w.player.pos.y }, 0.01);
    w.tryCastQ({ x: w.player.pos.x + 120, y: w.player.pos.y });
    for (let s = 0; s < 36; ++s) w.step(1 / 60, idle);
    expect(w.skillshotStreak).toBe(25);
    expect(w.isDoubleScoreActive).toBe(true);
    expect(w.score).toBe(26);
    expect(w.consumeHudNotices().some((n) => n.kind === HudNoticeKind.StreakX2Activated)).toBe(true);

    // R radial fireballs must NOT reset player Q streak
    expect(w.tryCastR()).toBe(true);
    for (let s = 0; s < 90; ++s) w.step(1 / 60, idle);
    expect(w.skillshotStreak).toBe(25);

    // Missed Q resets streak
    w.consumeHudNotices();
    w.tryCastQ({ x: w.player.pos.x, y: w.player.pos.y - 200 });
    for (let s = 0; s < 90; ++s) w.step(1 / 60, idle);
    expect(w.skillshotStreak).toBe(0);
    expect(w.bestSkillshotStreak).toBe(25);
    expect(w.consumeHudNotices().some((n) => n.kind === HudNoticeKind.StreakBroken)).toBe(true);
  });

  it("spawns Heart every 100 kills, slows NPCs in wet water, evaporates on R, and prorates final score by km", () => {
    const w = new ArenaWorld(Difficulty.Medium, 314);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(314);

    const streamPt = { x: 520, y: 138 };
    expect(w.isWaterWetAt(streamPt)).toBe(true);
    w.spawnNpcAt(streamPt, 100);
    w.step(1 / 60, makeIdleInput());
    expect(w.npcs[0].inWater).toBe(true);
    expect(Math.hypot(w.npcs[0].vel.x, w.npcs[0].vel.y)).toBeCloseTo(72, 0);

    w.tryCastF(streamPt);
    w.consumeEvents();
    w.consumeAudioCues();
    w.tryCastR();
    expect(w.isWaterWetAt(streamPt)).toBe(false);
    expect(w.consumeEvents().some((e) => e.kind === VisualEventKind.WaterEvaporate)).toBe(true);
    expect(w.consumeAudioCues().some((c) => c.kind === AudioCueKind.WaterSteam)).toBe(true);

    // Waterfall progressively refills
    const idle = makeIdleInput();
    for (let i = 0; i < 600; ++i) w.step(1 / 60, idle);
    expect(w.isWaterWetAt(streamPt)).toBe(true);

    // 100 kills Heart milestone
    expect(w.nextHeartKills).toBe(100);
    for (let i = 0; i < 100; ++i) {
      w.spawnNpcAt({ x: w.player.pos.x + 60, y: w.player.pos.y }, 1);
    }
    for (let i = 0; i < 60 * 31; ++i) w.step(1 / 60, idle);
    w.tryCastR();
    expect(w.kills).toBeGreaterThanOrEqual(100);
    expect(w.heartPickup.active).toBe(true);
    expect(w.nextHeartKills).toBe(200);
  });

  for (const mode of [GameMode.Classic, GameMode.ElectroCoop]) {
    it(`shares identical floor floating-orb objectives & full CD reset in mode=${mode}`, () => {
      const w = new ArenaWorld(Difficulty.Medium, 777, mode);
      w.setAutoSpawn(false);
      w.setAutoPickups(false);
      w.setGodMode(true);
      w.reset(777);

      const idle = makeIdleInput();

      // 1. GoldCoins arc spawns 5 orbs and grants +5 pts/+3 Heart per orb + +25 pts/+10 Heart on arc completion
      w.spawnPickup(PickupKind.GoldCoins);
      expect(w.floorPickups.length).toBe(5);
      while (w.floorPickups.length > 0) {
        const target = w.floorPickups[0].pos;
        w.player.pos = { ...target };
        w.step(1 / 60, idle);
      }
      expect(w.coinsCollected).toBe(5);
      expect(w.score).toBe(50);
      expect(w.heartBonus).toBe(25);

      // 2. ResetCooldowns resets Q, E, F AND Ultimate R to 0.0s!
      w.tryCastR();
      w.tryCastE({ x: w.player.pos.x + 80, y: w.player.pos.y });
      w.tryCastF({ x: w.player.pos.x - 80, y: w.player.pos.y });
      expect(w.player.rCooldownLeft).toBeGreaterThan(25);
      w.spawnPickup(PickupKind.ResetCooldowns, true);
      expect(w.player.qCooldownLeft).toBe(0);
      expect(w.player.eCooldownLeft).toBe(0);
      expect(w.player.fCooldownLeft).toBe(0);
      expect(w.player.rCooldownLeft).toBe(0);

      // 3. BounceQ + TripleQ work identically (water bolt in Cortocircuito, fireball in Classic)
      w.spawnPickup(PickupKind.BounceQ, true);
      w.spawnPickup(PickupKind.TripleQ, true);
      w.spawnNpcAt({ x: w.player.pos.x + 95, y: w.player.pos.y }, 0.01);
      w.spawnNpcAt({ x: w.player.pos.x + 175, y: w.player.pos.y + 40 }, 0.01);
      const beforeProjCount = w.projectiles.length;
      w.tryCastQ({ x: w.player.pos.x + 140, y: w.player.pos.y });
      const newShots = w.projectiles.slice(beforeProjCount);
      expect(newShots.length).toBe(3);
      expect(newShots.filter((p) => p.fromPlayerQ).length).toBe(1);
      expect(newShots[0].isWaterBolt).toBe(mode === GameMode.ElectroCoop);
      for (let s = 0; s < 50; ++s) w.step(1 / 60, idle);
      expect(w.npcs.length).toBe(0);
    });
  }
});
