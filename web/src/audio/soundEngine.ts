import { AudioCue, AudioCueFlag, AudioCueKind, GameMode } from "../game/types";

const TWO_PI = Math.PI * 2;
const SAMPLE_RATE = 44100;

// D-Major Pentatonic frequencies (Hz) for musical Q hitmarkers & coin arcs
const PENTATONIC_D = [
  587.33, 659.25, 739.99, 880.0, 987.77,
  1174.66, 1318.51, 1479.98, 1760.0, 1975.53,
  2349.32,
];

class NoiseGen {
  private state: number;
  constructor(seed: number) {
    this.state = (seed >>> 0) || 0x13579bdf;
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

interface StereoClip {
  left: Float32Array;
  right: Float32Array;
}

function softSat(x: number, drive = 1): number {
  return Math.tanh(x * drive);
}

function makeStereo(durationSec: number): StereoClip {
  const n = Math.max(1, Math.floor(durationSec * SAMPLE_RATE));
  return { left: new Float32Array(n), right: new Float32Array(n) };
}

function normalizeStereo(clip: StereoClip, targetPeak: number): StereoClip {
  let peak = 0.0001;
  for (let i = 0; i < clip.left.length; ++i) {
    const a = Math.max(Math.abs(clip.left[i]), Math.abs(clip.right[i]));
    if (a > peak) peak = a;
  }
  const s = targetPeak / peak;
  for (let i = 0; i < clip.left.length; ++i) {
    clip.left[i] *= s;
    clip.right[i] *= s;
  }
  return clip;
}

function monoToStereo(mono: Float32Array, targetPeak: number, haasSamples = 0, widen = 0): StereoClip {
  const n = mono.length;
  const clip: StereoClip = { left: new Float32Array(n), right: new Float32Array(n) };
  for (let i = 0; i < n; ++i) {
    const l = mono[i];
    const r = i >= haasSamples ? mono[i - haasSamples] : 0;
    const mid = 0.5 * (l + r);
    const side = 0.5 * (l - r) * (1 + widen);
    clip.left[i] = mid + side;
    clip.right[i] = mid - side;
  }
  return normalizeStereo(clip, targetPeak);
}

// ============================================================================
// THE STAR: Q Ability (Cast, Unified Smooth Impact->Kill, Hitmarker, Collateral)
// ============================================================================

function synthCastQ(variant: number): StereoClip {
  const dur = 0.175 + (variant % 3) * 0.006;
  const buf = new Float32Array(Math.floor(dur * SAMPLE_RATE));
  const rng = new NoiseGen(0xa101 + variant * 7919);
  const fWhoosh = new SvfFilter();
  const fSnap = new SvfFilter();
  const pitchVar = 0.96 + (variant % 5) * 0.02;
  let phThump = 0;
  let phIgnite = 0;

  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    const n = rng.next();

    // 1. Sub-2ms snappy ignition click (Ezreal Q crisp launch)
    const click = t < 0.003 ? Math.sin((t / 0.003) * Math.PI) * (0.65 + 0.35 * n) : 0;

    // 2. Tight chest-punch pitch sweep
    phThump += (TWO_PI * (82 + 410 * Math.exp(-t * 68)) * pitchVar) / SAMPLE_RATE;
    const thump = Math.sin(phThump) * Math.min(1, t / 0.0012) * Math.exp(-t * 32) * 0.96;

    // 3. Harmonic solar spark sweep
    phIgnite += (TWO_PI * (587.33 + 310 * Math.exp(-t * 42)) * pitchVar) / SAMPLE_RATE;
    const sparkTone = Math.sin(phIgnite) * Math.min(1, t / 0.002) * Math.exp(-t * 38) * 0.26;

    // 4. Aerodynamic whoosh tail
    fWhoosh.step(n, (640 + 3100 * Math.exp(-t * 20)) * pitchVar, 1.85, SAMPLE_RATE);
    fSnap.step(n, 3800 + 1800 * Math.exp(-t * 55), 1.4, SAMPLE_RATE);
    const whoosh = fWhoosh.bp * Math.min(1, t / 0.0022) * Math.exp(-t * 18.5) * 0.95;
    const crackle = fSnap.hp * Math.exp(-t * 82) * 0.62;

    buf[i] = softSat(click * 0.52 + thump + sparkTone + whoosh + crackle, 1.38);
  }
  return monoToStereo(buf, 0.88, 12 + variant * 2, 0.22);
}

function synthCastRainQ(variant: number): StereoClip {
  const buf = new Float32Array(Math.floor(0.185 * SAMPLE_RATE));
  const rng = new NoiseGen(0xbb11 + variant * 6131);
  const fJet = new SvfFilter();
  const fSpray = new SvfFilter();
  const pVar = 0.96 + (variant % 5) * 0.02;
  let phPop = 0;

  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    const n = rng.next();
    phPop += (TWO_PI * (290 + 780 * (1 - Math.exp(-t * 62))) * pVar) / SAMPLE_RATE;
    const pop = Math.sin(phPop) * Math.min(1, t / 0.0014) * Math.exp(-t * 28) * 0.82;
    fJet.step(n, (860 + 3200 * Math.exp(-t * 19)) * pVar, 1.9, SAMPLE_RATE);
    fSpray.step(n, 4200 + 1800 * Math.exp(-t * 26), 1.5, SAMPLE_RATE);
    const env = Math.min(1, t / 0.0018) * Math.exp(-t * 17.5);
    buf[i] = softSat(pop + (fJet.bp * 0.95 + fSpray.hp * 0.52) * env, 1.32);
  }
  return monoToStereo(buf, 0.88, 14 + variant * 2, 0.25);
}

// UNIFIED SINGLE-EVENT SMOOTH Q IMPACT -> KILL -> DISSOLVE (Classic Fireball)
// Zero delayed pop, zero stacked death sound — ONE continuous organic arc from t=0!
function synthFireballImpactUnified(variant: number): StereoClip {
  const clip = makeStereo(0.37);
  const rngL = new NoiseGen(0xd404 + variant * 5381);
  const rngR = new NoiseGen(0xd499 + variant * 7333);
  const fSub = new SvfFilter();
  const fFireL = new SvfFilter();
  const fFireR = new SvfFilter();
  const fAir = new SvfFilter();
  const pVar = 0.965 + (variant % 5) * 0.017;

  let phSub = 0;
  let phBody = 0;
  let phM1 = 0;
  let phM2 = 0;

  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const nL = rngL.next();
    const nR = rngR.next();

    // Stage 1 (0..35ms): Ultra-crisp kinetic transient + chest sub-punch
    const snap = t < 0.004 ? Math.sin((t / 0.004) * Math.PI) * 0.65 : 0;
    phSub += (TWO_PI * (42 + 128 * Math.exp(-t * 26)) * pVar) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.min(1, t / 0.0012) * Math.exp(-t * 11.2) * 1.18;

    // Stage 2 (12..140ms): Smooth warm ember bloom + subtle armor dissolution shimmer
    phBody += (TWO_PI * (146.83 + 110 * Math.exp(-t * 18)) * pVar) / SAMPLE_RATE;
    const bodyBloom = Math.sin(phBody) * Math.min(1, t / 0.012) * Math.exp(-t * 14.5) * 0.34;

    phM1 += (TWO_PI * 739.99 * pVar) / SAMPLE_RATE;
    phM2 += (TWO_PI * 1174.66 * pVar) / SAMPLE_RATE;
    const dissolveBell =
      (Math.sin(phM1) * 0.52 + Math.sin(phM2) * 0.36) *
      Math.min(1, Math.max(0, t - 0.008) / 0.022) *
      Math.exp(-t * 16.5) *
      0.24;

    // Stage 3 (25..360ms): Continuous stereo ember/ash whoosh tail tapering seamlessly
    fSub.step((nL + nR) * 0.5, 290 + 780 * Math.exp(-t * 14), 1.05, SAMPLE_RATE);
    fFireL.step(nL, 1450 + 2100 * Math.exp(-t * 9.5), 1.65, SAMPLE_RATE);
    fFireR.step(nR, 1580 + 1950 * Math.exp(-t * 9.0), 1.65, SAMPLE_RATE);
    fAir.step((nL - nR) * 0.7, 3600 + 2200 * Math.exp(-t * 12), 1.35, SAMPLE_RATE);

    const lowTail = fSub.lp * Math.exp(-t * 9.8) * 0.92;
    const fireEnv = Math.min(1, t / 0.008) * Math.exp(-t * 10.2);
    const sizzleL = Math.abs(nL) > 0.62 ? 1.28 : 0.62;
    const sizzleR = Math.abs(nR) > 0.62 ? 1.28 : 0.62;
    const ashAir = fAir.hp * Math.min(1, t / 0.015) * Math.exp(-t * 11.5) * 0.32;

    const common = snap + sub + bodyBloom + dissolveBell + lowTail;
    clip.left[i] = softSat(common + fFireL.bp * fireEnv * sizzleL * 0.56 + ashAir, 1.42);
    clip.right[i] = softSat(common + fFireR.bp * fireEnv * sizzleR * 0.56 - ashAir * 0.85, 1.42);
  }
  return normalizeStereo(clip, 0.94);
}

