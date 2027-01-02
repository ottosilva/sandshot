// Thin TypeScript façade backed 100% by the compiled Blood WebAssembly gameplay core (`packages/game`).
// Single source of truth for desktop (native Blood) and web (Blood WASM)!

import {
  ActiveBuffs,
  ArenaConfig,
  AudioCue,
  AudioCueKind,
  BossAttackState,
  BossHazard,
  BossHazardKind,
  BossKind,
  BossProjectile,
  BossState,
  Difficulty,
  DyingNpc,
  FinalScoreBreakdown,
  FloorPickup,
  GameMode,
  HeartPickup,
  HudNotice,
  HudNoticeKind,
  InputState,
  LightningArc,
  Npc,
  NpcArchetype,
  PickupBurst,
  PickupGroup,
  PickupKind,
  Player,
  Projectile,
  PursuitRole,
  RainZone,
  SpawnTelegraph,
  Vec2,
  VisualEvent,
  VisualEventKind,
  createDefaultConfig,
} from "./types";
import { BloodWasmRuntime, getBloodWasmSync } from "./wasmBridge";

// Maps Blood contiguous AudioCueKind (0..50) -> Web AudioCueKind enum values
const BLOOD_TO_WEB_AUDIO_CUE: readonly AudioCueKind[] = [
  AudioCueKind.CastQ,              // 0
  AudioCueKind.CastRainQ,          // 1
  AudioCueKind.QHitmarker,         // 2
  AudioCueKind.QCollateral,        // 3
  AudioCueKind.FireballImpact,     // 4
  AudioCueKind.NpcDeath,           // 5
  AudioCueKind.NpcDeath,           // 6 DeathClimaxPop -> closest web cue
  AudioCueKind.ShortCircuitBlast,  // 7
  AudioCueKind.RicochetQ,          // 8
  AudioCueKind.TripleQFan,         // 9
  AudioCueKind.StreakMilestone,    // 10
  AudioCueKind.StreakOverdriveX2,  // 11
  AudioCueKind.StreakBroken,       // 12
  AudioCueKind.CastEOrigin,        // 13
  AudioCueKind.CastEDest,          // 14
  AudioCueKind.CastF,              // 15
  AudioCueKind.NearMissDodge,      // 16
  AudioCueKind.CastR,              // 17
  AudioCueKind.CastStormR,         // 18
  AudioCueKind.WaterSteam,         // 19
  AudioCueKind.UltWipeChoir,       // 20
  AudioCueKind.CooldownDeny,       // 21
  AudioCueKind.SkillReadyE,        // 22
  AudioCueKind.SkillReadyF,        // 23
  AudioCueKind.SkillReadyR,        // 24
  AudioCueKind.CoinStep,           // 25
  AudioCueKind.CoinArcJackpot,     // 26
  AudioCueKind.PickupSpawn,        // 27
  AudioCueKind.PickupTreasure,     // 28
  AudioCueKind.PickupAttack,       // 29
  AudioCueKind.PickupControl,      // 30
  AudioCueKind.PickupTempo,        // 31
  AudioCueKind.BuffExpire,         // 32
  AudioCueKind.ShieldBreak,        // 33
  AudioCueKind.HeartSpawn,         // 34
  AudioCueKind.HeartPickup,        // 35
  AudioCueKind.ReviveExplosion,    // 36
  AudioCueKind.BossSpawn,          // 37
  AudioCueKind.BossTelegraph,      // 38
  AudioCueKind.BossAttack,         // 39
  AudioCueKind.BossBarrierClang,   // 40
  AudioCueKind.CastigoSmite,       // 41
  AudioCueKind.BossDefeated,       // 42
  AudioCueKind.MoveClick,          // 43
  AudioCueKind.StopBrake,          // 44
  AudioCueKind.WaterStep,          // 45
  AudioCueKind.PlayerDefeated,     // 46
  AudioCueKind.UiClick,            // 47 UiHover
  AudioCueKind.UiClick,            // 48 UiClick
  AudioCueKind.ScoreTallyTick,     // 49
  AudioCueKind.NewRecordFanfare,   // 50
];

const textDecoder = new TextDecoder();

