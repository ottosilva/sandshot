import {
  ActiveBuffs,
  ArenaConfig,
  AudioCue,
  AudioCueKind,
  Difficulty,
  DyingNpc,
  FinalScoreBreakdown,
  FloorPickup,
  GameMode,
  GamePhase,
  HeartPickup,
  HudNotice,
  HudNoticeKind,
  InputState,
  LightningArc,
  Npc,
  PickupBurst,
  PickupGroup,
  PickupKind,
  PickupStats,
  Player,
  Projectile,
  RainZone,
  Vec2,
  VisualEvent,
  VisualEventKind,
  createDefaultConfig,
  findPickupMeta,
  kPickupCatalog,
} from "./types";

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lenSq(v: Vec2): number {
  return v.x * v.x + v.y * v.y;
}

function len(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

function scale(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, y: v.y * s };
}

function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function rotateVec(v: Vec2, rad: number): Vec2 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

function safeNormalize(v: Vec2, fallback: Vec2 = { x: 1, y: 0 }): Vec2 {
  const lSq = lenSq(v);
  if (lSq < 1e-8) return { x: fallback.x, y: fallback.y };
  const inv = 1 / Math.sqrt(lSq);
  return { x: v.x * inv, y: v.y * inv };
}

function segmentCircleHit(a: Vec2, b: Vec2, c: Vec2, radius: number): boolean {
  const ab = sub(b, a);
  const abLenSq = lenSq(ab);
  let t = 0;
  if (abLenSq > 1e-6) {
    t = clamp(dot(sub(c, a), ab) / abLenSq, 0, 1);
  }
  const dx = c.x - (a.x + ab.x * t);
  const dy = c.y - (a.y + ab.y * t);
  return dx * dx + dy * dy <= radius * radius;
}

function sdSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const pa = sub(p, a);
  const ba = sub(b, a);
  const h = clamp(dot(pa, ba) / Math.max(dot(ba, ba), 1e-6), 0, 1);
  return Math.hypot(pa.x - ba.x * h, pa.y - ba.y * h);
}

// Mirrors shaders/common/types.glsl evalWaterSdf(vec2 a)
export function evalWaterSdfCpu(a: Vec2): number {
  const pTopX = (a.x - 268) / 62;
  const pTopY = (a.y - 96) / 30;
  const dTop = (Math.hypot(pTopX, pTopY) - 1) * 32;

  const dS0 = sdSegment(a, { x: 298, y: 102 }, { x: 430, y: 120 }) - 13.0;
  const dS1 = sdSegment(a, { x: 430, y: 120 }, { x: 576, y: 152 }) - 12.0;
  const dS2 = sdSegment(a, { x: 576, y: 152 }, { x: 648, y: 242 }) - 11.5;
  const dS3 = sdSegment(a, { x: 648, y: 242 }, { x: 636, y: 344 }) - 12.0;
  const dS4 = sdSegment(a, { x: 636, y: 344 }, { x: 666, y: 376 }) - 13.5;

  const pBotX = (a.x - 692) / 74;
  const pBotY = (a.y - 404) / 36;
  const dBot = (Math.hypot(pBotX, pBotY) - 1) * 38;

  return Math.min(dTop, dBot, dS0, dS1, dS2, dS3, dS4);
}

const kWaterStations = 48;
const kWaterPath: readonly Vec2[] = [
  { x: 238, y: 74 },
  { x: 268, y: 96 },
  { x: 298, y: 102 },
  { x: 430, y: 120 },
  { x: 576, y: 152 },
  { x: 648, y: 242 },
  { x: 636, y: 344 },
  { x: 666, y: 376 },
  { x: 692, y: 404 },
  { x: 748, y: 414 },
];

const kWaterStationCoords: Vec2[] = (() => {
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i + 1 < kWaterPath.length; ++i) {
    const l = len(sub(kWaterPath[i + 1], kWaterPath[i]));
    segLens.push(l);
    totalLen += l;
  }
  const coords: Vec2[] = [];
  for (let idx = 0; idx < kWaterStations; ++idx) {
    let target = (idx / (kWaterStations - 1)) * totalLen;
    let pt = kWaterPath[kWaterPath.length - 1];
    for (let i = 0; i + 1 < kWaterPath.length; ++i) {
      if (target <= segLens[i] || i + 2 === kWaterPath.length) {
        const u = segLens[i] > 1e-4 ? clamp(target / segLens[i], 0, 1) : 0;
        pt = {
          x: kWaterPath[i].x + (kWaterPath[i + 1].x - kWaterPath[i].x) * u,
          y: kWaterPath[i].y + (kWaterPath[i + 1].y - kWaterPath[i].y) * u,
        };
        break;
      }
      target -= segLens[i];
    }
    coords.push(pt);
  }
  return coords;
})();