// UNIFIED SINGLE-EVENT SMOOTH SHORT-CIRCUIT IMPACT -> ZAP -> DISSOLVE (Mode B ElectroCoop)
function synthShortCircuitUnified(variant: number): StereoClip {
  const clip = makeStereo(0.42);
  const rngL = new NoiseGen(0xcc12 + variant * 4999);
  const rngR = new NoiseGen(0xcc99 + variant * 6917);
  const fSub = new SvfFilter();
  const fArcL = new SvfFilter();
  const fArcR = new SvfFilter();
  const fSpark = new SvfFilter();
  const pVar = 0.965 + (variant % 5) * 0.017;

  let phSub = 0;
  let phAc = 0;
  let phChirp = 0;
  let phMod = 0;

  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const nL = rngL.next();
    const nR = rngR.next();

    // Crisp hydro-electric punch at t=0
    phSub += (TWO_PI * (38 + 135 * Math.exp(-t * 25)) * pVar) / SAMPLE_RATE;
    const boom = Math.sin(phSub) * Math.min(1, t / 0.0012) * Math.exp(-t * 9.5) * 1.12;

    // Continuous 120Hz AC arc crackle smoothly melting into vapor sizzle
    phAc += (TWO_PI * 120 * pVar) / SAMPLE_RATE;
    const ac = (Math.sin(phAc) > 0 ? 0.5 : -0.5) + 0.32 * Math.sin(phAc * 2) + 0.22 * Math.sin(phAc * 3);
    const arcEnv = Math.min(1, t / 0.003) * Math.exp(-t * 9.2);
    const gate = 0.45 + 0.85 * Math.pow(Math.abs(Math.sin(t * 68 + nL * 1.8)), 1.5);

    // Subtle descending robot-circuit chirp integrated directly in the first 75ms
    let chirp = 0;
    if (t < 0.08) {
      phMod += (TWO_PI * 48) / SAMPLE_RATE;
      const fCh = (880 - 380 * (t / 0.08) + 120 * Math.sin(phMod)) * pVar;
      phChirp += (TWO_PI * fCh) / SAMPLE_RATE;
      chirp = (Math.sin(phChirp) * 0.65 + (Math.sin(phChirp) > 0 ? 0.35 : -0.35)) * Math.min(1, t / 0.004) * Math.exp(-t * 26) * 0.34;
    }

    fSub.step((nL + nR) * 0.5, 250 + 760 * Math.exp(-t * 14), 1.05, SAMPLE_RATE);
    fArcL.step(nL * 0.65 + ac * 0.55, 1950 + 2600 * Math.exp(-t * 10), 2.1, SAMPLE_RATE);
    fArcR.step(nR * 0.65 - ac * 0.55, 2120 + 2400 * Math.exp(-t * 9.5), 2.1, SAMPLE_RATE);
    fSpark.step((nL - nR) * 0.65, 4500, 1.6, SAMPLE_RATE);

    const lowTail = fSub.lp * Math.exp(-t * 8.6) * 0.96;
    const snap = fSpark.hp * Math.exp(-t * 88) * 0.72;
    const sizzle = fSpark.hp * Math.min(1, t / 0.02) * Math.exp(-t * 7.8) * 0.28;

    const common = boom + lowTail + chirp;
    clip.left[i] = softSat(common + (fArcL.bp * 0.72 + fArcL.hp * 0.36) * gate * arcEnv + snap + sizzle, 1.48);
    clip.right[i] = softSat(common + (fArcR.bp * 0.72 + fArcR.hp * 0.36) * gate * arcEnv - snap * 0.75 - sizzle * 0.85, 1.48);
  }
  return normalizeStereo(clip, 0.94);
}

// DEDICATED PENTATONIC Q HITMARKER (Overwatch reverse-fizz + Valorant harmonic crispness!)
function synthQHitmarker(variant: number): StereoClip {
  const clip = makeStereo(0.115);
  const rng = new NoiseGen(0x51a7 + variant * 3571);
  const fCrisp = new SvfFilter();
  let ph1 = 0;
  let ph2 = 0;
  let ph3 = 0;
  const fBase = 587.33; // D5 base; playbackRate pitches cleanly along D-major pentatonic!

  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const n = rng.next();

    // 1. Sub-2ms razor click ("bottle-cap" crispness)
    const tick = t < 0.0024 ? Math.sin((t / 0.0024) * Math.PI) * 0.95 : 0;

    // 2. Pure crystalline pentatonic bell + octave + fifth overtone
    ph1 += (TWO_PI * fBase) / SAMPLE_RATE;
    ph2 += (TWO_PI * fBase * 2.0) / SAMPLE_RATE;
    ph3 += (TWO_PI * fBase * 3.0) / SAMPLE_RATE;
    const bellEnv = Math.min(1, t / 0.0014) * Math.exp(-t * 32);
    const bell = (Math.sin(ph1) * 0.62 + Math.sin(ph2) * 0.34 + Math.sin(ph3) * 0.14) * bellEnv;

    // 3. Subtle Overwatch-inspired bright air-fizz bloom (peaking gently at 22ms)
    fCrisp.step(n, 4600 + 2800 * (t / 0.115), 1.6, SAMPLE_RATE);
    const fizzEnv = Math.sin(Math.min(1, t / 0.032) * Math.PI * 0.5) * Math.exp(-Math.max(0, t - 0.018) * 34);
    const fizz = fCrisp.hp * fizzEnv * 0.38;

    const l = softSat(tick * 0.72 + bell * 1.1 + fizz * 0.95, 1.25);
    const r = softSat(tick * 0.72 + bell * 1.05 - fizz * 0.78, 1.25);
    clip.left[i] = l;
    clip.right[i] = r;
  }
  return normalizeStereo(clip, 0.92);
}

function synthQCollateral(): StereoClip {
  const clip = makeStereo(0.24);
  const notes = [880.0, 1174.66, 1760.0];
  const starts = [0.0, 0.022, 0.048];
  const ph = [0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 3; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.002) * Math.exp(-lt * 16.5);
      const v = (Math.sin(ph[k]) * 0.68 + Math.sin(ph[k] * 2) * 0.28) * env * 0.48;
      l += v * (k === 0 ? 1.0 : k === 1 ? 0.8 : 0.95);
      r += v * (k === 0 ? 0.8 : k === 1 ? 1.0 : 0.95);
    }
    clip.left[i] = softSat(l, 1.2);
    clip.right[i] = softSat(r, 1.2);
  }
  return normalizeStereo(clip, 0.9);
}

function synthTripleQFan(): StereoClip {
  const clip = makeStereo(0.16);
  const rngL = new NoiseGen(0x3a11);
  const rngR = new NoiseGen(0x3a99);
  const fL = new SvfFilter();
  const fR = new SvfFilter();
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    fL.step(rngL.next(), 1800 + 2600 * Math.exp(-t * 22), 1.9, SAMPLE_RATE);
    fR.step(rngR.next(), 2100 + 2400 * Math.exp(-t * 20), 1.9, SAMPLE_RATE);
    const eL = Math.min(1, t / 0.006) * Math.exp(-t * 24);
    const eR = Math.min(1, Math.max(0, t - 0.012) / 0.006) * Math.exp(-Math.max(0, t - 0.012) * 24);
    clip.left[i] = softSat((fL.bp * 0.9 + fL.hp * 0.45) * eL, 1.25);
    clip.right[i] = softSat((fR.bp * 0.9 + fR.hp * 0.45) * eR, 1.25);
  }
  return normalizeStereo(clip, 0.82);
}

function synthStreakMilestone(): StereoClip {
  const clip = makeStereo(0.32);
  const notes = [587.33, 880.0, 1174.66];
  const starts = [0.0, 0.036, 0.072];
  const ph = [0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 3; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * 10.5);
      const s = (Math.sin(ph[k]) * 0.65 + Math.sin(ph[k] * 2) * 0.25 + Math.sin(ph[k] * 3) * 0.1) * env * 0.45;
      l += s * (k === 1 ? 0.78 : 1.0);
      r += s * (k === 0 ? 0.78 : 1.0);
    }
    clip.left[i] = softSat(l, 1.18);
    clip.right[i] = softSat(r, 1.18);
  }
  return normalizeStereo(clip, 0.88);
}

function synthStreakOverdriveX2(): StereoClip {
  const clip = makeStereo(0.95);
  const rng = new NoiseGen(0x2525);
  const fShimmer = new SvfFilter();
  const arp = [587.33, 739.99, 880.0, 1174.66, 1479.98, 1760.0];
  const starts = [0.0, 0.035, 0.07, 0.105, 0.145, 0.19];
  const ph = [0, 0, 0, 0, 0, 0];
  let phSub = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    phSub += (TWO_PI * (73.42 + 73.42 * (1 - Math.exp(-t * 14)))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.min(1, t / 0.02) * Math.exp(-t * 3.8) * 0.75;
    let l = sub;
    let r = sub;
    for (let k = 0; k < 6; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * arp[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * (k >= 4 ? 3.4 : 6.2));
      const v = (Math.sin(ph[k]) * 0.62 + Math.sin(ph[k] * 2) * 0.28 + Math.sin(ph[k] * 3) * 0.1) * env * 0.36;
      const panL = k % 2 === 0 ? 1.0 : 0.72;
      const panR = k % 2 === 0 ? 0.72 : 1.0;
      l += v * panL;
      r += v * panR;
    }
    fShimmer.step(rng.next(), 3600 + 2600 * Math.min(1, t / 0.25), 1.6, SAMPLE_RATE);
    const halo = fShimmer.hp * Math.min(1, t / 0.04) * Math.exp(-t * 3.8) * 0.24;
    clip.left[i] = softSat(l + halo, 1.25);
    clip.right[i] = softSat(r - halo * 0.85, 1.25);
  }
  return normalizeStereo(clip, 0.94);
}

function synthStreakBroken(): StereoClip {
  const buf = new Float32Array(Math.floor(0.28 * SAMPLE_RATE));
  const rng = new NoiseGen(0xdead);
  const filt = new SvfFilter();
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    p1 += (TWO_PI * (440 * Math.exp(-t * 4.8) + 120)) / SAMPLE_RATE;
    p2 += (TWO_PI * (311.13 * Math.exp(-t * 5.2) + 88)) / SAMPLE_RATE;
    const tone = (Math.sin(p1) * 0.55 + Math.sin(p2) * 0.4) * Math.min(1, t / 0.004) * Math.exp(-t * 10.5);
    filt.step(rng.next(), 1800 * Math.exp(-t * 10) + 320, 1.8, SAMPLE_RATE);
    const fizz = filt.bp * Math.exp(-t * 14) * 0.45;
    buf[i] = softSat(tone + fizz, 1.28);
  }
  return monoToStereo(buf, 0.82, 16, 0.2);
}

