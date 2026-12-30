import { AudioCueKind } from "../game/types";

const TWO_PI = Math.PI * 2;
const SAMPLE_RATE = 44100;

class NoiseGen {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    let x = this.state >>> 0;
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    this.state = x >>> 0;
    return ((x | 0) as number) / 2147483648;
  }
}

class SvfFilter {
  private low = 0;
  private band = 0;
  lp = 0;
  bp = 0;
  hp = 0;

  step(input: number, cutoffHz: number, q: number, sr: number): void {
    const f = Math.max(0.001, Math.min(0.92, 2 * Math.sin((Math.PI * cutoffHz) / sr)));
    const damp = 1 / Math.max(0.5, q);
    this.low += f * this.band;
    this.hp = input - this.low - damp * this.band;
    this.band += f * this.hp;
    this.lp = this.low;
    this.bp = this.band;
  }
}

function softSat(x: number, drive = 1): number {
  return Math.tanh(x * drive);
}

function normalizePeak(buf: Float32Array, targetPeak: number): Float32Array {
  let peak = 0.0001;
  for (let i = 0; i < buf.length; ++i) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  const s = targetPeak / peak;
  for (let i = 0; i < buf.length; ++i) buf[i] *= s;
  return buf;
}

function makeClip(durationSec: number): Float32Array {
  return new Float32Array(Math.max(1, Math.floor(durationSec * SAMPLE_RATE)));
}

function synthCastQ(): Float32Array {
  const buf = makeClip(0.19);
  const rng = new NoiseGen(0xa101);
  const filt = new SvfFilter();
  let phase = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    const freq = 88 + 430 * Math.exp(-t * 58);
    phase += (TWO_PI * freq) / SAMPLE_RATE;
    const thump = Math.sin(phase) * Math.exp(-t * 28) * 0.95;
    filt.step(rng.next(), 520 + 2900 * Math.exp(-t * 16), 1.7, SAMPLE_RATE);
    const whooshEnv = Math.min(1, t / 0.0018) * Math.exp(-t * 16);
    const crackle = filt.hp * Math.exp(-t * 75) * 0.55;
    buf[i] = softSat(thump + filt.bp * whooshEnv * 0.95 + crackle, 1.4);
  }
  return normalizePeak(buf, 0.86);
}

function synthCastE(): Float32Array {
  const buf = makeClip(0.3);
  const rng = new NoiseGen(0xc303);
  const filt = new SvfFilter();
  let phSub = 0, ph1 = 0, ph2 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    const fSub = 48 + 150 * Math.exp(-t * 34);
    phSub += (TWO_PI * fSub) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 18) * 0.9;
    const f1 = 980 + 1450 * (1 - Math.exp(-t * 22));
    ph1 += (TWO_PI * f1) / SAMPLE_RATE;
    ph2 += (TWO_PI * f1 * 1.498) / SAMPLE_RATE;
    const chimeEnv = Math.min(1, t / 0.005) * Math.exp(-t * 11);
    const chime = (Math.sin(ph1) * 0.55 + Math.sin(ph2) * 0.35) * chimeEnv;
    filt.step(rng.next(), 3600 * Math.exp(-t * 4.5) + 600, 1.4, SAMPLE_RATE);
    const tail = (filt.bp * 0.5 + filt.hp * 0.35) * Math.exp(-t * 13);
    buf[i] = softSat(sub + chime * 0.72 + tail * 0.65, 1.3);
  }
  return normalizePeak(buf, 0.88);
}

function synthCastF(): Float32Array {
  // Iconic LoL-style Flash sound ("PSH-SHING!")
  const buf = makeClip(0.36);
  const rng = new NoiseGen(0x9f0f);
  const filtSnap = new SvfFilter();
  const filtAir = new SvfFilter();
  let phP = 0, ph1 = 0, ph2 = 0, ph3 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    phP += (TWO_PI * (110 + 280 * Math.exp(-t * 85))) / SAMPLE_RATE;
    const punch = Math.sin(phP) * Math.exp(-t * 42) * 0.72;
    const glide = 1 + 0.14 * (1 - Math.exp(-t * 45));
    ph1 += (TWO_PI * 1318.5 * glide) / SAMPLE_RATE;
    ph2 += (TWO_PI * 1975.5 * glide) / SAMPLE_RATE;
    ph3 += (TWO_PI * 2637.0 * glide) / SAMPLE_RATE;
    const shimEnv = Math.min(1, t / 0.0025) * Math.exp(-t * 10.5);
    const shimmer = (Math.sin(ph1) * 0.48 + Math.sin(ph2) * 0.34 + Math.sin(ph3) * 0.24) * shimEnv;
    const n = rng.next();
    filtSnap.step(n, 2200 + 3600 * Math.exp(-t * 28), 2.1, SAMPLE_RATE);
    filtAir.step(n, 820 + 3400 * Math.exp(-t * 9.5), 1.3, SAMPLE_RATE);
    const snap = (filtSnap.bp * 0.85 + filtSnap.hp * 0.65) * Math.min(1, t / 0.001) * Math.exp(-t * 36);
    const air = (filtAir.bp * 0.62 + filtAir.hp * 0.28) * Math.min(1, t / 0.008) * Math.exp(-t * 10);
    buf[i] = softSat(punch + shimmer * 0.92 + snap * 0.95 + air * 0.62, 1.35);
  }
  return normalizePeak(buf, 0.92);
}