class BinReader {
  private off: number;
  constructor(private readonly dv: DataView, private readonly u8: Uint8Array, baseOffset: number) {
    this.off = baseOffset;
  }
  u32(): number {
    const v = this.dv.getUint32(this.off, true);
    this.off += 4;
    return v;
  }
  i32(): number {
    const v = this.dv.getInt32(this.off, true);
    this.off += 4;
    return v;
  }
  f32(): number {
    const v = this.dv.getFloat32(this.off, true);
    this.off += 4;
    return v;
  }
  bool(): boolean {
    return this.u32() !== 0;
  }
  vec2(): Vec2 {
    return { x: this.f32(), y: this.f32() };
  }
  str(): string {
    const len = this.u32();
    const s = textDecoder.decode(this.u8.subarray(this.off, this.off + len));
    this.off += len;
    return s;
  }
}

export function evalWaterSdfCpu(a: Vec2): number {
  const rt = getBloodWasmSync();
  return rt.exports.sand_eval_water_sdf(a.x, a.y);
}

export class ArenaWorld {
  private readonly rt: BloodWasmRuntime;
  private handle: bigint;

  private m_gameMode: GameMode = GameMode.Classic;
  private m_difficulty: Difficulty = Difficulty.Medium;
  private m_config: ArenaConfig = createDefaultConfig();
  private m_player: Player;
  private m_npcs: Npc[] = [];
  private m_dyingNpcs: DyingNpc[] = [];
  private m_spawnTelegraphs: SpawnTelegraph[] = [];
  private m_projectiles: Projectile[] = [];
  private m_rainZones: RainZone[] = [];
  private m_lightningArcs: LightningArc[] = [];
  private m_floorPickups: FloorPickup[] = [];
  private m_pickupBursts: PickupBurst[] = [];
  private m_bossProjectiles: BossProjectile[] = [];
  private m_bossHazards: BossHazard[] = [];
  private m_heart: HeartPickup = { active: false, pos: { x: 480, y: 270 }, radius: 28, age: 0, shimmerAccum: 0 };
  private m_boss: BossState;
  private m_buffs: ActiveBuffs = {
    slowMinionsTimer: 0, bounceQTimer: 0, rapidQTimer: 0, tripleQTimer: 0,
    speedHasteTimer: 0, explosiveKillsTimer: 0, hasShield: false, shieldTimer: 0,
  };
  private m_finalScore: FinalScoreBreakdown = {
    kills: 0, combatScore: 0, bestStreak: 0, streakBonus: 0,
    distanceKm: 0, activeMoveRatio: 0, mobilityMultiplier: 1, finalScore: 0,
  };

  private m_alive = true;
  private m_victory = false;
  private m_isRunOver = false;
  private m_isBossActive = false;
  private m_isCastigoActive = false;
  private m_isDoubleScoreActive = false;
  private m_autoSpawn = true;
  private m_godMode = false;
  private m_autoPickups = true;
  private m_totalHearts = 1;
  private m_kills = 0;
  private m_heartBonus = 0;
  private m_nextHeartKills = 100;
  private m_heartProgressMod = 0;
  private m_skillshotStreak = 0;
  private m_bestSkillshotStreak = 0;
  private m_score = 0;
  private m_bestScore = 0;
  private m_coinsCollected = 0;
  private m_bossesDefeated = 0;
  private m_survivalTime = 0;
  private m_distanceKm = 0;
  private m_effectiveQCooldown = 0.5;
  private m_screenShake = 0;
  private m_cameraKick: Vec2 = { x: 0, y: 0 };

  // Purely visual cast pose tracking for WebGL sprite atlas
  private m_castSkill = 0;
  private m_castDuration = 0.18;