// ============================================================================
// E (Split Origin / Dest), F (Flash), Near-Miss, R (Chaos / Storm / Wipe)
// ============================================================================

function synthCastEOrigin(): StereoClip {
  const buf = new Float32Array(Math.floor(0.14 * SAMPLE_RATE));
  const rng = new NoiseGen(0xc301);
  const filt = new SvfFilter();
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (140 + 420 * (t / 0.14))) / SAMPLE_RATE;
    const suck = Math.sin(ph) * Math.min(1, t / 0.01) * Math.exp(-t * 24) * 0.72;
    filt.step(rng.next(), 600 + 3400 * (t / 0.14), 1.9, SAMPLE_RATE);
    const air = filt.bp * Math.min(1, t / 0.006) * Math.exp(-t * 22) * 0.85;
    buf[i] = softSat(suck + air, 1.25);
  }
  return monoToStereo(buf, 0.8, 10, 0.2);
}

function synthCastEDest(): StereoClip {
  const clip = makeStereo(0.28);
  const rng = new NoiseGen(0xc303);
  const filt = new SvfFilter();
  let phSub = 0;
  let ph1 = 0;
  let ph2 = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    phSub += (TWO_PI * (52 + 165 * Math.exp(-t * 36))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 19) * 0.92;
    const f1 = 980 + 1480 * (1 - Math.exp(-t * 24));
    ph1 += (TWO_PI * f1) / SAMPLE_RATE;
    ph2 += (TWO_PI * f1 * 1.498) / SAMPLE_RATE;
    const chime = (Math.sin(ph1) * 0.55 + Math.sin(ph2) * 0.36) * Math.min(1, t / 0.004) * Math.exp(-t * 11.5);
    filt.step(rng.next(), 3600 * Math.exp(-t * 5) + 600, 1.4, SAMPLE_RATE);
    const tail = (filt.bp * 0.5 + filt.hp * 0.35) * Math.exp(-t * 13.5);
    clip.left[i] = softSat(sub + chime * 0.78 + tail * 0.65, 1.3);
    clip.right[i] = softSat(sub + chime * 0.72 - tail * 0.55, 1.3);
  }
  return normalizeStereo(clip, 0.88);
}

function synthCastF(): StereoClip {
  const clip = makeStereo(0.36);
  const rngL = new NoiseGen(0x9f0f);
  const rngR = new NoiseGen(0x9f9f);
  const fSnap = new SvfFilter();
  const fAirL = new SvfFilter();
  const fAirR = new SvfFilter();
  let phP = 0;
  let ph1 = 0;
  let ph2 = 0;
  let ph3 = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    phP += (TWO_PI * (110 + 290 * Math.exp(-t * 88))) / SAMPLE_RATE;
    const punch = Math.sin(phP) * Math.exp(-t * 42) * 0.75;
    const glide = 1 + 0.14 * (1 - Math.exp(-t * 45));
    ph1 += (TWO_PI * 1318.5 * glide) / SAMPLE_RATE;
    ph2 += (TWO_PI * 1975.5 * glide) / SAMPLE_RATE;
    ph3 += (TWO_PI * 2637.0 * glide) / SAMPLE_RATE;
    const shimEnv = Math.min(1, t / 0.0022) * Math.exp(-t * 10.5);
    const shimmer = (Math.sin(ph1) * 0.48 + Math.sin(ph2) * 0.34 + Math.sin(ph3) * 0.24) * shimEnv;
    const nL = rngL.next();
    const nR = rngR.next();
    fSnap.step((nL + nR) * 0.5, 2200 + 3600 * Math.exp(-t * 28), 2.1, SAMPLE_RATE);
    fAirL.step(nL, 820 + 3400 * Math.exp(-t * 9.5), 1.3, SAMPLE_RATE);
    fAirR.step(nR, 940 + 3200 * Math.exp(-t * 9.2), 1.3, SAMPLE_RATE);
    const snap = (fSnap.bp * 0.85 + fSnap.hp * 0.65) * Math.min(1, t / 0.001) * Math.exp(-t * 36);
    const airEnv = Math.min(1, t / 0.008) * Math.exp(-t * 10);
    clip.left[i] = softSat(punch + shimmer * 0.92 + snap * 0.95 + (fAirL.bp * 0.62 + fAirL.hp * 0.28) * airEnv * 0.65, 1.35);
    clip.right[i] = softSat(punch + shimmer * 0.92 + snap * 0.95 + (fAirR.bp * 0.62 + fAirR.hp * 0.28) * airEnv * 0.65, 1.35);
  }
  return normalizeStereo(clip, 0.94);
}

function synthNearMissDodge(): StereoClip {
  const clip = makeStereo(0.24);
  const rng = new NoiseGen(0x7777);
  const filt = new SvfFilter();
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const f = 740 + 1180 * (1 - Math.exp(-t * 26));
    p1 += (TWO_PI * f) / SAMPLE_RATE;
    p2 += (TWO_PI * f * 1.5) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.003) * Math.exp(-t * 16);
    const ring = (Math.sin(p1) * 0.58 + Math.sin(p2) * 0.34) * env;
    filt.step(rng.next(), 2400 + 2800 * (1 - Math.exp(-t * 18)), 2.2, SAMPLE_RATE);
    const whoosh = filt.bp * Math.min(1, t / 0.005) * Math.exp(-t * 19) * 0.65;
    clip.left[i] = softSat(ring + whoosh * 0.95, 1.2);
    clip.right[i] = softSat(ring * 0.92 - whoosh * 0.85, 1.2);
  }
  return normalizeStereo(clip, 0.86);
}

function synthCastR(): StereoClip {
  const clip = makeStereo(0.88);
  const rngL = new NoiseGen(0x3909);
  const rngR = new NoiseGen(0x3999);
  const fLow = new SvfFilter();
  const fRoarL = new SvfFilter();
  const fRoarR = new SvfFilter();
  let pSub = 0;
  let pRing = 0;
  let pHarm = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    pSub += (TWO_PI * (28 + 130 * Math.exp(-t * 14))) / SAMPLE_RATE;
    const sub = Math.sin(pSub) * Math.exp(-t * 3.6) * 1.38;
    const fR = 220 + 440 * Math.exp(-t * 9);
    pRing += (TWO_PI * fR) / SAMPLE_RATE;
    pHarm += (TWO_PI * fR * 1.5) / SAMPLE_RATE;
    const shock = (Math.sin(pRing) * 0.55 + Math.sin(pHarm) * 0.35) * Math.min(1, t / 0.008) * Math.exp(-t * 5.6);
    const nL = rngL.next();
    const nR = rngR.next();
    fLow.step((nL + nR) * 0.5, 240 + 900 * Math.exp(-t * 7), 1.1, SAMPLE_RATE);
    fRoarL.step(nL, 1400 + 2200 * Math.exp(-t * 4.5), 1.8, SAMPLE_RATE);
    fRoarR.step(nR, 1520 + 2100 * Math.exp(-t * 4.3), 1.8, SAMPLE_RATE);
    const low = fLow.lp * Math.exp(-t * 4.2) * 1.22;
    const roarEnv = Math.exp(-t * 4.8);
    clip.left[i] = softSat(sub + shock + low + (fRoarL.bp * 0.78 + fRoarL.hp * 0.32) * roarEnv, 1.6);
    clip.right[i] = softSat(sub + shock + low + (fRoarR.bp * 0.78 + fRoarR.hp * 0.32) * roarEnv, 1.6);
  }
  return normalizeStereo(clip, 0.96);
}

function synthCastStormR(): StereoClip {
  const clip = makeStereo(1.05);
  const rngL = new NoiseGen(0xdd13);
  const rngR = new NoiseGen(0xdd99);
  const fSub = new SvfFilter();
  const fArcL = new SvfFilter();
  const fArcR = new SvfFilter();
  const fRain = new SvfFilter();
  let phSub = 0;
  let phAc = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const nL = rngL.next();
    const nR = rngR.next();
    phSub += (TWO_PI * (26 + 145 * Math.exp(-t * 11))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 3.1) * 1.38;
    phAc += (TWO_PI * 120) / SAMPLE_RATE;
    const acBuzz = (Math.sin(phAc) > 0 ? 0.6 : -0.6) + 0.35 * Math.sin(phAc * 3);
    fSub.step((nL + nR) * 0.5, 180 + 720 * Math.exp(-t * 4.5), 1.0, SAMPLE_RATE);
    fArcL.step(nL * 0.65 + acBuzz * 0.55, 2400 + 2200 * Math.sin(t * 58), 2.4, SAMPLE_RATE);
    fArcR.step(nR * 0.65 - acBuzz * 0.55, 2550 + 2100 * Math.cos(t * 54), 2.4, SAMPLE_RATE);
    fRain.step((nL - nR) * 0.7, 2600 + 1800 * Math.exp(-t * 2.8), 0.9, SAMPLE_RATE);
    const crackle = Math.abs(Math.sin(t * 68 + nL * 2.8)) > 0.45 ? 1.4 : 0.3;
    const thunder = fSub.lp * Math.exp(-t * 2.8) * 1.22;
    const monsoon = (fRain.bp * 0.58 + fRain.hp * 0.34) * Math.min(1, t / 0.02) * Math.exp(-t * 2.4);
    clip.left[i] = softSat(sub + thunder + (fArcL.bp * 0.85 + fArcL.hp * 0.52) * crackle * Math.exp(-t * 4.2) + monsoon, 1.6);
    clip.right[i] = softSat(sub + thunder + (fArcR.bp * 0.85 + fArcR.hp * 0.52) * crackle * Math.exp(-t * 4.2) - monsoon * 0.85, 1.6);
  }
  return normalizeStereo(clip, 0.96);
}