function synthWaterSteam(): Float32Array {
  const buf = makeClip(0.76);
  const rng = new NoiseGen(0xaa10);
  const f1 = new SvfFilter();
  const f2 = new SvfFilter();
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    const n = rng.next();
    f1.step(n, 2400 + 2600 * Math.exp(-t * 4.5), 1.2, SAMPLE_RATE);
    f2.step(n, 720 + 980 * Math.exp(-t * 5.0), 1.9, SAMPLE_RATE);
    const env = Math.min(1, t / 0.025) * Math.exp(-t * 4.0);
    const sizzle = Math.abs(n) > 0.48 ? 1.35 : 0.55;
    buf[i] = softSat((f1.hp * 0.52 * sizzle + f1.bp * 0.68 + f2.bp * 0.45) * env, 1.25);
  }
  return normalizePeak(buf, 0.84);
}

function synthFireballImpact(): Float32Array {
  const buf = makeClip(0.38);
  const rng = new NoiseGen(0xd404);
  const fLow = new SvfFilter();
  const fFire = new SvfFilter();
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (34 + 110 * Math.exp(-t * 26))) / SAMPLE_RATE;
    const boom = Math.sin(ph) * Math.exp(-t * 10.5) * 1.25;
    const n = rng.next();
    fLow.step(n, 280 + 650 * Math.exp(-t * 18), 1.0, SAMPLE_RATE);
    fFire.step(n, 1650 + 1800 * Math.exp(-t * 12), 2.0, SAMPLE_RATE);
    const sizzle = Math.abs(n) > 0.55 ? 1.35 : 0.45;
    buf[i] = softSat(boom + fLow.lp * Math.exp(-t * 9) * 1.1 + fFire.bp * Math.exp(-t * 11.5) * sizzle * 0.7 + fFire.hp * Math.exp(-t * 65) * 0.55, 1.55);
  }
  return normalizePeak(buf, 0.94);
}

function synthNpcDeath(): Float32Array {
  const buf = makeClip(0.28);
  const rng = new NoiseGen(0xf606);
  const filt = new SvfFilter();
  let p1 = 0, p2 = 0, p3 = 0, pCh = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    p1 += (TWO_PI * 890) / SAMPLE_RATE;
    p2 += (TWO_PI * 1435) / SAMPLE_RATE;
    p3 += (TWO_PI * 2240) / SAMPLE_RATE;
    const metal = (Math.sin(p1) * 0.45 + Math.sin(p2) * 0.35 + Math.sin(p3) * 0.25) * Math.exp(-t * 22);
    filt.step(rng.next(), 1800 + 1600 * Math.exp(-t * 24), 1.6, SAMPLE_RATE);
    const crunch = (filt.bp * 0.85 + filt.hp * 0.45) * Math.exp(-t * 19);
    pCh += (TWO_PI * (t < 0.045 ? 660 : 880)) / SAMPLE_RATE;
    const chime = Math.sin(pCh) * Math.min(1, t / 0.008) * Math.exp(-t * 12.5) * 0.32;
    buf[i] = softSat(metal * 0.65 + crunch * 0.9 + chime, 1.3);
  }
  return normalizePeak(buf, 0.84);
}

function synthMoveClick(): Float32Array {
  const buf = makeClip(0.045);
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (420 + 240 * Math.exp(-t * 90))) / SAMPLE_RATE;
    buf[i] = Math.sin(ph) * Math.min(1, t / 0.002) * Math.exp(-t * 85) * 0.45;
  }
  return normalizePeak(buf, 0.24);
}