  constructor(diff: Difficulty = Difficulty.Medium, seed = 0, mode: GameMode = GameMode.Classic) {
    this.rt = getBloodWasmSync();
    this.handle = this.rt.exports.sand_world_new(diff, seed >>> 0, mode);
    this.m_player = {
      pos: { x: 460.8, y: 270 }, prevPos: { x: 460.8, y: 270 }, moveTarget: { x: 460.8, y: 270 },
      facing: { x: 1, y: 0 }, hasMoveTarget: false, radius: 13.5, animPhase: 0, castAnimTimer: 0,
      castSkill: 0, castDuration: 0.18, invulnTimer: 0, bossReviveBlink: false, footstepAccum: 0,
      moveMarkerTimer: 0, moveMarkerPos: { x: 460.8, y: 270 }, flashGhostPos: { x: 460.8, y: 270 },
      flashGhostTimer: 0, lolFlashOriginPos: { x: 460.8, y: 270 }, lolFlashDestPos: { x: 460.8, y: 270 },
      lolFlashTimer: 0, chaosRingPos: { x: 460.8, y: 270 }, chaosRingTimer: 0, revivePos: { x: 460.8, y: 270 },
      reviveAnimTimer: 0, heartGrabPos: { x: 460.8, y: 270 }, heartGrabAnimTimer: 0,
      qCooldownLeft: 0, eCooldownLeft: 0, fCooldownLeft: 0, rCooldownLeft: 0,
      qMuzzlePos: { x: 460.8, y: 270 }, qMuzzleDir: { x: 1, y: 0 }, qMuzzleTimer: 0,
      qBufferTimer: 0, qBufferTarget: { x: 460.8, y: 270 }, waterStepAccum: 0,
      cooldownDenyQuietTimer: 0, prevECooldown: 0, prevFCooldown: 0, prevRCooldown: 0,
    };
    this.m_boss = {
      active: false, kind: BossKind.None, state: BossAttackState.IdleMove,
      pos: { x: 480, y: 155 }, vel: { x: 0, y: 0 }, facing: { x: 0, y: 1 }, dashTarget: { x: 480, y: 270 },
      radius: 30, hp: 1500, maxHp: 1500, displayHp: 1500, animPhase: 0, stateTimer: 0, subTimer: 0,
      hitFlash: 0, castigoBeamTimer: 0, castigoBeamPos: { x: 480, y: 155 }, castigoDenyFlash: 0,
      patternIndex: 0, subStep: 0, tier: 1, beamSign: 1, phase2: false, executeReady: false,
    };
    this.syncFromWasm();
  }

  dispose(): void {
    if (this.handle !== 0n) {
      this.rt.exports.sand_world_free(this.handle);
      this.handle = 0n;
    }
  }

  private pushOverridesToWasm(): void {
    this.rt.exports.sand_world_push_overrides(
      this.handle,
      this.m_player.pos.x,
      this.m_player.pos.y,
      this.m_player.invulnTimer,
      this.m_player.qCooldownLeft,
      this.m_player.rCooldownLeft,
      this.m_config.bossTriggerKills >>> 0,
    );
  }