function synthUltWipeChoir(): StereoClip {
  const clip = makeStereo(0.92);
  const freqs = [293.66, 440.0, 587.33, 739.99, 880.0];
  const phL = [0, 0, 0, 0, 0];
  const phR = [0, 0, 0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / 0.09) * Math.exp(-Math.max(0, t - 0.14) * 3.4);
    let l = 0;
    let r = 0;
    for (let k = 0; k < 5; ++k) {
      phL[k] += (TWO_PI * freqs[k] * 0.9965) / SAMPLE_RATE;
      phR[k] += (TWO_PI * freqs[k] * 1.0035) / SAMPLE_RATE;
      l += (Math.sin(phL[k]) + 0.25 * Math.sin(phL[k] * 2)) * 0.26;
      r += (Math.sin(phR[k]) + 0.25 * Math.sin(phR[k] * 2)) * 0.26;
    }
    clip.left[i] = softSat(l * env, 1.18);
    clip.right[i] = softSat(r * env, 1.18);
  }
  return normalizeStereo(clip, 0.88);
}

function synthWaterSteam(): StereoClip {
  const clip = makeStereo(0.72);
  const rngL = new NoiseGen(0xaa10);
  const rngR = new NoiseGen(0xaa99);
  const f1L = new SvfFilter();
  const f1R = new SvfFilter();
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const nL = rngL.next();
    const nR = rngR.next();
    const cut = 2400 + 2600 * Math.exp(-t * 4.5);
    f1L.step(nL, cut, 1.2, SAMPLE_RATE);
    f1R.step(nR, cut * 1.06, 1.2, SAMPLE_RATE);
    const env = Math.min(1, t / 0.025) * Math.exp(-t * 4.0);
    clip.left[i] = softSat((f1L.hp * 0.55 + f1L.bp * 0.68) * env, 1.22);
    clip.right[i] = softSat((f1R.hp * 0.55 + f1R.bp * 0.68) * env, 1.22);
  }
  return normalizeStereo(clip, 0.84);
}

function synthNpcDeath(variant: number): StereoClip {
  const buf = new Float32Array(Math.floor(0.26 * SAMPLE_RATE));
  const rng = new NoiseGen(0xf606 + variant * 4099);
  const filt = new SvfFilter();
  const pVar = 0.95 + (variant % 5) * 0.025;
  let p1 = 0;
  let p2 = 0;
  let pCh = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    p1 += (TWO_PI * 860 * pVar) / SAMPLE_RATE;
    p2 += (TWO_PI * 1390 * pVar) / SAMPLE_RATE;
    const metal = (Math.sin(p1) * 0.45 + Math.sin(p2) * 0.35) * Math.exp(-t * 23);
    filt.step(rng.next(), (1750 + 1600 * Math.exp(-t * 24)) * pVar, 1.6, SAMPLE_RATE);
    const crunch = (filt.bp * 0.85 + filt.hp * 0.45) * Math.exp(-t * 19.5);
    pCh += (TWO_PI * (t < 0.045 ? 587.33 : 880.0)) / SAMPLE_RATE;
    const chime = Math.sin(pCh) * Math.min(1, t / 0.008) * Math.exp(-t * 13) * 0.28;
    buf[i] = softSat(metal * 0.65 + crunch * 0.9 + chime, 1.3);
  }
  return monoToStereo(buf, 0.82, 10 + variant * 2, 0.18);
}

function synthRicochetQ(): StereoClip {
  const buf = new Float32Array(Math.floor(0.16 * SAMPLE_RATE));
  const rng = new NoiseGen(0x7d0d);
  const filt = new SvfFilter();
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    const f = 980 + 1150 * Math.exp(-t * 38) * Math.sin(t * 140 + 1.2);
    ph += (TWO_PI * Math.max(280, f)) / SAMPLE_RATE;
    const ping = Math.sin(ph) * Math.min(1, t / 0.0015) * Math.exp(-t * 24);
    filt.step(rng.next(), 3200 * Math.exp(-t * 14) + 800, 2.2, SAMPLE_RATE);
    buf[i] = softSat(ping * 0.95 + (filt.bp * 0.7 + filt.hp * 0.5) * Math.exp(-t * 32) * 0.72, 1.35);
  }
  return monoToStereo(buf, 0.86, 12, 0.22);
}

// ============================================================================
// Rewards, Pickups, Coins, Shield, Readiness, Movement & UI
// ============================================================================

function synthPickupSpawn(): StereoClip {
  const buf = new Float32Array(Math.floor(0.22 * SAMPLE_RATE));
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    p1 += (TWO_PI * 587.33) / SAMPLE_RATE;
    p2 += (TWO_PI * 880.0) / SAMPLE_RATE;
    const e1 = Math.min(1, t / 0.004) * Math.exp(-t * 18);
    const e2 = t > 0.032 ? Math.min(1, (t - 0.032) / 0.004) * Math.exp(-(t - 0.032) * 14) : 0;
    buf[i] = softSat(Math.sin(p1) * e1 * 0.48 + Math.sin(p2) * e2 * 0.52, 1.15);
  }
  return monoToStereo(buf, 0.72, 10, 0.18);
}

function synthCoinStep(): StereoClip {
  const buf = new Float32Array(Math.floor(0.16 * SAMPLE_RATE));
  let ph = 0;
  const f = 880.0; // pitched along D-major pentatonic via playbackRate!
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * f) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.002) * Math.exp(-t * 19);
    buf[i] = softSat((Math.sin(ph) * 0.65 + Math.sin(ph * 2) * 0.28 + Math.sin(ph * 3) * 0.12) * env, 1.18);
  }
  return monoToStereo(buf, 0.84, 8, 0.18);
}

function synthCoinArcJackpot(): StereoClip {
  const clip = makeStereo(0.62);
  const notes = [880.0, 1174.66, 1479.98, 1760.0, 2349.32];
  const starts = [0.0, 0.032, 0.064, 0.098, 0.135];
  const ph = [0, 0, 0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 5; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.0025) * Math.exp(-lt * (k === 4 ? 4.8 : 9.0));
      const v = (Math.sin(ph[k]) + 0.34 * Math.sin(ph[k] * 2) + 0.14 * Math.sin(ph[k] * 3)) * env * 0.32;
      l += v * (k % 2 === 0 ? 1.0 : 0.78);
      r += v * (k % 2 === 0 ? 0.78 : 1.0);
    }
    clip.left[i] = softSat(l, 1.2);
    clip.right[i] = softSat(r, 1.2);
  }
  return normalizeStereo(clip, 0.92);
}

function synthHeartSpawn(): StereoClip {
  const clip = makeStereo(0.42);
  const notes = [739.99, 1174.66, 1479.98];
  const starts = [0, 0.065, 0.13];
  const ph = [0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 3; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * 7.5);
      const v = (Math.sin(ph[k]) * 0.7 + Math.sin(ph[k] * 2) * 0.28) * env * 0.42;
      l += v * (k === 1 ? 0.8 : 1.0);
      r += v * (k === 0 ? 0.8 : 1.0);
    }
    clip.left[i] = softSat(l, 1.15);
    clip.right[i] = softSat(r, 1.15);
  }
  return normalizeStereo(clip, 0.84);
}

function synthHeartPickup(): StereoClip {
  const clip = makeStereo(1.25);
  const rng = new NoiseGen(0x8e0e);
  const fAir = new SvfFilter();
  const arpNotes = [587.33, 739.99, 880, 1174.66, 1479.98];
  const arpStarts = [0, 0.048, 0.096, 0.148, 0.21];
  const arpPh = [0, 0, 0, 0, 0];
  const padFreqs = [146.83, 220, 293.66, 369.99, 440, 587.33];
  const padA = [0, 0, 0, 0, 0, 0];
  const padB = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let arpL = 0;
    let arpR = 0;
    for (let k = 0; k < 5; ++k) {
      const lt = t - arpStarts[k];
      if (lt < 0) continue;
      arpPh[k] += (TWO_PI * arpNotes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * (k === 4 ? 3.2 : 5.2));
      const v = (Math.sin(arpPh[k]) * 0.62 + Math.sin(arpPh[k] * 2) * 0.26 + Math.sin(arpPh[k] * 3) * 0.12) * env * (k === 4 ? 0.52 : 0.36);
      arpL += v * (k % 2 === 0 ? 1.0 : 0.78);
      arpR += v * (k % 2 === 0 ? 0.78 : 1.0);
    }
    const swellA = Math.min(1, t / 0.14);
    const padEnv = swellA * Math.exp(-Math.max(0, t - 0.26) * 2.35);
    let padL = 0;
    let padR = 0;
    for (let k = 0; k < 6; ++k) {
      padA[k] += (TWO_PI * padFreqs[k] * 0.9965) / SAMPLE_RATE;
      padB[k] += (TWO_PI * padFreqs[k] * 1.0035) / SAMPLE_RATE;
      const w = k === 0 ? 0.34 : k === 5 ? 0.22 : 0.26;
      padL += (Math.sin(padA[k]) + 0.22 * Math.sin(padA[k] * 2) * (0.4 + 0.6 * swellA)) * w;
      padR += (Math.sin(padB[k]) + 0.22 * Math.sin(padB[k] * 2) * (0.4 + 0.6 * swellA)) * w;
    }
    fAir.step(rng.next(), 3400 + 2200 * swellA, 1.8, SAMPLE_RATE);
    const halo = (fAir.bp * 0.55 + fAir.hp * 0.35) * Math.min(1, t / 0.05) * Math.exp(-t * 3.4) * 0.22;
    clip.left[i] = softSat(arpL + padL * padEnv * 0.68 + halo, 1.25);
    clip.right[i] = softSat(arpR + padR * padEnv * 0.68 - halo * 0.85, 1.25);
  }
  return normalizeStereo(clip, 0.94);
}

