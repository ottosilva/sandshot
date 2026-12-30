import {
  ArenaConfig,
  AudioCue,
  AudioCueKind,
  Difficulty,
  DyingNpc,
  FinalScoreBreakdown,
  HeartPickup,
  HudNotice,
  HudNoticeKind,
  InputState,
  Npc,
  Player,
  Projectile,
  Vec2,
  VisualEvent,
  VisualEventKind,
  createDefaultConfig,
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

export class ArenaWorld {
  private m_difficulty: Difficulty;
  private m_config: ArenaConfig = createDefaultConfig();
  private m_player: Player;
  private m_npcs: Npc[] = [];
  private m_dyingNpcs: DyingNpc[] = [];
  private m_projectiles: Projectile[] = [];
  private m_events: VisualEvent[] = [];
  private m_audioCues: AudioCue[] = [];
  private m_hudNotices: HudNotice[] = [];
  private m_heart: HeartPickup = { active: false, pos: { x: 480, y: 270 }, radius: 28, age: 0, shimmerAccum: 0 };

  private m_waterFill = new Float32Array(kWaterStations);
  private m_waterHeat = new Float32Array(kWaterStations);

  private m_alive = true;
  private m_extraLives = 0;
  private m_pendingHeartSpawns = 0;
  private m_kills = 0;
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

  constructor(diff: Difficulty = Difficulty.Medium, seed = 0) {
    this.m_difficulty = diff;
    this.m_rngState = (seed !== 0 ? seed : ((Date.now() ^ 0x5a17d507) >>> 0)) || 0x5a17d507;
    this.applyDifficultyConfig(diff);
    this.m_player = makeFreshPlayer(this.m_config);
    this.reset(seed);
  }

  get difficulty(): Difficulty { return this.m_difficulty; }
  get config(): ArenaConfig { return this.m_config; }
  get player(): Player { return this.m_player; }
  get npcs(): readonly Npc[] { return this.m_npcs; }
  get dyingNpcs(): readonly DyingNpc[] { return this.m_dyingNpcs; }
  get projectiles(): readonly Projectile[] { return this.m_projectiles; }
  get heartPickup(): HeartPickup { return this.m_heart; }
  get isAlive(): boolean { return this.m_alive; }
  get extraLives(): number { return this.m_extraLives; }
  get totalHearts(): number { return this.m_alive ? 1 + this.m_extraLives : 0; }
  get kills(): number { return this.m_kills; }
  get nextHeartKills(): number { return this.m_nextHeartKills; }
  get skillshotStreak(): number { return this.m_skillshotStreak; }
  get bestSkillshotStreak(): number { return this.m_bestSkillshotStreak; }
  get isDoubleScoreActive(): boolean { return this.m_skillshotStreak >= this.m_config.skillshotStreakThreshold; }
  get pointsPerKill(): number { return this.isDoubleScoreActive ? 2 : 1; }
  get distanceKm(): number { return this.m_distanceUnits / Math.max(1, this.m_config.unitsPerKm); }
  get score(): number { return this.m_score; }
  get bestScore(): number { return this.m_bestScore; }
  get survivalTime(): number { return this.m_survivalTime; }
  get screenShake(): number { return this.m_screenShake; }
  get autoSpawn(): boolean { return this.m_autoSpawn; }
  get godMode(): boolean { return this.m_godMode; }

  setBestScore(best: number): void {
    this.m_bestScore = Math.max(0, Math.floor(best));
  }
  setAutoSpawn(enabled: boolean): void {
    this.m_autoSpawn = enabled;
  }
  setGodMode(enabled: boolean): void {
    this.m_godMode = enabled;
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
    this.m_events = [];
    this.m_audioCues = [];
    this.m_hudNotices = [];
    this.m_waterFill.fill(1);
    this.m_waterHeat.fill(0);

    this.m_alive = true;
    this.m_extraLives = 0;
    this.m_pendingHeartSpawns = 0;
    this.m_kills = 0;
    this.m_nextHeartKills = this.m_config.heartKillsInterval;
    this.m_skillshotStreak = 0;
    this.m_bestSkillshotStreak = 0;
    this.m_distanceUnits = 0;
    this.m_heart = { active: false, pos: { x: 480, y: 270 }, radius: this.m_config.heartPickupRadius, age: 0, shimmerAccum: 0 };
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

  isWaterWetAt(pos: Vec2): boolean {
    if (evalWaterSdfCpu(pos) > 0) return false;
    return this.m_waterFill[nearestWaterStation(pos)] > 0.35;
  }

  waterFillFraction(): number {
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

  private registerNpcKill(npc: Npc, impactDir: Vec2, audioGain = 0.88, emitDeathSfx = true): void {
    ++this.m_kills;
    const pts = this.pointsPerKill;
    this.m_score += pts;
    this.m_bestScore = Math.max(this.m_bestScore, this.m_score);

    const dir = safeNormalize(impactDir, safeNormalize(sub(npc.pos, this.m_player.pos)));
    if (this.m_dyingNpcs.length < 24) {
      this.m_dyingNpcs.push({
        id: npc.id,
        pos: { ...npc.pos },
        vel: scale(dir, 295),
        facing: { ...npc.facing },
        impactDir: { ...dir },
        radius: npc.radius,
        animPhase: npc.animPhase,
        age: 0,
        duration: 0.25,
        skidAccum: 0,
        detonated: false,
      });
    } else {
      this.m_events.push({
        kind: VisualEventKind.NpcDeath,
        prevPos: { ...npc.pos },
        pos: { ...npc.pos },
        dir: { ...dir },
        radius: 26,
        strength: 1.85,
      });
    }
    if (emitDeathSfx) {
      this.m_audioCues.push({ kind: AudioCueKind.NpcDeath, pos: { ...npc.pos }, gain: audioGain });
    }
    this.m_hudNotices.push({ kind: HudNoticeKind.KillScore, worldPos: { ...npc.pos }, value: pts, bonus: pts >= 2 });
  }

  private updateDyingNpcs(dt: number): void {
    if (this.m_dyingNpcs.length === 0) return;
    const friction = Math.exp(-8.5 * dt);
    const pad = this.m_config.borderMargin * 0.65;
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

      if (!d.detonated && d.age >= 0.165) {
        d.detonated = true;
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

      if (d.age < d.duration) alive.push(d);
    }
    this.m_dyingNpcs = alive;
  }

  private checkHeartMilestone(): void {
    const interval = Math.max(1, this.m_config.heartKillsInterval);
    while (this.m_kills >= this.m_nextHeartKills) {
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
    this.m_hudNotices.push({ kind: HudNoticeKind.HeartSpawned, worldPos: { ...bestPos }, value: this.m_kills, bonus: false });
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
    });
    this.m_screenShake = Math.max(this.m_screenShake, 1.25);

    const surviving: Npc[] = [];
    for (const npc of this.m_npcs) {
      const d = sub(npc.pos, center);
      const r = kReviveBlastR + npc.radius;
      if (lenSq(d) <= r * r) {
        this.registerNpcKill(npc, safeNormalize(d), 0.7, false);
      } else {
        surviving.push(npc);
      }
    }
    this.m_npcs = surviving;
    this.checkHeartMilestone();
  }

  tryCastQ(targetWorld: Vec2): boolean {
    if (!this.m_alive || this.m_player.qCooldownLeft > 0) return false;
    const dir = safeNormalize(sub(targetWorld, this.m_player.pos), this.m_player.facing);
    this.m_player.facing = dir;
    this.m_player.qCooldownLeft = this.m_config.qCooldown;
    this.m_player.castAnimTimer = 0.18;
    this.m_player.castSkill = 1;
    this.m_player.castDuration = 0.18;

    const proj: Projectile = {
      id: this.m_nextEntityId++,
      pos: add(this.m_player.pos, scale(dir, this.m_player.radius + this.m_config.qRadius * 0.65)),
      prevPos: add(this.m_player.pos, scale(dir, this.m_player.radius * 0.5)),
      vel: scale(dir, this.m_config.qSpeed),
      radius: this.m_config.qRadius,
      distanceLeft: this.m_config.qRange,
      age: 0,
      castShadow: true,
      fromPlayerQ: true,
    };
    this.m_projectiles.push(proj);
    this.m_events.push({
      kind: VisualEventKind.FireballTrail,
      prevPos: { ...proj.prevPos },
      pos: { ...proj.pos },
      dir: { ...dir },
      radius: 15,
      strength: 1.5,
    });
    this.m_audioCues.push({ kind: AudioCueKind.CastQ, pos: { ...this.m_player.pos }, gain: 0.9 });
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
    this.m_player.chaosRingPos = { ...center };
    this.m_player.chaosRingTimer = 0.72;

    this.m_events.push({ kind: VisualEventKind.WaterEvaporate, prevPos: { ...center }, pos: { ...center }, dir: { ...this.m_player.facing }, radius: blastR, strength: 2.6 });
    this.m_events.push({ kind: VisualEventKind.ChaosExplosion, prevPos: { ...center }, pos: { ...center }, dir: { ...this.m_player.facing }, radius: blastR * 0.48, strength: 3.0 });
    this.m_audioCues.push({ kind: AudioCueKind.CastR, pos: { ...center }, gain: 1.0 });
    if (this.evaporateWaterInRadius(center, blastR)) {
      this.m_audioCues.push({ kind: AudioCueKind.WaterSteam, pos: { ...center }, gain: 0.92 });
    }
    this.m_screenShake = Math.max(this.m_screenShake, 0.95);

    const surviving: Npc[] = [];
    for (const npc of this.m_npcs) {
      const d = sub(npc.pos, center);
      const r = blastR + npc.radius;
      if (lenSq(d) <= r * r) {
        this.registerNpcKill(npc, safeNormalize(d), 0.72, true);
      } else {
        surviving.push(npc);
      }
    }
    this.m_npcs = surviving;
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

    const walkStart = { ...p.pos };
    if (hasWasd && !input.stopMove) {
      const dir = safeNormalize(input.moveAxis, p.facing);
      const stepDist = this.m_config.playerSpeed * dt;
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
      const stepDist = this.m_config.playerSpeed * dt;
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
        });
        this.checkHeartMilestone();
      }
    }
  }

  private updateProjectiles(dt: number): void {
    const npcKilled = new Uint8Array(this.m_npcs.length);
    const npcKillDir: Vec2[] = Array.from({ length: this.m_npcs.length }, () => ({ x: 1, y: 0 }));
    const survivingProjs: Projectile[] = [];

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
          if (segmentCircleHit(proj.prevPos, proj.pos, this.m_npcs[i].pos, proj.radius + this.m_npcs[i].radius)) {
            npcKilled[i] = 1;
            npcKillDir[i] = dir;
            hitNpc = true;
            destroy = true;

            if (proj.fromPlayerQ) {
              const wasX2 = this.isDoubleScoreActive;
              ++this.m_skillshotStreak;
              this.m_bestSkillshotStreak = Math.max(this.m_bestSkillshotStreak, this.m_skillshotStreak);
              if (!wasX2 && this.isDoubleScoreActive) {
                this.m_hudNotices.push({
                  kind: HudNoticeKind.StreakX2Activated,
                  worldPos: { ...this.m_player.pos },
                  value: this.m_skillshotStreak,
                  bonus: true,
                });
              }
            }

            this.m_events.push({
              kind: VisualEventKind.FireballExplode,
              prevPos: { ...proj.prevPos },
              pos: { ...proj.pos },
              dir,
              radius: 22,
              strength: 1.5,
            });
            this.m_audioCues.push({ kind: AudioCueKind.FireballImpact, pos: { ...proj.pos }, gain: 1.0 });
            this.m_screenShake = Math.max(this.m_screenShake, 0.34);

            for (let j = 0; j < this.m_npcs.length; ++j) {
              if (npcKilled[j]) continue;
              const sr = this.m_config.qSplashRadius + this.m_npcs[j].radius;
              const sd = sub(this.m_npcs[j].pos, proj.pos);
              if (lenSq(sd) <= sr * sr) {
                npcKilled[j] = 1;
                npcKillDir[j] = safeNormalize(add(sd, scale(dir, 18)), dir);
              }
            }
            break;
          }
        }
      }

      if (destroy && !hitNpc && proj.fromPlayerQ && this.m_skillshotStreak > 0) {
        const lost = this.m_skillshotStreak;
        const lostX2 = this.isDoubleScoreActive;
        this.m_skillshotStreak = 0;
        if (lost >= 3) {
          this.m_hudNotices.push({ kind: HudNoticeKind.StreakBroken, worldPos: { ...proj.pos }, value: lost, bonus: lostX2 });
        }
      }

      if (!destroy) {
        this.m_events.push({
          kind: VisualEventKind.FireballTrail,
          prevPos: { ...proj.prevPos },
          pos: { ...proj.pos },
          dir,
          radius: 11.5,
          strength: 1.35,
        });
        survivingProjs.push(proj);
      }
    }

    this.m_projectiles = survivingProjs;

    const survivingNpcs: Npc[] = [];
    for (let i = 0; i < this.m_npcs.length; ++i) {
      if (npcKilled[i]) {
        this.registerNpcKill(this.m_npcs[i], npcKillDir[i], 0.88, true);
      } else {
        survivingNpcs.push(this.m_npcs[i]);
      }
    }
    this.m_npcs = survivingNpcs;
    this.checkHeartMilestone();
  }

  private updateNpcs(dt: number): void {
    const outerPad = this.m_config.npcSpawnOffscreen + 20;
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
      const effSpeed = npc.inWater ? npc.speed * this.m_config.waterNpcSlowMult : npc.speed;
      const moveDir = safeNormalize({ x: desired.x + sepX * 0.95, y: desired.y + sepY * 0.95 }, desired);
      npc.vel = scale(moveDir, effSpeed);
      npc.pos = {
        x: clamp(npc.pos.x + npc.vel.x * dt, -outerPad, this.m_config.width + outerPad),
        y: clamp(npc.pos.y + npc.vel.y * dt, -outerPad, this.m_config.height + outerPad),
      };
      npc.facing = safeNormalize(sub(this.m_player.pos, npc.pos), moveDir);
      npc.animPhase += dt * (npc.inWater ? 6.8 : 9.0);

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
    this.updateWater(dt);
    this.updatePlayer(dt, input);
    this.updateProjectiles(dt);
    this.updateDyingNpcs(dt);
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