  private syncFromWasm(): void {
    const ex = this.rt.exports;
    ex.sand_world_sync_snapshot(this.handle, this.rt.scratchPtr, this.rt.scratchSize);
    const r = new BinReader(this.rt.view(), this.rt.bytes(), this.rt.scratchPtr);

    this.m_gameMode = r.u32() as GameMode;
    this.m_difficulty = r.i32() as Difficulty;
    this.m_alive = r.bool();
    this.m_victory = r.bool();
    this.m_isRunOver = r.bool();
    this.m_isBossActive = r.bool();
    this.m_isCastigoActive = r.bool();
    this.m_isDoubleScoreActive = r.bool();
    this.m_autoSpawn = r.bool();
    this.m_godMode = r.bool();
    this.m_autoPickups = r.bool();
    this.m_totalHearts = r.i32();
    this.m_kills = r.u32();
    this.m_heartBonus = r.u32();
    this.m_nextHeartKills = r.u32();
    this.m_heartProgressMod = r.u32();
    this.m_skillshotStreak = r.u32();
    this.m_bestSkillshotStreak = r.u32();
    this.m_score = r.u32();
    this.m_bestScore = r.u32();
    this.m_coinsCollected = r.u32();
    this.m_bossesDefeated = r.u32();
    this.m_survivalTime = r.f32();
    this.m_distanceKm = r.f32();
    this.m_effectiveQCooldown = r.f32();
    this.m_screenShake = r.f32();
    this.m_cameraKick = r.vec2();

    const c = this.m_config;
    c.width = r.f32();
    c.height = r.f32();
    c.borderMargin = r.f32();
    c.playerSpeed = r.f32();
    c.playerRadius = r.f32();
    c.qCooldown = r.f32();
    c.qSpeed = r.f32();
    c.qRadius = r.f32();
    c.qRange = r.f32();
    c.qSplashRadius = r.f32();
    c.shortCircuitArcRadius = r.f32();
    c.eCooldown = r.f32();
    c.eMaxRange = r.f32();
    c.eInvulnDuration = r.f32();
    c.fCooldown = r.f32();
    c.fMaxRange = r.f32();
    c.fInvulnDuration = r.f32();
    c.rCooldown = r.f32();
    c.rBlastRadius = r.f32();
    c.rInvulnDuration = r.f32();
    c.heartKillsInterval = r.u32();
    c.heartPickupRadius = r.f32();
    c.skillshotStreakThreshold = r.u32();
    c.unitsPerKm = r.f32();
    c.waterNpcSlowMult = r.f32();
    c.bossTriggerHearts = r.i32();
    c.bossTriggerKills = r.u32();
    c.bossMaxHp = r.f32();
    c.bossPaceMult = r.f32();
    c.bossReviveInvulnDuration = r.f32();
    c.castigoExecuteHp = r.f32();
    c.castigoRange = r.f32();
    c.playerQBossDamage = r.f32();
    c.playerRBossDamage = r.f32();
    c.npcBaseSpeed = r.f32();
    c.npcMaxSpeed = r.f32();
    c.npcRadius = r.f32();
    c.baseSpawnInterval = r.f32();
    c.minSpawnInterval = r.f32();
    c.npcMinSpawnDist = r.f32();
    c.npcSpawnOffscreen = r.f32();
    c.pairChance = r.f32();
    c.maxActiveNpcs = r.i32();
    c.spawnRampMult = r.f32();

    const p = this.m_player;
    p.pos = r.vec2();
    p.prevPos = r.vec2();
    p.moveTarget = r.vec2();
    p.facing = r.vec2();
    p.hasMoveTarget = r.bool();
    p.radius = r.f32();
    p.animPhase = r.f32();
    p.castAnimTimer = r.f32();
    p.invulnTimer = r.f32();
    p.bossReviveBlink = r.bool();
    p.moveMarkerTimer = r.f32();
    p.moveMarkerPos = r.vec2();
    p.flashGhostPos = r.vec2();
    p.flashGhostTimer = r.f32();
    p.lolFlashOriginPos = r.vec2();
    p.lolFlashDestPos = r.vec2();
    p.lolFlashTimer = r.f32();
    p.chaosRingPos = r.vec2();
    p.chaosRingTimer = r.f32();
    p.revivePos = r.vec2();
    p.reviveAnimTimer = r.f32();
    p.heartGrabPos = r.vec2();
    p.heartGrabAnimTimer = r.f32();
    p.qCooldownLeft = r.f32();
    p.eCooldownLeft = r.f32();
    p.fCooldownLeft = r.f32();
    p.rCooldownLeft = r.f32();
    p.qMuzzlePos = r.vec2();
    p.qMuzzleDir = r.vec2();
    p.qMuzzleTimer = r.f32();
    p.qBufferTimer = r.f32();
    p.castSkill = p.castAnimTimer > 0 ? this.m_castSkill : 0;
    p.castDuration = this.m_castDuration;

    this.m_heart.active = r.bool();
    this.m_heart.pos = r.vec2();
    this.m_heart.radius = r.f32();
    this.m_heart.age = r.f32();

    const b = this.m_boss;
    b.active = r.bool();
    b.kind = r.u32() as BossKind;
    b.state = r.u32() as BossAttackState;
    b.pos = r.vec2();
    b.vel = r.vec2();
    b.facing = r.vec2();
    b.dashTarget = r.vec2();
    b.radius = r.f32();
    b.hp = r.f32();
    b.maxHp = r.f32();
    b.displayHp = r.f32();
    b.animPhase = r.f32();
    b.stateTimer = r.f32();
    b.subTimer = r.f32();
    b.hitFlash = r.f32();
    b.castigoBeamTimer = r.f32();
    b.castigoBeamPos = r.vec2();
    b.castigoDenyFlash = r.f32();
    b.patternIndex = r.i32();
    b.subStep = r.i32();
    b.tier = r.u32();
    b.beamSign = r.f32();
    b.phase2 = r.bool();
    b.executeReady = r.bool();

    const ab = this.m_buffs;
    ab.slowMinionsTimer = r.f32();
    ab.bounceQTimer = r.f32();
    ab.rapidQTimer = r.f32();
    ab.tripleQTimer = r.f32();
    ab.speedHasteTimer = r.f32();
    ab.explosiveKillsTimer = r.f32();
    ab.hasShield = r.bool();
    ab.shieldTimer = r.f32();

    this.m_finalScore = {
      kills: r.u32(),
      combatScore: r.u32(),
      bestStreak: r.u32(),
      streakBonus: r.u32(),
      distanceKm: r.f32(),
      activeMoveRatio: r.f32(),
      mobilityMultiplier: r.f32(),
      finalScore: r.u32(),
    };

    const npcCount = r.u32();
    this.m_npcs.length = npcCount;
    for (let i = 0; i < npcCount; ++i) {
      this.m_npcs[i] = {
        id: r.u32(), pos: r.vec2(), vel: r.vec2(), facing: r.vec2(),
        radius: r.f32(), speed: r.f32(), animPhase: r.f32(), stepAccum: 0, inWater: r.bool(),
        archetype: r.u32() as NpcArchetype, role: r.u32() as PursuitRole,
        hp: r.u32(), maxHp: r.u32(), hitFlash: r.f32(),
      };
    }

    const dnCount = r.u32();
    this.m_dyingNpcs.length = dnCount;
    for (let i = 0; i < dnCount; ++i) {
      this.m_dyingNpcs[i] = {
        id: r.u32(), pos: r.vec2(), vel: r.vec2(), facing: r.vec2(), impactDir: r.vec2(),
        radius: r.f32(), animPhase: r.f32(), age: r.f32(), duration: r.f32(),
        skidAccum: 0, detonated: false, hitStopTimer: r.f32(), isCollateral: r.bool(), isTank: r.bool(),
      };
    }

    const prCount = r.u32();
    this.m_projectiles.length = prCount;
    for (let i = 0; i < prCount; ++i) {
      this.m_projectiles[i] = {
        id: r.u32(), prevPos: r.vec2(), pos: r.vec2(), vel: r.vec2(),
        radius: r.f32(), distanceLeft: r.f32(), age: r.f32(),
        castShadow: r.bool(), fromPlayerQ: r.bool(), isWaterBolt: r.bool(),
        qCastId: r.u32(), bouncesLeft: r.i32(), isBounceShot: r.bool(), hitNpcIds: [],
      };
    }

    const rzCount = r.u32();
    this.m_rainZones.length = rzCount;
    for (let i = 0; i < rzCount; ++i) {
      this.m_rainZones[i] = {
        id: r.u32(), pos: r.vec2(), radius: r.f32(), age: r.f32(),
        duration: r.f32(), emitAccum: 0, kills: r.u32(), fromPlayerQ: r.bool(),
      };
    }

    const laCount = r.u32();
    this.m_lightningArcs.length = laCount;
    for (let i = 0; i < laCount; ++i) {
      this.m_lightningArcs[i] = {
        startPos: r.vec2(), endPos: r.vec2(), age: r.f32(), duration: r.f32(), seed: r.u32(),
      };
    }

    const pkCount = r.u32();
    this.m_floorPickups.length = pkCount;
    for (let i = 0; i < pkCount; ++i) {
      this.m_floorPickups[i] = {
        id: r.u32(), kind: r.u32() as PickupKind, pos: r.vec2(),
        radius: r.f32(), age: r.f32(), maxLife: r.f32(), groupId: r.u32(),
      };
    }

    const pbCount = r.u32();
    this.m_pickupBursts.length = pbCount;
    for (let i = 0; i < pbCount; ++i) {
      this.m_pickupBursts[i] = {
        id: r.u32(), pos: r.vec2(), group: r.u32() as PickupGroup,
        age: r.f32(), duration: r.f32(), scale: r.f32(),
      };
    }

    const bpCount = r.u32();
    this.m_bossProjectiles.length = bpCount;
    for (let i = 0; i < bpCount; ++i) {
      this.m_bossProjectiles[i] = {
        id: r.u32(), prevPos: r.vec2(), pos: r.vec2(), vel: r.vec2(),
        radius: r.f32(), age: r.f32(), maxLife: r.f32(), curveRate: r.f32(), style: r.u32(),
      };
    }

    const hzCount = r.u32();
    this.m_bossHazards.length = hzCount;
    for (let i = 0; i < hzCount; ++i) {
      this.m_bossHazards[i] = {
        id: r.u32(), kind: r.u32() as BossHazardKind, pos: r.vec2(), dir: r.vec2(),
        radius: r.f32(), length: r.f32(), angularVel: r.f32(), age: r.f32(),
        telegraphDuration: r.f32(), activeDuration: r.f32(), isElectro: r.bool(), impactEmitted: r.bool(),
      };
    }

    const tgCount = r.u32();
    this.m_spawnTelegraphs.length = tgCount;
    for (let i = 0; i < tgCount; ++i) {
      this.m_spawnTelegraphs[i] = {
        id: r.u32(), pos: r.vec2(), edgePos: r.vec2(), inwardDir: r.vec2(),
        archetype: r.u32() as NpcArchetype, role: r.u32() as PursuitRole,
        age: r.f32(), duration: r.f32(), isRearFlank: r.bool(),
      };
    }
  }