function synthShieldBreak(): StereoClip {
  const clip = makeStereo(0.36);
  const rngL = new NoiseGen(0x541e);
  const rngR = new NoiseGen(0x5499);
  const fL = new SvfFilter();
  const fR = new SvfFilter();
  const glassFreqs = [1860, 2637, 3520, 4698];
  const ph = [0, 0, 0, 0];
  let phSub = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    phSub += (TWO_PI * (65 + 160 * Math.exp(-t * 32))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 16) * 0.78;
    let shardsL = 0;
    let shardsR = 0;
    for (let k = 0; k < 4; ++k) {
      const lt = t - k * 0.011;
      if (lt < 0) continue;
      ph[k] += (TWO_PI * glassFreqs[k]) / SAMPLE_RATE;
      const v = Math.sin(ph[k]) * Math.min(1, lt / 0.0015) * Math.exp(-lt * (15 + k * 3)) * 0.38;
      shardsL += v * (k % 2 === 0 ? 1.0 : 0.65);
      shardsR += v * (k % 2 === 0 ? 0.65 : 1.0);
    }
    fL.step(rngL.next(), 3800 + 2400 * Math.exp(-t * 12), 2.1, SAMPLE_RATE);
    fR.step(rngR.next(), 4200 + 2200 * Math.exp(-t * 11), 2.1, SAMPLE_RATE);
    const crackEnv = Math.min(1, t / 0.0015) * Math.exp(-t * 18);
    clip.left[i] = softSat(sub + shardsL + (fL.hp * 0.62 + fL.bp * 0.5) * crackEnv, 1.38);
    clip.right[i] = softSat(sub + shardsR + (fR.hp * 0.62 + fR.bp * 0.5) * crackEnv, 1.38);
  }
  return normalizeStereo(clip, 0.94);
}

function synthReviveExplosion(): StereoClip {
  const clip = makeStereo(0.95);
  const rngL = new NoiseGen(0x6c0c);
  const rngR = new NoiseGen(0x6c99);
  const fTh = new SvfFilter();
  const fZapL = new SvfFilter();
  const fZapR = new SvfFilter();
  let pSub = 0;
  let pBuzz = 0;
  let pC1 = 0;
  let pC2 = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    pSub += (TWO_PI * (30 + 145 * Math.exp(-t * 13))) / SAMPLE_RATE;
    const sub = Math.sin(pSub) * Math.exp(-t * 3.4) * 1.32;
    pBuzz += (TWO_PI * (120 + 380 * Math.exp(-t * 6))) / SAMPLE_RATE;
    const arc = (Math.sin(pBuzz) > 0 ? 1 : -1) * 0.35;
    const nL = rngL.next();
    const nR = rngR.next();
    fTh.step((nL + nR) * 0.5, 220 + 850 * Math.exp(-t * 6), 1.1, SAMPLE_RATE);
    fZapL.step(nL + arc * 0.45, 2600 + 2400 * Math.sin(t * 75), 2.4, SAMPLE_RATE);
    fZapR.step(nR - arc * 0.45, 2750 + 2200 * Math.cos(t * 71), 2.4, SAMPLE_RATE);
    const gate = Math.abs(Math.sin(t * 62 + nL * 2.5)) > 0.52 ? 1.35 : 0.35;
    pC1 += (TWO_PI * 440) / SAMPLE_RATE;
    pC2 += (TWO_PI * 659.25) / SAMPLE_RATE;
    const chord = (Math.sin(pC1) * 0.4 + Math.sin(pC2) * 0.32) * Math.min(1, t / 0.03) * Math.exp(-t * 4);
    const base = sub + fTh.lp * Math.exp(-t * 3.8) * 1.12 + chord;
    clip.left[i] = softSat(base + (fZapL.bp * 0.85 + fZapL.hp * 0.52) * gate * Math.exp(-t * 4.4), 1.58);
    clip.right[i] = softSat(base + (fZapR.bp * 0.85 + fZapR.hp * 0.52) * gate * Math.exp(-t * 4.4), 1.58);
  }
  return normalizeStereo(clip, 0.96);
}

function synthPickupTreasure(): StereoClip {
  const clip = makeStereo(0.56);
  const freqs = [1046.5, 1318.5, 1568.0, 2093.0];
  const delays = [0.0, 0.045, 0.09, 0.14];
  const ph = [0, 0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 4; ++k) {
      const lt = t - delays[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * freqs[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * (k === 3 ? 6.2 : 9.5));
      const s = (Math.sin(ph[k]) + 0.32 * Math.sin(ph[k] * 2) + 0.14 * Math.sin(ph[k] * 3)) * env * 0.34;
      l += s * (k % 2 === 0 ? 1.0 : 0.78);
      r += s * (k % 2 === 0 ? 0.78 : 1.0);
    }
    clip.left[i] = softSat(l, 1.22);
    clip.right[i] = softSat(r, 1.22);
  }
  return normalizeStereo(clip, 0.88);
}

function synthPickupAttack(): StereoClip {
  const buf = new Float32Array(Math.floor(0.5 * SAMPLE_RATE));
  const rng = new NoiseGen(0xa419);
  const filt = new SvfFilter();
  let phSub = 0;
  let ph1 = 0;
  let ph2 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    phSub += (TWO_PI * (68 + 185 * Math.exp(-t * 24))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 11) * 0.85;
    const f1 = 440 + 440 * (1 - Math.exp(-t * 14));
    ph1 += (TWO_PI * f1) / SAMPLE_RATE;
    ph2 += (TWO_PI * f1 * 1.498) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.004) * Math.exp(-t * 6.8);
    const chord = (Math.sin(ph1) * 0.55 + Math.sin(ph2) * 0.42 + 0.22 * Math.sin(ph1 * 2)) * env;
    filt.step(rng.next(), 2400 * Math.exp(-t * 7) + 650, 1.8, SAMPLE_RATE);
    buf[i] = softSat(sub + chord * 0.85 + (filt.bp * 0.45 + filt.hp * 0.35) * Math.exp(-t * 12) * 0.55, 1.35);
  }
  return monoToStereo(buf, 0.9, 14, 0.22);
}

function synthPickupControl(): StereoClip {
  const clip = makeStereo(0.58);
  const rng = new NoiseGen(0xc020);
  const filt = new SvfFilter();
  const freqs = [1174.66, 1760.0, 2349.32];
  const ph = [0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 3; ++k) {
      const lt = t - k * 0.032;
      if (lt < 0) continue;
      ph[k] += (TWO_PI * freqs[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.004) * Math.exp(-lt * (5.2 + k * 1.4));
      const v = (Math.sin(ph[k]) + 0.25 * Math.sin(ph[k] * 2.756)) * env * 0.38;
      l += v * (k === 1 ? 0.78 : 1.0);
      r += v * (k === 0 ? 0.78 : 1.0);
    }
    filt.step(rng.next(), 3600 + 1200 * Math.exp(-t * 6), 2.2, SAMPLE_RATE);
    const frost = filt.hp * Math.min(1, t / 0.015) * Math.exp(-t * 8) * 0.38;
    clip.left[i] = softSat(l + frost, 1.18);
    clip.right[i] = softSat(r - frost * 0.85, 1.18);
  }
  return normalizeStereo(clip, 0.86);
}

function synthPickupTempo(): StereoClip {
  const clip = makeStereo(0.56);
  const rng = new NoiseGen(0xe721);
  const filt = new SvfFilter();
  const freqs = [783.99, 987.77, 1174.66, 1567.98];
  const ph = [0, 0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 4; ++k) {
      const lt = t - k * 0.036;
      if (lt < 0) continue;
      ph[k] += (TWO_PI * freqs[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.003) * Math.exp(-lt * (k === 3 ? 5.6 : 10.5));
      const v = (Math.sin(ph[k]) + 0.3 * Math.sin(ph[k] * 2)) * env * 0.36;
      l += v * (k % 2 === 0 ? 1.0 : 0.78);
      r += v * (k % 2 === 0 ? 0.78 : 1.0);
    }
    filt.step(rng.next(), 900 + 3200 * (1 - Math.exp(-t * 9)), 2.0, SAMPLE_RATE);
    const sweep = filt.bp * Math.min(1, t / 0.01) * Math.exp(-t * 7.5) * 0.55;
    clip.left[i] = softSat(l + sweep, 1.24);
    clip.right[i] = softSat(r + sweep * 0.88, 1.24);
  }
  return normalizeStereo(clip, 0.88);
}

function synthSkillReady(tier: number): StereoClip {
  const dur = tier === 2 ? 0.38 : 0.2;
  const clip = makeStereo(dur);
  const notes = tier === 0 ? [880.0, 1174.66] : tier === 1 ? [1174.66, 1760.0] : [587.33, 880.0, 1479.98];
  const ph = notes.map(() => 0);
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < notes.length; ++k) {
      const lt = t - k * 0.036;
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.002) * Math.exp(-lt * (tier === 2 ? 9.5 : 18));
      const v = (Math.sin(ph[k]) * 0.72 + Math.sin(ph[k] * 2) * 0.22) * env * 0.45;
      l += v * (k % 2 === 0 ? 1.0 : 0.8);
      r += v * (k % 2 === 0 ? 0.8 : 1.0);
    }
    clip.left[i] = softSat(l, 1.12);
    clip.right[i] = softSat(r, 1.12);
  }
  return normalizeStereo(clip, tier === 2 ? 0.86 : 0.74);
}

function synthBuffExpire(): StereoClip {
  const buf = new Float32Array(Math.floor(0.18 * SAMPLE_RATE));
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (520 * Math.exp(-t * 6.5) + 180)) / SAMPLE_RATE;
    buf[i] = Math.sin(ph) * Math.min(1, t / 0.006) * Math.exp(-t * 16) * 0.55;
  }
  return monoToStereo(buf, 0.58, 10, 0.14);
}