function synthPlayerDefeated(): Float32Array {
  const buf = makeClip(0.55);
  const rng = new NoiseGen(0x2808);
  const filt = new SvfFilter();
  let p1 = 0, p2 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    p1 += (TWO_PI * (40 + 110 * Math.exp(-t * 6.5))) / SAMPLE_RATE;
    p2 += (TWO_PI * (62 + 140 * Math.exp(-t * 8.0))) / SAMPLE_RATE;
    const bass = (Math.sin(p1) * 0.7 + Math.sin(p2) * 0.45) * Math.exp(-t * 4.5);
    filt.step(rng.next(), 420 * Math.exp(-t * 5) + 90, 1.2, SAMPLE_RATE);
    buf[i] = softSat(bass + filt.lp * Math.exp(-t * 8) * 0.9, 1.5);
  }
  return normalizePeak(buf, 0.92);
}

function synthCastR(): Float32Array {
  const buf = makeClip(0.85);
  const rng = new NoiseGen(0x3909);
  const fLow = new SvfFilter();
  const fRoar = new SvfFilter();
  let pSub = 0, pRing = 0, pHarm = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    pSub += (TWO_PI * (28 + 125 * Math.exp(-t * 14))) / SAMPLE_RATE;
    const sub = Math.sin(pSub) * Math.exp(-t * 3.8) * 1.35;
    const fR = 220 + 440 * Math.exp(-t * 9);
    pRing += (TWO_PI * fR) / SAMPLE_RATE;
    pHarm += (TWO_PI * fR * 1.5) / SAMPLE_RATE;
    const shock = (Math.sin(pRing) * 0.55 + Math.sin(pHarm) * 0.35) * Math.min(1, t / 0.008) * Math.exp(-t * 5.8);
    const n = rng.next();
    fLow.step(n, 240 + 900 * Math.exp(-t * 7), 1.1, SAMPLE_RATE);
    fRoar.step(n, 1400 + 2200 * Math.exp(-t * 4.5), 1.8, SAMPLE_RATE);
    buf[i] = softSat(sub + shock + fLow.lp * Math.exp(-t * 4.2) * 1.25 + (fRoar.bp * 0.75 + fRoar.hp * 0.3) * Math.exp(-t * 4.8), 1.65);
  }
  return normalizePeak(buf, 0.98);
}

function synthHeartSpawn(): Float32Array {
  const buf = makeClip(0.38);
  const notes = [783.99, 1174.66];
  const starts = [0, 0.075];
  const ph = [0, 0];
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    let sig = 0;
    for (let k = 0; k < 2; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * 8.5);
      sig += (Math.sin(ph[k]) * 0.72 + Math.sin(ph[k] * 2) * 0.28) * env;
    }
    buf[i] = softSat(sig * 0.7, 1.15);
  }
  return normalizePeak(buf, 0.78);
}

function synthHeartPickup(): Float32Array {
  const buf = makeClip(1.25);
  const rng = new NoiseGen(0x8e0e);
  const fAir = new SvfFilter();
  const arpNotes = [587.33, 739.99, 880, 1174.66, 1479.98];
  const arpStarts = [0, 0.048, 0.096, 0.148, 0.21];
  const arpPh = [0, 0, 0, 0, 0];
  const padFreqs = [146.83, 220, 293.66, 369.99, 440, 587.33];
  const padA = [0, 0, 0, 0, 0, 0];
  const padB = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    let arp = 0;
    for (let k = 0; k < 5; ++k) {
      const lt = t - arpStarts[k];
      if (lt < 0) continue;
      arpPh[k] += (TWO_PI * arpNotes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * (k === 4 ? 3.2 : 5.2));
      arp += (Math.sin(arpPh[k]) * 0.62 + Math.sin(arpPh[k] * 2) * 0.26 + Math.sin(arpPh[k] * 3) * 0.12) * env * (k === 4 ? 0.52 : 0.36);
    }
    const swellA = Math.min(1, t / 0.14);
    const padEnv = swellA * Math.exp(-Math.max(0, t - 0.26) * 2.35);
    let pad = 0;
    for (let k = 0; k < 6; ++k) {
      padA[k] += (TWO_PI * padFreqs[k] * 0.9965) / SAMPLE_RATE;
      padB[k] += (TWO_PI * padFreqs[k] * 1.0035) / SAMPLE_RATE;
      const voice = 0.5 * (Math.sin(padA[k]) + Math.sin(padB[k])) + 0.22 * Math.sin(padA[k] * 2) * (0.4 + 0.6 * swellA);
      pad += voice * (k === 0 ? 0.34 : k === 5 ? 0.22 : 0.26);
    }
    fAir.step(rng.next(), 3400 + 2200 * swellA, 1.8, SAMPLE_RATE);
    const halo = (fAir.bp * 0.55 + fAir.hp * 0.35) * Math.min(1, t / 0.05) * Math.exp(-t * 3.4) * 0.22;
    buf[i] = softSat(arp + pad * padEnv * 0.68 + halo, 1.25);
  }
  return normalizePeak(buf, 0.94);
}