  // Getters (100% API compatible with WebGL engine, HUD canvas, and Vitest suite!)
  get gameMode(): GameMode { return this.m_gameMode; }
  get isElectroCoop(): boolean { return this.m_gameMode === GameMode.ElectroCoop; }
  get difficulty(): Difficulty { return this.m_difficulty; }
  get config(): ArenaConfig { return this.m_config; }
  get player(): Player { return this.m_player; }
  get npcs(): readonly Npc[] { return this.m_npcs; }
  get dyingNpcs(): readonly DyingNpc[] { return this.m_dyingNpcs; }
  get spawnTelegraphs(): readonly SpawnTelegraph[] { return this.m_spawnTelegraphs; }
  get projectiles(): readonly Projectile[] { return this.m_projectiles; }
  get rainZones(): readonly RainZone[] { return this.m_rainZones; }
  get lightningArcs(): readonly LightningArc[] { return this.m_lightningArcs; }
  get floorPickups(): readonly FloorPickup[] { return this.m_floorPickups; }
  get pickupBursts(): readonly PickupBurst[] { return this.m_pickupBursts; }
  get activeBuffs(): ActiveBuffs { return this.m_buffs; }
  get heartPickup(): HeartPickup { return this.m_heart; }
  get boss(): BossState { return this.m_boss; }
  get bossHazards(): readonly BossHazard[] { return this.m_bossHazards; }
  get bossProjectiles(): readonly BossProjectile[] { return this.m_bossProjectiles; }
  get isBossActive(): boolean { return this.m_isBossActive; }
  get isCastigoActive(): boolean { return this.m_isCastigoActive; }
  get bossesDefeated(): number { return this.m_bossesDefeated; }
  get isAlive(): boolean { return this.m_alive; }
  get isVictory(): boolean { return this.m_victory; }
  get isRunOver(): boolean { return this.m_isRunOver; }
  get totalHearts(): number { return this.m_totalHearts; }
  get kills(): number { return this.m_kills; }
  get heartBonus(): number { return this.m_heartBonus; }
  get heartProgressTotal(): number { return this.m_kills + this.m_heartBonus; }
  get heartProgressMod(): number { return this.m_heartProgressMod; }
  get nextHeartKills(): number { return this.m_nextHeartKills; }
  get coinsCollected(): number { return this.m_coinsCollected; }
  get skillshotStreak(): number { return this.m_skillshotStreak; }
  get bestSkillshotStreak(): number { return this.m_bestSkillshotStreak; }
  get isDoubleScoreActive(): boolean { return this.m_isDoubleScoreActive; }
  get score(): number { return this.m_score; }
  get bestScore(): number { return this.m_bestScore; }
  get survivalTime(): number { return this.m_survivalTime; }
  get distanceKm(): number { return this.m_distanceKm; }
  get effectiveQCooldown(): number { return this.m_effectiveQCooldown; }
  get screenShake(): number { return this.m_screenShake; }
  get cameraKick(): Vec2 { return this.m_cameraKick; }
  get autoSpawn(): boolean { return this.m_autoSpawn; }
  get godMode(): boolean { return this.m_godMode; }
  get autoPickups(): boolean { return this.m_autoPickups; }

