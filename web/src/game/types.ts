export interface Vec2 {
  x: number;
  y: number;
}

export const enum Difficulty {
  Easy = 0,
  Medium = 1,
  Hard = 2,
}

export function difficultyLabel(d: Difficulty): string {
  switch (d) {
    case Difficulty.Easy:
      return "Fácil";
    case Difficulty.Medium:
      return "Medio";
    case Difficulty.Hard:
      return "Difícil";
  }
}

export const enum VisualEventKind {
  Footstep = 0,
  FireballTrail = 1,
  FireballExplode = 3,
  NpcDeath = 5,
  FlashOrigin = 6,
  FlashDest = 7,
  PlayerHit = 9,
  ChaosExplosion = 10,
  HeartSpawn = 13,
  HeartPickup = 14,
  ReviveExplosion = 15,
  LolFlash = 17,
  WaterEvaporate = 18,
}

export const enum AudioCueKind {
  CastQ = 0,
  CastE = 2,
  FireballImpact = 3,
  NpcDeath = 5,
  MoveClick = 7,
  PlayerDefeated = 8,
  CastR = 9,
  HeartPickup = 12,
  ReviveExplosion = 13,
  HeartSpawn = 15,
  CastF = 16,
  WaterSteam = 17,
}

export interface AudioCue {
  kind: AudioCueKind;
  pos: Vec2;
  gain: number;
}

export const enum HudNoticeKind {
  KillScore = 0,
  StreakX2Activated = 1,
  StreakBroken = 2,
  HeartSpawned = 3,
  HeartCollected = 4,
  ReviveTriggered = 5,
}

export interface HudNotice {
  kind: HudNoticeKind;
  worldPos: Vec2;
  value: number;
  bonus: boolean;
}

export interface FinalScoreBreakdown {
  kills: number;
  combatScore: number;
  bestStreak: number;
  streakBonus: number;
  distanceKm: number;
  activeMoveRatio: number;
  mobilityMultiplier: number;
  finalScore: number;
}

export interface ArenaConfig {
  width: number;
  height: number;
  borderMargin: number;

  playerSpeed: number;
  playerRadius: number;

  qCooldown: number;
  qSpeed: number;
  qRadius: number;
  qRange: number;
  qSplashRadius: number;

  eCooldown: number;
  eMaxRange: number;
  eInvulnDuration: number;

  fCooldown: number;
  fMaxRange: number;
  fInvulnDuration: number;

  rCooldown: number;
  rBlastRadius: number;
  rInvulnDuration: number;

  heartKillsInterval: number;
  heartPickupRadius: number;
  skillshotStreakThreshold: number;
  unitsPerKm: number;
  waterNpcSlowMult: number;

  npcBaseSpeed: number;
  npcMaxSpeed: number;
  npcRadius: number;
  baseSpawnInterval: number;
  minSpawnInterval: number;
  npcMinSpawnDist: number;
  npcSpawnOffscreen: number;
  pairChance: number;
  maxActiveNpcs: number;
}

export interface Player {
  pos: Vec2;
  prevPos: Vec2;
  moveTarget: Vec2;
  facing: Vec2;
  hasMoveTarget: boolean;
  radius: number;
  animPhase: number;
  castAnimTimer: number;
  castSkill: number; // 0=none, 1=Q, 3=R
  castDuration: number;
  invulnTimer: number;
  footstepAccum: number;
  moveMarkerTimer: number;
  moveMarkerPos: Vec2;

  flashGhostPos: Vec2;
  flashGhostTimer: number;

  lolFlashOriginPos: Vec2;
  lolFlashDestPos: Vec2;
  lolFlashTimer: number;

  chaosRingPos: Vec2;
  chaosRingTimer: number;

  revivePos: Vec2;
  reviveAnimTimer: number;

  heartGrabPos: Vec2;
  heartGrabAnimTimer: number;

  qCooldownLeft: number;
  eCooldownLeft: number;
  fCooldownLeft: number;
  rCooldownLeft: number;
}

export interface HeartPickup {
  active: boolean;
  pos: Vec2;
  radius: number;
  age: number;
  shimmerAccum: number;
}

export interface Npc {
  id: number;
  pos: Vec2;
  vel: Vec2;
  facing: Vec2;
  radius: number;
  speed: number;
  animPhase: number;
  stepAccum: number;
  inWater: boolean;
}

export interface DyingNpc {
  id: number;
  pos: Vec2;
  vel: Vec2;
  facing: Vec2;
  impactDir: Vec2;
  radius: number;
  animPhase: number;
  age: number;
  duration: number;
  skidAccum: number;
  detonated: boolean;
}

export interface Projectile {
  id: number;
  prevPos: Vec2;
  pos: Vec2;
  vel: Vec2;
  radius: number;
  distanceLeft: number;
  age: number;
  castShadow: boolean;
  fromPlayerQ: boolean;
}

export interface VisualEvent {
  kind: VisualEventKind;
  prevPos: Vec2;
  pos: Vec2;
  dir: Vec2;
  radius: number;
  strength: number;
}

export interface InputState {
  cursorWorld: Vec2;
  moveAxis: Vec2;
  rightClickHeld: boolean;
  rightClickPressed: boolean;
  castQ: boolean;
  castE: boolean;
  castF: boolean;
  castR: boolean;
  stopMove: boolean;
  restart: boolean;
}

export function createDefaultConfig(): ArenaConfig {
  return {
    width: 960,
    height: 540,
    borderMargin: 28,
    playerSpeed: 225,
    playerRadius: 13.5,

    qCooldown: 0.5,
    qSpeed: 680,
    qRadius: 10.5,
    qRange: 700,
    qSplashRadius: 26,

    eCooldown: 4.0,
    eMaxRange: 180,
    eInvulnDuration: 0.15,

    fCooldown: 9.0,
    fMaxRange: 210,
    fInvulnDuration: 0.15,

    rCooldown: 30.0,
    rBlastRadius: 265,
    rInvulnDuration: 0.28,

    heartKillsInterval: 100,
    heartPickupRadius: 28,
    skillshotStreakThreshold: 25,
    unitsPerKm: 4000,
    waterNpcSlowMult: 0.72,

    npcBaseSpeed: 84,
    npcMaxSpeed: 144,
    npcRadius: 13.5,
    baseSpawnInterval: 1.95,
    minSpawnInterval: 0.82,
    npcMinSpawnDist: 385,
    npcSpawnOffscreen: 24,
    pairChance: 0.14,
    maxActiveNpcs: 12,
  };
}