function synthWaterStep(variant: number): StereoClip {
  const buf = new Float32Array(Math.floor(0.085 * SAMPLE_RATE));
  const rng = new NoiseGen(0x2a7e + variant * 2999);
  const filt = new SvfFilter();
  let ph = 0;
  const pVar = 0.92 + (variant % 5) * 0.04;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (420 + 620 * (t / 0.085)) * pVar) / SAMPLE_RATE;
    const drop = Math.sin(ph) * Math.min(1, t / 0.002) * Math.exp(-t * 42) * 0.42;
    filt.step(rng.next(), (1400 + 2200 * Math.exp(-t * 28)) * pVar, 2.2, SAMPLE_RATE);
    buf[i] = softSat(drop + filt.bp * Math.min(1, t / 0.003) * Math.exp(-t * 34) * 0.75, 1.18);
  }
  return monoToStereo(buf, 0.42, 6, 0.15);
}

function synthStopBrake(): StereoClip {
  const buf = new Float32Array(Math.floor(0.065 * SAMPLE_RATE));
  const rng = new NoiseGen(0x5709);
  const filt = new SvfFilter();
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (160 * Math.exp(-t * 40) + 68)) / SAMPLE_RATE;
    filt.step(rng.next(), 1800 * Math.exp(-t * 30) + 420, 1.5, SAMPLE_RATE);
    buf[i] = softSat(Math.sin(ph) * Math.exp(-t * 48) * 0.55 + filt.bp * Math.exp(-t * 42) * 0.65, 1.2);
  }
  return monoToStereo(buf, 0.46, 5, 0.12);
}

function synthMoveClick(variant: number): StereoClip {
  const buf = new Float32Array(Math.floor(0.042 * SAMPLE_RATE));
  let ph = 0;
  const pVar = 0.94 + (variant % 5) * 0.03;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (420 + 240 * Math.exp(-t * 95)) * pVar) / SAMPLE_RATE;
    buf[i] = Math.sin(ph) * Math.min(1, t / 0.0018) * Math.exp(-t * 88) * 0.45;
  }
  return monoToStereo(buf, 0.24, 4, 0.08);
}

function synthUiClick(): StereoClip {
  const buf = new Float32Array(Math.floor(0.04 * SAMPLE_RATE));
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (880 + 440 * Math.exp(-t * 90))) / SAMPLE_RATE;
    buf[i] = Math.sin(ph) * Math.min(1, t / 0.0015) * Math.exp(-t * 82) * 0.45;
  }
  return monoToStereo(buf, 0.34, 4, 0.08);
}

function synthScoreTallyTick(): StereoClip {
  const buf = new Float32Array(Math.floor(0.065 * SAMPLE_RATE));
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * 739.99) / SAMPLE_RATE;
    buf[i] = (Math.sin(ph) * 0.68 + Math.sin(ph * 2) * 0.28) * Math.min(1, t / 0.0015) * Math.exp(-t * 48);
  }
  return monoToStereo(buf, 0.56, 4, 0.1);
}

function synthNewRecordFanfare(): StereoClip {
  const clip = makeStereo(1.05);
  const notes = [587.33, 739.99, 880.0, 1174.66, 1760.0];
  const starts = [0.0, 0.065, 0.13, 0.195, 0.28];
  const ph = [0, 0, 0, 0, 0];
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let k = 0; k < 5; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.004) * Math.exp(-lt * (k === 4 ? 2.6 : 5.5));
      const v = (Math.sin(ph[k]) * 0.6 + Math.sin(ph[k] * 2) * 0.28 + Math.sin(ph[k] * 3) * 0.12) * env * 0.36;
      l += v * (k % 2 === 0 ? 1.0 : 0.78);
      r += v * (k % 2 === 0 ? 0.78 : 1.0);
    }
    clip.left[i] = softSat(l, 1.2);
    clip.right[i] = softSat(r, 1.2);
  }
  return normalizeStereo(clip, 0.92);
}

function synthPlayerDefeated(): StereoClip {
  const buf = new Float32Array(Math.floor(0.55 * SAMPLE_RATE));
  const rng = new NoiseGen(0x2808);
  const filt = new SvfFilter();
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    p1 += (TWO_PI * (40 + 110 * Math.exp(-t * 6.5))) / SAMPLE_RATE;
    p2 += (TWO_PI * (62 + 140 * Math.exp(-t * 8.0))) / SAMPLE_RATE;
    const bass = (Math.sin(p1) * 0.7 + Math.sin(p2) * 0.45) * Math.exp(-t * 4.5);
    filt.step(rng.next(), 420 * Math.exp(-t * 5) + 90, 1.2, SAMPLE_RATE);
    buf[i] = softSat(bass + filt.lp * Math.exp(-t * 8) * 0.9, 1.5);
  }
  return monoToStereo(buf, 0.92, 16, 0.2);
}

function synthCooldownDeny(): StereoClip {
  const buf = new Float32Array(Math.floor(0.11 * SAMPLE_RATE));
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (t < 0.048 ? 240 : 185)) / SAMPLE_RATE;
    buf[i] = softSat(Math.sin(ph) * Math.min(1, t / 0.003) * Math.exp(-t * 24), 1.18);
  }
  return monoToStereo(buf, 0.56, 6, 0.1);
}

// ============================================================================
// Upgraded Wide-Stereo Boss & Castigo [F] Cues
// ============================================================================

function synthBossSpawn(): StereoClip {
  const clip = makeStereo(1.15);
  const rngL = new NoiseGen(0xb055);
  const rngR = new NoiseGen(0xb099);
  const fL = new SvfFilter();
  const fR = new SvfFilter();
  let phSub = 0;
  let phHorn1 = 0;
  let phHorn2 = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    phSub += (TWO_PI * (26 + 98 * Math.exp(-t * 5.2))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 2.1) * 1.22;
    phHorn1 += (TWO_PI * 73.42) / SAMPLE_RATE;
    phHorn2 += (TWO_PI * 110.0) / SAMPLE_RATE;
    const hornEnv = Math.min(1, t / 0.08) * Math.exp(-Math.max(0, t - 0.16) * 2.2);
    const horn = (Math.sin(phHorn1) * 0.6 + Math.sin(phHorn1 * 2) * 0.35 + Math.sin(phHorn2) * 0.48) * hornEnv;
    fL.step(rngL.next(), 240 + 620 * Math.exp(-t * 3.5), 1.2, SAMPLE_RATE);
    fR.step(rngR.next(), 280 + 580 * Math.exp(-t * 3.3), 1.2, SAMPLE_RATE);
    const rumbleEnv = Math.exp(-t * 2.6);
    clip.left[i] = softSat(sub + horn * 0.72 + fL.lp * rumbleEnv * 0.85, 1.55);
    clip.right[i] = softSat(sub + horn * 0.72 + fR.lp * rumbleEnv * 0.85, 1.55);
  }
  return normalizeStereo(clip, 0.96);
}

function synthBossTelegraph(): StereoClip {
  const clip = makeStereo(0.32);
  let ph1 = 0;
  let ph2 = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    const f = 320 + 640 * (t / 0.32);
    ph1 += (TWO_PI * f) / SAMPLE_RATE;
    ph2 += (TWO_PI * f * 1.5) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.025) * (1 - Math.max(0, (t - 0.25) / 0.07));
    const s = (Math.sin(ph1) * 0.62 + Math.sin(ph2) * 0.32) * Math.max(0, env);
    clip.left[i] = softSat(s, 1.2);
    clip.right[i] = softSat(s * 0.95, 1.2);
  }
  return normalizeStereo(clip, 0.76);
}

function synthBossAttack(variant: number): StereoClip {
  const buf = new Float32Array(Math.floor(0.24 * SAMPLE_RATE));
  const rng = new NoiseGen(0xb0a7 + variant * 4327);
  const filt = new SvfFilter();
  const pVar = 0.95 + (variant % 3) * 0.05;
  let ph = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph += (TWO_PI * (92 + 340 * Math.exp(-t * 36)) * pVar) / SAMPLE_RATE;
    const body = Math.sin(ph) * Math.exp(-t * 17) * 0.92;
    filt.step(rng.next(), (880 + 2600 * Math.exp(-t * 15)) * pVar, 1.7, SAMPLE_RATE);
    const swoosh = (filt.bp * 0.85 + filt.hp * 0.45) * Math.min(1, t / 0.002) * Math.exp(-t * 15);
    buf[i] = softSat(body + swoosh, 1.42);
  }
  return monoToStereo(buf, 0.88, 12 + variant * 2, 0.22);
}

function synthBossBarrierClang(variant: number): StereoClip {
  const buf = new Float32Array(Math.floor(0.24 * SAMPLE_RATE));
  const pVar = 0.96 + (variant % 3) * 0.04;
  let ph1 = 0;
  let ph2 = 0;
  let ph3 = 0;
  for (let i = 0; i < buf.length; ++i) {
    const t = i / SAMPLE_RATE;
    ph1 += (TWO_PI * 1180 * pVar) / SAMPLE_RATE;
    ph2 += (TWO_PI * 1845 * pVar) / SAMPLE_RATE;
    ph3 += (TWO_PI * 2960 * pVar) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.0014) * Math.exp(-t * 16.5);
    buf[i] = softSat((Math.sin(ph1) * 0.56 + Math.sin(ph2) * 0.42 + Math.sin(ph3) * 0.22) * env, 1.4);
  }
  return monoToStereo(buf, 0.82, 10, 0.24);
}