function nearestWaterStation(pos: Vec2): number {
  let bestIdx = 0;
  let bestDistSq = 1e20;
  for (let i = 0; i < kWaterStations; ++i) {
    const dx = pos.x - kWaterStationCoords[i].x;
    const dy = pos.y - kWaterStationCoords[i].y;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function makeFreshPlayer(cfg: ArenaConfig): Player {
  const pos: Vec2 = { x: cfg.width * 0.48, y: cfg.height * 0.5 };
  return {
    pos: { ...pos },
    prevPos: { ...pos },
    moveTarget: { ...pos },
    facing: { x: 1, y: 0 },
    hasMoveTarget: false,
    radius: cfg.playerRadius,
    animPhase: 0,
    castAnimTimer: 0,
    castSkill: 0,
    castDuration: 0.18,
    invulnTimer: 0,
    footstepAccum: 0,
    moveMarkerTimer: 0,
    moveMarkerPos: { ...pos },
    flashGhostPos: { ...pos },
    flashGhostTimer: 0,
    lolFlashOriginPos: { ...pos },
    lolFlashDestPos: { ...pos },
    lolFlashTimer: 0,
    chaosRingPos: { ...pos },
    chaosRingTimer: 0,
    revivePos: { ...pos },
    reviveAnimTimer: 0,
    heartGrabPos: { ...pos },
    heartGrabAnimTimer: 0,
    qCooldownLeft: 0,
    eCooldownLeft: 0,
    fCooldownLeft: 0,
    rCooldownLeft: 0,
  };
}

function makeFreshBuffs(): ActiveBuffs {
  return {
    slowMinionsTimer: 0,
    bounceQTimer: 0,
    rapidQTimer: 0,
    tripleQTimer: 0,
    speedHasteTimer: 0,
    explosiveKillsTimer: 0,
    hasShield: false,
    shieldTimer: 0,
  };
}

export class ArenaWorld {
  private m_gameMode: GameMode;
  private m_difficulty: Difficulty;
  private m_config: ArenaConfig = createDefaultConfig();
  private m_player: Player;
  private m_npcs: Npc[] = [];
  private m_dyingNpcs: DyingNpc[] = [];
  private m_projectiles: Projectile[] = [];
  private m_rainZones: RainZone[] = [];
  private m_lightningArcs: LightningArc[] = [];
  private m_events: VisualEvent[] = [];
  private m_audioCues: AudioCue[] = [];
  private m_hudNotices: HudNotice[] = [];
  private m_heart: HeartPickup = { active: false, pos: { x: 480, y: 270 }, radius: 28, age: 0, shimmerAccum: 0 };

  // Shared Floor Floating-Orb Objectives & Kinetic Detonations (identical across BOTH modes!)
  private m_pickups: FloorPickup[] = [];
  private m_pickupBursts: PickupBurst[] = [];
  private m_buffs: ActiveBuffs = makeFreshBuffs();
  private m_pickupStats: PickupStats[] = Array.from({ length: PickupKind.Count }, () => ({
    spawned: 0,
    picked: 0,
    bonusKills: 0,
  }));
  private m_groupBag: PickupGroup[] = [
    PickupGroup.Treasure,
    PickupGroup.Treasure,
    PickupGroup.Treasure,
    PickupGroup.Tempo,
  ];
  private m_groupBagPos = 0;
  private m_bagPhase: GamePhase = GamePhase.Early;
  private m_autoPickups = true;
  private m_autoPickupInterval = 7.5;
  private m_autoPickupTimer = 3.0;
  private m_nextCoinGroupId = 1;
  private m_coinsCollected = 0;
  private m_lastPickedInGroup: PickupKind[] = [
    PickupKind.None,
    PickupKind.None,
    PickupKind.None,
    PickupKind.None,
  ];

  private m_waterFill = new Float32Array(kWaterStations);
  private m_waterHeat = new Float32Array(kWaterStations);

  private m_alive = true;
  private m_extraLives = 0;
  private m_pendingHeartSpawns = 0;
  private m_kills = 0;
  private m_heartBonus = 0;
  private m_nextHeartKills = 100;
  private m_skillshotStreak = 0;
  private m_bestSkillshotStreak = 0;
  private m_distanceUnits = 0;
  private m_autoSpawn = true;
  private m_godMode = false;
  private m_score = 0;
  private m_bestScore = 0;
  private m_survivalTime = 0;
  private m_spawnTimer = 1.75;
  private m_screenShake = 0;
  private m_nextEntityId = 1;
  private m_rngState = 0x5a17d507;

  constructor(diff: Difficulty = Difficulty.Medium, seed = 0, mode: GameMode = GameMode.Classic) {
    this.m_gameMode = mode;
    this.m_difficulty = diff;
    this.m_rngState = (seed !== 0 ? seed : ((Date.now() ^ 0x5a17d507) >>> 0)) || 0x5a17d507;
    this.applyDifficultyConfig(diff);
    this.m_player = makeFreshPlayer(this.m_config);
    this.reset(seed);
  }

  get gameMode(): GameMode { return this.m_gameMode; }
  get isElectroCoop(): boolean { return this.m_gameMode === GameMode.ElectroCoop; }
  get difficulty(): Difficulty { return this.m_difficulty; }
  get config(): ArenaConfig { return this.m_config; }
  get player(): Player { return this.m_player; }
  get npcs(): readonly Npc[] { return this.m_npcs; }
  get dyingNpcs(): readonly DyingNpc[] { return this.m_dyingNpcs; }
  get projectiles(): readonly Projectile[] { return this.m_projectiles; }
  get rainZones(): readonly RainZone[] { return this.m_rainZones; }
  get lightningArcs(): readonly LightningArc[] { return this.m_lightningArcs; }
  get heartPickup(): HeartPickup { return this.m_heart; }
  get floorPickups(): readonly FloorPickup[] { return this.m_pickups; }
  get pickupBursts(): readonly PickupBurst[] { return this.m_pickupBursts; }
  get activeBuffs(): ActiveBuffs { return this.m_buffs; }
  get pickupStats(): readonly PickupStats[] { return this.m_pickupStats; }
  get coinsCollected(): number { return this.m_coinsCollected; }
  get isAlive(): boolean { return this.m_alive; }
  get extraLives(): number { return this.m_extraLives; }
  get totalHearts(): number { return this.m_alive ? 1 + this.m_extraLives : 0; }
  get kills(): number { return this.m_kills; }
  get heartBonus(): number { return this.m_heartBonus; }
  get heartProgressTotal(): number { return this.m_kills + this.m_heartBonus; }
  get heartProgressMod(): number {
    const interval = Math.max(1, this.m_config.heartKillsInterval);
    return this.heartProgressTotal % interval;
  }
  get nextHeartKills(): number { return this.m_nextHeartKills; }
  get skillshotStreak(): number { return this.m_skillshotStreak; }
  get bestSkillshotStreak(): number { return this.m_bestSkillshotStreak; }
  get isDoubleScoreActive(): boolean { return this.m_skillshotStreak >= this.m_config.skillshotStreakThreshold; }
  get pointsPerKill(): number { return this.isDoubleScoreActive ? 2 : 1; }
  get distanceKm(): number { return this.m_distanceUnits / Math.max(1, this.m_config.unitsPerKm); }
  get effectiveQCooldown(): number {
    return this.m_buffs.rapidQTimer > 0 ? this.m_config.qCooldown * 0.5 : this.m_config.qCooldown;
  }
  get score(): number { return this.m_score; }
  get bestScore(): number { return this.m_bestScore; }
  get survivalTime(): number { return this.m_survivalTime; }
  get screenShake(): number { return this.m_screenShake; }
  get autoSpawn(): boolean { return this.m_autoSpawn; }
  get autoPickups(): boolean { return this.m_autoPickups; }
  get godMode(): boolean { return this.m_godMode; }

  setBestScore(best: number): void {
    this.m_bestScore = Math.max(0, Math.floor(best));
  }
  setAutoSpawn(enabled: boolean): void {
    this.m_autoSpawn = enabled;
  }
  setAutoPickups(enabled: boolean): void {
    this.m_autoPickups = enabled;
  }
  setGodMode(enabled: boolean): void {
    this.m_godMode = enabled;
  }

  setGameMode(mode: GameMode, resetNow = false): void {
    this.m_gameMode = mode;
    this.applyDifficultyConfig(this.m_difficulty);
    if (resetNow) this.reset();
  }

  setDifficulty(diff: Difficulty, resetNow = false): void {
    this.applyDifficultyConfig(diff);
    if (resetNow) this.reset();
  }

  private applyDifficultyConfig(diff: Difficulty): void {
    this.m_difficulty = diff;
    switch (diff) {
      case Difficulty.Easy:
        this.m_config.playerSpeed = 240;
        this.m_config.npcBaseSpeed = 66;
        this.m_config.npcMaxSpeed = 116;
        this.m_config.baseSpawnInterval = 2.4;
        this.m_config.minSpawnInterval = 1.05;
        this.m_config.npcMinSpawnDist = 410;
        this.m_config.maxActiveNpcs = 9;
        this.m_config.pairChance = 0.08;
        break;
      case Difficulty.Medium:
        this.m_config.playerSpeed = 225;
        this.m_config.npcBaseSpeed = 84;
        this.m_config.npcMaxSpeed = 144;
        this.m_config.baseSpawnInterval = 1.95;
        this.m_config.minSpawnInterval = 0.82;
        this.m_config.npcMinSpawnDist = 385;
        this.m_config.maxActiveNpcs = 12;
        this.m_config.pairChance = 0.14;
        break;
      case Difficulty.Hard:
        this.m_config.playerSpeed = 225;
        this.m_config.npcBaseSpeed = 104;
        this.m_config.npcMaxSpeed = 172;
        this.m_config.baseSpawnInterval = 1.45;
        this.m_config.minSpawnInterval = 0.56;
        this.m_config.npcMinSpawnDist = 355;
        this.m_config.maxActiveNpcs = 17;
        this.m_config.pairChance = 0.22;
        break;
    }
  }

  reset(newSeed = 0): void {
    if (newSeed !== 0) {
      this.m_rngState = newSeed >>> 0;
    } else {
      this.m_rngState = ((this.m_rngState ^ (Date.now() >>> 0) ^ 0x9e3779b9) >>> 0) || 0x5a17d507;
    }
    this.m_nextEntityId = 1;
    this.m_player = makeFreshPlayer(this.m_config);
    this.m_npcs = [];
    this.m_dyingNpcs = [];
    this.m_projectiles = [];
    this.m_rainZones = [];
    this.m_lightningArcs = [];
    this.m_events = [];
    this.m_audioCues = [];
    this.m_hudNotices = [];
    this.m_pickups = [];
    this.m_pickupBursts = [];
    this.m_buffs = makeFreshBuffs();
    for (const st of this.m_pickupStats) {
      st.spawned = 0;
      st.picked = 0;
      st.bonusKills = 0;
    }
    this.m_autoPickupTimer = 3.0;
    this.m_nextCoinGroupId = 1;
    this.m_coinsCollected = 0;
    this.m_lastPickedInGroup = [PickupKind.None, PickupKind.None, PickupKind.None, PickupKind.None];
    this.refillGroupBag(GamePhase.Early);

    this.m_waterFill.fill(1);
    this.m_waterHeat.fill(0);

    this.m_alive = true;
    this.m_extraLives = 0;
    this.m_pendingHeartSpawns = 0;
    this.m_kills = 0;
    this.m_heartBonus = 0;
    this.m_nextHeartKills = this.m_config.heartKillsInterval;
    this.m_skillshotStreak = 0;
    this.m_bestSkillshotStreak = 0;
    this.m_distanceUnits = 0;
    this.m_heart = {
      active: false,
      pos: { x: 480, y: 270 },
      radius: this.m_config.heartPickupRadius,
      age: 0,
      shimmerAccum: 0,
    };
    this.m_score = 0;
    this.m_survivalTime = 0;
    this.m_spawnTimer = 1.75;
    this.m_screenShake = 0;

    if (this.m_autoSpawn) {
      const off = this.m_config.npcSpawnOffscreen;
      const sides = [0, 1, 2, 3];
      for (let i = 3; i > 0; --i) {
        const j = Math.floor(this.nextRandFloat() * (i + 1)) % (i + 1);
        const tmp = sides[i];
        sides[i] = sides[j];
        sides[j] = tmp;
      }
      for (let k = 0; k < 3; ++k) {
        const u = 0.1 + this.nextRandFloat() * 0.8;
        let pos: Vec2;
        switch (sides[k]) {
          case 0: pos = { x: u * this.m_config.width, y: -off }; break;
          case 1: pos = { x: u * this.m_config.width, y: this.m_config.height + off }; break;
          case 2: pos = { x: -off, y: u * this.m_config.height }; break;
          default: pos = { x: this.m_config.width + off, y: u * this.m_config.height }; break;
        }
        const spd = this.m_config.npcBaseSpeed * (0.94 + 0.12 * this.nextRandFloat());
        this.spawnNpcAt(pos, spd);
      }
    }
  }

  private nextRandFloat(): number {
    let x = this.m_rngState >>> 0;
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    this.m_rngState = x >>> 0;
    return (x & 0x00ffffff) / 0x01000000;
  }

  currentSpawnInterval(): number {
    const rampMult = this.m_difficulty === Difficulty.Hard ? 1.25 : this.m_difficulty === Difficulty.Easy ? 0.65 : 1.0;
    const rawProg = (this.m_survivalTime * 0.0065 + this.m_score * 0.0055) * rampMult;
    const diff = Math.log1p(rawProg * 1.45) * 1.15;
    return Math.max(this.m_config.minSpawnInterval, this.m_config.baseSpawnInterval / (1 + diff));
  }

  private clampToArena(pos: Vec2, radius: number): Vec2 {
    const margin = this.m_config.borderMargin + radius;
    return {
      x: clamp(pos.x, margin, this.m_config.width - margin),
      y: clamp(pos.y, margin, this.m_config.height - margin),
    };
  }

  // ============================================================================
  // Shared Floor Floating-Orb Objectives (identical across Classic & Cortocircuito!)
  // ============================================================================
  currentGamePhase(): GamePhase {
    if (this.m_survivalTime >= 75 || this.m_kills >= 55) return GamePhase.Late;
    if (this.m_survivalTime >= 35 || this.m_kills >= 22) return GamePhase.Mid;
    return GamePhase.Early;
  }

  nextAutoPickupGroup(): PickupGroup {
    return this.m_groupBag[this.m_groupBagPos % this.m_groupBag.length];
  }

  clearPickupsAndBuffs(): void {
    this.m_pickups = [];
    this.m_pickupBursts = [];
    this.m_buffs = makeFreshBuffs();
  }

  resetCooldowns(): void {
    this.m_player.qCooldownLeft = 0;
    this.m_player.eCooldownLeft = 0;
    this.m_player.fCooldownLeft = 0;
    this.m_player.rCooldownLeft = 0;
  }

  private pickOpenSpawnPos(minDist = 165, maxDist = 320): Vec2 {
    const marginX = 95;
    const marginY = 82;
    let best: Vec2 = { x: this.m_config.width * 0.5, y: this.m_config.height * 0.5 };
    let bestScore = -1e9;

    for (let attempt = 0; attempt < 36; ++attempt) {
      const cand: Vec2 = {
        x: marginX + this.nextRandFloat() * (this.m_config.width - 2 * marginX),
        y: marginY + this.nextRandFloat() * (this.m_config.height - 2 * marginY),
      };
      const dPlayer = len(sub(cand, this.m_player.pos));
      let minOther = 1e6;
      for (const pk of this.m_pickups) {
        minOther = Math.min(minOther, len(sub(cand, pk.pos)));
      }
      if (dPlayer >= minDist && dPlayer <= maxDist && minOther >= 72) {
        return this.clampToArena(cand, 24);
      }
      const sc = -Math.abs(dPlayer - (minDist + maxDist) * 0.5) + Math.min(minOther, 120);
      if (sc > bestScore) {
        bestScore = sc;
        best = cand;
      }
    }
    return this.clampToArena(best, 24);
  }

  private refillGroupBag(phase: GamePhase): void {
    this.m_bagPhase = phase;
    if (phase === GamePhase.Early) {
      this.m_groupBag = [PickupGroup.Treasure, PickupGroup.Treasure, PickupGroup.Treasure, PickupGroup.Tempo];
      if (this.m_survivalTime > 5) {
        for (let i = 3; i > 0; --i) {
          const j = Math.floor(this.nextRandFloat() * (i + 1)) % (i + 1);
          const tmp = this.m_groupBag[i];
          this.m_groupBag[i] = this.m_groupBag[j];
          this.m_groupBag[j] = tmp;
        }
      }
    } else if (phase === GamePhase.Mid) {
      this.m_groupBag = [PickupGroup.Treasure, PickupGroup.Control, PickupGroup.Tempo, PickupGroup.Attack];
      for (let i = 3; i > 0; --i) {
        const j = Math.floor(this.nextRandFloat() * (i + 1)) % (i + 1);
        const tmp = this.m_groupBag[i];
        this.m_groupBag[i] = this.m_groupBag[j];
        this.m_groupBag[j] = tmp;
      }
    } else {
      this.m_groupBag = [PickupGroup.Attack, PickupGroup.Attack, PickupGroup.Control, PickupGroup.Tempo];
      if (this.nextRandFloat() < 0.45) {
        this.m_groupBag[1] = PickupGroup.Treasure;
      }
      for (let i = 3; i > 0; --i) {
        const j = Math.floor(this.nextRandFloat() * (i + 1)) % (i + 1);
        const tmp = this.m_groupBag[i];
        this.m_groupBag[i] = this.m_groupBag[j];
        this.m_groupBag[j] = tmp;
      }
    }
    this.m_groupBagPos = 0;
  }

  spawnPickupFromGroup(group: PickupGroup, applyDirectly = false): void {
    const phase = this.currentGamePhase();
    let pool: PickupKind[] = [];
    for (const m of kPickupCatalog) {
      if (m.group !== group) continue;
      if (phase === GamePhase.Early && m.kind === PickupKind.ResetCooldowns) continue;
      if (phase === GamePhase.Mid && (m.kind === PickupKind.TripleQ || m.kind === PickupKind.ExplosiveKills)) continue;
      pool.push(m.kind);
    }
    if (pool.length === 0) {
      pool = kPickupCatalog.filter((m) => m.group === group).map((m) => m.kind);
    }
    if (pool.length === 0) return;

    const idx = Math.floor(this.nextRandFloat() * pool.length) % pool.length;
    let kind = pool[idx];
    if (pool.length > 1 && kind === this.m_lastPickedInGroup[group]) {
      kind = pool[(idx + 1) % pool.length];
    }
    this.m_lastPickedInGroup[group] = kind;
    this.spawnPickup(kind, applyDirectly);
  }

  spawnRandomPickup(): void {
    const phase = this.currentGamePhase();
    if (this.m_groupBagPos >= this.m_groupBag.length || this.m_bagPhase !== phase) {
      this.refillGroupBag(phase);
    }
    const grp = this.m_groupBag[this.m_groupBagPos++];
    this.spawnPickupFromGroup(grp, false);
  }

  spawnPickupAt(kind: PickupKind, pos: Vec2): void {
    if (kind === PickupKind.None || kind >= PickupKind.Count) return;
    ++this.m_pickupStats[kind].spawned;
    this.m_pickups.push({
      id: this.m_nextEntityId++,
      kind,
      pos: this.clampToArena(pos, 22),
      radius: kind === PickupKind.GoldCoins ? 23 : 27,
      age: 0,
      maxLife: 18,
      groupId: 0,
    });
  }

  spawnPickup(kind: PickupKind, applyDirectly = false): void {
    if (kind === PickupKind.None || kind >= PickupKind.Count) return;
    ++this.m_pickupStats[kind].spawned;

    if (applyDirectly && kind !== PickupKind.GoldCoins) {
      this.applyPickupEffect(kind, { ...this.m_player.pos }, 0);
      return;
    }

    if (this.m_pickups.length > 14) {
      this.m_pickups.splice(0, 4);
    }

    if (kind === PickupKind.GoldCoins) {
      const center = this.pickOpenSpawnPos(165, 300);
      const dir = safeNormalize(rotateVec(sub(center, this.m_player.pos), 1.35));
      const perp: Vec2 = { x: -dir.y, y: dir.x };
      const grp = this.m_nextCoinGroupId++;
      for (let i = 0; i < 5; ++i) {
        const u = i - 2;
        const pos = this.clampToArena(add(add(center, scale(dir, u * 40)), scale(perp, u * u * 7.5)), 22);
        this.m_pickups.push({
          id: this.m_nextEntityId++,
          kind: PickupKind.GoldCoins,
          pos,
          radius: 23,
          age: 0,
          maxLife: 18,
          groupId: grp,
        });
      }
      this.m_events.push({
        kind: VisualEventKind.PickupTreasure,
        prevPos: { ...center },
        pos: { ...center },
        dir: { x: 0, y: -1 },
        radius: 34,
        strength: 1.0,
      });
      this.m_audioCues.push({ kind: AudioCueKind.HeartSpawn, pos: { ...center }, gain: 0.55 });
      return;
    }

    const pos = this.pickOpenSpawnPos(155, 315);
    this.m_pickups.push({
      id: this.m_nextEntityId++,
      kind,
      pos,
      radius: kind === PickupKind.GoldJackpot ? 26 : 24,
      age: 0,
      maxLife: 18,
      groupId: 0,
    });

    const meta = findPickupMeta(kind);
    let spawnEv = VisualEventKind.HeartSpawn;
    if (meta) {
      switch (meta.group) {
        case PickupGroup.Treasure: spawnEv = VisualEventKind.PickupTreasure; break;
        case PickupGroup.Attack: spawnEv = VisualEventKind.PickupAttack; break;
        case PickupGroup.Control: spawnEv = VisualEventKind.PickupControl; break;
        case PickupGroup.Tempo: spawnEv = VisualEventKind.PickupTempo; break;
      }
    }
    this.m_events.push({
      kind: spawnEv,
      prevPos: { ...pos },
      pos: { ...pos },
      dir: { x: 0, y: -1 },
      radius: 32,
      strength: 1.05,
    });
    this.m_audioCues.push({ kind: AudioCueKind.HeartSpawn, pos: { ...pos }, gain: 0.62 });
  }

  private addHeartBonus(bonus: number): void {
    this.m_heartBonus += bonus;
    this.checkHeartMilestone();
  }

  private applyPickupEffect(kind: PickupKind, atPos: Vec2, groupId: number): void {
    ++this.m_pickupStats[kind].picked;
    const meta = findPickupMeta(kind);
    const group = meta ? meta.group : PickupGroup.Treasure;
    const mult = this.isDoubleScoreActive ? 2 : 1;

    if (kind === PickupKind.GoldCoins) {
      ++this.m_coinsCollected;
      const coinPts = 5 * mult;
      this.addHeartBonus(3);
      this.m_score += coinPts;
      this.m_bestScore = Math.max(this.m_bestScore, this.m_score);

      const completedArc =
        groupId > 0 && !this.m_pickups.some((pk) => pk.kind === PickupKind.GoldCoins && pk.groupId === groupId);

      if (completedArc) {
        const bonusPts = 25 * mult;
        this.addHeartBonus(10);
        this.m_score += bonusPts;
        this.m_bestScore = Math.max(this.m_bestScore, this.m_score);
        this.m_pickupBursts.push({
          id: this.m_nextEntityId++,
          pos: { ...atPos },
          group: PickupGroup.Treasure,
          age: 0,
          duration: 0.4,
          scale: 1.15,
        });
        this.m_events.push({
          kind: VisualEventKind.PickupTreasure,
          prevPos: { ...atPos },
          pos: { ...atPos },
          dir: { x: 0, y: -1 },
          radius: 44,
          strength: 2.35,
        });
        this.m_audioCues.push({ kind: AudioCueKind.PickupTreasure, pos: { ...atPos }, gain: 1.0 });
        this.m_screenShake = Math.max(this.m_screenShake, 0.24);
        this.m_hudNotices.push({
          kind: HudNoticeKind.PickupGrabbed,
          worldPos: { ...atPos },
          value: coinPts + bonusPts,
          bonus: mult >= 2,
          title: "¡ARCO DORADO COMPLETO!",
          detail: "+10 CORAZÓN · ESTALLIDO DORADO",
          group: PickupGroup.Treasure,
          isMajorBurst: true,
        });
      } else {
        this.m_pickupBursts.push({
          id: this.m_nextEntityId++,
          pos: { ...atPos },
          group: PickupGroup.Treasure,
          age: 0,
          duration: 0.26,
          scale: 0.62,
        });
        this.m_events.push({
          kind: VisualEventKind.PickupTreasure,
          prevPos: { ...atPos },
          pos: { ...atPos },
          dir: { x: 0, y: -1 },
          radius: 24,
          strength: 1.25,
        });
        this.m_audioCues.push({ kind: AudioCueKind.PickupTreasure, pos: { ...atPos }, gain: 0.62 });
        this.m_hudNotices.push({
          kind: HudNoticeKind.PickupGrabbed,
          worldPos: { ...atPos },
          value: coinPts,
          bonus: mult >= 2,
          title: "",
          detail: "",
          group: PickupGroup.Treasure,
          isMajorBurst: false,
        });
      }
      return;
    }

    const ptsAwarded = (meta ? meta.basePoints : 15) * mult;
    this.m_score += ptsAwarded;
    this.m_bestScore = Math.max(this.m_bestScore, this.m_score);

    let title = "PODER ACTIVO";
    let detail = "";
    let burstEv = VisualEventKind.PickupTreasure;
    let burstSfx = AudioCueKind.PickupTreasure;
    switch (group) {
      case PickupGroup.Treasure: burstEv = VisualEventKind.PickupTreasure; burstSfx = AudioCueKind.PickupTreasure; break;
      case PickupGroup.Attack: burstEv = VisualEventKind.PickupAttack; burstSfx = AudioCueKind.PickupAttack; break;
      case PickupGroup.Control: burstEv = VisualEventKind.PickupControl; burstSfx = AudioCueKind.PickupControl; break;
      case PickupGroup.Tempo: burstEv = VisualEventKind.PickupTempo; burstSfx = AudioCueKind.PickupTempo; break;
    }

    switch (kind) {
      case PickupKind.GoldJackpot:
        this.addHeartBonus(15);
        title = "ESTRELLA DE TESORO";
        detail = "+15 AL CORAZÓN · BONO DE PUNTOS";
        break;
      case PickupKind.SlowMinions:
        this.m_buffs.slowMinionsTimer = Math.max(this.m_buffs.slowMinionsTimer, 8.0);
        title = "ESCARCHA · ENEMIGOS LENTOS";
        detail = "HORDA 45% MÁS LENTA POR 8s";
        break;
      case PickupKind.BounceQ:
        this.m_buffs.bounceQTimer = Math.max(this.m_buffs.bounceQTimer, 10.0);
        title = "Q CON REBOTE";
        detail = "TUS Q REBOTAN HASTA 2 VECES POR 10s";
        break;
      case PickupKind.ResetCooldowns:
        this.resetCooldowns();
        title = "RESET TOTAL DE COOLDOWNS";
        detail = "Q, E, F Y ULTI R LISTAS AL INSTANTE";
        break;
      case PickupKind.RapidQ:
        this.m_buffs.rapidQTimer = Math.max(this.m_buffs.rapidQTimer, 8.0);
        title = "FRENESÍ DE Q";
        detail = "DOBLE CADENCIA DE DISPARO (0.25s) POR 8s";
        break;
      case PickupKind.TripleQ:
        this.m_buffs.tripleQTimer = Math.max(this.m_buffs.tripleQTimer, 8.0);
        title = "TRIPLE Q EN ABANICO";
        detail = "3 PROYECTILES POR DISPARO DURANTE 8s";
        break;
      case PickupKind.ArcaneShield:
        this.m_buffs.hasShield = true;
        this.m_buffs.shieldTimer = 25.0;
        title = "ESCUDO ARCANO";
        detail = "ABSORBE 1 GOLPE Y LIMPIA ALREDEDOR";
        break;
      case PickupKind.SpeedHaste:
        this.m_buffs.speedHasteTimer = Math.max(this.m_buffs.speedHasteTimer, 8.0);
        title = "PRISA DEL VIENTO";
        detail = "+35% VELOCIDAD DE MOVIMIENTO POR 8s";
        break;
      case PickupKind.ExplosiveKills:
        this.m_buffs.explosiveKillsTimer = Math.max(this.m_buffs.explosiveKillsTimer, 10.0);
        title = "BAJAS EXPLOSIVAS";
        detail = "CADA BAJA DETONA EN ÁREA (SIN DAÑARTE) 10s";
        break;
      default:
        break;
    }

    this.m_pickupBursts.push({
      id: this.m_nextEntityId++,
      pos: { ...atPos },
      group,
      age: 0,
      duration: 0.38,
      scale: 1.05,
    });
    this.m_events.push({
      kind: burstEv,
      prevPos: { ...atPos },
      pos: { ...atPos },
      dir: { x: 0, y: -1 },
      radius: 38,
      strength: 2.15,
    });
    this.m_audioCues.push({ kind: burstSfx, pos: { ...atPos }, gain: 0.96 });
    this.m_screenShake = Math.max(this.m_screenShake, 0.26);
    this.m_hudNotices.push({
      kind: HudNoticeKind.PickupGrabbed,
      worldPos: { ...atPos },
      value: ptsAwarded,
      bonus: mult >= 2,
      title,
      detail,
      group,
      isMajorBurst: true,
    });
  }

  private updatePickupsAndBuffs(dt: number): void {
    if (this.m_pickupBursts.length > 0) {
      const aliveBursts: PickupBurst[] = [];
      for (const b of this.m_pickupBursts) {
        b.age += dt;
        if (b.age < b.duration) aliveBursts.push(b);
      }
      this.m_pickupBursts = aliveBursts;
    }

    const curPhase = this.currentGamePhase();
    if (this.m_bagPhase !== curPhase) {
      this.refillGroupBag(curPhase);
    }

    this.m_buffs.slowMinionsTimer = Math.max(0, this.m_buffs.slowMinionsTimer - dt);
    this.m_buffs.bounceQTimer = Math.max(0, this.m_buffs.bounceQTimer - dt);
    this.m_buffs.rapidQTimer = Math.max(0, this.m_buffs.rapidQTimer - dt);
    this.m_buffs.tripleQTimer = Math.max(0, this.m_buffs.tripleQTimer - dt);
    this.m_buffs.speedHasteTimer = Math.max(0, this.m_buffs.speedHasteTimer - dt);
    this.m_buffs.explosiveKillsTimer = Math.max(0, this.m_buffs.explosiveKillsTimer - dt);
    if (this.m_buffs.hasShield) {
      this.m_buffs.shieldTimer = Math.max(0, this.m_buffs.shieldTimer - dt);
      if (this.m_buffs.shieldTimer <= 0) {
        this.m_buffs.hasShield = false;
      }
    }

    const collected: FloorPickup[] = [];
    const remaining: FloorPickup[] = [];
    for (const pk of this.m_pickups) {
      pk.age += dt;
      const grabR = this.m_player.radius + pk.radius;
      if (lenSq(sub(this.m_player.pos, pk.pos)) <= grabR * grabR) {
        collected.push(pk);
      } else if (pk.age < pk.maxLife) {
        remaining.push(pk);
      }
    }
    this.m_pickups = remaining;

    for (const pk of collected) {
      this.applyPickupEffect(pk.kind, pk.pos, pk.groupId);
    }

    if (this.m_autoPickups && this.m_alive) {
      this.m_autoPickupTimer -= dt;
      if (this.m_autoPickupTimer <= 0) {
        this.spawnRandomPickup();
        this.m_autoPickupTimer = this.m_autoPickupInterval;
      }
    }
  }

  private triggerShieldPop(): void {
    this.m_buffs.hasShield = false;
    this.m_buffs.shieldTimer = 0;
    this.m_player.invulnTimer = Math.max(this.m_player.invulnTimer, 0.9);
    this.m_screenShake = Math.max(this.m_screenShake, 0.55);

    const c = { ...this.m_player.pos };
    this.m_pickupBursts.push({
      id: this.m_nextEntityId++,
      pos: { ...c },
      group: PickupGroup.Control,
      age: 0,
      duration: 0.42,
      scale: 1.35,
    });
    this.m_events.push({
      kind: VisualEventKind.PickupControl,
      prevPos: { ...c },
      pos: { ...c },
      dir: { ...this.m_player.facing },
      radius: 62,
      strength: 2.4,
    });
    this.m_audioCues.push({ kind: AudioCueKind.ReviveExplosion, pos: { ...c }, gain: 0.85 });
    this.m_hudNotices.push({
      kind: HudNoticeKind.PickupGrabbed,
      worldPos: { ...c },
      value: 0,
      bonus: false,
      title: "¡ESCUDO ABSORBIÓ EL GOLPE!",
      detail: "ENEMIGOS CERCANOS DESPEJADOS",
      group: PickupGroup.Control,
      isMajorBurst: true,
    });

    const cleared: Npc[] = [];
    const keep: Npc[] = [];
    for (const n of this.m_npcs) {
      if (len(sub(n.pos, c)) <= 145 + n.radius) cleared.push(n);
      else keep.push(n);
    }
    this.m_npcs = keep;
    for (const v of cleared) {
      ++this.m_pickupStats[PickupKind.ArcaneShield].bonusKills;
      this.registerNpcKill(v, safeNormalize(sub(v.pos, c)), 0.72, false, false);
    }
    this.checkHeartMilestone();
  }

  // ============================================================================
  // Water & Score Breakdown
  // ============================================================================
  isWaterWetAt(pos: Vec2): boolean {
    if (this.isElectroCoop) return false;
    if (evalWaterSdfCpu(pos) > 0) return false;
    return this.m_waterFill[nearestWaterStation(pos)] > 0.35;
  }

  waterFillFraction(): number {
    if (this.isElectroCoop) return this.m_rainZones.length === 0 ? 0 : 1;
    let sum = 0;
    for (let i = 0; i < kWaterStations; ++i) sum += this.m_waterFill[i];
    return sum / kWaterStations;
  }

  private evaporateWaterInRadius(center: Vec2, radius: number): boolean {
    let anyWet = false;
    const reach = radius + 22;
    for (let i = 0; i < kWaterStations; ++i) {
      if (len(sub(kWaterStationCoords[i], center)) <= reach) {
        if (this.m_waterFill[i] > 0.25) anyWet = true;
        this.m_waterFill[i] = 0;
        this.m_waterHeat[i] = 1;
      }
    }
    return anyWet;
  }

  private updateWater(dt: number): void {
    for (let i = 0; i < kWaterStations; ++i) {
      this.m_waterHeat[i] = Math.max(0, this.m_waterHeat[i] - dt * 1.15);
    }
    if (this.m_waterHeat[0] < 0.32) {
      this.m_waterFill[0] = Math.min(1, this.m_waterFill[0] + dt * 1.35);
    }
    for (let i = 1; i < kWaterStations; ++i) {
      if (this.m_waterHeat[i] < 0.25 && this.m_waterFill[i - 1] > 0.65) {
        this.m_waterFill[i] = Math.min(1, this.m_waterFill[i] + dt * 5.8);
      }
    }
  }

  computeFinalScore(): FinalScoreBreakdown {
    const kills = this.m_kills;
    const combatScore = this.m_score;
    const bestStreak = this.m_bestSkillshotStreak;
    const streakBonus = bestStreak * 2;
    const distanceKm = this.distanceKm;

    const maxPossible = Math.max(1, this.m_survivalTime * this.m_config.playerSpeed);
    const activeMoveRatio = clamp(this.m_distanceUnits / maxPossible, 0, 1);
    const mobilityMultiplier = 0.65 + 0.6 * activeMoveRatio;
    const finalScore = kills === 0 ? 0 : Math.max(0, Math.round((combatScore + streakBonus) * mobilityMultiplier));
    return {
      kills,
      combatScore,
      bestStreak,
      streakBonus,
      distanceKm,
      activeMoveRatio,
      mobilityMultiplier,
      finalScore,
    };
  }

  // ============================================================================
  // Kills, Dying NPCs, RainZones & LightningArcs (Shared + Mode B)
  // ============================================================================
  private registerNpcKill(
    npc: Npc,
    impactDir: Vec2,
    audioGain = 0.88,
    emitDeathSfx = true,
    allowExplosiveChain = true
  ): void {
    ++this.m_kills;
    const pts = this.pointsPerKill;
    this.m_score += pts;
    this.m_bestScore = Math.max(this.m_bestScore, this.m_score);

    const dir = safeNormalize(impactDir, safeNormalize(sub(npc.pos, this.m_player.pos)));
    const electro = this.isElectroCoop;
    if (this.m_dyingNpcs.length < 28) {
      this.m_dyingNpcs.push({
        id: npc.id,
        pos: { ...npc.pos },
        vel: scale(dir, electro ? 52 : 295),
        facing: { ...npc.facing },
        impactDir: { ...dir },
        radius: npc.radius,
        animPhase: npc.animPhase,
        age: 0,
        duration: electro ? 0.36 : 0.25,
        skidAccum: 0,
        detonated: false,
      });
    } else {
      this.m_events.push({
        kind: electro ? VisualEventKind.ShortCircuitBlast : VisualEventKind.NpcDeath,
        prevPos: { ...npc.pos },
        pos: { ...npc.pos },
        dir: { ...dir },
        radius: electro ? 15 : 26,
        strength: electro ? 1.25 : 1.85,
      });
    }
    if (emitDeathSfx) {
      this.m_audioCues.push({
        kind: electro ? AudioCueKind.ShortCircuitBlast : AudioCueKind.NpcDeath,
        pos: { ...npc.pos },
        gain: audioGain,
      });
    }
    this.m_hudNotices.push({
      kind: HudNoticeKind.KillScore,
      worldPos: { ...npc.pos },
      value: pts,
      bonus: pts >= 2,
    });

    if (allowExplosiveChain && this.m_buffs.explosiveKillsTimer > 0) {
      const kBlastR = 82;
      const chained: Npc[] = [];
      const rest: Npc[] = [];
      for (const other of this.m_npcs) {
        if (other.id === npc.id) continue;
        const d = sub(other.pos, npc.pos);
        const r = kBlastR + other.radius;
        if (lenSq(d) <= r * r) chained.push(other);
        else rest.push(other);
      }
      if (chained.length > 0) {
        this.m_npcs = rest;
        this.m_pickupBursts.push({
          id: this.m_nextEntityId++,
          pos: { ...npc.pos },
          group: PickupGroup.Attack,
          age: 0,
          duration: 0.34,
          scale: 0.95,
        });
        this.m_events.push({
          kind: electro ? VisualEventKind.ShortCircuitBlast : VisualEventKind.FireballExplode,
          prevPos: { ...npc.pos },
          pos: { ...npc.pos },
          dir: { ...dir },
          radius: electro ? 26 : 42,
          strength: 2.0,
        });
        this.m_audioCues.push({
          kind: electro ? AudioCueKind.ShortCircuitBlast : AudioCueKind.FireballImpact,
          pos: { ...npc.pos },
          gain: 0.78,
        });
        for (const v of chained) {
          ++this.m_pickupStats[PickupKind.ExplosiveKills].bonusKills;
          if (electro && this.m_lightningArcs.length < 48) {
            this.m_lightningArcs.push({
              startPos: { ...npc.pos },
              endPos: { ...v.pos },
              age: 0,
              duration: 0.22,
              seed: this.m_nextEntityId++,
            });
          }
          this.registerNpcKill(v, safeNormalize(sub(v.pos, npc.pos), dir), 0.65, false, false);
        }
      }
    }
  }

  private updateDyingNpcs(dt: number): void {
    if (this.m_dyingNpcs.length === 0) return;
    const friction = Math.exp(-8.5 * dt);
    const pad = this.m_config.borderMargin * 0.65;
    const electro = this.isElectroCoop;
    const alive: DyingNpc[] = [];

    for (const d of this.m_dyingNpcs) {
      const prev = { ...d.pos };
      d.age += dt;
      d.vel = scale(d.vel, friction);
      d.pos = {
        x: clamp(d.pos.x + d.vel.x * dt, pad, this.m_config.width - pad),
        y: clamp(d.pos.y + d.vel.y * dt, pad, this.m_config.height - pad),
      };

      d.skidAccum += len(sub(d.pos, prev));
      if (!d.detonated && d.skidAccum >= 11) {
        d.skidAccum = 0;
        this.m_events.push({
          kind: VisualEventKind.Footstep,
          prevPos: prev,
          pos: { ...d.pos },
          dir: { ...d.impactDir },
          radius: 7,
          strength: 0.7,
        });
      }

      const climaxAt = electro ? 0.255 : 0.165;
      if (!d.detonated && d.age >= climaxAt) {
        d.detonated = true;
        if (electro) {
          this.m_events.push({
            kind: VisualEventKind.ShortCircuitBlast,
            prevPos: prev,
            pos: { ...d.pos },
            dir: { ...d.impactDir },
            radius: 15,
            strength: 1.25,
          });
          this.m_screenShake = Math.max(this.m_screenShake, 0.2);
        } else {
          this.m_events.push({
            kind: VisualEventKind.NpcDeath,
            prevPos: prev,
            pos: { ...d.pos },
            dir: { ...d.impactDir },
            radius: 27,
            strength: 1.85,
          });
          this.m_screenShake = Math.max(this.m_screenShake, 0.22);
        }
      }

      if (d.age < d.duration) alive.push(d);
    }
    this.m_dyingNpcs = alive;
  }

  private processRainZoneHits(zone: RainZone): void {
    if (this.m_npcs.length === 0) return;

    const hit = new Uint8Array(this.m_npcs.length);
    let frontier: number[] = [];

    for (let i = 0; i < this.m_npcs.length; ++i) {
      const r = zone.radius + this.m_npcs[i].radius;
      if (lenSq(sub(this.m_npcs[i].pos, zone.pos)) <= r * r) {
        hit[i] = 1;
        frontier.push(i);
      }
    }
    if (frontier.length === 0) return;

    const chainR = 42;
    for (let hop = 0; hop < 2 && frontier.length > 0; ++hop) {
      const nextFrontier: number[] = [];
      for (const srcIdx of frontier) {
        const srcPos = this.m_npcs[srcIdx].pos;
        for (let j = 0; j < this.m_npcs.length; ++j) {
          if (hit[j]) continue;
          const r = chainR + this.m_npcs[j].radius;
          if (lenSq(sub(this.m_npcs[j].pos, srcPos)) <= r * r) {
            hit[j] = 1;
            nextFrontier.push(j);
            if (this.m_lightningArcs.length < 40) {
              this.m_lightningArcs.push({
                startPos: { ...srcPos },
                endPos: { ...this.m_npcs[j].pos },
                age: 0,
                duration: 0.24,
                seed: this.m_nextEntityId++,
              });
            }
          }
        }
      }
      frontier = nextFrontier;
    }

    const killedIndices: number[] = [];
    for (let i = 0; i < this.m_npcs.length; ++i) {
      if (hit[i]) killedIndices.push(i);
    }
    for (let a = 0; a < killedIndices.length && this.m_lightningArcs.length < 40; ++a) {
      const pa = this.m_npcs[killedIndices[a]].pos;
      if (a === 0 || a % 3 === 0) {
        this.m_lightningArcs.push({
          startPos: { x: zone.pos.x, y: zone.pos.y - 12 },
          endPos: { ...pa },
          age: 0,
          duration: 0.2,
          seed: this.m_nextEntityId++,
        });
      }
      if (a + 1 < killedIndices.length) {
        const pb = this.m_npcs[killedIndices[a + 1]].pos;
        if (len(sub(pb, pa)) <= 135) {
          this.m_lightningArcs.push({
            startPos: { ...pa },
            endPos: { ...pb },
            age: 0,
            duration: 0.24,
            seed: this.m_nextEntityId++,
          });
        }
      }
    }

    const firstHitOfZone = zone.kills === 0;
    zone.kills += killedIndices.length;
    if (zone.fromPlayerQ && firstHitOfZone) {
      const wasX2 = this.isDoubleScoreActive;
      ++this.m_skillshotStreak;
      this.m_bestSkillshotStreak = Math.max(this.m_bestSkillshotStreak, this.m_skillshotStreak);
      if (!wasX2 && this.isDoubleScoreActive) {
        this.m_hudNotices.push({
          kind: HudNoticeKind.StreakX2Activated,
          worldPos: { ...this.m_player.pos },
          value: this.m_skillshotStreak,
          bonus: true,
          group: PickupGroup.Attack,
        });
      }
    }

    const killedList: Npc[] = [];
    const surviving: Npc[] = [];
    for (let i = 0; i < this.m_npcs.length; ++i) {
      if (hit[i]) killedList.push(this.m_npcs[i]);
      else surviving.push(this.m_npcs[i]);
    }
    this.m_npcs = surviving;

    let sfxEmitted = 0;
    for (const v of killedList) {
      const emitSfx = sfxEmitted < 2;
      if (emitSfx) ++sfxEmitted;
      this.registerNpcKill(v, safeNormalize(sub(v.pos, zone.pos)), 0.85, emitSfx, true);
    }
    this.checkHeartMilestone();
  }

  private updateRainZones(dt: number): void {
    if (this.m_rainZones.length === 0) return;
    const alive: RainZone[] = [];
    for (const rz of this.m_rainZones) {
      rz.age += dt;
      rz.emitAccum += dt;
      if (rz.emitAccum >= 0.085 && rz.age < rz.duration * 0.9) {
        rz.emitAccum = 0;
        this.m_events.push({
          kind: VisualEventKind.RainFall,
          prevPos: { ...rz.pos },
          pos: { ...rz.pos },
          dir: { x: 0, y: 1 },
          radius: rz.radius,
          strength: 1.25,
        });
      }
      this.processRainZoneHits(rz);
      if (rz.age < rz.duration) alive.push(rz);
    }
    this.m_rainZones = alive;
  }

  private updateLightningArcs(dt: number): void {
    if (this.m_lightningArcs.length === 0) return;
    const alive: LightningArc[] = [];
    for (const arc of this.m_lightningArcs) {
      arc.age += dt;
      if (arc.age < arc.duration) alive.push(arc);
    }
    this.m_lightningArcs = alive;
  }

  private checkHeartMilestone(): void {
    const interval = Math.max(1, this.m_config.heartKillsInterval);
    const totalProg = this.heartProgressTotal;
    while (totalProg >= this.m_nextHeartKills) {
      ++this.m_pendingHeartSpawns;
      this.m_nextHeartKills += interval;
    }
    if (!this.m_heart.active && this.m_pendingHeartSpawns > 0) {
      --this.m_pendingHeartSpawns;
      this.spawnHeartPickup();
    }
  }

  private spawnHeartPickup(): void {
    const w = this.m_config.width;
    const h = this.m_config.height;
    const marginX = 85;
    const marginY = 75;

    let bestPos: Vec2 = {
      x: clamp(w - this.m_player.pos.x, marginX, w - marginX),
      y: clamp(h - this.m_player.pos.y, marginY, h - marginY),
    };
    let bestDist = -1;

    for (let attempt = 0; attempt < 48; ++attempt) {
      const cand: Vec2 = {
        x: marginX + this.nextRandFloat() * (w - 2 * marginX),
        y: marginY + this.nextRandFloat() * (h - 2 * marginY),
      };
      const distPlayer = len(sub(cand, this.m_player.pos));
      if (distPlayer >= 310) {
        bestPos = cand;
        break;
      }
      if (distPlayer > bestDist) {
        bestDist = distPlayer;
        bestPos = cand;
      }
    }

    bestPos = this.clampToArena(bestPos, 24);
    this.m_heart = {
      active: true,
      pos: { ...bestPos },
      radius: this.m_config.heartPickupRadius,
      age: 0,
      shimmerAccum: 0,
    };
    this.m_events.push({
      kind: VisualEventKind.HeartSpawn,
      prevPos: { ...bestPos },
      pos: { ...bestPos },
      dir: { x: 0, y: -1 },
      radius: 44,
      strength: 2.0,
    });
    this.m_audioCues.push({ kind: AudioCueKind.HeartSpawn, pos: { ...bestPos }, gain: 0.85 });
    this.m_hudNotices.push({
      kind: HudNoticeKind.HeartSpawned,
      worldPos: { ...bestPos },
      value: this.m_kills,
      bonus: false,
      group: PickupGroup.Treasure,
    });
  }

  private triggerReviveExplosion(): void {
    this.m_extraLives = Math.max(0, this.m_extraLives - 1);
    this.m_alive = true;

    const center = { ...this.m_player.pos };
    this.m_player.invulnTimer = Math.max(this.m_player.invulnTimer, 1.65);
    this.m_player.revivePos = { ...center };
    this.m_player.reviveAnimTimer = 0.95;
    this.m_player.castAnimTimer = 0.45;
    this.m_player.castSkill = 3;
    this.m_player.castDuration = 0.45;

    this.m_spawnTimer = Math.max(this.m_spawnTimer, 2.1);

    const kReviveBlastR = 460;
    this.m_events.push({
      kind: VisualEventKind.ReviveExplosion,
      prevPos: { ...center },
      pos: { ...center },
      dir: { ...this.m_player.facing },
      radius: kReviveBlastR * 0.45,
      strength: 3.4,
    });
    this.m_audioCues.push({ kind: AudioCueKind.ReviveExplosion, pos: { ...center }, gain: 1.0 });
    this.m_hudNotices.push({
      kind: HudNoticeKind.ReviveTriggered,
      worldPos: { ...center },
      value: 1 + this.m_extraLives,
      bonus: false,
      group: PickupGroup.Control,
    });
    this.m_screenShake = Math.max(this.m_screenShake, 1.25);

    const victims: Npc[] = [];
    const surviving: Npc[] = [];
    for (const npc of this.m_npcs) {
      const d = sub(npc.pos, center);
      const r = kReviveBlastR + npc.radius;
      if (lenSq(d) <= r * r) victims.push(npc);
      else surviving.push(npc);
    }
    this.m_npcs = surviving;
    for (const v of victims) {
      this.registerNpcKill(v, safeNormalize(sub(v.pos, center)), 0.7, false, false);
    }
    this.checkHeartMilestone();
  }

  // ============================================================================
  // Skills (Q / E / F / R) — shared with TripleQ, RapidQ, BounceQ & Mode B
  // ============================================================================
  tryCastQ(targetWorld: Vec2): boolean {
    if (!this.m_alive || this.m_player.qCooldownLeft > 0) return false;
    const baseDir = safeNormalize(sub(targetWorld, this.m_player.pos), this.m_player.facing);
    this.m_player.facing = baseDir;
    this.m_player.qCooldownLeft = this.effectiveQCooldown;
    this.m_player.castAnimTimer = 0.18;
    this.m_player.castSkill = 1;
    this.m_player.castDuration = 0.18;

    const electro = this.isElectroCoop;
    const hasTriple = this.m_buffs.tripleQTimer > 0;
    const bounces = this.m_buffs.bounceQTimer > 0 ? 2 : 0;

    const spawnQShot = (dir: Vec2, trackStreak: boolean) => {
      const proj: Projectile = {
        id: this.m_nextEntityId++,
        pos: add(this.m_player.pos, scale(dir, this.m_player.radius + this.m_config.qRadius * 0.65)),
        prevPos: add(this.m_player.pos, scale(dir, this.m_player.radius * 0.5)),
        vel: scale(dir, this.m_config.qSpeed),
        radius: this.m_config.qRadius,
        distanceLeft: this.m_config.qRange,
        age: 0,
        castShadow: true,
        fromPlayerQ: trackStreak,
        isWaterBolt: electro,
        countedStreak: false,
        bouncesLeft: bounces,
        isBounceShot: false,
        hitNpcIds: [],
      };
      this.m_projectiles.push(proj);
      if (electro) {
        this.m_events.push({
          kind: VisualEventKind.WaterWaveTrail,
          prevPos: { ...proj.prevPos },
          pos: { ...proj.pos },
          dir: { ...dir },
          radius: 15,
          strength: 1.55,
        });
      } else {
        this.m_events.push({
          kind: bounces > 0 ? VisualEventKind.RicochetTrail : VisualEventKind.FireballTrail,
          prevPos: { ...proj.prevPos },
          pos: { ...proj.pos },
          dir: { ...dir },
          radius: 15,
          strength: 1.5,
        });
      }
    };

    spawnQShot(baseDir, true);
    if (hasTriple) {
      spawnQShot(rotateVec(baseDir, -0.22), false);
      spawnQShot(rotateVec(baseDir, +0.22), false);
    }

    if (electro) {
      this.m_audioCues.push({ kind: AudioCueKind.CastRainQ, pos: { ...this.m_player.pos }, gain: 0.9 });
    } else {
      this.m_audioCues.push({
        kind: bounces > 0 ? AudioCueKind.RicochetQ : AudioCueKind.CastQ,
        pos: { ...this.m_player.pos },
        gain: 0.9,
      });
    }
    this.m_screenShake = Math.max(this.m_screenShake, 0.14);
    return true;
  }

  tryCastE(targetWorld: Vec2): boolean {
    if (!this.m_alive || this.m_player.eCooldownLeft > 0) return false;
    const origin = { ...this.m_player.pos };
    const toTarget = sub(targetWorld, origin);
    const dist = len(toTarget);
    const dir = safeNormalize(toTarget, this.m_player.facing);
    const travel = Math.min(dist, this.m_config.eMaxRange);
    const dest = this.clampToArena(add(origin, scale(dir, travel)), this.m_player.radius);

    this.m_player.flashGhostPos = { ...origin };
    this.m_player.flashGhostTimer = 0.42;
    this.m_player.prevPos = { ...origin };
    this.m_player.pos = { ...dest };
    this.m_player.facing = dir;
    this.m_player.hasMoveTarget = false;
    this.m_player.moveTarget = { ...dest };
    this.m_player.eCooldownLeft = this.m_config.eCooldown;
    this.m_player.invulnTimer = Math.max(this.m_player.invulnTimer, this.m_config.eInvulnDuration);
    this.m_player.castSkill = 0;

    this.m_events.push({ kind: VisualEventKind.FlashOrigin, prevPos: { ...origin }, pos: { ...dest }, dir, radius: 38, strength: 1.9 });
    this.m_events.push({ kind: VisualEventKind.FlashDest, prevPos: { ...origin }, pos: { ...dest }, dir, radius: 42, strength: 2.2 });
    this.m_audioCues.push({ kind: AudioCueKind.CastE, pos: { ...dest }, gain: 0.95 });
    this.m_screenShake = Math.max(this.m_screenShake, 0.34);
    return true;
  }

  tryCastF(targetWorld: Vec2): boolean {
    if (!this.m_alive || this.m_player.fCooldownLeft > 0) return false;
    const origin = { ...this.m_player.pos };
    const toTarget = sub(targetWorld, origin);
    const dist = len(toTarget);
    const dir = safeNormalize(toTarget, this.m_player.facing);
    const travel = Math.min(dist, this.m_config.fMaxRange);
    const dest = this.clampToArena(add(origin, scale(dir, travel)), this.m_player.radius);

    this.m_player.lolFlashOriginPos = { ...origin };
    this.m_player.lolFlashDestPos = { ...dest };
    this.m_player.lolFlashTimer = 0.46;
    this.m_player.prevPos = { ...origin };
    this.m_player.pos = { ...dest };
    this.m_player.facing = dir;
    this.m_player.hasMoveTarget = false;
    this.m_player.moveTarget = { ...dest };
    this.m_player.fCooldownLeft = this.m_config.fCooldown;
    this.m_player.invulnTimer = Math.max(this.m_player.invulnTimer, this.m_config.fInvulnDuration);
    this.m_player.castSkill = 0;

    this.m_events.push({ kind: VisualEventKind.LolFlash, prevPos: { ...origin }, pos: { ...dest }, dir, radius: 44, strength: 2.3 });
    this.m_audioCues.push({ kind: AudioCueKind.CastF, pos: { ...dest }, gain: 0.98 });
    this.m_screenShake = Math.max(this.m_screenShake, 0.3);
    return true;
  }

  tryCastR(): boolean {
    if (!this.m_alive || this.m_player.rCooldownLeft > 0) return false;
    const center = { ...this.m_player.pos };
    const blastR = this.m_config.rBlastRadius;

    this.m_player.rCooldownLeft = this.m_config.rCooldown;
    this.m_player.invulnTimer = Math.max(this.m_player.invulnTimer, this.m_config.rInvulnDuration);
    this.m_player.castAnimTimer = 0.38;
    this.m_player.castSkill = 3;
    this.m_player.castDuration = 0.38;

    if (this.isElectroCoop) {
      this.m_events.push({
        kind: VisualEventKind.RainFall,
        prevPos: { ...center },
        pos: { ...center },
        dir: { x: 0, y: 1 },
        radius: blastR,
        strength: 1.5,
      });
      this.m_audioCues.push({ kind: AudioCueKind.CastStormR, pos: { ...center }, gain: 1.0 });
      this.m_screenShake = Math.max(this.m_screenShake, 0.42);

      this.m_rainZones.push({
        id: this.m_nextEntityId++,
        pos: { ...center },
        radius: blastR,
        age: 0,
        duration: 1.85,
        emitAccum: 0,
        kills: 0,
        fromPlayerQ: false,
      });

      const caught: Npc[] = [];
      const surviving: Npc[] = [];
      for (const npc of this.m_npcs) {
        const d = sub(npc.pos, center);
        const r = blastR + npc.radius;
        if (lenSq(d) <= r * r) caught.push(npc);
        else surviving.push(npc);
      }
      this.m_npcs = surviving;

      let sfxCount = 0;
      for (let i = 0; i < caught.length; ++i) {
        if (i + 1 < caught.length && this.m_lightningArcs.length < 40) {
          if (len(sub(caught[i + 1].pos, caught[i].pos)) <= 125) {
            this.m_lightningArcs.push({
              startPos: { ...caught[i].pos },
              endPos: { ...caught[i + 1].pos },
              age: 0,
              duration: 0.22,
              seed: this.m_nextEntityId++,
            });
          }
        }
        const emitSfx = sfxCount < 2;
        if (emitSfx) ++sfxCount;
        this.registerNpcKill(caught[i], safeNormalize(sub(caught[i].pos, center)), 0.85, emitSfx, true);
      }
      this.checkHeartMilestone();
      return true;
    }

    this.m_player.chaosRingPos = { ...center };
    this.m_player.chaosRingTimer = 0.72;

    this.m_events.push({
      kind: VisualEventKind.WaterEvaporate,
      prevPos: { ...center },
      pos: { ...center },
      dir: { ...this.m_player.facing },
      radius: blastR,
      strength: 2.6,
    });
    this.m_events.push({
      kind: VisualEventKind.ChaosExplosion,
      prevPos: { ...center },
      pos: { ...center },
      dir: { ...this.m_player.facing },
      radius: blastR * 0.48,
      strength: 3.0,
    });
    this.m_audioCues.push({ kind: AudioCueKind.CastR, pos: { ...center }, gain: 1.0 });
    if (this.evaporateWaterInRadius(center, blastR)) {
      this.m_audioCues.push({ kind: AudioCueKind.WaterSteam, pos: { ...center }, gain: 0.92 });
    }
    this.m_screenShake = Math.max(this.m_screenShake, 0.95);

    const victims: Npc[] = [];
    const surviving: Npc[] = [];
    for (const npc of this.m_npcs) {
      const d = sub(npc.pos, center);
      const r = blastR + npc.radius;
      if (lenSq(d) <= r * r) victims.push(npc);
      else surviving.push(npc);
    }
    this.m_npcs = surviving;
    for (const v of victims) {
      this.registerNpcKill(v, safeNormalize(sub(v.pos, center)), 0.72, true, false);
    }
    this.checkHeartMilestone();

    for (let i = 0; i < 12; ++i) {
      const a = i * (6.2831853 / 12);
      const dir: Vec2 = { x: Math.cos(a), y: Math.sin(a) };
      const proj: Projectile = {
        id: this.m_nextEntityId++,
        prevPos: add(center, scale(dir, 10)),
        pos: add(center, scale(dir, 24)),
        vel: scale(dir, this.m_config.qSpeed * 0.92),
        radius: this.m_config.qRadius * 1.15,
        distanceLeft: this.m_config.qRange * 0.85,
        age: 0,
        castShadow: i % 3 === 0,
        fromPlayerQ: false,
        isWaterBolt: false,
        countedStreak: false,
        bouncesLeft: 0,
        isBounceShot: false,
        hitNpcIds: [],
      };
      this.m_projectiles.push(proj);
      this.m_events.push({ kind: VisualEventKind.FireballTrail, prevPos: { ...proj.prevPos }, pos: { ...proj.pos }, dir, radius: 16, strength: 1.9 });
    }
    return true;
  }

  spawnNpcAt(pos: Vec2, speedOverride = -1): void {
    let spd: number;
    if (speedOverride > 0) {
      spd = speedOverride;
    } else {
      const ramp = Math.min(1, this.m_survivalTime / 155 + this.m_score / 220);
      const jitter = 0.92 + 0.16 * this.nextRandFloat();
      spd = (this.m_config.npcBaseSpeed + ramp * (this.m_config.npcMaxSpeed - this.m_config.npcBaseSpeed)) * jitter;
    }
    this.m_npcs.push({
      id: this.m_nextEntityId++,
      pos: { ...pos },
      vel: { x: 0, y: 0 },
      facing: safeNormalize(sub(this.m_player.pos, pos)),
      radius: this.m_config.npcRadius,
      speed: spd,
      animPhase: this.nextRandFloat() * 6.283185,
      stepAccum: 0,
      inWater: this.isWaterWetAt(pos),
    });
  }

  private spawnWaveNpc(): void {
    const allowedNow = Math.min(this.m_config.maxActiveNpcs, 4 + Math.floor(this.m_score / 7));
    if (this.m_npcs.length >= allowedNow) return;

    const w = this.m_config.width;
    const h = this.m_config.height;
    const off = this.m_config.npcSpawnOffscreen;
    const minDist = this.m_config.npcMinSpawnDist;

    const sampleEdge = (side: number, u: number): Vec2 => {
      switch (side) {
        case 0: return { x: u * w, y: -off };
        case 1: return { x: u * w, y: h + off };
        case 2: return { x: -off, y: u * h };
        default: return { x: w + off, y: u * h };
      }
    };

    let bestPos = sampleEdge(0, 0.5);
    let bestSide = 0;
    let bestScore = -1;

    for (let attempt = 0; attempt < 20; ++attempt) {
      const side = Math.floor(this.nextRandFloat() * 4) % 4;
      const u = 0.06 + this.nextRandFloat() * 0.88;
      const cand = sampleEdge(side, u);
      const distPlayer = len(sub(cand, this.m_player.pos));

      let minNpcDist = 1e6;
      for (const existing of this.m_npcs) {
        minNpcDist = Math.min(minNpcDist, len(sub(cand, existing.pos)));
      }
      const sc = distPlayer + Math.min(minNpcDist, 140) * 0.85;
      if (distPlayer >= minDist && minNpcDist >= 72) {
        bestPos = cand;
        bestSide = side;
        break;
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestPos = cand;
        bestSide = side;
      }
    }

    this.spawnNpcAt(bestPos);

    if (this.m_score >= 10 && this.m_npcs.length < allowedNow && this.nextRandFloat() < this.m_config.pairChance) {
      const sign = this.nextRandFloat() < 0.5 ? -1 : 1;
      const pairPos: Vec2 =
        bestSide === 0 || bestSide === 1
          ? { x: clamp(bestPos.x + sign * 48, 20, w - 20), y: bestPos.y }
          : { x: bestPos.x, y: clamp(bestPos.y + sign * 48, 20, h - 20) };
      if (len(sub(pairPos, this.m_player.pos)) >= minDist * 0.85) {
        this.spawnNpcAt(pairPos);
      }
    }
  }

  private updatePlayer(dt: number, input: InputState): void {
    const p = this.m_player;
    p.prevPos = { ...p.pos };
    p.qCooldownLeft = Math.max(0, p.qCooldownLeft - dt);
    p.eCooldownLeft = Math.max(0, p.eCooldownLeft - dt);
    p.fCooldownLeft = Math.max(0, p.fCooldownLeft - dt);
    p.rCooldownLeft = Math.max(0, p.rCooldownLeft - dt);
    p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    p.castAnimTimer = Math.max(0, p.castAnimTimer - dt);
    p.moveMarkerTimer = Math.max(0, p.moveMarkerTimer - dt);
    p.flashGhostTimer = Math.max(0, p.flashGhostTimer - dt);
    p.lolFlashTimer = Math.max(0, p.lolFlashTimer - dt);
    p.chaosRingTimer = Math.max(0, p.chaosRingTimer - dt);
    p.reviveAnimTimer = Math.max(0, p.reviveAnimTimer - dt);
    p.heartGrabAnimTimer = Math.max(0, p.heartGrabAnimTimer - dt);

    const hasWasd = lenSq(input.moveAxis) > 0.01;

    if (input.stopMove) {
      if (p.hasMoveTarget) {
        this.m_events.push({
          kind: VisualEventKind.Footstep,
          prevPos: { ...p.prevPos },
          pos: { ...p.pos },
          dir: { x: -p.facing.x, y: -p.facing.y },
          radius: 7.5,
          strength: 0.55,
        });
      }
      p.hasMoveTarget = false;
      p.moveTarget = { ...p.pos };
      p.moveMarkerTimer = 0;
    } else if (hasWasd) {
      p.hasMoveTarget = false;
      p.moveTarget = { ...p.pos };
      p.moveMarkerTimer = 0;
    } else if (input.rightClickPressed || input.rightClickHeld) {
      p.moveTarget = this.clampToArena(input.cursorWorld, p.radius);
      p.hasMoveTarget = true;
      if (input.rightClickPressed) {
        p.moveMarkerPos = { ...p.moveTarget };
        p.moveMarkerTimer = 0.4;
        this.m_audioCues.push({ kind: AudioCueKind.MoveClick, pos: { ...p.moveTarget }, gain: 0.55 });
      }
    }

    if (input.castR) this.tryCastR();
    if (input.castE) this.tryCastE(input.cursorWorld);
    if (input.castF) this.tryCastF(input.cursorWorld);
    if (input.castQ) this.tryCastQ(input.cursorWorld);

    const effPlayerSpeed =
      this.m_buffs.speedHasteTimer > 0 ? this.m_config.playerSpeed * 1.35 : this.m_config.playerSpeed;

    const walkStart = { ...p.pos };
    if (hasWasd && !input.stopMove) {
      const dir = safeNormalize(input.moveAxis, p.facing);
      const stepDist = effPlayerSpeed * dt;
      p.pos = add(p.pos, scale(dir, stepDist));
      if (p.castAnimTimer <= 0) p.facing = dir;
      p.animPhase += dt * 12;
      p.footstepAccum += stepDist;
      if (p.footstepAccum >= 20) {
        p.footstepAccum = 0;
        this.m_events.push({
          kind: VisualEventKind.Footstep,
          prevPos: { ...p.prevPos },
          pos: { ...p.pos },
          dir: { x: -dir.x, y: -dir.y },
          radius: 7,
          strength: 0.55,
        });
      }
    } else if (p.hasMoveTarget) {
      const delta = sub(p.moveTarget, p.pos);
      const dist = len(delta);
      const stepDist = effPlayerSpeed * dt;
      if (dist <= stepDist || dist < 1.5) {
        p.pos = { ...p.moveTarget };
        p.hasMoveTarget = false;
      } else {
        const dir = scale(delta, 1 / dist);
        p.pos = add(p.pos, scale(dir, stepDist));
        if (p.castAnimTimer <= 0) p.facing = dir;
        p.animPhase += dt * 12;
        p.footstepAccum += stepDist;
        if (p.footstepAccum >= 20) {
          p.footstepAccum = 0;
          this.m_events.push({
            kind: VisualEventKind.Footstep,
            prevPos: { ...p.prevPos },
            pos: { ...p.pos },
            dir: { x: -dir.x, y: -dir.y },
            radius: 7,
            strength: 0.55,
          });
        }
      }
    }

    p.pos = this.clampToArena(p.pos, p.radius);
    this.m_distanceUnits += len(sub(p.pos, walkStart));

    if (this.m_heart.active) {
      this.m_heart.age += dt;
      this.m_heart.shimmerAccum += dt;
      if (this.m_heart.shimmerAccum >= 0.16) {
        this.m_heart.shimmerAccum = 0;
        this.m_events.push({
          kind: VisualEventKind.HeartSpawn,
          prevPos: { ...this.m_heart.pos },
          pos: { ...this.m_heart.pos },
          dir: { x: 0, y: -1 },
          radius: 24,
          strength: 0.75,
        });
      }
      const grabR = p.radius + this.m_heart.radius;
      if (lenSq(sub(p.pos, this.m_heart.pos)) <= grabR * grabR) {
        this.m_heart.active = false;
        ++this.m_extraLives;
        p.heartGrabPos = { ...this.m_heart.pos };
        p.heartGrabAnimTimer = 1.3;
        this.m_screenShake = Math.max(this.m_screenShake, 0.24);
        this.m_events.push({
          kind: VisualEventKind.HeartPickup,
          prevPos: { ...this.m_heart.pos },
          pos: { ...this.m_heart.pos },
          dir: { x: 0, y: -1 },
          radius: 68,
          strength: 2.8,
        });
        this.m_audioCues.push({ kind: AudioCueKind.HeartPickup, pos: { ...this.m_heart.pos }, gain: 1.0 });
        this.m_hudNotices.push({
          kind: HudNoticeKind.HeartCollected,
          worldPos: { ...this.m_heart.pos },
          value: 1 + this.m_extraLives,
          bonus: false,
          group: PickupGroup.Treasure,
        });
        this.checkHeartMilestone();
      }
    }

    this.updatePickupsAndBuffs(dt);
  }

  private updateProjectiles(dt: number): void {
    const npcKilled = new Uint8Array(this.m_npcs.length);
    const npcKillDir: Vec2[] = Array.from({ length: this.m_npcs.length }, () => ({ x: 1, y: 0 }));
    const survivingProjs: Projectile[] = [];
    const spawnedBounces: Projectile[] = [];

    for (const proj of this.m_projectiles) {
      proj.prevPos = { ...proj.pos };
      const stepV = scale(proj.vel, dt);
      proj.pos = add(proj.pos, stepV);
      proj.distanceLeft -= len(stepV);
      proj.age += dt;

      const dir = safeNormalize(proj.vel);
      let hitNpc = false;
      let destroy =
        proj.distanceLeft <= 0 ||
        proj.pos.x < 6 ||
        proj.pos.x > this.m_config.width - 6 ||
        proj.pos.y < 6 ||
        proj.pos.y > this.m_config.height - 6;

      if (!destroy) {
        for (let i = 0; i < this.m_npcs.length; ++i) {
          if (npcKilled[i]) continue;
          if (proj.hitNpcIds.includes(this.m_npcs[i].id)) continue;
          if (segmentCircleHit(proj.prevPos, proj.pos, this.m_npcs[i].pos, proj.radius + this.m_npcs[i].radius)) {
            npcKilled[i] = 1;
            npcKillDir[i] = dir;
            proj.hitNpcIds.push(this.m_npcs[i].id);
            hitNpc = true;
            destroy = true;

            if (proj.isBounceShot) {
              ++this.m_pickupStats[PickupKind.BounceQ].bonusKills;
            }

            if (proj.fromPlayerQ && !proj.countedStreak) {
              proj.countedStreak = true;
              const wasX2 = this.isDoubleScoreActive;
              ++this.m_skillshotStreak;
              this.m_bestSkillshotStreak = Math.max(this.m_bestSkillshotStreak, this.m_skillshotStreak);
              if (!wasX2 && this.isDoubleScoreActive) {
                this.m_hudNotices.push({
                  kind: HudNoticeKind.StreakX2Activated,
                  worldPos: { ...this.m_player.pos },
                  value: this.m_skillshotStreak,
                  bonus: true,
                  group: PickupGroup.Attack,
                });
              }
            }

            if (proj.isWaterBolt) {
              this.m_events.push({
                kind: VisualEventKind.WaterWaveTrail,
                prevPos: { ...proj.prevPos },
                pos: { ...proj.pos },
                dir,
                radius: 13,
                strength: 1.15,
              });
              this.m_audioCues.push({ kind: AudioCueKind.ShortCircuitBlast, pos: { ...proj.pos }, gain: 1.0 });
            } else {
              this.m_events.push({
                kind: VisualEventKind.FireballExplode,
                prevPos: { ...proj.prevPos },
                pos: { ...proj.pos },
                dir,
                radius: 22,
                strength: 1.5,
              });
              this.m_audioCues.push({ kind: AudioCueKind.FireballImpact, pos: { ...proj.pos }, gain: 1.0 });
            }
            this.m_screenShake = Math.max(this.m_screenShake, 0.36);

            // Shared BounceQ buff (works identically in Classic & Cortocircuito!)
            if (proj.bouncesLeft > 0) {
              let bestDistSq = 285 * 285;
              let bestIdx = -1;
              for (let k = 0; k < this.m_npcs.length; ++k) {
                if (npcKilled[k]) continue;
                const dSq = lenSq(sub(this.m_npcs[k].pos, this.m_npcs[i].pos));
                if (dSq < bestDistSq) {
                  bestDistSq = dSq;
                  bestIdx = k;
                }
              }
              if (bestIdx >= 0) {
                const targetPos = this.m_npcs[bestIdx].pos;
                const bDir = safeNormalize(sub(targetPos, this.m_npcs[i].pos), dir);
                spawnedBounces.push({
                  id: this.m_nextEntityId++,
                  prevPos: { ...this.m_npcs[i].pos },
                  pos: add(this.m_npcs[i].pos, scale(bDir, 8)),
                  vel: scale(bDir, this.m_config.qSpeed * 1.15),
                  radius: this.m_config.qRadius * 1.05,
                  distanceLeft: 320,
                  age: 0,
                  castShadow: false,
                  fromPlayerQ: false,
                  isWaterBolt: proj.isWaterBolt,
                  countedStreak: false,
                  bouncesLeft: proj.bouncesLeft - 1,
                  isBounceShot: true,
                  hitNpcIds: [...proj.hitNpcIds],
                });
                this.m_events.push({
                  kind: proj.isWaterBolt ? VisualEventKind.WaterWaveTrail : VisualEventKind.RicochetTrail,
                  prevPos: { ...this.m_npcs[i].pos },
                  pos: { ...targetPos },
                  dir: bDir,
                  radius: 14,
                  strength: 1.8,
                });
                this.m_audioCues.push({ kind: AudioCueKind.RicochetQ, pos: { ...this.m_npcs[i].pos }, gain: 0.85 });
              }
            }

            // Splash kills
            for (let j = 0; j < this.m_npcs.length; ++j) {
              if (npcKilled[j]) continue;
              const sr = this.m_config.qSplashRadius + this.m_npcs[j].radius;
              const sd = sub(this.m_npcs[j].pos, proj.pos);
              if (lenSq(sd) <= sr * sr) {
                npcKilled[j] = 1;
                npcKillDir[j] = safeNormalize(add(sd, scale(dir, 18)), dir);
                if (proj.isWaterBolt && this.m_lightningArcs.length < 48) {
                  this.m_lightningArcs.push({
                    startPos: { ...this.m_npcs[i].pos },
                    endPos: { ...this.m_npcs[j].pos },
                    age: 0,
                    duration: 0.24,
                    seed: this.m_nextEntityId++,
                  });
                }
              }
            }
            break;
          }
        }
      }

      const anyHit = proj.countedStreak || hitNpc;
      if (destroy && !anyHit && proj.fromPlayerQ && this.m_skillshotStreak > 0) {
        const lost = this.m_skillshotStreak;
        const lostX2 = this.isDoubleScoreActive;
        this.m_skillshotStreak = 0;
        if (lost >= 3) {
          this.m_hudNotices.push({
            kind: HudNoticeKind.StreakBroken,
            worldPos: { ...proj.pos },
            value: lost,
            bonus: lostX2,
            group: PickupGroup.Attack,
          });
        }
      }

      if (!destroy) {
        const trailKind = proj.isWaterBolt
          ? VisualEventKind.WaterWaveTrail
          : proj.isBounceShot || proj.bouncesLeft > 0
            ? VisualEventKind.RicochetTrail
            : VisualEventKind.FireballTrail;
        this.m_events.push({
          kind: trailKind,
          prevPos: { ...proj.prevPos },
          pos: { ...proj.pos },
          dir,
          radius: proj.isWaterBolt ? 12 : 11.5,
          strength: 1.35,
        });
        survivingProjs.push(proj);
      }
    }

    for (const bp of spawnedBounces) survivingProjs.push(bp);
    this.m_projectiles = survivingProjs;

    const killedNpcs: Npc[] = [];
    const killedDirs: Vec2[] = [];
    const survivingNpcs: Npc[] = [];
    for (let i = 0; i < this.m_npcs.length; ++i) {
      if (npcKilled[i]) {
        killedNpcs.push(this.m_npcs[i]);
        killedDirs.push(npcKillDir[i]);
      } else {
        survivingNpcs.push(this.m_npcs[i]);
      }
    }
    this.m_npcs = survivingNpcs;

    for (let i = 0; i < killedNpcs.length; ++i) {
      this.registerNpcKill(killedNpcs[i], killedDirs[i], 0.88, !this.isElectroCoop, true);
    }
    this.checkHeartMilestone();
  }

  private updateNpcs(dt: number): void {
    const outerPad = this.m_config.npcSpawnOffscreen + 20;
    const frostMult = this.m_buffs.slowMinionsTimer > 0 ? 0.55 : 1.0;

    for (let i = 0; i < this.m_npcs.length; ++i) {
      const npc = this.m_npcs[i];
      const prevPos = { ...npc.pos };
      const desired = safeNormalize(sub(this.m_player.pos, npc.pos), npc.facing);

      let sepX = 0;
      let sepY = 0;
      for (let j = 0; j < this.m_npcs.length; ++j) {
        if (i === j) continue;
        const dx = npc.pos.x - this.m_npcs[j].pos.x;
        const dy = npc.pos.y - this.m_npcs[j].pos.y;
        const minSep = (npc.radius + this.m_npcs[j].radius) * 1.15;
        const dSq = dx * dx + dy * dy;
        if (dSq > 1e-5 && dSq < minSep * minSep) {
          const d = Math.sqrt(dSq);
          const f = (minSep - d) / minSep / d;
          sepX += dx * f;
          sepY += dy * f;
        }
      }

      npc.inWater = this.isWaterWetAt(npc.pos);
      let effSpeed = npc.inWater ? npc.speed * this.m_config.waterNpcSlowMult : npc.speed;
      effSpeed *= frostMult;
      const moveDir = safeNormalize({ x: desired.x + sepX * 0.95, y: desired.y + sepY * 0.95 }, desired);
      npc.vel = scale(moveDir, effSpeed);
      npc.pos = {
        x: clamp(npc.pos.x + npc.vel.x * dt, -outerPad, this.m_config.width + outerPad),
        y: clamp(npc.pos.y + npc.vel.y * dt, -outerPad, this.m_config.height + outerPad),
      };
      npc.facing = safeNormalize(sub(this.m_player.pos, npc.pos), moveDir);
      npc.animPhase += dt * (npc.inWater || frostMult < 0.99 ? 6.2 : 9.0);

      npc.stepAccum += effSpeed * dt;
      if (npc.stepAccum >= 32) {
        npc.stepAccum = 0;
        this.m_events.push({
          kind: VisualEventKind.Footstep,
          prevPos,
          pos: { ...npc.pos },
          dir: { x: -moveDir.x, y: -moveDir.y },
          radius: 4.5,
          strength: 0.25,
        });
      }

      if (!this.m_godMode && this.m_player.invulnTimer <= 0) {
        const hitDist = (this.m_player.radius + npc.radius) * 0.85;
        const d = sub(this.m_player.pos, npc.pos);
        if (lenSq(d) <= hitDist * hitDist) {
          if (this.m_buffs.hasShield) {
            this.triggerShieldPop();
            return;
          }
          if (this.m_extraLives > 0) {
            this.triggerReviveExplosion();
            return;
          }
          this.m_alive = false;
          this.m_screenShake = 0.85;
          this.m_events.push({
            kind: VisualEventKind.PlayerHit,
            prevPos: { ...this.m_player.pos },
            pos: { ...this.m_player.pos },
            dir: safeNormalize(d),
            radius: 46,
            strength: 2.5,
          });
          this.m_audioCues.push({ kind: AudioCueKind.PlayerDefeated, pos: { ...this.m_player.pos }, gain: 1.0 });
          break;
        }
      }
    }
  }

  step(dt: number, input: InputState): void {
    this.m_screenShake = Math.max(0, this.m_screenShake - dt * 2.2);
    if (input.restart) {
      this.reset();
      return;
    }
    if (!this.m_alive) return;

    this.m_survivalTime += dt;
    if (!this.isElectroCoop) {
      this.updateWater(dt);
    }
    this.updatePlayer(dt, input);
    this.updateRainZones(dt);
    this.updateProjectiles(dt);
    this.updateDyingNpcs(dt);
    this.updateLightningArcs(dt);
    this.updateNpcs(dt);

    if (this.m_alive && this.m_autoSpawn) {
      this.m_spawnTimer -= dt;
      if (this.m_spawnTimer <= 0) {
        this.spawnWaveNpc();
        this.m_spawnTimer = this.currentSpawnInterval();
      }
    }
  }

  consumeEvents(): VisualEvent[] {
    const out = this.m_events;
    this.m_events = [];
    return out;
  }

  consumeAudioCues(): AudioCue[] {
    const out = this.m_audioCues;
    this.m_audioCues = [];
    return out;
  }

  consumeHudNotices(): HudNotice[] {
    const out = this.m_hudNotices;
    this.m_hudNotices = [];
    return out;
  }
}