  setBestScore(best: number): void {
    this.rt.exports.sand_world_set_best_score(this.handle, best >>> 0);
    if (best > this.m_bestScore) this.m_bestScore = best;
  }

  setAutoSpawn(enabled: boolean): void {
    this.rt.exports.sand_world_set_flags(this.handle, enabled ? 1 : 0, -1, -1);
    this.m_autoSpawn = enabled;
  }

  setGodMode(enabled: boolean): void {
    this.rt.exports.sand_world_set_flags(this.handle, -1, enabled ? 1 : 0, -1);
    this.m_godMode = enabled;
  }

  setAutoPickups(enabled: boolean): void {
    this.rt.exports.sand_world_set_flags(this.handle, -1, -1, enabled ? 1 : 0);
    this.m_autoPickups = enabled;
  }

  setDifficulty(diff: Difficulty, resetNow = true): void {
    this.rt.exports.sand_world_set_difficulty(this.handle, diff, resetNow ? 1 : 0);
    this.syncFromWasm();
  }

  setGameMode(mode: GameMode, resetNow = true): void {
    this.rt.exports.sand_world_set_game_mode(this.handle, mode, resetNow ? 1 : 0);
    this.syncFromWasm();
  }

  reset(newSeed = 0): void {
    this.rt.exports.sand_world_reset(this.handle, newSeed >>> 0);
    this.m_castSkill = 0;
    this.syncFromWasm();
  }