function synthCastigoSmite(): StereoClip {
  const clip = makeStereo(0.95);
  const rngL = new NoiseGen(0x5a17);
  const rngR = new NoiseGen(0x5a99);
  const fL = new SvfFilter();
  const fR = new SvfFilter();
  let phSub = 0;
  let phC1 = 0;
  let phC2 = 0;
  let phC3 = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    phSub += (TWO_PI * (30 + 185 * Math.exp(-t * 18))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 3.4) * 1.4;
    phC1 += (TWO_PI * 587.33) / SAMPLE_RATE;
    phC2 += (TWO_PI * 880.0) / SAMPLE_RATE;
    phC3 += (TWO_PI * 1479.98) / SAMPLE_RATE;
    const bell = (Math.sin(phC1) * 0.5 + Math.sin(phC2) * 0.4 + Math.sin(phC3) * 0.3) * Math.min(1, t / 0.004) * Math.exp(-t * 4.2);
    fL.step(rngL.next(), 2400 + 3400 * Math.exp(-t * 12), 1.9, SAMPLE_RATE);
    fR.step(rngR.next(), 2600 + 3200 * Math.exp(-t * 11), 1.9, SAMPLE_RATE);
    const crackEnv = Math.min(1, t / 0.0015) * Math.exp(-t * 11);
    clip.left[i] = softSat(sub + bell + (fL.hp * 0.72 + fL.bp * 0.65) * crackEnv, 1.58);
    clip.right[i] = softSat(sub + bell + (fR.hp * 0.72 + fR.bp * 0.65) * crackEnv, 1.58);
  }
  return normalizeStereo(clip, 0.98);
}

function synthBossDefeated(): StereoClip {
  const clip = makeStereo(1.2);
  const notes = [587.33, 739.99, 880.0, 1174.66, 1760.0];
  const starts = [0.0, 0.07, 0.14, 0.22, 0.32];
  const ph = [0, 0, 0, 0, 0];
  let phSub = 0;
  for (let i = 0; i < clip.left.length; ++i) {
    const t = i / SAMPLE_RATE;
    phSub += (TWO_PI * (34 + 90 * Math.exp(-t * 10))) / SAMPLE_RATE;
    const sub = Math.sin(phSub) * Math.exp(-t * 3.0) * 0.85;
    let l = sub;
    let r = sub;
    for (let k = 0; k < 5; ++k) {
      const lt = t - starts[k];
      if (lt < 0) continue;
      ph[k] += (TWO_PI * notes[k]) / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.006) * Math.exp(-lt * (k === 4 ? 2.4 : 4.8));
      const v = (Math.sin(ph[k]) + 0.34 * Math.sin(ph[k] * 2) + 0.14 * Math.sin(ph[k] * 3)) * env * 0.34;
      l += v * (k % 2 === 0 ? 1.0 : 0.76);
      r += v * (k % 2 === 0 ? 0.76 : 1.0);
    }
    clip.left[i] = softSat(l, 1.25);
    clip.right[i] = softSat(r, 1.25);
  }
  return normalizeStereo(clip, 0.94);
}

// ============================================================================
// Seamless Looping Procedural Stereo Ambient Beds (Classic & ElectroCoop)
// ============================================================================

function synthAmbientBed(electro: boolean): StereoClip {
  const dur = 4.0;
  const n = Math.floor(dur * SAMPLE_RATE);
  const clip: StereoClip = { left: new Float32Array(n), right: new Float32Array(n) };
  const rngL = new NoiseGen(electro ? 0xe1ec1 : 0x5a0c1);
  const rngR = new NoiseGen(electro ? 0xe1ec2 : 0x5a0c2);
  const fL = new SvfFilter();
  const fR = new SvfFilter();
  const fWind = new SvfFilter();
  let ph60 = 0;
  let ph120 = 0;

  for (let i = 0; i < n; ++i) {
    const t = i / SAMPLE_RATE;
    const cyc = (t / dur) * TWO_PI;
    const nL = rngL.next();
    const nR = rngR.next();

    if (electro) {
      // Subtle 60Hz substation transformer hum + soft high-voltage rain mist
      ph60 += (TWO_PI * 60.0) / SAMPLE_RATE;
      ph120 += (TWO_PI * 120.0) / SAMPLE_RATE;
      const hum = (Math.sin(ph60) * 0.34 + Math.sin(ph120) * 0.14) * (0.88 + 0.12 * Math.sin(cyc));
      fL.step(nL, 1250 + 220 * Math.sin(cyc), 0.9, SAMPLE_RATE);
      fR.step(nR, 1380 + 220 * Math.cos(cyc), 0.9, SAMPLE_RATE);
      clip.left[i] = hum * 0.32 + fL.bp * 0.28;
      clip.right[i] = hum * 0.32 + fR.bp * 0.28;
    } else {
      // Twilight glade gentle rolling breeze + distant waterfall air
      fL.step(nL, 620 + 180 * Math.sin(cyc), 0.85, SAMPLE_RATE);
      fR.step(nR, 710 + 180 * Math.cos(cyc), 0.85, SAMPLE_RATE);
      fWind.step((nL + nR) * 0.5, 290 + 95 * Math.sin(cyc * 2), 1.1, SAMPLE_RATE);
      clip.left[i] = fL.bp * 0.34 + fWind.lp * 0.38;
      clip.right[i] = fR.bp * 0.34 + fWind.lp * 0.38;
    }
  }

  // Smooth loop-seam crossfade (120ms) so looping is 100% clickless
  const xf = Math.floor(0.12 * SAMPLE_RATE);
  for (let i = 0; i < xf; ++i) {
    const u = i / xf;
    const wA = Math.sin(u * Math.PI * 0.5);
    const wB = Math.cos(u * Math.PI * 0.5);
    const tailIdx = n - xf + i;
    clip.left[i] = clip.left[i] * wA + clip.left[tailIdx] * wB;
    clip.right[i] = clip.right[i] * wA + clip.right[tailIdx] * wB;
  }
  return normalizeStereo(clip, 0.22);
}

const enum BusKind {
  HeroPriority = 0,
  Combat = 1,
  World = 2,
  Ui = 3,
}

