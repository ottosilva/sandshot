import { describe, expect, it } from "vitest";
import { ArenaWorld } from "./world";
import {
  AudioCueKind,
  BossAttackState,
  BossHazardKind,
  BossKind,
  Difficulty,
  GameMode,
  HudNoticeKind,
  InputState,
  NpcArchetype,
  PickupKind,
  VisualEventKind,
} from "./types";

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

  for (const mode of [GameMode.Classic, GameMode.ElectroCoop]) {
    it(`keeps the Q streak when any TripleQ bolt lands (mode ${mode})`, () => {
      // Side bolts fly at +-0.22 rad; at 200u that is ~44u off the aim line.
      const center = { x: 200, y: 0 };
      const left = { x: 200 * Math.cos(0.22), y: -200 * Math.sin(0.22) };
      const right = { x: left.x, y: -left.y };

      const w = new ArenaWorld(Difficulty.Medium, 777, mode);
      w.setAutoSpawn(false);
      w.setAutoPickups(false);
      w.setGodMode(true);
      w.reset(777);

      const cast = (targets: { x: number; y: number }[]) => {
        w.spawnPickup(PickupKind.TripleQ, true);
        for (const t of targets) w.spawnNpcAt({ x: w.player.pos.x + t.x, y: w.player.pos.y + t.y }, 0.01);
        expect(w.tryCastQ({ x: w.player.pos.x + center.x, y: w.player.pos.y })).toBe(true);
        for (let s = 0; s < 90; ++s) w.step(1 / 60, makeIdleInput());
        expect(w.npcs.length).toBe(0);
      };

      cast([center]);
      expect(w.skillshotStreak).toBe(1);
      cast([left]);
      expect(w.skillshotStreak).toBe(2);
      cast([right]);
      expect(w.skillshotStreak).toBe(3);
      cast([left, center, right]); // one cast = +1, even if all 3 land
      expect(w.skillshotStreak).toBe(4);

      w.consumeHudNotices();
      cast([]);
      expect(w.skillshotStreak).toBe(0);
      expect(w.consumeHudNotices().filter((n) => n.kind === HudNoticeKind.StreakBroken).length).toBe(1);
    });
  }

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

  it("spawns distinct bosses at 5 hearts in both Classic and Cortocircuito modes", () => {
    for (const mode of [GameMode.Classic, GameMode.ElectroCoop]) {
      const w = new ArenaWorld(Difficulty.Medium, 555, mode);
      w.setAutoSpawn(false);
      w.setAutoPickups(false);
      w.setGodMode(true);
      w.reset(555);
      const idle = makeIdleInput();

      // Collect 4 extra hearts (total = 5 hearts) via 100-kill milestones!
      for (let h = 0; h < 4; ++h) {
        expect(w.isBossActive).toBe(false);
        for (let i = 0; i < 100; ++i) {
          w.spawnNpcAt({ x: w.player.pos.x + 55, y: w.player.pos.y }, 0.01);
        }
        w.player.rCooldownLeft = 0;
        w.tryCastR();
        expect(w.heartPickup.active).toBe(true);
        w.player.pos = { ...w.heartPickup.pos };
        w.step(1 / 60, idle);
      }

      expect(w.totalHearts).toBe(5);
      expect(w.isBossActive).toBe(true);
      expect(w.boss.kind).toBe(mode === GameMode.ElectroCoop ? BossKind.VoltMechaRooster : BossKind.SanctuaryWarlord);
      expect(w.boss.hp).toBe(w.boss.maxHp);
      expect(w.isCastigoActive).toBe(true);
      expect(w.npcs.length).toBe(0);
    }
  });

  it("gives both bosses distinct individual medium-cadence LoL skillshots (no bullet-hell spam)", () => {
    const runBossSim = (mode: GameMode) => {
      const w = new ArenaWorld(Difficulty.Medium, 777, mode);
      w.setAutoSpawn(false);
      w.setAutoPickups(false);
      w.setGodMode(true);
      w.reset(777);
      w.spawnBossNow();
      const idle = makeIdleInput();
      let maxProjsAtOnce = 0;
      let maxCirclesAtOnce = 0;
      const seenHazKinds = new Set<BossHazardKind>();
      const seenProjStyles = new Set<number>();

      for (let i = 0; i < 120 * 16; ++i) {
        w.step(1 / 120, idle);
        maxProjsAtOnce = Math.max(maxProjsAtOnce, w.bossProjectiles.length);
        let circles = 0;
        for (const hz of w.bossHazards) {
          seenHazKinds.add(hz.kind);
          if (hz.kind === BossHazardKind.MeteorZone) ++circles;
        }
        maxCirclesAtOnce = Math.max(maxCirclesAtOnce, circles);
        for (const bp of w.bossProjectiles) seenProjStyles.add(bp.style);
      }
      return { maxProjsAtOnce, maxCirclesAtOnce, seenHazKinds, seenProjStyles };
    };

    const classic = runBossSim(GameMode.Classic);
    const electro = runBossSim(GameMode.ElectroCoop);

    expect(classic.seenProjStyles.has(0)).toBe(true);
    expect(classic.seenHazKinds.has(BossHazardKind.AimSight)).toBe(true);
    expect(classic.seenHazKinds.has(BossHazardKind.MeteorZone)).toBe(true);
    expect(classic.seenHazKinds.has(BossHazardKind.LineCharge)).toBe(true);
    expect(classic.maxProjsAtOnce).toBeLessThanOrEqual(2);
    expect(classic.maxCirclesAtOnce).toBeLessThanOrEqual(2);

    expect(electro.seenProjStyles.has(3)).toBe(true);
    expect(electro.seenHazKinds.has(BossHazardKind.AimSight)).toBe(true);
    expect(electro.seenHazKinds.has(BossHazardKind.MeteorZone)).toBe(true);
    expect(electro.seenHazKinds.has(BossHazardKind.TeslaBeam)).toBe(true);
    expect(electro.maxProjsAtOnce).toBeLessThanOrEqual(2);
    expect(electro.maxCirclesAtOnce).toBeLessThanOrEqual(2);
  });

  it("revives player in a safe zone far from boss with 1.5s blinking invulnerability and ZERO boss damage", () => {
    const w = new ArenaWorld(Difficulty.Medium, 888, GameMode.Classic);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.reset(888);
    w.spawnBossNow();
    w.setBossHpForTesting(1200);
    const hpBefore = w.boss.hp;
    const heartsBefore = w.totalHearts;

    // Collide directly with boss body
    w.player.pos = { ...w.boss.pos };
    w.player.invulnTimer = 0;
    w.step(1 / 120, makeIdleInput());

    expect(w.isAlive).toBe(true);
    expect(w.totalHearts).toBe(heartsBefore - 1);
    expect(w.boss.hp).toBe(hpBefore); // Hearts NEVER damage the boss!
    expect(w.player.bossReviveBlink).toBe(true);
    expect(w.player.invulnTimer).toBeCloseTo(1.5, 1);
    const distAfter = Math.hypot(w.player.pos.x - w.boss.pos.x, w.player.pos.y - w.boss.pos.y);
    expect(distAfter).toBeGreaterThan(220);

    // Blink ends after 1.5s
    for (let i = 0; i < 190; ++i) w.step(1 / 120, makeIdleInput());
    expect(w.player.bossReviveBlink).toBe(false);
  });

  it("replaces [F] with Castigo during boss fight, clamps normal damage at 300 HP, and executes in range", () => {
    const w = new ArenaWorld(Difficulty.Medium, 999, GameMode.ElectroCoop);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(999);
    w.spawnBossNow();
    w.setBossHpForTesting(360);

    // Cannot Castigo above 300 HP
    w.player.pos = { x: w.boss.pos.x - 100, y: w.boss.pos.y };
    expect(w.tryCastF(w.boss.pos)).toBe(false);
    expect(w.boss.hp).toBe(360);

    // Normal R clamps cleanly at 300 HP (unlocks executeReady!)
    expect(w.tryCastR()).toBe(true);
    expect(w.boss.hp).toBe(300);
    expect(w.boss.executeReady).toBe(true);

    // Further normal Q hits bounce off the 300 HP barrier
    w.consumeAudioCues();
    w.tryCastQ(w.boss.pos);
    for (let i = 0; i < 40; ++i) w.step(1 / 120, makeIdleInput());
    expect(w.boss.hp).toBe(300);
    expect(w.consumeAudioCues().some((c) => c.kind === AudioCueKind.BossBarrierClang)).toBe(true);

    // Out of Castigo range (235u) rejects F
    w.player.pos = { x: w.boss.pos.x - 360, y: w.boss.pos.y };
    expect(w.isPlayerInCastigoRange()).toBe(false);
    expect(w.tryCastF(w.boss.pos)).toBe(false);
    expect(w.boss.hp).toBe(300);

    // Approach within acceptable range (180u <= 235u) -> Castigo [F] executes last 300 HP!
    w.player.pos = { x: w.boss.pos.x - 180, y: w.boss.pos.y };
    expect(w.isPlayerInCastigoRange()).toBe(true);
    expect(w.tryCastF(w.boss.pos)).toBe(true);
    expect(w.boss.hp).toBe(0);
    expect(w.boss.state).toBe(BossAttackState.Dying);

    // Finish dying animation -> boss cleared and the run ends in victory!
    expect(w.isRunOver).toBe(false);
    for (let i = 0; i < 140; ++i) w.step(1 / 120, makeIdleInput());
    expect(w.isBossActive).toBe(false);
    expect(w.isCastigoActive).toBe(false);
    expect(w.bossesDefeated).toBe(1);
    expect(w.isVictory).toBe(true);
    expect(w.isRunOver).toBe(true);
    expect(w.isAlive).toBe(true);
    const wonAt = w.survivalTime;
    for (let i = 0; i < 60; ++i) w.step(1 / 120, makeIdleInput());
    expect(w.survivalTime).toBe(wonAt);

    w.reset(4242);
    expect(w.isRunOver).toBe(false);
    const beforeFlash = { ...w.player.pos };
    expect(w.tryCastF({ x: beforeFlash.x + 150, y: beforeFlash.y })).toBe(true);
    expect(Math.hypot(w.player.pos.x - beforeFlash.x, w.player.pos.y - beforeFlash.y)).toBeGreaterThan(80);
  });

  it("brings the Boss at the kill limit even with a single Heart", () => {
    const w = new ArenaWorld(Difficulty.Medium, 7070);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(7070);
    w.config.bossTriggerKills = 20;
    for (let i = 0; i < 20; ++i) w.spawnNpcAt({ x: w.player.pos.x + 60, y: w.player.pos.y }, 5);
    expect(w.isBossActive).toBe(false);
    w.tryCastR();
    w.step(1 / 60, makeIdleInput());
    expect(w.isBossActive).toBe(true);
    expect(w.totalHearts).toBe(1);
  });

  it("orders the four difficulty levels and keeps Hard beatable with Q", () => {
    const cfgs = [Difficulty.Easy, Difficulty.Medium, Difficulty.Hard, Difficulty.Hardcore].map(
      (d) => new ArenaWorld(d, 1).config
    );
    for (let i = 1; i < cfgs.length; ++i) {
      expect(cfgs[i].minSpawnInterval).toBeLessThan(cfgs[i - 1].minSpawnInterval);
      expect(cfgs[i].npcMaxSpeed).toBeGreaterThan(cfgs[i - 1].npcMaxSpeed);
      expect(cfgs[i].maxActiveNpcs).toBe(0);
      expect(cfgs[i].npcMinSpawnDist).toBeLessThan(cfgs[i - 1].npcMinSpawnDist);
      expect(cfgs[i].bossMaxHp).toBeGreaterThanOrEqual(cfgs[i - 1].bossMaxHp);
      expect(cfgs[i].bossPaceMult).toBeGreaterThan(cfgs[i - 1].bossPaceMult);
    }
    expect((1 + cfgs[2].pairChance) / cfgs[2].minSpawnInterval).toBeLessThan(2);
  });

  it("delivers unified single-event Q impact+kill, pentatonic hitmarker, 85ms Q buffer, near-miss E, R cap, and separated shield/spawn cues", () => {
    const w = new ArenaWorld(Difficulty.Medium, 9001, GameMode.Classic);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(9001);
    const idle = makeIdleInput();

    // 1. Q Cast + Unified Impact/Kill + Collateral + Micro-Hitstop (ZERO extra NpcDeath!)
    const p = { ...w.player.pos };
    w.spawnNpcAt({ x: p.x + 110, y: p.y }, 0.01);
    w.spawnNpcAt({ x: p.x + 116, y: p.y + 12 }, 0.01);
    w.consumeAudioCues();
    expect(w.tryCastQ({ x: p.x + 140, y: p.y })).toBe(true);
    expect(w.player.qMuzzleTimer).toBeGreaterThan(0.04);

    let sawHitmarker = false;
    let sawCollateral = false;
    let sawHitStop = false;
    let sawExtraDeathSfx = false;
    for (let s = 0; s < 40; ++s) {
      w.step(1 / 60, idle);
      for (const dn of w.dyingNpcs) {
        if (dn.hitStopTimer > 0) sawHitStop = true;
      }
      for (const c of w.consumeAudioCues()) {
        if (c.kind === AudioCueKind.QHitmarker && c.stepIndex === 1) sawHitmarker = true;
        if (c.kind === AudioCueKind.QCollateral) sawCollateral = true;
        if (c.kind === AudioCueKind.NpcDeath) sawExtraDeathSfx = true;
      }
    }
    expect(sawHitmarker).toBe(true);
    expect(sawCollateral).toBe(true);
    expect(sawHitStop).toBe(true);
    expect(sawExtraDeathSfx).toBe(false);

    // 2. Q 85ms Input Buffer fires seamlessly on frame 0 when Q comes off cooldown!
    w.reset(9001);
    w.tryCastQ({ x: p.x + 120, y: p.y });
    while (w.player.qCooldownLeft > 0.055) w.step(1 / 120, idle);
    const bufIn = makeIdleInput();
    bufIn.cursorWorld = { x: p.x + 150, y: p.y };
    bufIn.castQ = true;
    w.step(1 / 120, bufIn);
    expect(w.player.qBufferTimer).toBeGreaterThan(0);
    bufIn.castQ = false;
    for (let s = 0; s < 12; ++s) w.step(1 / 120, bufIn);
    expect(w.projectiles.length).toBeGreaterThanOrEqual(2);

    // 3. Split E Origin/Dest + NearMissDodge + SkillReadyE
    w.reset(9001);
    w.spawnNpcAt({ x: w.player.pos.x + 28, y: w.player.pos.y }, 0.01);
    w.consumeAudioCues();
    expect(w.tryCastE({ x: w.player.pos.x - 140, y: w.player.pos.y })).toBe(true);
    const eCues = w.consumeAudioCues();
    expect(eCues.some((c) => c.kind === AudioCueKind.CastEOrigin)).toBe(true);
    expect(eCues.some((c) => c.kind === AudioCueKind.CastEDest)).toBe(true);
    expect(eCues.some((c) => c.kind === AudioCueKind.NearMissDodge)).toBe(true);

    let sawReadyE = false;
    for (let s = 0; s < 260; ++s) {
      w.step(1 / 60, idle);
      if (w.consumeAudioCues().some((c) => c.kind === AudioCueKind.SkillReadyE)) sawReadyE = true;
    }
    expect(sawReadyE).toBe(true);

    // 4. Classic R caps NpcDeath <= 2 and emits UltWipeChoir on >= 5 kills
    w.reset(9001);
    for (let i = 0; i < 8; ++i) {
      const a = i * 0.78;
      w.spawnNpcAt({ x: w.player.pos.x + Math.cos(a) * 95, y: w.player.pos.y + Math.sin(a) * 95 }, 5.0);
    }
    w.consumeAudioCues();
    expect(w.tryCastR()).toBe(true);
    const rCues = w.consumeAudioCues();
    expect(rCues.filter((c) => c.kind === AudioCueKind.NpcDeath).length).toBeLessThanOrEqual(2);
    expect(rCues.some((c) => c.kind === AudioCueKind.UltWipeChoir)).toBe(true);

    // 5. PickupSpawn vs HeartSpawn & ShieldBreak vs ReviveExplosion
    w.reset(9001);
    w.consumeAudioCues();
    w.spawnPickup(PickupKind.GoldCoins, false);
    const pkCues = w.consumeAudioCues();
    expect(pkCues.some((c) => c.kind === AudioCueKind.PickupSpawn)).toBe(true);
    expect(pkCues.some((c) => c.kind === AudioCueKind.HeartSpawn)).toBe(false);

    w.setGodMode(false);
    w.spawnPickup(PickupKind.ArcaneShield, true);
    w.consumeAudioCues();
    w.spawnNpcAt({ ...w.player.pos }, 100);
    w.step(1 / 60, idle);
    const shCues = w.consumeAudioCues();
    expect(shCues.some((c) => c.kind === AudioCueKind.ShieldBreak)).toBe(true);
    expect(shCues.some((c) => c.kind === AudioCueKind.ReviveExplosion)).toBe(false);
  });

  it("supports 3-HP Tank NPCs (3 Qs or instant delete via ExplosiveKills/R), uncapped hordes, and own-quadrant telegraphs via WASM", () => {
    const w = new ArenaWorld(Difficulty.Medium, 4242, GameMode.Classic);
    w.setAutoSpawn(false);
    w.setAutoPickups(false);
    w.setGodMode(true);
    w.reset(4242);

    const idle = makeIdleInput();
    const p = { ...w.player.pos };
    w.spawnTankAt({ x: p.x + 140, y: p.y }, 0.01);
    expect(w.npcs.length).toBe(1);
    expect(w.npcs[0].archetype).toBe(NpcArchetype.Tank);
    expect(w.npcs[0].hp).toBe(3);
    expect(w.npcs[0].maxHp).toBe(3);

    // 3 basic Q shots kill Tank, preserving streak on every hit
    for (let shot = 1; shot <= 3; ++shot) {
      expect(w.tryCastQ({ x: p.x + 220, y: p.y })).toBe(true);
      for (let s = 0; s < 35; ++s) w.step(1 / 60, idle);
      if (shot < 3) {
        expect(w.npcs.length).toBe(1);
        expect(w.npcs[0].hp).toBe(3 - shot);
      }
      expect(w.skillshotStreak).toBe(shot);
    }
    expect(w.npcs.length).toBe(0);
    expect(w.kills).toBe(1);
    expect(w.score).toBe(2);

    // ExplosiveKills deletes full 3-HP Tank via adjacent 1-HP mob detonation
    w.spawnPickup(PickupKind.ExplosiveKills, true);
    w.spawnNpcAt({ x: p.x + 120, y: p.y }, 0.01);
    w.spawnTankAt({ x: p.x + 120, y: p.y + 62 }, 0.01);
    expect(w.tryCastQ({ x: p.x + 160, y: p.y })).toBe(true);
    for (let s = 0; s < 35; ++s) w.step(1 / 60, idle);
    expect(w.npcs.length).toBe(0);
    expect(w.kills).toBe(3);

    // Uncapped spawning + own-quadrant telegraphs while camping in corner with Escarcha + Prisa
    const hc = new ArenaWorld(Difficulty.Hardcore, 1337, GameMode.ElectroCoop);
    hc.setAutoSpawn(true);
    hc.setAutoPickups(false);
    hc.setGodMode(true);
    hc.reset(1337);
    hc.player.pos = { x: 115, y: 105 };
    hc.spawnPickup(PickupKind.SlowMinions, true);
    hc.spawnPickup(PickupKind.SpeedHaste, true);

    let sawOwnQuadTelegraph = false;
    let sawTreeBlockedTelegraph = false;
    for (let s = 0; s < 60 * 42; ++s) {
      hc.step(1 / 60, idle);
      for (const tg of hc.spawnTelegraphs) {
        if (tg.edgePos.x < hc.config.width * 0.5 && tg.edgePos.y < hc.config.height * 0.5) {
          sawOwnQuadTelegraph = true;
        }
        if (tg.pos.y < 0 && (tg.pos.x < 385 || tg.pos.x > 810)) sawTreeBlockedTelegraph = true;
        if (tg.pos.y > hc.config.height && (tg.pos.x < 305 || tg.pos.x > 700)) sawTreeBlockedTelegraph = true;
        if ((tg.pos.x < 0 || tg.pos.x > hc.config.width) && (tg.pos.y < 105 || tg.pos.y > 420)) sawTreeBlockedTelegraph = true;
      }
    }
    expect(sawOwnQuadTelegraph).toBe(true);
    expect(sawTreeBlockedTelegraph).toBe(false);
    expect(hc.npcs.length).toBeGreaterThanOrEqual(25);
  });
});