  resetCooldowns(): void {
    this.rt.exports.sand_world_reset_cooldowns(this.handle);
    this.syncFromWasm();
  }

  spawnBossNow(): void {
    this.pushOverridesToWasm();
    this.rt.exports.sand_world_spawn_boss_now(this.handle);
    this.syncFromWasm();
  }

  setBossHpForTesting(hp: number): void {
    this.rt.exports.sand_world_set_boss_hp(this.handle, hp);
    this.syncFromWasm();
  }

  spawnNpcAt(pos: Vec2, speedOverride = -1): void {
    this.pushOverridesToWasm();
    this.rt.exports.sand_world_spawn_npc_at(this.handle, pos.x, pos.y, speedOverride);
    this.syncFromWasm();
  }

  spawnTankAt(pos: Vec2, speedOverride = -1): void {
    this.pushOverridesToWasm();
    this.rt.exports.sand_world_spawn_tank_at(this.handle, pos.x, pos.y, speedOverride);
    this.syncFromWasm();
  }

  spawnPickup(kind: PickupKind, applyDirectly = false): void {
    this.pushOverridesToWasm();
    this.rt.exports.sand_world_spawn_pickup(this.handle, kind >>> 0, applyDirectly ? 1 : 0);
    this.syncFromWasm();
  }

  spawnPickupAt(kind: PickupKind, pos: Vec2): void {
    this.rt.exports.sand_world_spawn_pickup_at(this.handle, kind >>> 0, pos.x, pos.y);
    this.syncFromWasm();
  }

  spawnPickupFromGroup(group: PickupGroup, applyDirectly = false): void {
    this.pushOverridesToWasm();
    this.rt.exports.sand_world_spawn_pickup_group(this.handle, group >>> 0, applyDirectly ? 1 : 0);
    this.syncFromWasm();
  }

  triggerChaosBurst(): void {
    this.pushOverridesToWasm();
    this.rt.exports.sand_world_trigger_chaos_burst(this.handle);
    this.syncFromWasm();
  }

  tryCastQ(targetWorld: Vec2): boolean {
    this.pushOverridesToWasm();
    const ok = this.rt.exports.sand_world_try_cast_q(this.handle, targetWorld.x, targetWorld.y) !== 0;
    if (ok) {
      this.m_castSkill = 1;
      this.m_castDuration = 0.18;
    }
    this.syncFromWasm();
    return ok;
  }

  tryCastE(targetWorld: Vec2): boolean {
    this.pushOverridesToWasm();
    const ok = this.rt.exports.sand_world_try_cast_e(this.handle, targetWorld.x, targetWorld.y) !== 0;
    if (ok) this.m_castSkill = 0;
    this.syncFromWasm();
    return ok;
  }