function busForCue(kind: AudioCueKind): BusKind {
  switch (kind) {
    case AudioCueKind.QHitmarker:
    case AudioCueKind.QCollateral:
    case AudioCueKind.StreakMilestone:
    case AudioCueKind.StreakOverdriveX2:
    case AudioCueKind.CastF:
    case AudioCueKind.CastR:
    case AudioCueKind.CastStormR:
    case AudioCueKind.UltWipeChoir:
    case AudioCueKind.HeartPickup:
    case AudioCueKind.ReviveExplosion:
    case AudioCueKind.ShieldBreak:
    case AudioCueKind.CoinArcJackpot:
    case AudioCueKind.BossSpawn:
    case AudioCueKind.CastigoSmite:
    case AudioCueKind.BossDefeated:
    case AudioCueKind.NearMissDodge:
      return BusKind.HeroPriority;
    case AudioCueKind.UiClick:
    case AudioCueKind.ScoreTallyTick:
    case AudioCueKind.NewRecordFanfare:
    case AudioCueKind.CooldownDeny:
    case AudioCueKind.SkillReadyE:
    case AudioCueKind.SkillReadyF:
    case AudioCueKind.SkillReadyR:
    case AudioCueKind.BuffExpire:
      return BusKind.Ui;
    case AudioCueKind.MoveClick:
    case AudioCueKind.WaterStep:
    case AudioCueKind.StopBrake:
    case AudioCueKind.PickupSpawn:
    case AudioCueKind.WaterSteam:
      return BusKind.World;
    default:
      return BusKind.Combat;
  }
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private heroBus: GainNode | null = null;
  private combatBus: GainNode | null = null;
  private worldBus: GainNode | null = null;
  private uiBus: GainNode | null = null;

  private ambientClassicGain: GainNode | null = null;
  private ambientElectroGain: GainNode | null = null;

  private pools = new Map<AudioCueKind, AudioBuffer[]>();
  private rrIndex = new Map<AudioCueKind, number>();

  private volume = 0.72;
  private hitmarkerVolume = 1.0;
  private ambientVolume = 0.28;
  private ambientEnabled = true;
  private ambientMode: GameMode = GameMode.Classic;
  private ambientActive = false;
  private muted = false;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      this.syncAmbientGains();
      return;
    }
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx({ latencyHint: "interactive" });
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -2.5;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.075;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      this.heroBus = this.ctx.createGain();
      this.combatBus = this.ctx.createGain();
      this.worldBus = this.ctx.createGain();
      this.uiBus = this.ctx.createGain();

      this.heroBus.connect(this.masterGain);
      this.combatBus.connect(this.masterGain);
      this.worldBus.connect(this.masterGain);
      this.uiBus.connect(this.masterGain);

      const toAudioBuf = (clip: StereoClip): AudioBuffer => {
        const b = this.ctx!.createBuffer(2, clip.left.length, SAMPLE_RATE);
        b.getChannelData(0).set(clip.left);
        b.getChannelData(1).set(clip.right);
        return b;
      };

      const loadSingle = (kind: AudioCueKind, clip: StereoClip) => {
        this.pools.set(kind, [toAudioBuf(clip)]);
      };
      const loadPool = (kind: AudioCueKind, count: number, fn: (v: number) => StereoClip) => {
        const arr: AudioBuffer[] = [];
        for (let v = 0; v < count; ++v) arr.push(toAudioBuf(fn(v)));
        this.pools.set(kind, arr);
      };

      // 5-variant round-robin pools for high-frequency actions (zero machine-gun fatigue!)
      loadPool(AudioCueKind.CastQ, 5, synthCastQ);
      loadPool(AudioCueKind.CastRainQ, 5, synthCastRainQ);
      loadPool(AudioCueKind.FireballImpact, 5, synthFireballImpactUnified);
      loadPool(AudioCueKind.ShortCircuitBlast, 5, synthShortCircuitUnified);
      loadPool(AudioCueKind.QHitmarker, 5, synthQHitmarker);
      loadPool(AudioCueKind.NpcDeath, 5, synthNpcDeath);
      loadPool(AudioCueKind.MoveClick, 5, synthMoveClick);
      loadPool(AudioCueKind.WaterStep, 5, synthWaterStep);
      loadPool(AudioCueKind.BossAttack, 3, synthBossAttack);
      loadPool(AudioCueKind.BossBarrierClang, 3, synthBossBarrierClang);

      // Single hero/milestone/reward stereo clips
      loadSingle(AudioCueKind.QCollateral, synthQCollateral());
      loadSingle(AudioCueKind.TripleQFan, synthTripleQFan());
      loadSingle(AudioCueKind.StreakMilestone, synthStreakMilestone());
      loadSingle(AudioCueKind.StreakOverdriveX2, synthStreakOverdriveX2());
      loadSingle(AudioCueKind.StreakBroken, synthStreakBroken());
      loadSingle(AudioCueKind.CastEOrigin, synthCastEOrigin());
      loadSingle(AudioCueKind.CastEDest, synthCastEDest());
      loadSingle(AudioCueKind.CastF, synthCastF());
      loadSingle(AudioCueKind.NearMissDodge, synthNearMissDodge());
      loadSingle(AudioCueKind.CastR, synthCastR());
      loadSingle(AudioCueKind.CastStormR, synthCastStormR());
      loadSingle(AudioCueKind.UltWipeChoir, synthUltWipeChoir());
      loadSingle(AudioCueKind.WaterSteam, synthWaterSteam());
      loadSingle(AudioCueKind.RicochetQ, synthRicochetQ());
      loadSingle(AudioCueKind.PickupSpawn, synthPickupSpawn());
      loadSingle(AudioCueKind.CoinStep, synthCoinStep());
      loadSingle(AudioCueKind.CoinArcJackpot, synthCoinArcJackpot());
      loadSingle(AudioCueKind.PickupTreasure, synthPickupTreasure());
      loadSingle(AudioCueKind.PickupAttack, synthPickupAttack());
      loadSingle(AudioCueKind.PickupControl, synthPickupControl());
      loadSingle(AudioCueKind.PickupTempo, synthPickupTempo());
      loadSingle(AudioCueKind.HeartSpawn, synthHeartSpawn());
      loadSingle(AudioCueKind.HeartPickup, synthHeartPickup());
      loadSingle(AudioCueKind.ShieldBreak, synthShieldBreak());
      loadSingle(AudioCueKind.ReviveExplosion, synthReviveExplosion());
      loadSingle(AudioCueKind.SkillReadyE, synthSkillReady(0));
      loadSingle(AudioCueKind.SkillReadyF, synthSkillReady(1));
      loadSingle(AudioCueKind.SkillReadyR, synthSkillReady(2));
      loadSingle(AudioCueKind.BuffExpire, synthBuffExpire());
      loadSingle(AudioCueKind.StopBrake, synthStopBrake());
      loadSingle(AudioCueKind.UiClick, synthUiClick());
      loadSingle(AudioCueKind.ScoreTallyTick, synthScoreTallyTick());
      loadSingle(AudioCueKind.NewRecordFanfare, synthNewRecordFanfare());
      loadSingle(AudioCueKind.PlayerDefeated, synthPlayerDefeated());
      loadSingle(AudioCueKind.CooldownDeny, synthCooldownDeny());
      loadSingle(AudioCueKind.BossSpawn, synthBossSpawn());
      loadSingle(AudioCueKind.BossTelegraph, synthBossTelegraph());
      loadSingle(AudioCueKind.CastigoSmite, synthCastigoSmite());
      loadSingle(AudioCueKind.BossDefeated, synthBossDefeated());

      // Start seamless stereo procedural ambient beds routed through World bus (so they micro-duck automatically!)
      const startBed = (clip: StereoClip): GainNode => {
        const src = this.ctx!.createBufferSource();
        src.buffer = toAudioBuf(clip);
        src.loop = true;
        const g = this.ctx!.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(this.worldBus!);
        src.start();
        return g;
      };
      this.ambientClassicGain = startBed(synthAmbientBed(false));
      this.ambientElectroGain = startBed(synthAmbientBed(true));
      this.syncAmbientGains();
    } catch {
      this.ctx = null;
    }
  }

  private syncAmbientGains(): void {
    if (!this.ctx || !this.ambientClassicGain || !this.ambientElectroGain) return;
    const now = this.ctx.currentTime;
    const activeVol = !this.muted && this.ambientEnabled && this.ambientActive ? this.ambientVolume : 0;
    const classicTarget = this.ambientMode === GameMode.Classic ? activeVol : 0;
    const electroTarget = this.ambientMode === GameMode.ElectroCoop ? activeVol : 0;
    this.ambientClassicGain.gain.setTargetAtTime(classicTarget, now, 0.16);
    this.ambientElectroGain.gain.setTargetAtTime(electroTarget, now, 0.16);
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1.3, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
  }

  setHitmarkerVolume(vol: number): void {
    this.hitmarkerVolume = Math.max(0, Math.min(1.5, vol));
  }

  setAmbientVolume(vol: number): void {
    this.ambientVolume = Math.max(0, Math.min(1.0, vol));
    this.syncAmbientGains();
  }

  setAmbientEnabled(enabled: boolean): void {
    this.ambientEnabled = enabled;
    this.syncAmbientGains();
  }

  setAmbientMode(mode: GameMode): void {
    if (this.ambientMode === mode) return;
    this.ambientMode = mode;
    this.syncAmbientGains();
  }

  setAmbientActive(active: boolean): void {
    if (this.ambientActive === active) return;
    this.ambientActive = active;
    this.syncAmbientGains();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
    this.syncAmbientGains();
  }

  private triggerMicroDuck(worldTarget: number, combatTarget: number, holdSec: number, releaseTau: number): void {
    if (!this.ctx || !this.worldBus || !this.combatBus) return;
    const now = this.ctx.currentTime;
    if (worldTarget < 0.99) {
      this.worldBus.gain.cancelScheduledValues(now);
      this.worldBus.gain.setTargetAtTime(worldTarget, now, 0.008);
      this.worldBus.gain.setTargetAtTime(1.0, now + holdSec, releaseTau);
    }
    if (combatTarget < 0.99) {
      this.combatBus.gain.cancelScheduledValues(now);
      this.combatBus.gain.setTargetAtTime(combatTarget, now, 0.008);
      this.combatBus.gain.setTargetAtTime(1.0, now + holdSec, releaseTau);
    }
  }

  playCue(cue: AudioCue, pan = 0): void {
    this.play(cue.kind, pan, cue.gain, cue.pitchScale ?? 1.0, cue.stepIndex ?? 0, cue.flags ?? 0);
  }

  play(
    kind: AudioCueKind,
    pan = 0,
    gain = 1,
    pitchScale = 1,
    stepIndex = 0,
    flags = 0
  ): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    const pool = this.pools.get(kind);
    if (!pool || pool.length === 0) return;

    const rr = this.rrIndex.get(kind) ?? 0;
    const buf = pool[rr % pool.length];
    this.rrIndex.set(kind, (rr + 1) % pool.length);

    let pitch = pitchScale;
    let effectiveGain = gain;

    if (kind === AudioCueKind.QHitmarker) {
      const idx = Math.max(0, Math.min(PENTATONIC_D.length - 1, Math.floor((Math.max(1, stepIndex) - 1) * 0.42)));
      pitch *= PENTATONIC_D[idx] / 587.33;
      if ((flags & AudioCueFlag.OverdriveX2) !== 0) {
        pitch *= 1.12246; // +2 semitones bright Overdrive sheen
        effectiveGain *= 1.12;
      }
      effectiveGain *= this.hitmarkerVolume;
      this.triggerMicroDuck(0.72, 0.88, 0.055, 0.055);
    } else if (kind === AudioCueKind.CoinStep) {
      const idx = Math.max(0, Math.min(4, stepIndex));
      pitch *= PENTATONIC_D[idx] / 587.33;
    } else if (kind === AudioCueKind.ScoreTallyTick) {
      pitch *= Math.pow(1.045, Math.min(14, Math.max(0, stepIndex)));
    } else if (kind === AudioCueKind.CastQ || kind === AudioCueKind.CastRainQ) {
      pitch *= 0.985 + Math.random() * 0.03;
      if ((flags & AudioCueFlag.RapidQ) !== 0) pitch *= 1.07;
      if ((flags & AudioCueFlag.OverdriveX2) !== 0) pitch *= 1.04;
    } else if (kind === AudioCueKind.FireballImpact || kind === AudioCueKind.ShortCircuitBlast) {
      pitch *= 0.97 + Math.random() * 0.06;
      if ((flags & AudioCueFlag.OverdriveX2) !== 0) pitch *= 1.05;
    } else if (
      kind === AudioCueKind.CastR ||
      kind === AudioCueKind.CastStormR ||
      kind === AudioCueKind.CastigoSmite ||
      kind === AudioCueKind.BossSpawn ||
      kind === AudioCueKind.BossDefeated ||
      kind === AudioCueKind.StreakOverdriveX2
    ) {
      this.triggerMicroDuck(0.36, 0.56, 0.22, 0.14);
    } else if (kind === AudioCueKind.CastF || kind === AudioCueKind.ShieldBreak || kind === AudioCueKind.QCollateral) {
      this.triggerMicroDuck(0.58, 0.78, 0.10, 0.08);
    } else {
      pitch *= 0.97 + Math.random() * 0.06;
    }

    if (effectiveGain <= 0.001) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.5, Math.min(2.2, pitch));

    const gNode = this.ctx.createGain();
    gNode.gain.value = Math.max(0, Math.min(1.6, effectiveGain));

    const bus = busForCue(kind);
    const destBus =
      bus === BusKind.HeroPriority
        ? this.heroBus!
        : bus === BusKind.Ui
          ? this.uiBus!
          : bus === BusKind.World
            ? this.worldBus!
            : this.combatBus!;

    const clampedPan = (flags & AudioCueFlag.StereoWide) !== 0 ? pan * 0.35 : Math.max(-0.72, Math.min(0.72, pan));
    if (typeof this.ctx.createStereoPanner === "function") {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clampedPan;
      src.connect(gNode);
      gNode.connect(panner);
      panner.connect(destBus);
    } else {
      src.connect(gNode);
      gNode.connect(destBus);
    }
    src.start();
  }
}
