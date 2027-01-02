export interface Vec2 {
  x: number;
  y: number;
}

export const enum GameMode {
  Classic = 0, // Santuario Clásico (Bola de Fuego Q + Lanceros)
  ElectroCoop = 1, // Subestación Alta Tensión (Pollos Robot + Agua Q + Cortocircuito)
}

export function gameModeLabel(m: GameMode): string {
  switch (m) {
    case GameMode.Classic:
      return "Clásico";
    case GameMode.ElectroCoop:
      return "Cortocircuito";
  }
}

export const enum Difficulty {
  Easy = 0,
  Medium = 1,
  Hard = 2,
  Hardcore = 3,
}

export const DIFFICULTY_COUNT = 4;

export function difficultyLabel(d: Difficulty): string {
  switch (d) {
    case Difficulty.Easy:
      return "Fácil";
    case Difficulty.Medium:
      return "Medio";
    case Difficulty.Hard:
      return "Difícil";
    case Difficulty.Hardcore:
      return "Hardcore";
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
}

export const enum AudioCueFlag {
  None = 0,
  OverdriveX2 = 1 << 0,
  RapidQ = 1 << 1,
  StereoWide = 1 << 2,
  ElectroMode = 1 << 3,
}

export const enum AudioCueKind {
  CastQ = 0,
  CastEOrigin = 2,
  CastE = 2,
  FireballImpact = 3,
  NpcDeath = 5,
  MoveClick = 7,
  PlayerDefeated = 8,
  CastR = 9,
  HeartPickup = 12,
  ReviveExplosion = 13,
  RicochetQ = 14,
  HeartSpawn = 15,
  CastF = 16,
  WaterSteam = 17,
  CastRainQ = 18,
  ShortCircuitBlast = 19,
  CastStormR = 20,
  PickupTreasure = 21,
  PickupAttack = 22,
  PickupControl = 23,
  PickupTempo = 24,
  BossSpawn = 25,
  BossTelegraph = 26,
  BossAttack = 27,
  CastigoSmite = 28,
  BossDefeated = 29,
  BossBarrierClang = 30,
  CooldownDeny = 31,
  CastEDest = 32,
  QHitmarker = 33,
  QCollateral = 34,
  TripleQFan = 35,
  StreakMilestone = 36,
  StreakOverdriveX2 = 37,
  StreakBroken = 38,
  NearMissDodge = 39,
  UltWipeChoir = 40,
  SkillReadyE = 41,
  SkillReadyF = 42,
  SkillReadyR = 43,
  CoinStep = 44,
  CoinArcJackpot = 45,
  PickupSpawn = 46,
  ShieldBreak = 47,
  BuffExpire = 48,
  WaterStep = 49,
  StopBrake = 50,
  ScoreTallyTick = 51,
  NewRecordFanfare = 52,
  UiClick = 53,
}

export interface AudioCue {
  kind: AudioCueKind;
  pos: Vec2;
  gain: number;
  pitchScale?: number;
  stepIndex?: number;
  flags?: number;
}

export const enum HudNoticeKind {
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
}

// ============================================================================
// Distinct Per-Mode Bosses (summoned at 5 Hearts) & Castigo [F] Execute!
// ============================================================================
export const enum BossKind {
  None = 0,
  SanctuaryWarlord = 1, // Modo Clásico: IGNIS REX · Señor del Crisol
  VoltMechaRooster = 2, // Modo Cortocircuito: VOLT-REX MK.IX · Mecha-Gallo Tesla
}

export function bossName(kind: BossKind): string {
  switch (kind) {
    case BossKind.SanctuaryWarlord:
      return "IGNIS REX";
    case BossKind.VoltMechaRooster:
      return "VOLT-REX MK.IX";
    default:
      return "";
  }
}

export function bossSubtitle(kind: BossKind): string {
  switch (kind) {
    case BossKind.SanctuaryWarlord:
      return "SEÑOR DEL CRISOL";
    case BossKind.VoltMechaRooster:
      return "MECHA-GALLO TESLA";
    default:
      return "";
  }
}

export const enum BossAttackState {
  Intro = 0,
  IdleMove = 1,
  Telegraph = 2,
  Executing = 3,
  Recover = 4,
  Dying = 5,
}

export const enum BossHazardKind {
  MeteorZone = 0, // Telegraphed ground circle (Brand-W / Xerath-W)
  LineCharge = 1, // Telegraphed straight thin solar line (Jhin-W)
  TeslaBeam = 2,  // Telegraphed straight high-voltage rail (Xerath-Q)
  AimSight = 3,   // Brief pre-shot thin aim sightline (Nidalee-Q visual only)
}

export interface BossHazard {
  id: number;
  kind: BossHazardKind;
  pos: Vec2;
  dir: Vec2;
  radius: number;
  length: number;
  angularVel: number;
  age: number;
  telegraphDuration: number;
  activeDuration: number;
  isElectro: boolean;
  impactEmitted: boolean;
}

export interface BossProjectile {
  id: number;
  prevPos: Vec2;
  pos: Vec2;
  vel: Vec2;
  radius: number;
  age: number;
  maxLife: number;
  curveRate: number;
  style: number; // 0 = Classic Solar Javelin, 3 = Electro Electric Needle
}

export interface BossState {
  active: boolean;
  kind: BossKind;
  state: BossAttackState;
  pos: Vec2;
  vel: Vec2;
  facing: Vec2;
  dashTarget: Vec2;
  radius: number;
  hp: number;
  maxHp: number;
  displayHp: number;
  animPhase: number;
  stateTimer: number;
  subTimer: number;
  hitFlash: number;
  castigoBeamTimer: number;
  castigoBeamPos: Vec2;
  castigoDenyFlash: number;
  patternIndex: number;
  subStep: number;
  tier: number;
  beamSign: number;
  phase2: boolean;
  executeReady: boolean;
}

export const enum GamePhase {
  Early = 0,
  Mid = 1,
  Late = 2,
}

export const enum PickupGroup {
  Treasure = 0, // Dorado: monedas, estrella tesoro, puntos y avance de Corazón
  Attack = 1, // Fuego/Cian: mejoras explosivas de Q y bajas
  Control = 2, // Hielo/Cristal: ralentización y escudo defensivo
  Tempo = 3, // Esmeralda/Violeta: reset total de CDs (incl. Ulti R!) y velocidad
}

export function pickupGroupLabel(g: PickupGroup): string {
  switch (g) {
    case PickupGroup.Treasure:
      return "TESORO";
    case PickupGroup.Attack:
      return "ATAQUE";
    case PickupGroup.Control:
      return "CONTROL";
    case PickupGroup.Tempo:
      return "TEMPO";
  }
}

export interface HudNotice {
  kind: HudNoticeKind;
  worldPos: Vec2;
  value: number;
  bonus: boolean;
  title?: string;
  detail?: string;
  group?: PickupGroup;
  isMajorBurst?: boolean;
}

// ============================================================================
// Shared Floor Floating-Orb Objectives (identical across Classic & Cortocircuito!)
// ============================================================================
export const enum PickupKind {
  None = 0,
  GoldCoins = 1,
  GoldJackpot = 2,
  BounceQ = 3,
  RapidQ = 4,
  TripleQ = 5,
  ExplosiveKills = 6,
  SlowMinions = 7,
  ArcaneShield = 8,
  ResetCooldowns = 9,
  SpeedHaste = 10,
  Count = 11,
}

export interface PickupMeta {
  kind: PickupKind;
  group: PickupGroup;
  basePoints: number;
  shortTag: string;
  name: string;
  desc: string;
}

export const kPickupCatalog: readonly PickupMeta[] = [
  {
    kind: PickupKind.GoldCoins,
    group: PickupGroup.Treasure,
    basePoints: 5,
    shortTag: "MONEDA",
    name: "Orbes Dorados (x5)",
    desc: "Arco de 5 orbes: +5 pts y +3 Corazón c/u (+25 pts y +10 Corazón al juntarlos).",
  },
  {
    kind: PickupKind.GoldJackpot,
    group: PickupGroup.Treasure,
    basePoints: 30,
    shortTag: "TESORO +30",
    name: "Estrella de Tesoro",
    desc: "+30 puntos extra y +15 al progreso de Vida Extra al instante.",
  },
  {
    kind: PickupKind.BounceQ,
    group: PickupGroup.Attack,
    basePoints: 12,
    shortTag: "Q REBOTE",
    name: "Q con Rebote (10s)",
    desc: "+12 pts · Cada Q rebota al enemigo más cercano (hasta 2 rebotes).",
  },
  {
    kind: PickupKind.RapidQ,
    group: PickupGroup.Attack,
    basePoints: 12,
    shortTag: "FRENESÍ Q",
    name: "Frenesí de Q (8s)",
    desc: "+12 pts · Cooldown de Q a la mitad (0.25s) durante 8s.",
  },
  {
    kind: PickupKind.TripleQ,
    group: PickupGroup.Attack,
    basePoints: 15,
    shortTag: "TRIPLE Q",
    name: "Triple Q Abanico (8s)",
    desc: "+15 pts · Cada Q dispara 3 proyectiles en abanico (la racha sigue si acierta cualquiera).",
  },
  {
    kind: PickupKind.ExplosiveKills,
    group: PickupGroup.Attack,
    basePoints: 15,
    shortTag: "EXPLOSIVO",
    name: "Bajas Explosivas (10s)",
    desc: "+15 pts · Cada baja detona en área (r82u) borrando cercanos (incluso Tanques), sin dañarte.",
  },
  {
    kind: PickupKind.SlowMinions,
    group: PickupGroup.Control,
    basePoints: 15,
    shortTag: "ESCARCHA",
    name: "Escarcha (Lentos 8s)",
    desc: "+15 pts · Todos los enemigos van 45% más lentos durante 8s.",
  },
  {
    kind: PickupKind.ArcaneShield,
    group: PickupGroup.Control,
    basePoints: 15,
    shortTag: "ESCUDO",
    name: "Escudo Arcano",
    desc: "+15 pts · Absorbe 1 impacto letal y despeja enemigos cercanos.",
  },
  {
    kind: PickupKind.ResetCooldowns,
    group: PickupGroup.Tempo,
    basePoints: 20,
    shortTag: "RESET ALL",
    name: "Reset Total (Q/E/F/R)",
    desc: "+20 pts · Reinicia Q, E, F y la ULTI R a 0.0s al instante.",
  },
  {
    kind: PickupKind.SpeedHaste,
    group: PickupGroup.Tempo,
    basePoints: 15,
    shortTag: "PRISA",
    name: "Prisa +35% Vel. (8s)",
    desc: "+15 pts · +35% velocidad de movimiento durante 8s.",
  },
];

export function findPickupMeta(kind: PickupKind): PickupMeta | undefined {
  return kPickupCatalog.find((m) => m.kind === kind);
}

export interface FloorPickup {
  id: number;
  kind: PickupKind;
  pos: Vec2;
  radius: number;
  age: number;
  maxLife: number;
  groupId: number;
}

export interface PickupBurst {
  id: number;
  pos: Vec2;
  group: PickupGroup;
  age: number;
  duration: number;
  scale: number;
}

export interface ActiveBuffs {
  slowMinionsTimer: number;
  bounceQTimer: number;
  rapidQTimer: number;
  tripleQTimer: number;
  speedHasteTimer: number;
  explosiveKillsTimer: number;
  hasShield: boolean;
  shieldTimer: number;
}

export interface PickupStats {
  spawned: number;
  picked: number;
  bonusKills: number;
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
  shortCircuitArcRadius: number;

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

  // Boss encounters & Castigo [F] Execute
  bossTriggerHearts: number;
  bossTriggerKills: number; // Boss also arrives at this many kills, so every run reaches its finale
  bossMaxHp: number;
  bossPaceMult: number; // Boss movement & attack tempo
  bossReviveInvulnDuration: number;
  castigoExecuteHp: number;
  castigoRange: number;
  playerQBossDamage: number;
  playerRBossDamage: number;

  npcBaseSpeed: number;
  npcMaxSpeed: number;
  npcRadius: number;
  baseSpawnInterval: number;
  minSpawnInterval: number;
  npcMinSpawnDist: number;
  npcSpawnOffscreen: number;
  pairChance: number;
  maxActiveNpcs: number;
  spawnRampMult: number; // How fast the cadence closes in on minSpawnInterval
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
  bossReviveBlink: boolean;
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

  // Q Game-Feel & Rhythmic Feedback
  qMuzzlePos: Vec2;
  qMuzzleDir: Vec2;
  qMuzzleTimer: number;
  qBufferTimer: number;
  qBufferTarget: Vec2;
  waterStepAccum: number;
  cooldownDenyQuietTimer: number;
  prevECooldown: number;
  prevFCooldown: number;
  prevRCooldown: number;
}

export interface HeartPickup {
  active: boolean;
  pos: Vec2;
  radius: number;
  age: number;
  shimmerAccum: number;
}

export enum NpcArchetype {
  Normal = 0,
  Tank = 1,
}

export enum PursuitRole {
  Blinky = 0,
  Pinky = 1,
  Inky = 2,
  Clyde = 3,
}

export interface SpawnTelegraph {
  id: number;
  pos: Vec2;
  edgePos: Vec2;
  inwardDir: Vec2;
  archetype: NpcArchetype;
  role: PursuitRole;
  age: number;
  duration: number;
  isRearFlank: boolean;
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
  archetype: NpcArchetype;
  role: PursuitRole;
  hp: number;
  maxHp: number;
  hitFlash: number;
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
  hitStopTimer: number;
  isCollateral: boolean;
  isTank: boolean;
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
  isWaterBolt: boolean;
  qCastId: number; // Player Q cast this bolt belongs to (0 = R / bounce, never affects the streak)
  bouncesLeft: number;
  isBounceShot: boolean;
  hitNpcIds: number[];
}

// One player Q press (1 bolt, or 3 with TripleQ). The streak is judged per cast, not per bolt.
export interface QCast {
  id: number;
  boltsLeft: number;
  hit: boolean;
}

export interface RainZone {
  id: number;
  pos: Vec2;
  radius: number;
  age: number;
  duration: number;
  emitAccum: number;
  kills: number;
  fromPlayerQ: boolean;
}

export interface LightningArc {
  startPos: Vec2;
  endPos: Vec2;
  age: number;
  duration: number;
  seed: number;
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
    shortCircuitArcRadius: 78,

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

    bossTriggerHearts: 5,
    bossTriggerKills: 600,
    bossMaxHp: 1500,
    bossPaceMult: 1,
    bossReviveInvulnDuration: 1.5,
    castigoExecuteHp: 300,
    castigoRange: 235,
    playerQBossDamage: 45,
    playerRBossDamage: 180,

    npcBaseSpeed: 84,
    npcMaxSpeed: 144,
    npcRadius: 13.5,
    baseSpawnInterval: 1.95,
    minSpawnInterval: 0.82,
    npcMinSpawnDist: 165,
    npcSpawnOffscreen: 24,
    pairChance: 0.14,
    maxActiveNpcs: 0,
    spawnRampMult: 1,
  };
}