  tryCastF(targetWorld: Vec2): boolean {
    this.pushOverridesToWasm();
    const wasCastigo = this.m_isCastigoActive;
    const ok = this.rt.exports.sand_world_try_cast_f(this.handle, targetWorld.x, targetWorld.y) !== 0;
    if (ok) {
      this.m_castSkill = wasCastigo ? 3 : 0;
      this.m_castDuration = wasCastigo ? 0.38 : 0.18;
    }
    this.syncFromWasm();
    return ok;
  }

  tryCastR(): boolean {
    this.pushOverridesToWasm();
    const ok = this.rt.exports.sand_world_try_cast_r(this.handle) !== 0;
    if (ok) {
      this.m_castSkill = 3;
      this.m_castDuration = 0.38;
    }
    this.syncFromWasm();
    return ok;
  }

  isWaterWetAt(pos: Vec2): boolean {
    return this.rt.exports.sand_world_is_water_wet_at(this.handle, pos.x, pos.y) !== 0;
  }

  isPlayerInCastigoRange(): boolean {
    this.pushOverridesToWasm();
    return this.rt.exports.sand_world_is_player_in_castigo_range(this.handle) !== 0;
  }

  computeFinalScore(): FinalScoreBreakdown {
    return { ...this.m_finalScore };
  }

  step(dt: number, input: InputState): void {
    this.pushOverridesToWasm();
    const flags =
      (input.rightClickHeld ? 1 : 0) |
      (input.rightClickPressed ? 2 : 0) |
      (input.castQ ? 4 : 0) |
      (input.castE ? 8 : 0) |
      (input.castF ? 16 : 0) |
      (input.castR ? 32 : 0) |
      (input.stopMove ? 64 : 0) |
      (input.restart ? 128 : 0);
    if (input.castQ) { this.m_castSkill = 1; this.m_castDuration = 0.18; }
    else if (input.castR) { this.m_castSkill = 3; this.m_castDuration = 0.38; }
    this.rt.exports.sand_world_step(
      this.handle,
      dt,
      input.cursorWorld.x,
      input.cursorWorld.y,
      input.moveAxis.x,
      input.moveAxis.y,
      flags >>> 0,
    );
    this.syncFromWasm();
  }

  consumeEvents(): VisualEvent[] {
    this.rt.exports.sand_world_consume_events(this.handle, this.rt.scratchPtr, this.rt.scratchSize);
    const r = new BinReader(this.rt.view(), this.rt.bytes(), this.rt.scratchPtr);
    const count = r.u32();
    const out: VisualEvent[] = new Array(count);
    for (let i = 0; i < count; ++i) {
      out[i] = {
        kind: r.u32() as VisualEventKind,
        prevPos: r.vec2(),
        pos: r.vec2(),
        dir: r.vec2(),
        radius: r.f32(),
        strength: r.f32(),
      };
    }
    return out;
  }

  consumeAudioCues(): AudioCue[] {
    this.rt.exports.sand_world_consume_audio_cues(this.handle, this.rt.scratchPtr, this.rt.scratchSize);
    const r = new BinReader(this.rt.view(), this.rt.bytes(), this.rt.scratchPtr);
    const count = r.u32();
    const out: AudioCue[] = new Array(count);
    for (let i = 0; i < count; ++i) {
      const bloodKind = r.u32();
      const webKind = bloodKind < BLOOD_TO_WEB_AUDIO_CUE.length ? BLOOD_TO_WEB_AUDIO_CUE[bloodKind] : AudioCueKind.UiClick;
      out[i] = {
        kind: webKind,
        pos: r.vec2(),
        gain: r.f32(),
        pitchScale: r.f32(),
        stepIndex: r.i32(),
        flags: r.u32(),
      };
    }
    return out;
  }

  consumeHudNotices(): HudNotice[] {
    this.rt.exports.sand_world_consume_hud_notices(this.handle, this.rt.scratchPtr, this.rt.scratchSize);
    const r = new BinReader(this.rt.view(), this.rt.bytes(), this.rt.scratchPtr);
    const count = r.u32();
    const out: HudNotice[] = new Array(count);
    for (let i = 0; i < count; ++i) {
      out[i] = {
        kind: r.u32() as HudNoticeKind,
        worldPos: r.vec2(),
        value: r.u32(),
        bonus: r.bool(),
        group: r.u32() as PickupGroup,
        isMajorBurst: r.bool(),
        title: r.str(),
        detail: r.str(),
      };
    }
    return out;
  }
}