function synthReviveExplosion(): Float32Array {
  const buf = makeClip(0.95);
  const rng = new NoiseGen(0x6c0c);
  const fTh = new SvfFilter();
  const fZap = new SvfFilter();
  let pSub = 0, pBuzz = 0, pC1 = 0, pC2 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    pSub += (TWO_PI * (30 + 145 * Math.exp(-t * 13))) / SAMPLE_RATE;
    const sub = Math.sin(pSub) * Math.exp(-t * 3.4) * 1.35;
    pBuzz += (TWO_PI * (120 + 380 * Math.exp(-t * 6))) / SAMPLE_RATE;
    const arc = (Math.sin(pBuzz) > 0 ? 1 : -1) * 0.35;
    const n = rng.next();
    fTh.step(n, 220 + 850 * Math.exp(-t * 6), 1.1, SAMPLE_RATE);
    fZap.step(n + arc * 0.45, 2600 + 2400 * Math.sin(t * 75), 2.4, SAMPLE_RATE);
    const gate = Math.abs(Math.sin(t * 62 + n * 2.5)) > 0.52 ? 1.35 : 0.35;
    pC1 += (TWO_PI * 440) / SAMPLE_RATE;
    pC2 += (TWO_PI * 659.25) / SAMPLE_RATE;
    const chord = (Math.sin(pC1) * 0.4 + Math.sin(pC2) * 0.32) * Math.min(1, t / 0.03) * Math.exp(-t * 4);
    buf[i] = softSat(sub + fTh.lp * Math.exp(-t * 3.8) * 1.15 + (fZap.bp * 0.85 + fZap.hp * 0.55) * gate * Math.exp(-t * 4.4) + chord, 1.6);
  }
  return normalizePeak(buf, 0.98);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<AudioCueKind, AudioBuffer>();
  private volume = 0.72;
  private muted = false;
  private lastKillTimeMs = -10000;
  private killStreak = 0;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx({ latencyHint: "interactive" });
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      const load = (kind: AudioCueKind, samples: Float32Array) => {
        if (!this.ctx) return;
        const b = this.ctx.createBuffer(1, samples.length, SAMPLE_RATE);
        b.getChannelData(0).set(samples);
        this.buffers.set(kind, b);
      };

      load(AudioCueKind.CastQ, synthCastQ());
      load(AudioCueKind.CastE, synthCastE());
      load(AudioCueKind.CastF, synthCastF());
      load(AudioCueKind.CastR, synthCastR());
      load(AudioCueKind.WaterSteam, synthWaterSteam());
      load(AudioCueKind.FireballImpact, synthFireballImpact());
      load(AudioCueKind.NpcDeath, synthNpcDeath());
      load(AudioCueKind.MoveClick, synthMoveClick());
      load(AudioCueKind.PlayerDefeated, synthPlayerDefeated());
      load(AudioCueKind.HeartSpawn, synthHeartSpawn());
      load(AudioCueKind.HeartPickup, synthHeartPickup());
      load(AudioCueKind.ReviveExplosion, synthReviveExplosion());
    } catch {
      this.ctx = null;
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1.3, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
  }

  play(kind: AudioCueKind, pan = 0, gain = 1): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    const buf = this.buffers.get(kind);
    if (!buf) return;

    let pitch = 0.94 + Math.random() * 0.12;
    if (kind === AudioCueKind.NpcDeath) {
      const now = performance.now();
      if (now - this.lastKillTimeMs < 1350) {
        this.killStreak = Math.min(this.killStreak + 1, 6);
      } else {
        this.killStreak = 0;
      }
      this.lastKillTimeMs = now;
      pitch *= Math.pow(1.059463, this.killStreak);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.5, Math.min(2.0, pitch));

    const gNode = this.ctx.createGain();
    gNode.gain.value = Math.max(0, Math.min(1.5, gain));

    if (typeof this.ctx.createStereoPanner === "function") {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.7, Math.min(0.7, pan));
      src.connect(gNode);
      gNode.connect(panner);
      panner.connect(this.masterGain);
    } else {
      src.connect(gNode);
      gNode.connect(this.masterGain);
    }
    src.start();
  }
}
