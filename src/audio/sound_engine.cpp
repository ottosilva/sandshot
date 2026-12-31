#include "audio/sound_engine.hpp"

#include <SDL3/SDL.h>

#include <algorithm>
#include <cmath>
#include <iostream>

namespace sandshot::audio {

namespace {

constexpr float kPi = 3.14159265358979323846f;
constexpr float kTwoPi = 6.28318530717958647692f;

// D Major Pentatonic scale degrees (semitones): D, E, F#, A, B, D+1, E+1, F#+1, A+1, B+1, D+2
constexpr float kPentatonicSemitones[11] = {
    0.0f, 2.0f, 4.0f, 7.0f, 9.0f, 12.0f, 14.0f, 16.0f, 19.0f, 21.0f, 24.0f
};

float semitonesToRatio(float semi) {
    return std::pow(2.0f, semi / 12.0f);
}

struct NoiseGen {
    std::uint32_t state{0x12345678u};
    float next() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return static_cast<float>(static_cast<std::int32_t>(state)) * (1.0f / 2147483648.0f);
    }
};

struct SvfFilter {
    float low{0.0f};
    float band{0.0f};
    void reset() { low = 0.0f; band = 0.0f; }
    void step(float in, float cutoffHz, float q, float sr, float& outLp, float& outBp, float& outHp) {
        const float f = std::clamp(2.0f * std::sin(kPi * std::min(cutoffHz, sr * 0.44f) / sr), 0.0008f, 0.92f);
        const float damp = 1.0f / std::max(0.45f, q);
        low += f * band;
        outHp = in - low - damp * band;
        band += f * outHp;
        outLp = low;
        outBp = band;
    }
};

float softSat(float x, float drive = 1.0f) {
    return std::tanh(x * drive);
}

float softKneeLimit(float x) {
    const float ax = std::abs(x);
    if (ax <= 0.78f) return x;
    const float excess = ax - 0.78f;
    const float limited = 0.78f + 0.22f * std::tanh(excess / 0.22f);
    return (x >= 0.0f) ? limited : -limited;
}

std::vector<float> makeStereoBuf(float durationSec) {
    const std::size_t frames = static_cast<std::size_t>(std::max(1.0f, durationSec * static_cast<float>(SoundEngine::kSampleRate)));
    return std::vector<float>(frames * 2, 0.0f);
}

void normalizeStereoPeak(std::vector<float>& buf, float targetPeak) {
    float peak = 0.0001f;
    for (float s : buf) peak = std::max(peak, std::abs(s));
    const float scale = targetPeak / peak;
    for (float& s : buf) s *= scale;
}

void applyTailFade(std::vector<float>& buf, float sr, float fadeMs = 3.0f) {
    const std::size_t frames = buf.size() / 2;
    const std::size_t fadeFrames = std::min(frames, static_cast<std::size_t>(sr * fadeMs * 0.001f));
    for (std::size_t i = 0; i < fadeFrames; ++i) {
        const float g = static_cast<float>(fadeFrames - 1 - i) / static_cast<float>(std::max<std::size_t>(1, fadeFrames));
        const std::size_t idx = (frames - fadeFrames + i) * 2;
        buf[idx + 0] *= g;
        buf[idx + 1] *= g;
    }
}

// ============================================================================
// 1. Q FIREBALL CAST (5 round-robin variants — agile Ezreal-style arcane whip)
//    Lightweight crisp snap + bright fiery sweep; sub-bass saved for IMPACT!
// ============================================================================
std::vector<float> synthCastQ(float sr, int variant) {
    const float v = static_cast<float>(variant);
    const float dur = 0.165f + 0.008f * (variant % 3);
    auto buf = makeStereoBuf(dur);
    NoiseGen rngL{0xA101u + static_cast<std::uint32_t>(variant) * 997u};
    NoiseGen rngR{0xA901u + static_cast<std::uint32_t>(variant) * 1301u};
    SvfFilter filtL{}, filtR{}, snapFilt{};
    float phMid = 0.0f, phSpark = 0.0f;

    const float midStart[5]  = {480.0f, 525.0f, 455.0f, 550.0f, 495.0f};
    const float midEnd[5]    = {128.0f, 138.0f, 120.0f, 144.0f, 132.0f};
    const float sweepHi[5]   = {3900.0f, 3450.0f, 4200.0f, 3650.0f, 4050.0f};
    const float sparkHz[5]   = {1840.0f, 2080.0f, 1720.0f, 2240.0f, 1960.0f};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;

        const float fMid = midEnd[variant] + (midStart[variant] - midEnd[variant]) * std::exp(-t * 68.0f);
        phMid += kTwoPi * fMid / sr;
        const float punch = (std::sin(phMid) + 0.28f * std::sin(phMid * 2.0f)) * std::exp(-t * 36.0f) * 0.78f;

        phSpark += kTwoPi * (sparkHz[variant] * (0.65f + 0.55f * std::exp(-t * 90.0f))) / sr;
        const float sparkTone = std::sin(phSpark) * std::exp(-t * 115.0f) * 0.42f;

        const float nL = rngL.next();
        const float nR = 0.65f * nL + 0.35f * rngR.next();
        const float cutoff = 640.0f + sweepHi[variant] * std::exp(-t * (19.0f + v * 0.6f));
        float lpL, bpL, hpL, lpR, bpR, hpR, slp, sbp, shp;
        filtL.step(nL, cutoff, 1.85f, sr, lpL, bpL, hpL);
        filtR.step(nR, cutoff * 1.04f, 1.85f, sr, lpR, bpR, hpR);
        snapFilt.step(nL, 4800.0f, 1.4f, sr, slp, sbp, shp);

        const float whooshEnv = std::min(1.0f, t / 0.0012f) * std::exp(-t * 19.5f);
        const float crackle = shp * std::exp(-t * 105.0f) * 0.58f;

        buf[i * 2 + 0] = softSat(punch + sparkTone + bpL * whooshEnv * 0.92f + crackle, 1.32f);
        buf[i * 2 + 1] = softSat(punch + sparkTone + bpR * whooshEnv * 0.92f + crackle * 0.94f, 1.32f);
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.78f);
    return buf;
}

// ============================================================================
// 2. MODE B Q WATER BOLT CAST (5 round-robin variants — pressurized hydro-whip)
// ============================================================================
std::vector<float> synthCastRainQ(float sr, int variant) {
    auto buf = makeStereoBuf(0.185f);
    NoiseGen rngL{0xBB11u + static_cast<std::uint32_t>(variant) * 1013u};
    NoiseGen rngR{0xBC11u + static_cast<std::uint32_t>(variant) * 1237u};
    SvfFilter jetL{}, jetR{}, spray{};
    float phBub = 0.0f, phDrop = 0.0f;

    const float bubBase[5] = {310.0f, 355.0f, 290.0f, 380.0f, 330.0f};
    const float bubTop[5]  = {920.0f, 1040.0f, 860.0f, 1100.0f, 980.0f};
    const float jetHi[5]   = {3900.0f, 3500.0f, 4300.0f, 3700.0f, 4100.0f};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = 0.60f * nL + 0.40f * rngR.next();

        const float fBub = bubBase[variant] + (bubTop[variant] - bubBase[variant]) * (1.0f - std::exp(-t * 62.0f));
        phBub += kTwoPi * fBub / sr;
        const float pop = std::sin(phBub) * std::min(1.0f, t / 0.0012f) * std::exp(-t * 32.0f) * 0.74f;

        const float fDrop = bubTop[variant] * 1.45f * (1.0f + 0.25f * (1.0f - std::exp(-t * 40.0f)));
        phDrop += kTwoPi * fDrop / sr;
        const float drop = std::sin(phDrop) * std::exp(-t * 78.0f) * 0.28f;

        const float cut = 820.0f + jetHi[variant] * std::exp(-t * 19.0f);
        float lpL, bpL, hpL, lpR, bpR, hpR, slp, sbp, shp;
        jetL.step(nL, cut, 1.9f, sr, lpL, bpL, hpL);
        jetR.step(nR, cut * 1.06f, 1.9f, sr, lpR, bpR, hpR);
        spray.step(nL, 4200.0f, 1.5f, sr, slp, sbp, shp);

        const float env = std::min(1.0f, t / 0.0015f) * std::exp(-t * 18.0f);
        const float sparkle = shp * std::exp(-t * 42.0f) * 0.36f;

        buf[i * 2 + 0] = softSat(pop + drop + bpL * env * 0.94f + sparkle, 1.28f);
        buf[i * 2 + 1] = softSat(pop + drop + bpR * env * 0.94f + sparkle * 0.92f, 1.28f);
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.78f);
    return buf;
}

// ============================================================================
// 3. DEDICATED Q HITMARKER (5 round-robin variants)
//    Overwatch-inspired reverse-fizz high-freq transient + silky D6 crystal tick!
// ============================================================================
std::vector<float> synthQHitmarker(float sr, int variant) {
    auto buf = makeStereoBuf(0.115f);
    NoiseGen rngL{0x3100u + static_cast<std::uint32_t>(variant) * 733u};
    NoiseGen rngR{0x3900u + static_cast<std::uint32_t>(variant) * 911u};
    SvfFilter fizzL{}, fizzR{};
    float phCore = 0.0f, phFifth = 0.0f, phTick = 0.0f;

    constexpr float kD6 = 1174.66f;
    const float fizzCenter[5] = {3400.0f, 3650.0f, 3250.0f, 3800.0f, 3500.0f};
    const float fifthMix[5]   = {0.26f,   0.32f,   0.24f,   0.30f,   0.28f};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;

        float fizzEnv = 0.0f;
        if (t < 0.011f) {
            const float u = t / 0.011f;
            fizzEnv = u * u * u;
        } else {
            fizzEnv = std::exp(-(t - 0.011f) * 95.0f);
        }
        const float fCut = fizzCenter[variant] + 1800.0f * std::min(1.0f, t / 0.012f);
        float lpL, bpL, hpL, lpR, bpR, hpR;
        fizzL.step(rngL.next(), fCut, 2.2f, sr, lpL, bpL, hpL);
        fizzR.step(rngR.next(), fCut * 1.03f, 2.2f, sr, lpR, bpR, hpR);
        const float fizzLOut = (bpL * 0.72f + hpL * 0.42f) * fizzEnv * 0.78f;
        const float fizzROut = (bpR * 0.72f + hpR * 0.42f) * fizzEnv * 0.78f;

        phTick += kTwoPi * (2600.0f * std::exp(-t * 140.0f) + 900.0f) / sr;
        const float microTick = std::sin(phTick) * std::exp(-t * 210.0f) * 0.46f;

        float chimeL = 0.0f, chimeR = 0.0f;
        if (t >= 0.005f) {
            const float lt = t - 0.005f;
            phCore += kTwoPi * kD6 / sr;
            phFifth += kTwoPi * (kD6 * 1.4983f) / sr;
            const float cEnv = std::min(1.0f, lt / 0.0018f) * std::exp(-lt * 34.0f);
            const float cBase = std::sin(phCore) * 0.76f + std::sin(phFifth) * fifthMix[variant];
            chimeL = cBase * cEnv * 0.88f;
            chimeR = (std::sin(phCore + 0.14f) * 0.76f + std::sin(phFifth - 0.18f) * fifthMix[variant]) * cEnv * 0.88f;
        }

        buf[i * 2 + 0] = softSat(fizzLOut + microTick + chimeL, 1.15f);
        buf[i * 2 + 1] = softSat(fizzROut + microTick + chimeR, 1.15f);
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.86f);
    return buf;
}

// ============================================================================
// 4. Q COLLATERAL (2+ kills with ONE Q — instant crystalline harmonic chord!)
// ============================================================================
std::vector<float> synthQCollateral(float sr) {
    auto buf = makeStereoBuf(0.28f);
    const float notes[3] = {1174.66f, 1760.00f, 2349.32f};
    const float delays[3] = {0.000f, 0.014f, 0.028f};
    float phL[3]{}, phR[3]{};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 3; ++k) {
            const float lt = t - delays[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (notes[k] * 0.9975f) / sr;
            phR[k] += kTwoPi * (notes[k] * 1.0025f) / sr;
            const float env = std::min(1.0f, lt / 0.002f) * std::exp(-lt * (14.0f + k * 2.5f));
            const float panL = (k == 1) ? 1.15f : (k == 2 ? 0.82f : 1.0f);
            const float panR = (k == 1) ? 0.82f : (k == 2 ? 1.15f : 1.0f);
            sL += (std::sin(phL[k]) + 0.25f * std::sin(phL[k] * 2.0f)) * env * 0.44f * panL;
            sR += (std::sin(phR[k]) + 0.25f * std::sin(phR[k] * 2.0f)) * env * 0.44f * panR;
        }
        buf[i * 2 + 0] = softSat(sL, 1.18f);
        buf[i * 2 + 1] = softSat(sR, 1.18f);
    }
    applyTailFade(buf, sr, 6.0f);
    normalizeStereoPeak(buf, 0.84f);
    return buf;
}

// ============================================================================
// 5. UNIFIED Q FIREBALL IMPACT + KILL (5 round-robin variants)
//    ONE seamless continuous arc: 0ms punch + metallic armor crack -> smooth
//    fiery swell -> airy ember-ash exhale (ZERO separate second pop!).
// ============================================================================
std::vector<float> synthFireballImpact(float sr, int variant) {
    auto buf = makeStereoBuf(0.36f);
    NoiseGen rngL{0xD404u + static_cast<std::uint32_t>(variant) * 1117u};
    NoiseGen rngR{0xD904u + static_cast<std::uint32_t>(variant) * 1423u};
    SvfFilter filtLow{}, filtFireL{}, filtFireR{}, filtAshL{}, filtAshR{};
    float phBoom = 0.0f;
    float pM1 = 0.0f, pM2 = 0.0f;

    const float subPeak[5]  = {128.0f, 136.0f, 120.0f, 142.0f, 131.0f};
    const float subFloor[5] = {38.0f,  41.0f,  36.0f,  42.0f,  39.0f};
    const float metalHz[5]  = {910.0f, 990.0f, 860.0f, 1060.0f, 945.0f};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;

        // 1. Instant cohesive chest sub-thump (0..120ms) + warm 2nd harmonic
        const float fBoom = subFloor[variant] + (subPeak[variant] - subFloor[variant]) * std::exp(-t * 32.0f);
        phBoom += kTwoPi * fBoom / sr;
        const float boom = (std::sin(phBoom) * 1.15f + std::sin(phBoom * 2.0f) * 0.28f) * std::exp(-t * 13.0f);

        // 2. Integrated metallic armor-crack sheen right inside the 0..55ms contact transient
        pM1 += kTwoPi * metalHz[variant] / sr;
        pM2 += kTwoPi * (metalHz[variant] * 1.618f) / sr;
        const float metalEnv = std::min(1.0f, t / 0.0015f) * std::exp(-t * 42.0f);
        const float metalL = (std::sin(pM1) * 0.42f + std::sin(pM2) * 0.26f) * metalEnv * 0.44f;
        const float metalR = (std::sin(pM1 + 0.32f) * 0.40f + std::sin(pM2 - 0.24f) * 0.28f) * metalEnv * 0.44f;

        // 3. Smooth continuous fiery combustion -> silky airy ash dissolve tail (no 2nd attack!)
        const float nL = rngL.next();
        const float nR = 0.50f * nL + 0.50f * rngR.next();
        float lp1, bp1, hp1, lpFL, bpFL, hpFL, lpFR, bpFR, hpFR, lpAL, bpAL, hpAL, lpAR, bpAR, hpAR;
        filtLow.step(nL, 240.0f + 600.0f * std::exp(-t * 18.0f), 1.0f, sr, lp1, bp1, hp1);
        filtFireL.step(nL, 1250.0f + 1950.0f * std::exp(-t * 11.5f), 1.75f, sr, lpFL, bpFL, hpFL);
        filtFireR.step(nR, 1380.0f + 1850.0f * std::exp(-t * 11.0f), 1.75f, sr, lpFR, bpFR, hpFR);
        // Smooth dissolving ash/ember sizzle that blooms gently out of the impact and fades smoothly to 0
        filtAshL.step(nL, 2800.0f * std::exp(-t * 4.5f) + 650.0f, 1.35f, sr, lpAL, bpAL, hpAL);
        filtAshR.step(nR, 3000.0f * std::exp(-t * 4.5f) + 650.0f, 1.35f, sr, lpAR, bpAR, hpAR);

        const float blast = lp1 * std::exp(-t * 10.0f) * 0.96f;
        const float fireEnv = std::min(1.0f, t / 0.002f) * std::exp(-t * 11.5f);
        // Continuous smooth dissolve bell curve peaking softly around 90ms and gliding down by 340ms
        const float dissolveEnv = (1.0f - std::exp(-t * 28.0f)) * std::exp(-t * 9.8f) * 0.44f;
        const float crackleL = ((std::abs(nL) > 0.62f) ? 1.28f : 0.48f);
        const float crackleR = ((std::abs(nR) > 0.62f) ? 1.28f : 0.48f);

        const float snap = hpFL * std::exp(-t * 88.0f) * 0.40f;

        buf[i * 2 + 0] = softSat(boom + blast + metalL + bpFL * fireEnv * 0.66f + (bpAL * 0.72f + hpAL * 0.30f) * crackleL * dissolveEnv + snap, 1.40f);
        buf[i * 2 + 1] = softSat(boom + blast + metalR + bpFR * fireEnv * 0.66f + (bpAR * 0.72f + hpAR * 0.30f) * crackleR * dissolveEnv + snap * 0.92f, 1.40f);
    }
    applyTailFade(buf, sr, 14.0f);
    normalizeStereoPeak(buf, 0.92f);
    return buf;
}

// ============================================================================
// 6. NPC DEATH (5 round-robin variants — carved metallic armor shatter)
// ============================================================================
std::vector<float> synthNpcDeath(float sr, int variant) {
    auto buf = makeStereoBuf(0.24f);
    NoiseGen rngL{0xF606u + static_cast<std::uint32_t>(variant) * 887u};
    NoiseGen rngR{0xFC06u + static_cast<std::uint32_t>(variant) * 1091u};
    SvfFilter filtL{}, filtR{};
    float p1 = 0.0f, p2 = 0.0f, p3 = 0.0f;

    const float baseF[5] = {860.0f, 945.0f, 815.0f, 1020.0f, 905.0f};
    const float f1 = baseF[variant];
    const float f2 = f1 * 1.618f;
    const float f3 = f1 * 2.53f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        p1 += kTwoPi * f1 / sr;
        p2 += kTwoPi * f2 / sr;
        p3 += kTwoPi * f3 / sr;
        const float metalEnv = std::exp(-t * 25.0f);
        const float metalL = (std::sin(p1) * 0.48f + std::sin(p2) * 0.34f + std::sin(p3) * 0.22f) * metalEnv;
        const float metalR = (std::sin(p1 + 0.35f) * 0.44f + std::sin(p2 - 0.25f) * 0.38f + std::sin(p3 + 0.4f) * 0.22f) * metalEnv;

        float lpL, bpL, hpL, lpR, bpR, hpR;
        filtL.step(rngL.next(), 1750.0f + 1500.0f * std::exp(-t * 26.0f), 1.6f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), 1900.0f + 1400.0f * std::exp(-t * 24.0f), 1.6f, sr, lpR, bpR, hpR);
        const float crunchL = (bpL * 0.85f + hpL * 0.42f) * std::exp(-t * 21.0f);
        const float crunchR = (bpR * 0.85f + hpR * 0.42f) * std::exp(-t * 21.0f);

        buf[i * 2 + 0] = softSat(metalL * 0.62f + crunchL * 0.85f, 1.24f);
        buf[i * 2 + 1] = softSat(metalR * 0.62f + crunchR * 0.85f, 1.24f);
    }
    applyTailFade(buf, sr, 5.0f);
    normalizeStereoPeak(buf, 0.74f);
    return buf;
}

// ============================================================================
// 7. DEATH CLIMAX POP (5 round-robin variants — synced with DyingNpc climax!)
// ============================================================================
std::vector<float> synthDeathClimaxPop(float sr, int variant) {
    auto buf = makeStereoBuf(0.135f);
    NoiseGen rngL{0x5510u + static_cast<std::uint32_t>(variant) * 613u};
    NoiseGen rngR{0x5910u + static_cast<std::uint32_t>(variant) * 769u};
    SvfFilter filtL{}, filtR{};
    float phPop = 0.0f;

    const float popStart[5] = {240.0f, 275.0f, 215.0f, 290.0f, 255.0f};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 68.0f + popStart[variant] * std::exp(-t * 54.0f);
        phPop += kTwoPi * f / sr;
        const float pop = std::sin(phPop) * std::exp(-t * 34.0f) * 0.72f;

        float lpL, bpL, hpL, lpR, bpR, hpR;
        filtL.step(rngL.next(), 2100.0f + 1600.0f * std::exp(-t * 28.0f), 1.7f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), 2350.0f + 1400.0f * std::exp(-t * 28.0f), 1.7f, sr, lpR, bpR, hpR);
        const float puffL = (bpL * 0.75f + hpL * 0.45f) * std::exp(-t * 26.0f);
        const float puffR = (bpR * 0.75f + hpR * 0.45f) * std::exp(-t * 26.0f);

        buf[i * 2 + 0] = softSat(pop + puffL * 0.78f, 1.25f);
        buf[i * 2 + 1] = softSat(pop + puffR * 0.78f, 1.25f);
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.56f);
    return buf;
}

// ============================================================================
// 8. UNIFIED MODE B SHORT-CIRCUIT IMPACT + KILL (5 round-robin variants)
//    ONE smooth continuous arc: water-zap contact -> HV arc & chicken glitch
//    -> silky fizz-out smoke tail (ZERO separate second pop!).
// ============================================================================
std::vector<float> synthShortCircuitBlast(float sr, int variant) {
    auto buf = makeStereoBuf(0.42f);
    NoiseGen rngL{0xCC12u + static_cast<std::uint32_t>(variant) * 1409u};
    NoiseGen rngR{0xCE12u + static_cast<std::uint32_t>(variant) * 1621u};
    SvfFilter filtBoom{}, filtArcL{}, filtArcR{}, filtSpark{};
    float phSub = 0.0f, phAc = 0.0f, phSquawk = 0.0f, phMod = 0.0f;

    const float sqStart[5] = {960.0f, 1180.0f, 840.0f, 1080.0f, 920.0f};
    const float sqDrop[5]  = {440.0f,  520.0f, 320.0f,  610.0f, 240.0f};
    const float sqModHz[5] = { 54.0f,   72.0f,  42.0f,   66.0f,  84.0f};
    const float sqDur[5]   = {0.088f,  0.078f, 0.098f,  0.074f, 0.092f};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = 0.50f * nL + 0.50f * rngR.next();

        const float fSub = 36.0f + 132.0f * std::exp(-t * 28.0f);
        phSub += kTwoPi * fSub / sr;
        const float boom = (std::sin(phSub) + 0.26f * std::sin(phSub * 2.0f)) * std::exp(-t * 10.5f) * 1.12f;

        phAc += kTwoPi * 120.0f / sr;
        const float acRaw = (std::sin(phAc) > 0.0f ? 0.52f : -0.52f)
                          + 0.34f * std::sin(phAc * 2.0f)
                          + 0.22f * std::sin(phAc * 3.0f);
        // Smoothly decaying arc modulation so the short-circuit glides down into soft smoke fizz
        const float arcRipple = 0.65f + 0.35f * std::sin(t * (64.0f + variant * 6.0f));
        const float acEnv = std::min(1.0f, t / 0.002f) * std::exp(-t * 9.8f);

        float squawk = 0.0f;
        if (t < sqDur[variant]) {
            phMod += kTwoPi * sqModHz[variant] / sr;
            const float u = t / sqDur[variant];
            const float fSq = (sqStart[variant] - sqDrop[variant] * u) + 145.0f * std::sin(phMod);
            phSquawk += kTwoPi * std::max(180.0f, fSq) / sr;
            const float sqWave = (std::sin(phSquawk) > 0.0f ? 1.0f : -1.0f) * 0.52f + 0.48f * std::sin(phSquawk * 1.5f);
            squawk = sqWave * std::min(1.0f, t / 0.0025f) * std::exp(-t * 25.0f) * 0.42f;
        }

        float lp1, bp1, hp1, lpL, bpL, hpL, lpR, bpR, hpR, slp, sbp, shp;
        filtBoom.step(nL, 240.0f + 720.0f * std::exp(-t * 16.0f), 1.0f, sr, lp1, bp1, hp1);
        filtArcL.step(nL * 0.65f + acRaw * 0.65f, 1950.0f + 2600.0f * std::exp(-t * 11.0f), 2.1f, sr, lpL, bpL, hpL);
        filtArcR.step(nR * 0.65f + acRaw * 0.65f, 2200.0f + 2400.0f * std::exp(-t * 10.5f), 2.1f, sr, lpR, bpR, hpR);
        filtSpark.step(nL, 4200.0f * std::exp(-t * 3.5f) + 900.0f, 1.5f, sr, slp, sbp, shp);

        const float blastNoise = lp1 * std::exp(-t * 8.8f) * 0.98f;
        const float hvL = (bpL * 0.90f + hpL * 0.48f) * arcRipple * acEnv * 0.86f;
        const float hvR = (bpR * 0.90f + hpR * 0.48f) * arcRipple * acEnv * 0.86f;
        const float snap = shp * std::exp(-t * 95.0f) * 0.80f;
        // Silky decaying electrical fizz-out tail synced smoothly to X-ray vanish
        const float fizzTail = (sbp * 0.55f + shp * 0.35f) * (1.0f - std::exp(-t * 20.0f)) * std::exp(-t * 8.2f) * 0.38f;

        buf[i * 2 + 0] = softSat(boom + blastNoise + hvL + snap + squawk + fizzTail, 1.48f);
        buf[i * 2 + 1] = softSat(boom + blastNoise + hvR + snap * 0.92f + squawk * 0.95f + fizzTail * 0.90f, 1.48f);
    }
    applyTailFade(buf, sr, 14.0f);
    normalizeStereoPeak(buf, 0.92f);
    return buf;
}

// ============================================================================
// 9. RICOCHET Q (electric plasma whip-ping bounce!)
// ============================================================================
std::vector<float> synthRicochetQ(float sr, int variant) {
    auto buf = makeStereoBuf(0.165f);
    NoiseGen rng{0x7D0Du + static_cast<std::uint32_t>(variant) * 521u};
    SvfFilter filt{};
    float ph = 0.0f;

    const float baseF = 920.0f + static_cast<float>(variant) * 65.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = baseF + 1200.0f * std::exp(-t * 36.0f) * std::sin(t * 145.0f + 1.1f);
        ph += kTwoPi * std::max(300.0f, f) / sr;
        const float ping = std::sin(ph) * std::min(1.0f, t / 0.0012f) * std::exp(-t * 22.0f);

        float lp, bp, hp;
        filt.step(rng.next(), 3400.0f * std::exp(-t * 14.0f) + 850.0f, 2.2f, sr, lp, bp, hp);
        const float zap = (bp * 0.68f + hp * 0.48f) * std::exp(-t * 30.0f);
        const float s = softSat(ping * 0.92f + zap * 0.72f, 1.30f);
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s * 0.94f + zap * 0.14f;
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.80f);
    return buf;
}

// ============================================================================
// 10. TRIPLE Q FAN LAYER (stereo left-right staggered arcane side bolts!)
// ============================================================================
std::vector<float> synthTripleQFan(float sr) {
    auto buf = makeStereoBuf(0.15f);
    NoiseGen rngL{0x8123u}, rngR{0x8456u};
    SvfFilter filtL{}, filtR{};
    float phL = 0.0f, phR = 0.0f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        if (t >= 0.009f) {
            const float lt = t - 0.009f;
            phL += kTwoPi * (740.0f + 820.0f * std::exp(-lt * 48.0f)) / sr;
            float lp, bp, hp;
            filtL.step(rngL.next(), 2900.0f * std::exp(-lt * 18.0f) + 750.0f, 1.8f, sr, lp, bp, hp);
            sL = (std::sin(phL) * 0.48f + bp * 0.78f) * std::min(1.0f, lt / 0.0015f) * std::exp(-lt * 26.0f);
        }
        if (t >= 0.018f) {
            const float rt = t - 0.018f;
            phR += kTwoPi * (880.0f + 880.0f * std::exp(-rt * 48.0f)) / sr;
            float lp, bp, hp;
            filtR.step(rngR.next(), 3100.0f * std::exp(-rt * 18.0f) + 780.0f, 1.8f, sr, lp, bp, hp);
            sR = (std::sin(phR) * 0.48f + bp * 0.78f) * std::min(1.0f, rt / 0.0015f) * std::exp(-rt * 26.0f);
        }
        buf[i * 2 + 0] = softSat(sL * 0.92f + sR * 0.25f, 1.2f);
        buf[i * 2 + 1] = softSat(sR * 0.92f + sL * 0.25f, 1.2f);
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.74f);
    return buf;
}

// ============================================================================
// 11. STREAK MILESTONE (5, 10, 15, 20 consecutive Q hits — crisp 2-note lift)
// ============================================================================
std::vector<float> synthStreakMilestone(float sr) {
    auto buf = makeStereoBuf(0.28f);
    const float notes[2] = {880.00f, 1174.66f};
    const float starts[2] = {0.0f, 0.052f};
    float phL[2]{}, phR[2]{};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 2; ++k) {
            const float lt = t - starts[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (notes[k] * 0.998f) / sr;
            phR[k] += kTwoPi * (notes[k] * 1.002f) / sr;
            const float env = std::min(1.0f, lt / 0.0025f) * std::exp(-lt * (k == 1 ? 11.0f : 16.0f));
            sL += (std::sin(phL[k]) * 0.68f + std::sin(phL[k] * 2.0f) * 0.24f) * env * 0.55f;
            sR += (std::sin(phR[k]) * 0.68f + std::sin(phR[k] * 2.0f) * 0.24f) * env * 0.55f;
        }
        buf[i * 2 + 0] = softSat(sL, 1.15f);
        buf[i * 2 + 1] = softSat(sR, 1.15f);
    }
    applyTailFade(buf, sr, 6.0f);
    normalizeStereoPeak(buf, 0.80f);
    return buf;
}

// ============================================================================
// 12. STREAK OVERDRIVE X2 (25 consecutive Q hits — radiant dopamine ignition!)
// ============================================================================
std::vector<float> synthStreakOverdriveX2(float sr) {
    auto buf = makeStereoBuf(0.72f);
    NoiseGen rngL{0x2525u}, rngR{0x5252u};
    SvfFilter airL{}, airR{};
    const float arp[5] = {587.33f, 739.99f, 880.00f, 1174.66f, 1318.51f};
    const float del[5] = {0.000f, 0.034f, 0.068f, 0.102f, 0.142f};
    float aPhL[5]{}, aPhR[5]{};
    float phSub = 0.0f, phP1 = 0.0f, phP2 = 0.0f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;

        phSub += kTwoPi * (73.42f + 140.0f * std::exp(-t * 28.0f)) / sr;
        const float punch = std::sin(phSub) * std::exp(-t * 10.0f) * 0.52f;

        phP1 += kTwoPi * 293.66f / sr;
        phP2 += kTwoPi * 440.00f / sr;
        const float pEnv = std::min(1.0f, t / 0.045f) * std::exp(-t * 4.5f);
        const float pad = (std::sin(phP1) * 0.45f + std::sin(phP2) * 0.35f + 0.18f * std::sin(phP1 * 2.0f)) * pEnv * 0.52f;

        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 5; ++k) {
            const float lt = t - del[k];
            if (lt < 0.0f) continue;
            aPhL[k] += kTwoPi * (arp[k] * 0.997f) / sr;
            aPhR[k] += kTwoPi * (arp[k] * 1.003f) / sr;
            const float env = std::min(1.0f, lt / 0.002f) * std::exp(-lt * (k >= 3 ? 5.2f : 9.5f));
            const float spreadL = 0.80f + 0.40f * ((k % 2 == 0) ? 1.0f : 0.0f);
            const float spreadR = 1.20f - 0.40f * ((k % 2 == 0) ? 1.0f : 0.0f);
            const float hL = std::sin(aPhL[k]) * 0.65f + std::sin(aPhL[k] * 2.0f) * 0.25f;
            const float hR = std::sin(aPhR[k]) * 0.65f + std::sin(aPhR[k] * 2.0f) * 0.25f;
            sL += hL * env * 0.34f * spreadL;
            sR += hR * env * 0.34f * spreadR;
        }

        float lpL, bpL, hpL, lpR, bpR, hpR;
        airL.step(rngL.next(), 2400.0f + 2600.0f * (1.0f - std::exp(-t * 8.0f)), 1.6f, sr, lpL, bpL, hpL);
        airR.step(rngR.next(), 2550.0f + 2450.0f * (1.0f - std::exp(-t * 8.0f)), 1.6f, sr, lpR, bpR, hpR);
        const float shimmerEnv = std::min(1.0f, t / 0.03f) * std::exp(-t * 5.0f) * 0.26f;

        buf[i * 2 + 0] = softSat(punch + pad + sL + (bpL * 0.5f + hpL * 0.35f) * shimmerEnv, 1.24f);
        buf[i * 2 + 1] = softSat(punch + pad + sR + (bpR * 0.5f + hpR * 0.35f) * shimmerEnv, 1.24f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.92f);
    return buf;
}

// ============================================================================
// 13. STREAK BROKEN (subtle dry downward tension release)
// ============================================================================
std::vector<float> synthStreakBroken(float sr) {
    auto buf = makeStereoBuf(0.24f);
    NoiseGen rng{0x6111u};
    SvfFilter filt{};
    float ph1 = 0.0f, ph2 = 0.0f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f1 = 220.0f + 135.0f * std::exp(-t * 16.0f);
        const float f2 = (t < 0.065f) ? 329.63f : 261.63f * std::exp(-(t - 0.065f) * 2.2f);
        ph1 += kTwoPi * f1 / sr;
        ph2 += kTwoPi * f2 / sr;
        const float tone = (std::sin(ph1) * 0.52f + std::sin(ph2) * 0.34f) * std::min(1.0f, t / 0.004f) * std::exp(-t * 12.5f);

        float lp, bp, hp;
        filt.step(rng.next(), 900.0f * std::exp(-t * 12.0f) + 220.0f, 1.4f, sr, lp, bp, hp);
        const float sigh = bp * std::exp(-t * 16.0f) * 0.28f;

        const float s = softSat(tone + sigh, 1.12f);
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 6.0f);
    normalizeStereoPeak(buf, 0.58f);
    return buf;
}

// ============================================================================
// 14 & 15. E ARCANE SHIFT (Split Origin -> Dest, agile cyan elastic identity!)
// ============================================================================
std::vector<float> synthCastEOrigin(float sr) {
    auto buf = makeStereoBuf(0.095f);
    NoiseGen rng{0xE101u};
    SvfFilter filt{};
    float ph = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 220.0f + 460.0f * std::exp(-t * 48.0f);
        ph += kTwoPi * f / sr;
        const float slip = std::sin(ph) * std::exp(-t * 36.0f) * 0.65f;

        float lp, bp, hp;
        filt.step(rng.next(), 1400.0f + 2200.0f * std::exp(-t * 24.0f), 1.6f, sr, lp, bp, hp);
        const float air = bp * std::min(1.0f, t / 0.002f) * std::exp(-t * 30.0f) * 0.72f;
        const float s = softSat(slip + air, 1.2f);
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 3.0f);
    normalizeStereoPeak(buf, 0.66f);
    return buf;
}

std::vector<float> synthCastEDest(float sr) {
    auto buf = makeStereoBuf(0.24f);
    NoiseGen rngL{0xE202u}, rngR{0xE303u};
    SvfFilter filtL{}, filtR{};
    float phPop = 0.0f, phCyanL = 0.0f, phCyanR = 0.0f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;

        const float fPop = 82.0f + 220.0f * std::exp(-t * 46.0f);
        phPop += kTwoPi * fPop / sr;
        const float pop = std::sin(phPop) * std::exp(-t * 26.0f) * 0.78f;

        const float fArc = 740.0f + 580.0f * (1.0f - std::exp(-t * 34.0f));
        phCyanL += kTwoPi * (fArc * 0.996f) / sr;
        phCyanR += kTwoPi * (fArc * 1.004f) / sr;
        const float cEnv = std::min(1.0f, t / 0.003f) * std::exp(-t * 15.0f);
        const float cL = (std::sin(phCyanL) * 0.56f + std::sin(phCyanL * 1.5f) * 0.28f) * cEnv;
        const float cR = (std::sin(phCyanR) * 0.56f + std::sin(phCyanR * 1.5f) * 0.28f) * cEnv;

        float lpL, bpL, hpL, lpR, bpR, hpR;
        filtL.step(rngL.next(), 2900.0f * std::exp(-t * 8.0f) + 650.0f, 1.5f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), 3100.0f * std::exp(-t * 8.0f) + 650.0f, 1.5f, sr, lpR, bpR, hpR);
        const float tailEnv = std::exp(-t * 17.0f) * 0.48f;

        buf[i * 2 + 0] = softSat(pop + cL * 0.74f + bpL * tailEnv, 1.24f);
        buf[i * 2 + 1] = softSat(pop + cR * 0.74f + bpR * tailEnv, 1.24f);
    }
    applyTailFade(buf, sr, 5.0f);
    normalizeStereoPeak(buf, 0.84f);
    return buf;
}

// ============================================================================
// 16. F INSTANT LOL-STYLE FLASH
//     Signature 14ms dry vacuum implosion -> explosive wide-stereo golden burst!
// ============================================================================
std::vector<float> synthCastF(float sr) {
    auto buf = makeStereoBuf(0.40f);
    NoiseGen rngL{0x9F0Fu}, rngR{0x9A0Fu};
    SvfFilter filtVac{}, filtSnapL{}, filtSnapR{}, filtAirL{}, filtAirR{};
    float phPunch = 0.0f, phC1L = 0.0f, phC1R = 0.0f, phC2 = 0.0f, phC3 = 0.0f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = rngR.next();

        if (t < 0.014f) {
            const float u = t / 0.014f;
            float lp, bp, hp;
            filtVac.step(nL, 520.0f + 2400.0f * (1.0f - u), 2.0f, sr, lp, bp, hp);
            const float suck = bp * (u * u) * 0.58f;
            buf[i * 2 + 0] = suck;
            buf[i * 2 + 1] = suck;
            continue;
        }

        const float lt = t - 0.014f;
        const float fPunch = 95.0f + 310.0f * std::exp(-lt * 88.0f);
        phPunch += kTwoPi * fPunch / sr;
        const float punch = std::sin(phPunch) * std::exp(-lt * 40.0f) * 0.82f;

        const float glide = 1.0f + 0.16f * (1.0f - std::exp(-lt * 42.0f));
        phC1L += kTwoPi * (1318.5f * glide * 0.996f) / sr;
        phC1R += kTwoPi * (1318.5f * glide * 1.004f) / sr;
        phC2  += kTwoPi * (1975.5f * glide) / sr;
        phC3  += kTwoPi * (2637.0f * glide) / sr;
        const float shEnv = std::min(1.0f, lt / 0.0018f) * std::exp(-lt * 9.5f);
        const float shL = (std::sin(phC1L) * 0.52f + std::sin(phC2) * 0.34f + std::sin(phC3) * 0.24f) * shEnv;
        const float shR = (std::sin(phC1R) * 0.52f + std::sin(phC2 + 0.4f) * 0.34f + std::sin(phC3 - 0.35f) * 0.24f) * shEnv;

        float lp1L, bp1L, hp1L, lp1R, bp1R, hp1R;
        float lp2L, bp2L, hp2L, lp2R, bp2R, hp2R;
        filtSnapL.step(nL, 2400.0f + 3800.0f * std::exp(-lt * 30.0f), 2.1f, sr, lp1L, bp1L, hp1L);
        filtSnapR.step(nR, 2600.0f + 3600.0f * std::exp(-lt * 30.0f), 2.1f, sr, lp1R, bp1R, hp1R);
        filtAirL.step(nL, 860.0f + 3400.0f * std::exp(-lt * 9.0f), 1.3f, sr, lp2L, bp2L, hp2L);
        filtAirR.step(nR, 920.0f + 3200.0f * std::exp(-lt * 9.0f), 1.3f, sr, lp2R, bp2R, hp2R);

        const float snapEnv = std::min(1.0f, lt / 0.0008f) * std::exp(-lt * 36.0f);
        const float airEnv  = std::min(1.0f, lt / 0.006f) * std::exp(-lt * 9.5f);

        buf[i * 2 + 0] = softSat(punch + shL * 0.94f + (bp1L * 0.85f + hp1L * 0.65f) * snapEnv + (bp2L * 0.62f + hp2L * 0.28f) * airEnv * 0.64f, 1.34f);
        buf[i * 2 + 1] = softSat(punch + shR * 0.94f + (bp1R * 0.85f + hp1R * 0.65f) * snapEnv + (bp2R * 0.62f + hp2R * 0.28f) * airEnv * 0.64f, 1.34f);
    }
    applyTailFade(buf, sr, 6.0f);
    normalizeStereoPeak(buf, 0.92f);
    return buf;
}

// ============================================================================
// 17. NEAR-MISS DODGE (adrenaline crystalline reflex "shing" when escaping <48u!)
// ============================================================================
std::vector<float> synthNearMissDodge(float sr) {
    auto buf = makeStereoBuf(0.24f);
    NoiseGen rngL{0x7711u}, rngR{0x7722u};
    SvfFilter airL{}, airR{};
    float ph1L = 0.0f, ph1R = 0.0f, ph2 = 0.0f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f1 = 880.0f + 880.0f * (1.0f - std::exp(-t * 28.0f));
        ph1L += kTwoPi * (f1 * 0.996f) / sr;
        ph1R += kTwoPi * (f1 * 1.004f) / sr;
        ph2  += kTwoPi * (f1 * 1.498f) / sr;
        const float env = std::min(1.0f, t / 0.004f) * std::exp(-t * 14.5f);

        float lpL, bpL, hpL, lpR, bpR, hpR;
        airL.step(rngL.next(), 2200.0f + 3200.0f * std::exp(-t * 14.0f), 2.4f, sr, lpL, bpL, hpL);
        airR.step(rngR.next(), 2400.0f + 3000.0f * std::exp(-t * 14.0f), 2.4f, sr, lpR, bpR, hpR);
        const float whip = std::exp(-t * 22.0f) * 0.42f;

        buf[i * 2 + 0] = softSat((std::sin(ph1L) * 0.56f + std::sin(ph2) * 0.36f) * env + bpL * whip, 1.2f);
        buf[i * 2 + 1] = softSat((std::sin(ph1R) * 0.56f + std::sin(ph2 + 0.35f) * 0.36f) * env + bpR * whip, 1.2f);
    }
    applyTailFade(buf, sr, 5.0f);
    normalizeStereoPeak(buf, 0.80f);
    return buf;
}

// ============================================================================
// 18. R CHAOS ULTIMATE (Classic): 45ms vacuum inhale -> seismic sub-drop + roar!
// ============================================================================
std::vector<float> synthCastR(float sr) {
    auto buf = makeStereoBuf(0.95f);
    NoiseGen rngL{0x3909u}, rngR{0x3E09u};
    SvfFilter filtInhale{}, filtLow{}, filtRoarL{}, filtRoarR{};
    float phSub = 0.0f, phRingL = 0.0f, phRingR = 0.0f, phHarm = 0.0f, phInh = 0.0f;

    constexpr float kInhaleDur = 0.045f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = rngR.next();

        if (t < kInhaleDur) {
            const float u = t / kInhaleDur;
            float lp, bp, hp;
            filtInhale.step(nL, 2800.0f - 2200.0f * u, 2.2f, sr, lp, bp, hp);
            phInh += kTwoPi * (260.0f + 580.0f * u * u) / sr;
            const float env = u * u * (t < kInhaleDur - 0.005f ? 1.0f : (kInhaleDur - t) / 0.005f);
            const float sig = (bp * 0.65f + std::sin(phInh) * 0.35f) * env * 0.72f;
            buf[i * 2 + 0] = sig;
            buf[i * 2 + 1] = sig;
            continue;
        }

        const float lt = t - kInhaleDur;
        const float fSub = 27.0f + 138.0f * std::exp(-lt * 15.0f);
        phSub += kTwoPi * fSub / sr;
        const float sub = (std::sin(phSub) * 1.25f + std::sin(phSub * 2.0f) * 0.34f) * std::exp(-lt * 3.8f);

        const float fRing = 220.0f + 460.0f * std::exp(-lt * 8.5f);
        phRingL += kTwoPi * (fRing * 0.996f) / sr;
        phRingR += kTwoPi * (fRing * 1.004f) / sr;
        phHarm  += kTwoPi * (fRing * 1.498f) / sr;
        const float shockEnv = std::min(1.0f, lt / 0.004f) * std::exp(-lt * 5.6f);
        const float shockL = (std::sin(phRingL) * 0.54f + std::sin(phHarm) * 0.34f) * shockEnv;
        const float shockR = (std::sin(phRingR) * 0.54f + std::sin(phHarm + 0.4f) * 0.34f) * shockEnv;

        float lp1, bp1, hp1, lpL, bpL, hpL, lpR, bpR, hpR;
        filtLow.step(nL, 220.0f + 920.0f * std::exp(-lt * 7.5f), 1.1f, sr, lp1, bp1, hp1);
        filtRoarL.step(nL, 1450.0f + 2400.0f * std::exp(-lt * 4.5f), 1.7f, sr, lpL, bpL, hpL);
        filtRoarR.step(nR, 1550.0f + 2300.0f * std::exp(-lt * 4.5f), 1.7f, sr, lpR, bpR, hpR);

        const float blast = lp1 * std::exp(-lt * 4.2f) * 1.18f;
        const float roarL = (bpL * 0.78f + hpL * 0.34f) * std::exp(-lt * 4.8f);
        const float roarR = (bpR * 0.78f + hpR * 0.34f) * std::exp(-lt * 4.8f);

        buf[i * 2 + 0] = softSat(sub + shockL + blast + roarL, 1.55f);
        buf[i * 2 + 1] = softSat(sub + shockR + blast + roarR, 1.55f);
    }
    applyTailFade(buf, sr, 10.0f);
    normalizeStereoPeak(buf, 0.96f);
    return buf;
}

// ============================================================================
// 19. R MONSOON OVERLOAD (ElectroCoop): 42ms pressure drop + close thunder + rain!
// ============================================================================
std::vector<float> synthCastStormR(float sr) {
    auto buf = makeStereoBuf(1.15f);
    NoiseGen rngL{0xDD13u}, rngR{0xDF13u};
    SvfFilter filtPre{}, filtSub{}, filtArcL{}, filtArcR{}, filtRainL{}, filtRainR{};
    float phSub = 0.0f, phAc = 0.0f;

    constexpr float kLeadDur = 0.042f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = rngR.next();

        if (t < kLeadDur) {
            const float u = t / kLeadDur;
            float lp, bp, hp;
            filtPre.step(nL, 3800.0f * u + 1200.0f, 2.4f, sr, lp, bp, hp);
            const float zap = (std::abs(nL) > 0.62f ? hp : bp * 0.45f) * u * u * 0.72f;
            buf[i * 2 + 0] = zap;
            buf[i * 2 + 1] = zap * 0.85f + nR * 0.06f * u;
            continue;
        }

        const float lt = t - kLeadDur;
        const float fSub = 26.0f + 150.0f * std::exp(-lt * 11.5f);
        phSub += kTwoPi * fSub / sr;
        const float sub = (std::sin(phSub) * 1.32f + std::sin(phSub * 2.0f) * 0.30f) * std::exp(-lt * 3.0f);

        phAc += kTwoPi * 120.0f / sr;
        const float acBuzz = (std::sin(phAc) > 0.0f ? 0.56f : -0.56f) + 0.32f * std::sin(phAc * 3.0f);

        float lp1, bp1, hp1, lpAL, bpAL, hpAL, lpAR, bpAR, hpAR, lpRL, bpRL, hpRL, lpRR, bpRR, hpRR;
        filtSub.step(nL, 180.0f + 780.0f * std::exp(-lt * 4.8f), 1.0f, sr, lp1, bp1, hp1);
        filtArcL.step(nL * 0.65f + acBuzz * 0.55f, 2400.0f + 2200.0f * std::sin(lt * 58.0f), 2.3f, sr, lpAL, bpAL, hpAL);
        filtArcR.step(nR * 0.65f + acBuzz * 0.55f, 2550.0f + 2050.0f * std::cos(lt * 52.0f), 2.3f, sr, lpAR, bpAR, hpAR);
        filtRainL.step(nL, 2600.0f + 1800.0f * std::exp(-lt * 2.6f), 0.9f, sr, lpRL, bpRL, hpRL);
        filtRainR.step(nR, 2750.0f + 1700.0f * std::exp(-lt * 2.6f), 0.9f, sr, lpRR, bpRR, hpRR);

        const float crackle = (std::abs(std::sin(lt * 68.0f + nL * 2.8f)) > 0.45f) ? 1.38f : 0.28f;
        const float thunder = lp1 * std::exp(-lt * 2.8f) * 1.18f;
        const float boltCrack = hpAL * std::exp(-lt * 65.0f) * 0.95f;
        const float arcL = (bpAL * 0.82f + hpAL * 0.50f) * crackle * std::exp(-lt * 4.4f);
        const float arcR = (bpAR * 0.82f + hpAR * 0.50f) * crackle * std::exp(-lt * 4.4f);
        const float rainEnv = std::min(1.0f, lt / 0.025f) * std::exp(-lt * 2.2f);
        const float monL = (bpRL * 0.62f + hpRL * 0.36f) * rainEnv;
        const float monR = (bpRR * 0.62f + hpRR * 0.36f) * rainEnv;

        buf[i * 2 + 0] = softSat(sub + thunder + boltCrack + arcL + monL, 1.56f);
        buf[i * 2 + 1] = softSat(sub + thunder + boltCrack * 0.9f + arcR + monR, 1.56f);
    }
    applyTailFade(buf, sr, 12.0f);
    normalizeStereoPeak(buf, 0.96f);
    return buf;
}

// ============================================================================
// 20. WATER STEAM (pressurized stereo evaporation sizzle)
// ============================================================================
std::vector<float> synthWaterSteam(float sr) {
    auto buf = makeStereoBuf(0.76f);
    NoiseGen rngL{0xAA10u}, rngR{0xAB10u};
    SvfFilter hissL{}, hissR{}, boil{};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = rngR.next();
        float lp1L, bp1L, hp1L, lp1R, bp1R, hp1R, lp2, bp2, hp2;
        hissL.step(nL, 2400.0f + 2600.0f * std::exp(-t * 4.5f), 1.2f, sr, lp1L, bp1L, hp1L);
        hissR.step(nR, 2600.0f + 2400.0f * std::exp(-t * 4.3f), 1.2f, sr, lp1R, bp1R, hp1R);
        boil.step(0.5f * (nL + nR), 740.0f + 960.0f * std::exp(-t * 5.0f), 1.9f, sr, lp2, bp2, hp2);

        const float env = std::min(1.0f, t / 0.025f) * std::exp(-t * 3.9f);
        const float sizL = (std::abs(nL) > 0.48f) ? 1.32f : 0.55f;
        const float sizR = (std::abs(nR) > 0.48f) ? 1.32f : 0.55f;
        buf[i * 2 + 0] = softSat((hp1L * 0.50f * sizL + bp1L * 0.68f + bp2 * 0.42f) * env, 1.22f);
        buf[i * 2 + 1] = softSat((hp1R * 0.50f * sizR + bp1R * 0.68f + bp2 * 0.42f) * env, 1.22f);
    }
    applyTailFade(buf, sr, 10.0f);
    normalizeStereoPeak(buf, 0.80f);
    return buf;
}

// ============================================================================
// 21. ULT WIPE CHOIR (heroic stereo fifth/octave swell when R wipes >=5 enemies)
// ============================================================================
std::vector<float> synthUltWipeChoir(float sr) {
    auto buf = makeStereoBuf(0.75f);
    const float freqs[4] = {293.66f, 440.00f, 587.33f, 880.00f};
    float phL[4]{}, phR[4]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float env = std::min(1.0f, std::max(0.0f, t - 0.06f) / 0.14f) * std::exp(-std::max(0.0f, t - 0.18f) * 4.2f);
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 4; ++k) {
            phL[k] += kTwoPi * (freqs[k] * 0.9965f) / sr;
            phR[k] += kTwoPi * (freqs[k] * 1.0035f) / sr;
            sL += (std::sin(phL[k]) + 0.25f * std::sin(phL[k] * 2.0f)) * 0.28f;
            sR += (std::sin(phR[k]) + 0.25f * std::sin(phR[k] * 2.0f)) * 0.28f;
        }
        buf[i * 2 + 0] = softSat(sL * env, 1.2f);
        buf[i * 2 + 1] = softSat(sR * env, 1.2f);
    }
    applyTailFade(buf, sr, 10.0f);
    normalizeStereoPeak(buf, 0.72f);
    return buf;
}

// ============================================================================
// 22..25. COOLDOWN DENY & SKILL READY PINGS (E / F / R)
// ============================================================================
std::vector<float> synthCooldownDeny(float sr, int variant) {
    auto buf = makeStereoBuf(0.042f);
    float ph = 0.0f;
    const float fBase = 175.0f + static_cast<float>(variant) * 12.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = fBase * (0.58f + 0.42f * std::exp(-t * 95.0f));
        ph += kTwoPi * f / sr;
        const float env = std::min(1.0f, t / 0.0015f) * std::exp(-t * 92.0f);
        const float s = std::sin(ph) * env * 0.55f;
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 2.0f);
    normalizeStereoPeak(buf, 0.34f);
    return buf;
}

std::vector<float> synthSkillReadyE(float sr) {
    auto buf = makeStereoBuf(0.13f);
    float phL = 0.0f, phR = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        phL += kTwoPi * (880.00f * 0.998f) / sr;
        phR += kTwoPi * (880.00f * 1.002f) / sr;
        const float env = std::min(1.0f, t / 0.002f) * std::exp(-t * 28.0f);
        buf[i * 2 + 0] = (std::sin(phL) * 0.72f + std::sin(phL * 2.0f) * 0.22f) * env;
        buf[i * 2 + 1] = (std::sin(phR) * 0.72f + std::sin(phR * 2.0f) * 0.22f) * env;
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.36f);
    return buf;
}

std::vector<float> synthSkillReadyF(float sr) {
    auto buf = makeStereoBuf(0.18f);
    const float notes[2] = {987.77f, 1318.51f};
    const float del[2] = {0.0f, 0.038f};
    float phL[2]{}, phR[2]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 2; ++k) {
            const float lt = t - del[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (notes[k] * 0.9975f) / sr;
            phR[k] += kTwoPi * (notes[k] * 1.0025f) / sr;
            const float env = std::min(1.0f, lt / 0.002f) * std::exp(-lt * 20.0f);
            sL += (std::sin(phL[k]) * 0.70f + std::sin(phL[k] * 2.0f) * 0.25f) * env * 0.55f;
            sR += (std::sin(phR[k]) * 0.70f + std::sin(phR[k] * 2.0f) * 0.25f) * env * 0.55f;
        }
        buf[i * 2 + 0] = sL;
        buf[i * 2 + 1] = sR;
    }
    applyTailFade(buf, sr, 5.0f);
    normalizeStereoPeak(buf, 0.46f);
    return buf;
}

std::vector<float> synthSkillReadyR(float sr) {
    auto buf = makeStereoBuf(0.42f);
    const float notes[3] = {293.66f, 440.00f, 587.33f};
    const float del[3] = {0.0f, 0.045f, 0.095f};
    float phL[3]{}, phR[3]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 3; ++k) {
            const float lt = t - del[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (notes[k] * 0.997f) / sr;
            phR[k] += kTwoPi * (notes[k] * 1.003f) / sr;
            const float env = std::min(1.0f, lt / 0.004f) * std::exp(-lt * (k == 2 ? 7.5f : 10.5f));
            sL += (std::sin(phL[k]) * 0.62f + std::sin(phL[k] * 2.0f) * 0.26f + std::sin(phL[k] * 3.0f) * 0.10f) * env * 0.42f;
            sR += (std::sin(phR[k]) * 0.62f + std::sin(phR[k] * 2.0f) * 0.26f + std::sin(phR[k] * 3.0f) * 0.10f) * env * 0.42f;
        }
        buf[i * 2 + 0] = softSat(sL, 1.18f);
        buf[i * 2 + 1] = softSat(sR, 1.18f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.66f);
    return buf;
}

// ============================================================================
// 26..37. REWARDS: COINS PENTATONIC ARC, PICKUPS, SHIELD BREAK, HEART, REVIVE
// ============================================================================
std::vector<float> synthCoinStep(float sr) {
    auto buf = makeStereoBuf(0.24f);
    constexpr float kBase = 587.33f;
    float ph1L = 0.0f, ph1R = 0.0f, ph2 = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        ph1L += kTwoPi * (kBase * 2.0f * 0.998f) / sr;
        ph1R += kTwoPi * (kBase * 2.0f * 1.002f) / sr;
        ph2  += kTwoPi * (kBase * 3.0f) / sr;
        const float env = std::min(1.0f, t / 0.0018f) * std::exp(-t * 16.5f);
        const float clink = std::sin(ph2 * 1.85f) * std::exp(-t * 95.0f) * 0.30f;
        buf[i * 2 + 0] = softSat((std::sin(ph1L) * 0.72f + std::sin(ph2) * 0.28f) * env + clink, 1.16f);
        buf[i * 2 + 1] = softSat((std::sin(ph1R) * 0.72f + std::sin(ph2 + 0.3f) * 0.28f) * env + clink * 0.9f, 1.16f);
    }
    applyTailFade(buf, sr, 5.0f);
    normalizeStereoPeak(buf, 0.76f);
    return buf;
}

std::vector<float> synthCoinArcJackpot(float sr) {
    auto buf = makeStereoBuf(0.62f);
    const float freqs[5] = {1174.66f, 1479.98f, 1760.00f, 2349.32f, 2959.96f};
    const float delays[5] = {0.000f, 0.032f, 0.064f, 0.098f, 0.135f};
    float phL[5]{}, phR[5]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 5; ++k) {
            const float lt = t - delays[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (freqs[k] * 0.997f) / sr;
            phR[k] += kTwoPi * (freqs[k] * 1.003f) / sr;
            const float env = std::min(1.0f, lt / 0.002f) * std::exp(-lt * (k >= 3 ? 5.2f : 9.0f));
            const float panL = 0.75f + 0.50f * (static_cast<float>(k % 2));
            const float panR = 1.25f - 0.50f * (static_cast<float>(k % 2));
            sL += (std::sin(phL[k]) + 0.28f * std::sin(phL[k] * 2.0f)) * env * 0.30f * panL;
            sR += (std::sin(phR[k]) + 0.28f * std::sin(phR[k] * 2.0f)) * env * 0.30f * panR;
        }
        buf[i * 2 + 0] = softSat(sL, 1.22f);
        buf[i * 2 + 1] = softSat(sR, 1.22f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.88f);
    return buf;
}

std::vector<float> synthPickupSpawn(float sr) {
    auto buf = makeStereoBuf(0.18f);
    NoiseGen rng{0x4455u};
    SvfFilter filt{};
    float ph = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 520.0f + 540.0f * (1.0f - std::exp(-t * 16.0f));
        ph += kTwoPi * f / sr;
        const float env = std::min(1.0f, t / 0.015f) * std::exp(-t * 18.0f);
        float lp, bp, hp;
        filt.step(rng.next(), 2400.0f, 2.0f, sr, lp, bp, hp);
        const float s = (std::sin(ph) * 0.58f + bp * 0.26f) * env;
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 5.0f);
    normalizeStereoPeak(buf, 0.44f);
    return buf;
}

std::vector<float> synthPickupTreasure(float sr) {
    auto buf = makeStereoBuf(0.56f);
    const float freqs[4] = {1046.5f, 1318.5f, 1568.0f, 2093.0f};
    const float delays[4] = {0.00f, 0.042f, 0.084f, 0.130f};
    float phL[4]{}, phR[4]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 4; ++k) {
            const float lt = t - delays[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (freqs[k] * 0.9975f) / sr;
            phR[k] += kTwoPi * (freqs[k] * 1.0025f) / sr;
            const float env = std::min(1.0f, lt / 0.0025f) * std::exp(-lt * (k == 3 ? 5.8f : 9.2f));
            sL += (std::sin(phL[k]) + 0.30f * std::sin(phL[k] * 2.0f)) * env * 0.34f;
            sR += (std::sin(phR[k]) + 0.30f * std::sin(phR[k] * 2.0f)) * env * 0.34f;
        }
        buf[i * 2 + 0] = softSat(sL, 1.22f);
        buf[i * 2 + 1] = softSat(sR, 1.22f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.86f);
    return buf;
}

std::vector<float> synthPickupAttack(float sr) {
    auto buf = makeStereoBuf(0.50f);
    NoiseGen rngL{0xA419u}, rngR{0xA519u};
    SvfFilter filtL{}, filtR{};
    float phSub = 0.0f, ph1L = 0.0f, ph1R = 0.0f, ph2 = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        phSub += kTwoPi * (68.0f + 185.0f * std::exp(-t * 24.0f)) / sr;
        const float sub = std::sin(phSub) * std::exp(-t * 11.0f) * 0.82f;

        const float f1 = 440.0f + 440.0f * (1.0f - std::exp(-t * 14.0f));
        ph1L += kTwoPi * (f1 * 0.9965f) / sr;
        ph1R += kTwoPi * (f1 * 1.0035f) / sr;
        ph2  += kTwoPi * (f1 * 1.498f) / sr;
        const float chordEnv = std::min(1.0f, t / 0.004f) * std::exp(-t * 6.8f);
        const float cL = (std::sin(ph1L) * 0.55f + std::sin(ph2) * 0.42f + 0.22f * std::sin(ph1L * 2.0f)) * chordEnv;
        const float cR = (std::sin(ph1R) * 0.55f + std::sin(ph2 + 0.35f) * 0.42f + 0.22f * std::sin(ph1R * 2.0f)) * chordEnv;

        float lpL, bpL, hpL, lpR, bpR, hpR;
        filtL.step(rngL.next(), 2400.0f * std::exp(-t * 7.0f) + 650.0f, 1.8f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), 2600.0f * std::exp(-t * 7.0f) + 650.0f, 1.8f, sr, lpR, bpR, hpR);
        const float spEnv = std::exp(-t * 12.0f) * 0.52f;
        buf[i * 2 + 0] = softSat(sub + cL * 0.85f + (bpL * 0.45f + hpL * 0.35f) * spEnv, 1.32f);
        buf[i * 2 + 1] = softSat(sub + cR * 0.85f + (bpR * 0.45f + hpR * 0.35f) * spEnv, 1.32f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.88f);
    return buf;
}

std::vector<float> synthPickupControl(float sr) {
    auto buf = makeStereoBuf(0.58f);
    NoiseGen rngL{0xC020u}, rngR{0xC120u};
    SvfFilter filtL{}, filtR{};
    const float freqs[3] = {1174.66f, 1760.0f, 2349.32f};
    float phL[3]{}, phR[3]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float bL = 0.0f, bR = 0.0f;
        for (int k = 0; k < 3; ++k) {
            const float lt = t - static_cast<float>(k) * 0.032f;
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (freqs[k] * 0.997f) / sr;
            phR[k] += kTwoPi * (freqs[k] * 1.003f) / sr;
            const float env = std::min(1.0f, lt / 0.004f) * std::exp(-lt * (5.2f + static_cast<float>(k) * 1.4f));
            bL += (std::sin(phL[k]) + 0.25f * std::sin(phL[k] * 2.756f)) * env * 0.38f;
            bR += (std::sin(phR[k]) + 0.25f * std::sin(phR[k] * 2.756f)) * env * 0.38f;
        }
        float lpL, bpL, hpL, lpR, bpR, hpR;
        filtL.step(rngL.next(), 3600.0f + 1200.0f * std::exp(-t * 6.0f), 2.2f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), 3800.0f + 1100.0f * std::exp(-t * 6.0f), 2.2f, sr, lpR, bpR, hpR);
        const float frEnv = std::min(1.0f, t / 0.015f) * std::exp(-t * 8.0f) * 0.38f;
        buf[i * 2 + 0] = softSat(bL + hpL * frEnv, 1.18f);
        buf[i * 2 + 1] = softSat(bR + hpR * frEnv, 1.18f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.84f);
    return buf;
}

std::vector<float> synthPickupTempo(float sr) {
    auto buf = makeStereoBuf(0.56f);
    NoiseGen rngL{0xE721u}, rngR{0xE821u};
    SvfFilter filtL{}, filtR{};
    const float freqs[4] = {783.99f, 987.77f, 1174.66f, 1567.98f};
    float phL[4]{}, phR[4]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float aL = 0.0f, aR = 0.0f;
        for (int k = 0; k < 4; ++k) {
            const float lt = t - static_cast<float>(k) * 0.036f;
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (freqs[k] * 0.9975f) / sr;
            phR[k] += kTwoPi * (freqs[k] * 1.0025f) / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * (k == 3 ? 5.6f : 10.5f));
            aL += (std::sin(phL[k]) + 0.30f * std::sin(phL[k] * 2.0f)) * env * 0.36f;
            aR += (std::sin(phR[k]) + 0.30f * std::sin(phR[k] * 2.0f)) * env * 0.36f;
        }
        float lpL, bpL, hpL, lpR, bpR, hpR;
        const float cut = 900.0f + 3200.0f * (1.0f - std::exp(-t * 9.0f));
        filtL.step(rngL.next(), cut, 2.0f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), cut * 1.05f, 2.0f, sr, lpR, bpR, hpR);
        const float swEnv = std::min(1.0f, t / 0.01f) * std::exp(-t * 7.5f) * 0.52f;
        buf[i * 2 + 0] = softSat(aL + bpL * swEnv, 1.24f);
        buf[i * 2 + 1] = softSat(aR + bpR * swEnv, 1.24f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.86f);
    return buf;
}

std::vector<float> synthBuffExpire(float sr) {
    auto buf = makeStereoBuf(0.20f);
    const float notes[2] = {739.99f, 587.33f};
    const float del[2] = {0.0f, 0.055f};
    float ph[2]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float s = 0.0f;
        for (int k = 0; k < 2; ++k) {
            const float lt = t - del[k];
            if (lt < 0.0f) continue;
            ph[k] += kTwoPi * notes[k] / sr;
            s += std::sin(ph[k]) * std::min(1.0f, lt / 0.004f) * std::exp(-lt * 18.0f) * 0.5f;
        }
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 5.0f);
    normalizeStereoPeak(buf, 0.36f);
    return buf;
}

std::vector<float> synthShieldBreak(float sr) {
    auto buf = makeStereoBuf(0.44f);
    NoiseGen rngL{0x581E1u}, rngR{0x582E2u};
    SvfFilter filtGlassL{}, filtGlassR{}, filtBody{};
    float phSub = 0.0f;
    const float shardFreqs[6] = {1680.0f, 2245.0f, 2910.0f, 3520.0f, 4190.0f, 5120.0f};
    const float shardDelay[6] = {0.000f, 0.006f, 0.015f, 0.022f, 0.034f, 0.048f};
    float sPh[6]{};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = rngR.next();

        phSub += kTwoPi * (58.0f + 135.0f * std::exp(-t * 28.0f)) / sr;
        const float body = std::sin(phSub) * std::exp(-t * 14.0f) * 0.92f;

        float glassL = 0.0f, glassR = 0.0f;
        for (int k = 0; k < 6; ++k) {
            const float lt = t - shardDelay[k];
            if (lt < 0.0f) continue;
            sPh[k] += kTwoPi * shardFreqs[k] / sr;
            const float env = std::min(1.0f, lt / 0.0012f) * std::exp(-lt * (14.0f + k * 2.2f));
            const float wL = 0.24f * (k % 2 == 0 ? 1.15f : 0.72f);
            const float wR = 0.24f * (k % 2 == 0 ? 0.72f : 1.15f);
            const float tone = std::sin(sPh[k]) + 0.35f * std::sin(sPh[k] * 1.414f);
            glassL += tone * env * wL;
            glassR += tone * env * wR;
        }

        float lpGL, bpGL, hpGL, lpGR, bpGR, hpGR, lpB, bpB, hpB;
        filtGlassL.step(nL, 3800.0f + 2200.0f * std::exp(-t * 18.0f), 2.4f, sr, lpGL, bpGL, hpGL);
        filtGlassR.step(nR, 4100.0f + 2000.0f * std::exp(-t * 18.0f), 2.4f, sr, lpGR, bpGR, hpGR);
        filtBody.step(nL, 420.0f + 680.0f * std::exp(-t * 16.0f), 1.3f, sr, lpB, bpB, hpB);

        const float crackL = (bpGL * 0.75f + hpGL * 0.72f) * std::exp(-t * 24.0f);
        const float crackR = (bpGR * 0.75f + hpGR * 0.72f) * std::exp(-t * 24.0f);
        const float air = lpB * std::exp(-t * 12.0f) * 0.65f;

        buf[i * 2 + 0] = softSat(body + air + glassL * 1.15f + crackL * 0.88f, 1.38f);
        buf[i * 2 + 1] = softSat(body + air + glassR * 1.15f + crackR * 0.88f, 1.38f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.92f);
    return buf;
}

std::vector<float> synthHeartSpawn(float sr) {
    auto buf = makeStereoBuf(0.56f);
    const float notes[3] = {587.33f, 880.00f, 1174.66f};
    const float starts[3] = {0.0f, 0.068f, 0.140f};
    float phL[3]{}, phR[3]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 3; ++k) {
            const float lt = t - starts[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (notes[k] * 0.997f) / sr;
            phR[k] += kTwoPi * (notes[k] * 1.003f) / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * (k == 2 ? 5.6f : 8.2f));
            sL += (std::sin(phL[k]) * 0.68f + std::sin(phL[k] * 2.0f) * 0.24f + std::sin(phL[k] * 3.0f) * 0.10f) * env * 0.48f;
            sR += (std::sin(phR[k]) * 0.68f + std::sin(phR[k] * 2.0f) * 0.24f + std::sin(phR[k] * 3.0f) * 0.10f) * env * 0.48f;
        }
        buf[i * 2 + 0] = softSat(sL, 1.15f);
        buf[i * 2 + 1] = softSat(sR, 1.15f);
    }
    applyTailFade(buf, sr, 8.0f);
    normalizeStereoPeak(buf, 0.84f);
    return buf;
}

std::vector<float> synthHeartPickup(float sr) {
    auto buf = makeStereoBuf(1.18f);
    NoiseGen rngL{0x8E0Eu}, rngR{0x8F0Eu};
    SvfFilter filtAirL{}, filtAirR{};

    const float arpNotes[5]{587.33f, 739.99f, 880.00f, 1174.66f, 1479.98f};
    const float arpStarts[5]{0.000f, 0.044f, 0.088f, 0.136f, 0.192f};
    float arpPhL[5]{}, arpPhR[5]{};

    const float padFreqs[6]{146.83f, 220.00f, 293.66f, 369.99f, 440.00f, 587.33f};
    float padPhA[6]{}, padPhB[6]{};

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float arpL = 0.0f, arpR = 0.0f;
        for (int k = 0; k < 5; ++k) {
            const float lt = t - arpStarts[k];
            if (lt < 0.0f) continue;
            arpPhL[k] += kTwoPi * (arpNotes[k] * 0.9975f) / sr;
            arpPhR[k] += kTwoPi * (arpNotes[k] * 1.0025f) / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * (k == 4 ? 3.4f : 5.4f));
            const float w = (k == 4 ? 0.50f : 0.35f);
            const float panL = 0.72f + 0.56f * (static_cast<float>(k % 2));
            const float panR = 1.28f - 0.56f * (static_cast<float>(k % 2));
            arpL += (std::sin(arpPhL[k]) * 0.62f + std::sin(arpPhL[k] * 2.0f) * 0.26f + std::sin(arpPhL[k] * 3.0f) * 0.12f) * env * w * panL;
            arpR += (std::sin(arpPhR[k]) * 0.62f + std::sin(arpPhR[k] * 2.0f) * 0.26f + std::sin(arpPhR[k] * 3.0f) * 0.12f) * env * w * panR;
        }

        const float swellAttack = std::min(1.0f, t / 0.13f);
        const float swellTail   = std::exp(-std::max(0.0f, t - 0.24f) * 2.55f);
        const float padEnv      = swellAttack * swellTail;
        float padL = 0.0f, padR = 0.0f;
        for (int k = 0; k < 6; ++k) {
            padPhA[k] += kTwoPi * (padFreqs[k] * 0.9965f) / sr;
            padPhB[k] += kTwoPi * (padFreqs[k] * 1.0035f) / sr;
            const float vL = std::sin(padPhA[k]) * 0.72f + std::sin(padPhB[k]) * 0.28f + 0.20f * std::sin(padPhA[k] * 2.0f) * swellAttack;
            const float vR = std::sin(padPhB[k]) * 0.72f + std::sin(padPhA[k]) * 0.28f + 0.20f * std::sin(padPhB[k] * 2.0f) * swellAttack;
            const float weight = (k == 0) ? 0.32f : (k == 5 ? 0.22f : 0.25f);
            padL += vL * weight;
            padR += vR * weight;
        }

        float lpL, bpL, hpL, lpR, bpR, hpR;
        filtAirL.step(rngL.next(), 3400.0f + 2200.0f * swellAttack, 1.8f, sr, lpL, bpL, hpL);
        filtAirR.step(rngR.next(), 3600.0f + 2000.0f * swellAttack, 1.8f, sr, lpR, bpR, hpR);
        const float haloEnv = std::min(1.0f, t / 0.05f) * std::exp(-t * 3.6f) * 0.22f;

        buf[i * 2 + 0] = softSat(arpL + padL * padEnv * 0.65f + (bpL * 0.55f + hpL * 0.35f) * haloEnv, 1.24f);
        buf[i * 2 + 1] = softSat(arpR + padR * padEnv * 0.65f + (bpR * 0.55f + hpR * 0.35f) * haloEnv, 1.24f);
    }
    applyTailFade(buf, sr, 12.0f);
    normalizeStereoPeak(buf, 0.94f);
    return buf;
}

std::vector<float> synthReviveExplosion(float sr) {
    auto buf = makeStereoBuf(0.95f);
    NoiseGen rngL{0x6C0Cu}, rngR{0x6D0Cu};
    SvfFilter filtThunder{}, filtZapL{}, filtZapR{};
    float phSub = 0.0f, phBuzz = 0.0f, phC1 = 0.0f, phC2 = 0.0f;

    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = rngR.next();

        phSub += kTwoPi * (30.0f + 145.0f * std::exp(-t * 13.0f)) / sr;
        const float sub = std::sin(phSub) * std::exp(-t * 3.4f) * 1.32f;

        phBuzz += kTwoPi * (120.0f + 380.0f * std::exp(-t * 6.0f)) / sr;
        const float arc = (std::sin(phBuzz) > 0.0f ? 1.0f : -1.0f) * 0.34f;

        float lp1, bp1, hp1, lp2L, bp2L, hp2L, lp2R, bp2R, hp2R;
        filtThunder.step(nL, 220.0f + 850.0f * std::exp(-t * 6.0f), 1.1f, sr, lp1, bp1, hp1);
        filtZapL.step(nL + arc * 0.45f, 2600.0f + 2400.0f * std::sin(t * 75.0f), 2.4f, sr, lp2L, bp2L, hp2L);
        filtZapR.step(nR + arc * 0.45f, 2750.0f + 2250.0f * std::cos(t * 71.0f), 2.4f, sr, lp2R, bp2R, hp2R);

        const float crackleGate = (std::abs(std::sin(t * 62.0f + nL * 2.5f)) > 0.52f) ? 1.35f : 0.35f;
        const float thunder = lp1 * std::exp(-t * 3.8f) * 1.12f;
        const float lightL = (bp2L * 0.85f + hp2L * 0.55f) * crackleGate * std::exp(-t * 4.4f);
        const float lightR = (bp2R * 0.85f + hp2R * 0.55f) * crackleGate * std::exp(-t * 4.4f);

        phC1 += kTwoPi * 440.0f / sr;
        phC2 += kTwoPi * 659.25f / sr;
        const float chordEnv = std::min(1.0f, t / 0.03f) * std::exp(-t * 4.0f);
        const float chord = (std::sin(phC1) * 0.40f + std::sin(phC2) * 0.32f) * chordEnv;

        buf[i * 2 + 0] = softSat(sub + thunder + lightL + chord, 1.56f);
        buf[i * 2 + 1] = softSat(sub + thunder + lightR + chord, 1.56f);
    }
    applyTailFade(buf, sr, 10.0f);
    normalizeStereoPeak(buf, 0.96f);
    return buf;
}

// ============================================================================
// 38..45. MOVEMENT, WATER STEP, DEFEAT, UI & BALATRO GAME OVER TALLY
// ============================================================================
std::vector<float> synthMoveClick(float sr, int variant) {
    auto buf = makeStereoBuf(0.040f);
    float ph = 0.0f;
    const float baseF[4] = {400.0f, 445.0f, 380.0f, 470.0f};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = baseF[variant % 4] + 220.0f * std::exp(-t * 95.0f);
        ph += kTwoPi * f / sr;
        const float env = std::min(1.0f, t / 0.0018f) * std::exp(-t * 92.0f);
        const float s = std::sin(ph) * env * 0.42f;
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 2.0f);
    normalizeStereoPeak(buf, 0.22f);
    return buf;
}

std::vector<float> synthStopBrake(float sr) {
    auto buf = makeStereoBuf(0.075f);
    NoiseGen rng{0x570Bu};
    SvfFilter filt{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float lp, bp, hp;
        filt.step(rng.next(), 1600.0f * std::exp(-t * 28.0f) + 420.0f, 1.8f, sr, lp, bp, hp);
        const float s = bp * std::min(1.0f, t / 0.004f) * std::exp(-t * 48.0f) * 0.55f;
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 3.0f);
    normalizeStereoPeak(buf, 0.26f);
    return buf;
}

std::vector<float> synthWaterStep(float sr, int variant) {
    auto buf = makeStereoBuf(0.115f);
    NoiseGen rng{0x3A70u + static_cast<std::uint32_t>(variant) * 389u};
    SvfFilter filt{};
    float ph = 0.0f;
    const float f0 = 360.0f + static_cast<float>(variant) * 45.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        ph += kTwoPi * (f0 + 420.0f * (1.0f - std::exp(-t * 36.0f))) / sr;
        const float bloop = std::sin(ph) * std::min(1.0f, t / 0.004f) * std::exp(-t * 38.0f) * 0.35f;
        float lp, bp, hp;
        filt.step(rng.next(), 1800.0f + 1600.0f * std::exp(-t * 18.0f), 1.6f, sr, lp, bp, hp);
        const float splash = bp * std::min(1.0f, t / 0.005f) * std::exp(-t * 28.0f) * 0.65f;
        const float s = softSat(bloop + splash, 1.15f);
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s * 0.92f;
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.30f);
    return buf;
}

std::vector<float> synthPlayerDefeated(float sr) {
    auto buf = makeStereoBuf(0.72f);
    NoiseGen rngL{0x2808u}, rngR{0x2908u};
    SvfFilter filtL{}, filtR{};
    float ph1 = 0.0f, ph2 = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f1 = 36.0f + 115.0f * std::exp(-t * 5.2f);
        const float f2 = 54.0f + 145.0f * std::exp(-t * 6.5f);
        ph1 += kTwoPi * f1 / sr;
        ph2 += kTwoPi * f2 / sr;
        const float bass = (std::sin(ph1) * 0.72f + std::sin(ph2) * 0.45f) * std::exp(-t * 3.8f);

        float lpL, bpL, hpL, lpR, bpR, hpR;
        const float cut = 520.0f * std::exp(-t * 4.5f) + 75.0f;
        filtL.step(rngL.next(), cut, 1.2f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), cut * 1.05f, 1.2f, sr, lpR, bpR, hpR);
        const float slamEnv = std::exp(-t * 6.5f) * 0.88f;

        buf[i * 2 + 0] = softSat(bass + lpL * slamEnv, 1.48f);
        buf[i * 2 + 1] = softSat(bass + lpR * slamEnv, 1.48f);
    }
    applyTailFade(buf, sr, 10.0f);
    normalizeStereoPeak(buf, 0.90f);
    return buf;
}

std::vector<float> synthUiHover(float sr) {
    auto buf = makeStereoBuf(0.022f);
    float ph = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        ph += kTwoPi * 1320.0f / sr;
        const float s = std::sin(ph) * std::min(1.0f, t / 0.0015f) * std::exp(-t * 170.0f);
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    normalizeStereoPeak(buf, 0.14f);
    return buf;
}

std::vector<float> synthUiClick(float sr) {
    auto buf = makeStereoBuf(0.055f);
    float ph1 = 0.0f, ph2 = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        ph1 += kTwoPi * (540.0f + 420.0f * std::exp(-t * 110.0f)) / sr;
        ph2 += kTwoPi * 1760.0f / sr;
        const float body = std::sin(ph1) * std::exp(-t * 75.0f) * 0.65f;
        const float glint = std::sin(ph2) * std::exp(-t * 62.0f) * 0.30f;
        const float s = (body + glint) * std::min(1.0f, t / 0.0012f);
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 2.0f);
    normalizeStereoPeak(buf, 0.34f);
    return buf;
}

std::vector<float> synthScoreTallyTick(float sr, int variant) {
    auto buf = makeStereoBuf(0.048f);
    float ph = 0.0f;
    const float f = 660.0f + static_cast<float>(variant) * 16.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        ph += kTwoPi * f / sr;
        const float env = std::min(1.0f, t / 0.001f) * std::exp(-t * 82.0f);
        const float s = (std::sin(ph) * 0.72f + std::sin(ph * 2.0f) * 0.28f) * env;
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s;
    }
    applyTailFade(buf, sr, 2.0f);
    normalizeStereoPeak(buf, 0.44f);
    return buf;
}

std::vector<float> synthNewRecordFanfare(float sr) {
    auto buf = makeStereoBuf(0.88f);
    const float notes[5] = {587.33f, 739.99f, 880.00f, 1174.66f, 1760.00f};
    const float del[5]   = {0.000f, 0.055f, 0.110f, 0.170f, 0.245f};
    float phL[5]{}, phR[5]{};
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        float sL = 0.0f, sR = 0.0f;
        for (int k = 0; k < 5; ++k) {
            const float lt = t - del[k];
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (notes[k] * 0.997f) / sr;
            phR[k] += kTwoPi * (notes[k] * 1.003f) / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * (k >= 3 ? 3.8f : 7.0f));
            sL += (std::sin(phL[k]) * 0.65f + std::sin(phL[k] * 2.0f) * 0.25f) * env * 0.34f;
            sR += (std::sin(phR[k]) * 0.65f + std::sin(phR[k] * 2.0f) * 0.25f) * env * 0.34f;
        }
        buf[i * 2 + 0] = softSat(sL, 1.2f);
        buf[i * 2 + 1] = softSat(sR, 1.2f);
    }
    applyTailFade(buf, sr, 10.0f);
    normalizeStereoPeak(buf, 0.88f);
    return buf;
}

// ============================================================================
// 46..51. BOSS ENCOUNTERS & CASTIGO [F] (upgraded wide stereo + punch!)
// ============================================================================
std::vector<float> synthBossSpawn(float sr) {
    auto buf = makeStereoBuf(1.15f);
    NoiseGen rngL{0xB055u}, rngR{0xB059u};
    SvfFilter filtL{}, filtR{};
    float ph1L = 0.0f, ph1R = 0.0f, ph2 = 0.0f, ph3 = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float env = std::min(1.0f, t / 0.09f) * std::exp(-std::max(0.0f, t - 0.35f) * 2.6f);
        const float f1 = 73.42f * (1.0f - 0.06f * std::min(1.0f, t * 1.4f));
        ph1L += kTwoPi * (f1 * 0.997f) / sr;
        ph1R += kTwoPi * (f1 * 1.003f) / sr;
        ph2  += kTwoPi * (f1 * 1.498f) / sr;
        ph3  += kTwoPi * (f1 * 2.004f) / sr;
        const float brassL = (std::tanh(std::sin(ph1L) * 2.4f) * 0.55f + std::tanh(std::sin(ph2) * 1.9f) * 0.32f + std::sin(ph3) * 0.25f) * env;
        const float brassR = (std::tanh(std::sin(ph1R) * 2.4f) * 0.55f + std::tanh(std::sin(ph2 + 0.3f) * 1.9f) * 0.32f + std::sin(ph3 - 0.2f) * 0.25f) * env;
        float lpL, bpL, hpL, lpR, bpR, hpR;
        filtL.step(rngL.next(), 240.0f + 420.0f * env, 1.1f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), 260.0f + 400.0f * env, 1.1f, sr, lpR, bpR, hpR);
        buf[i * 2 + 0] = softSat(brassL + lpL * env * 0.55f, 1.45f);
        buf[i * 2 + 1] = softSat(brassR + lpR * env * 0.55f, 1.45f);
    }
    applyTailFade(buf, sr, 12.0f);
    normalizeStereoPeak(buf, 0.94f);
    return buf;
}

std::vector<float> synthBossTelegraph(float sr) {
    auto buf = makeStereoBuf(0.42f);
    NoiseGen rng{0xB056u};
    SvfFilter filt{};
    float phL = 0.0f, phR = 0.0f, ph2 = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float u = t / 0.42f;
        const float f = 260.0f + 680.0f * u * u;
        phL += kTwoPi * (f * 0.997f) / sr;
        phR += kTwoPi * (f * 1.003f) / sr;
        ph2 += kTwoPi * (f * 1.5f) / sr;
        const float env = std::min(1.0f, t / 0.04f) * std::min(1.0f, (0.42f - t) / 0.06f);
        float lp, bp, hp;
        filt.step(rng.next(), 800.0f + 2200.0f * u, 2.6f, sr, lp, bp, hp);
        buf[i * 2 + 0] = softSat((std::sin(phL) * 0.52f + std::sin(ph2) * 0.28f + bp * 0.35f) * env, 1.25f);
        buf[i * 2 + 1] = softSat((std::sin(phR) * 0.52f + std::sin(ph2 + 0.35f) * 0.28f + bp * 0.35f) * env, 1.25f);
    }
    applyTailFade(buf, sr, 6.0f);
    normalizeStereoPeak(buf, 0.72f);
    return buf;
}

std::vector<float> synthBossAttack(float sr, int variant) {
    auto buf = makeStereoBuf(0.36f);
    NoiseGen rngL{0xB057u + static_cast<std::uint32_t>(variant) * 431u};
    NoiseGen rngR{0xB157u + static_cast<std::uint32_t>(variant) * 557u};
    SvfFilter filtL{}, filtR{};
    float ph = 0.0f;
    const float fStart = 180.0f + static_cast<float>(variant) * 18.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 46.0f + fStart * std::exp(-t * 24.0f);
        ph += kTwoPi * f / sr;
        const float punch = std::sin(ph) * std::exp(-t * 11.5f) * 1.15f;
        float lpL, bpL, hpL, lpR, bpR, hpR;
        const float cut = 1800.0f * std::exp(-t * 9.0f) + 320.0f;
        filtL.step(rngL.next(), cut, 1.7f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), cut * 1.05f, 1.7f, sr, lpR, bpR, hpR);
        const float env = std::exp(-t * 10.0f);
        buf[i * 2 + 0] = softSat(punch + (lpL * 0.70f + bpL * 0.65f + hpL * 0.35f) * env, 1.50f);
        buf[i * 2 + 1] = softSat(punch + (lpR * 0.70f + bpR * 0.65f + hpR * 0.35f) * env, 1.50f);
    }
    applyTailFade(buf, sr, 6.0f);
    normalizeStereoPeak(buf, 0.90f);
    return buf;
}

std::vector<float> synthBossBarrierClang(float sr, int variant) {
    auto buf = makeStereoBuf(0.18f);
    NoiseGen rng{0xBA11u + static_cast<std::uint32_t>(variant) * 317u};
    SvfFilter filt{};
    float ph1 = 0.0f, ph2 = 0.0f, phSub = 0.0f;
    const float base = 1120.0f + static_cast<float>(variant) * 75.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        phSub += kTwoPi * (140.0f + 180.0f * std::exp(-t * 50.0f)) / sr;
        ph1 += kTwoPi * base / sr;
        ph2 += kTwoPi * (base * 1.414f) / sr;
        const float clang = (std::sin(ph1) * 0.55f + std::sin(ph2) * 0.42f) * std::exp(-t * 26.0f);
        const float thud = std::sin(phSub) * std::exp(-t * 36.0f) * 0.58f;
        float lp, bp, hp;
        filt.step(rng.next(), 2400.0f, 2.5f, sr, lp, bp, hp);
        const float s = softSat(thud + clang * 0.85f + bp * std::exp(-t * 45.0f) * 0.45f, 1.3f);
        buf[i * 2 + 0] = s;
        buf[i * 2 + 1] = s * 0.94f;
    }
    applyTailFade(buf, sr, 4.0f);
    normalizeStereoPeak(buf, 0.72f);
    return buf;
}

std::vector<float> synthCastigoSmite(float sr) {
    auto buf = makeStereoBuf(0.98f);
    NoiseGen rngL{0xC457u}, rngR{0xC459u};
    SvfFilter filtCrackL{}, filtCrackR{}, filtSub{};
    float phSub = 0.0f, phB1L = 0.0f, phB1R = 0.0f, phB2 = 0.0f, phB3 = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        const float nL = rngL.next();
        const float nR = rngR.next();

        float lp1L, bp1L, hp1L, lp1R, bp1R, hp1R, lp2, bp2, hp2;
        filtCrackL.step(nL, 2800.0f + 3400.0f * std::exp(-t * 18.0f), 1.6f, sr, lp1L, bp1L, hp1L);
        filtCrackR.step(nR, 3000.0f + 3200.0f * std::exp(-t * 18.0f), 1.6f, sr, lp1R, bp1R, hp1R);
        filtSub.step(nL, 210.0f + 780.0f * std::exp(-t * 9.0f), 1.0f, sr, lp2, bp2, hp2);
        const float crackL = (hp1L * 0.90f + bp1L * 0.80f) * std::exp(-t * 18.0f);
        const float crackR = (hp1R * 0.90f + bp1R * 0.80f) * std::exp(-t * 18.0f);
        const float rumble = lp2 * std::exp(-t * 3.8f) * 1.15f;

        phSub += kTwoPi * (30.0f + 195.0f * std::exp(-t * 18.0f)) / sr;
        const float sub = (std::sin(phSub) * 1.32f + std::sin(phSub * 2.0f) * 0.30f) * std::exp(-t * 4.2f);

        phB1L += kTwoPi * (880.0f * 0.9965f) / sr;
        phB1R += kTwoPi * (880.0f * 1.0035f) / sr;
        phB2  += kTwoPi * 1318.5f / sr;
        phB3  += kTwoPi * 1760.0f / sr;
        const float bellEnv = std::min(1.0f, t / 0.002f) * std::exp(-t * 5.0f);
        const float bellL = (std::sin(phB1L) * 0.50f + std::sin(phB2) * 0.36f + std::sin(phB3) * 0.24f) * bellEnv;
        const float bellR = (std::sin(phB1R) * 0.50f + std::sin(phB2 + 0.35f) * 0.36f + std::sin(phB3 - 0.3f) * 0.24f) * bellEnv;

        buf[i * 2 + 0] = softSat(sub + rumble + crackL * 1.15f + bellL * 0.96f, 1.62f);
        buf[i * 2 + 1] = softSat(sub + rumble + crackR * 1.15f + bellR * 0.96f, 1.62f);
    }
    applyTailFade(buf, sr, 12.0f);
    normalizeStereoPeak(buf, 0.98f);
    return buf;
}

std::vector<float> synthBossDefeated(float sr) {
    auto buf = makeStereoBuf(1.45f);
    NoiseGen rngL{0xB05Du}, rngR{0xB05Fu};
    SvfFilter filtL{}, filtR{};
    const float notes[5]{293.66f, 440.00f, 587.33f, 739.99f, 880.00f};
    float phL[5]{}, phR[5]{};
    float phSub = 0.0f;
    const std::size_t frames = buf.size() / 2;
    for (std::size_t i = 0; i < frames; ++i) {
        const float t = static_cast<float>(i) / sr;
        phSub += kTwoPi * (28.0f + 130.0f * std::exp(-t * 10.0f)) / sr;
        const float boom = std::sin(phSub) * std::exp(-t * 3.5f) * 1.15f;

        float chordL = 0.0f, chordR = 0.0f;
        for (int k = 0; k < 5; ++k) {
            const float lt = t - static_cast<float>(k) * 0.045f;
            if (lt < 0.0f) continue;
            phL[k] += kTwoPi * (notes[k] * 0.9965f) / sr;
            phR[k] += kTwoPi * (notes[k] * 1.0035f) / sr;
            const float env = std::min(1.0f, lt / 0.02f) * std::exp(-lt * 2.2f);
            chordL += (std::sin(phL[k]) * 0.55f + std::sin(phL[k] * 2.0f) * 0.25f) * env * 0.30f;
            chordR += (std::sin(phR[k]) * 0.55f + std::sin(phR[k] * 2.0f) * 0.25f) * env * 0.30f;
        }
        float lpL, bpL, hpL, lpR, bpR, hpR;
        const float cut = 420.0f + 1400.0f * std::exp(-t * 5.0f);
        filtL.step(rngL.next(), cut, 1.2f, sr, lpL, bpL, hpL);
        filtR.step(rngR.next(), cut * 1.05f, 1.2f, sr, lpR, bpR, hpR);
        const float nEnv = std::exp(-t * 4.5f) * 0.65f;
        buf[i * 2 + 0] = softSat(boom + lpL * nEnv + chordL, 1.40f);
        buf[i * 2 + 1] = softSat(boom + lpR * nEnv + chordR, 1.40f);
    }
    applyTailFade(buf, sr, 14.0f);
    normalizeStereoPeak(buf, 0.96f);
    return buf;
}

} // namespace

SoundEngine::~SoundEngine() {
    shutdown();
}

bool SoundEngine::init(bool silent) {
    synthesizeAllClips();
    if (silent) {
        return true;
    }

    SDL_AudioSpec spec{};
    spec.format = SDL_AUDIO_F32;
    spec.channels = 2;
    spec.freq = kSampleRate;

    m_stream = SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &spec, &SoundEngine::audioCallback, this);
    if (!m_stream) {
        std::cerr << "[Audio] SDL_OpenAudioDeviceStream failed (continuing without audio): " << SDL_GetError() << "\n";
        return false;
    }

    SDL_ResumeAudioStreamDevice(m_stream);
    return true;
}

void SoundEngine::shutdown() {
    if (m_stream) {
        SDL_DestroyAudioStream(m_stream);
        m_stream = nullptr;
    }
}

void SoundEngine::synthesizeAllClips() {
    const float sr = static_cast<float>(kSampleRate);
    using K = game::AudioCueKind;

    auto setSingle = [&](K kind, AudioBus bus, float jitter, std::vector<float>&& stereoSamples) {
        auto& pool = m_pools[static_cast<std::size_t>(kind)];
        pool.variants.clear();
        pool.variants.push_back({std::move(stereoSamples)});
        pool.bus = bus;
        pool.jitterAmount = jitter;
        pool.lastPlayed = 255;
    };

    auto setMulti = [&](K kind, AudioBus bus, float jitter, int count, auto&& fn) {
        auto& pool = m_pools[static_cast<std::size_t>(kind)];
        pool.variants.clear();
        pool.variants.reserve(static_cast<std::size_t>(count));
        for (int v = 0; v < count; ++v) {
            pool.variants.push_back({fn(sr, v)});
        }
        pool.bus = bus;
        pool.jitterAmount = jitter;
        pool.lastPlayed = 255;
    };

    // --- Q Core & Layers ---
    setMulti(K::CastQ,             AudioBus::Combat,       0.042f, 5, synthCastQ);
    setMulti(K::CastRainQ,         AudioBus::Combat,       0.042f, 5, synthCastRainQ);
    setMulti(K::QHitmarker,        AudioBus::HeroPriority, 0.010f, 5, synthQHitmarker);
    setSingle(K::QCollateral,      AudioBus::HeroPriority, 0.012f, synthQCollateral(sr));
    setMulti(K::FireballImpact,    AudioBus::Combat,       0.048f, 5, synthFireballImpact);
    setMulti(K::NpcDeath,          AudioBus::Combat,       0.045f, 5, synthNpcDeath);
    setMulti(K::DeathClimaxPop,    AudioBus::Combat,       0.060f, 5, synthDeathClimaxPop);
    setMulti(K::ShortCircuitBlast, AudioBus::Combat,       0.038f, 5, synthShortCircuitBlast);
    setMulti(K::RicochetQ,         AudioBus::Combat,       0.045f, 3, synthRicochetQ);
    setSingle(K::TripleQFan,       AudioBus::Combat,       0.035f, synthTripleQFan(sr));
    setSingle(K::StreakMilestone,  AudioBus::HeroPriority, 0.008f, synthStreakMilestone(sr));
    setSingle(K::StreakOverdriveX2,AudioBus::HeroPriority, 0.005f, synthStreakOverdriveX2(sr));
    setSingle(K::StreakBroken,     AudioBus::Combat,       0.020f, synthStreakBroken(sr));

    // --- E, F, R & Combat Rhythm ---
    setSingle(K::CastEOrigin,      AudioBus::Combat,       0.040f, synthCastEOrigin(sr));
    setSingle(K::CastEDest,        AudioBus::Combat,       0.035f, synthCastEDest(sr));
    setSingle(K::CastF,            AudioBus::HeroPriority, 0.022f, synthCastF(sr));
    setSingle(K::NearMissDodge,    AudioBus::HeroPriority, 0.020f, synthNearMissDodge(sr));
    setSingle(K::CastR,            AudioBus::HeroPriority, 0.018f, synthCastR(sr));
    setSingle(K::CastStormR,       AudioBus::HeroPriority, 0.018f, synthCastStormR(sr));
    setSingle(K::WaterSteam,       AudioBus::Combat,       0.040f, synthWaterSteam(sr));
    setSingle(K::UltWipeChoir,     AudioBus::HeroPriority, 0.006f, synthUltWipeChoir(sr));

    // --- Cooldowns & Tactile Feedback ---
    setMulti(K::CooldownDeny,      AudioBus::World,        0.050f, 3, synthCooldownDeny);
    setSingle(K::SkillReadyE,      AudioBus::World,        0.012f, synthSkillReadyE(sr));
    setSingle(K::SkillReadyF,      AudioBus::World,        0.010f, synthSkillReadyF(sr));
    setSingle(K::SkillReadyR,      AudioBus::HeroPriority, 0.006f, synthSkillReadyR(sr));

    // --- Rewards, Pickups & Survival ---
    setSingle(K::CoinStep,         AudioBus::World,        0.006f, synthCoinStep(sr));
    setSingle(K::CoinArcJackpot,   AudioBus::HeroPriority, 0.006f, synthCoinArcJackpot(sr));
    setSingle(K::PickupSpawn,      AudioBus::World,        0.030f, synthPickupSpawn(sr));
    setSingle(K::PickupTreasure,   AudioBus::World,        0.012f, synthPickupTreasure(sr));
    setSingle(K::PickupAttack,     AudioBus::World,        0.018f, synthPickupAttack(sr));
    setSingle(K::PickupControl,    AudioBus::World,        0.015f, synthPickupControl(sr));
    setSingle(K::PickupTempo,      AudioBus::World,        0.012f, synthPickupTempo(sr));
    setSingle(K::BuffExpire,       AudioBus::World,        0.015f, synthBuffExpire(sr));
    setSingle(K::ShieldBreak,      AudioBus::HeroPriority, 0.025f, synthShieldBreak(sr));
    setSingle(K::HeartSpawn,       AudioBus::HeroPriority, 0.006f, synthHeartSpawn(sr));
    setSingle(K::HeartPickup,      AudioBus::HeroPriority, 0.004f, synthHeartPickup(sr));
    setSingle(K::ReviveExplosion,  AudioBus::HeroPriority, 0.015f, synthReviveExplosion(sr));

    // --- Boss Encounters & Castigo [F] ---
    setSingle(K::BossSpawn,        AudioBus::HeroPriority, 0.010f, synthBossSpawn(sr));
    setSingle(K::BossTelegraph,    AudioBus::Combat,       0.025f, synthBossTelegraph(sr));
    setMulti(K::BossAttack,        AudioBus::Combat,       0.035f, 3, synthBossAttack);
    setMulti(K::BossBarrierClang,  AudioBus::Combat,       0.040f, 3, synthBossBarrierClang);
    setSingle(K::CastigoSmite,     AudioBus::HeroPriority, 0.008f, synthCastigoSmite(sr));
    setSingle(K::BossDefeated,     AudioBus::HeroPriority, 0.004f, synthBossDefeated(sr));

    // --- Movement, Environment & UI ---
    setMulti(K::MoveClick,         AudioBus::World,        0.045f, 4, synthMoveClick);
    setSingle(K::StopBrake,        AudioBus::World,        0.050f, synthStopBrake(sr));
    setMulti(K::WaterStep,         AudioBus::World,        0.060f, 4, synthWaterStep);
    setSingle(K::PlayerDefeated,   AudioBus::Combat,       0.015f, synthPlayerDefeated(sr));
    setSingle(K::UiHover,          AudioBus::Ui,           0.025f, synthUiHover(sr));
    setSingle(K::UiClick,          AudioBus::Ui,           0.018f, synthUiClick(sr));
    setMulti(K::ScoreTallyTick,    AudioBus::Ui,           0.010f, 3, synthScoreTallyTick);
    setSingle(K::NewRecordFanfare, AudioBus::HeroPriority, 0.004f, synthNewRecordFanfare(sr));
}

void SoundEngine::setMasterVolume(float vol) {
    m_masterVolume.store(std::clamp(vol, 0.0f, 1.5f), std::memory_order_relaxed);
}

void SoundEngine::setHitmarkerVolume(float vol) {
    m_hitmarkerVolume.store(std::clamp(vol, 0.0f, 1.5f), std::memory_order_relaxed);
}

void SoundEngine::setAmbientVolume(float vol) {
    m_ambientVolume.store(std::clamp(vol, 0.0f, 1.0f), std::memory_order_relaxed);
}

std::uint32_t SoundEngine::nextRandU32() {
    m_rng ^= m_rng << 13;
    m_rng ^= m_rng >> 17;
    m_rng ^= m_rng << 5;
    return m_rng;
}

float SoundEngine::nextRandFloat() {
    return static_cast<float>(nextRandU32() & 0xFFFFu) / 65536.0f;
}

float SoundEngine::nextJitter(float amount) {
    if (amount <= 0.0001f) return 1.0f;
    return (1.0f - amount) + nextRandFloat() * (2.0f * amount);
}

std::uint8_t SoundEngine::pickVariant(ClipPool& pool) {
    const std::size_t n = pool.variants.size();
    if (n <= 1) return 0;
    std::uint8_t choice = static_cast<std::uint8_t>(nextRandU32() % static_cast<std::uint32_t>(n));
    if (choice == pool.lastPlayed) {
        choice = static_cast<std::uint8_t>((choice + 1u + (nextRandU32() % static_cast<std::uint32_t>(n - 1u))) % n);
    }
    pool.lastPlayed = choice;
    return choice;
}

void SoundEngine::playCue(const game::AudioCue& cue, float pan) {
    play(cue.kind, pan, cue.gain, cue.pitchScale, cue.stepIndex, cue.flags);
}

void SoundEngine::play(game::AudioCueKind kind,
                       float pan,
                       float gain,
                       float pitchScale,
                       std::int16_t stepIndex,
                       std::uint8_t flags) {
    if (!m_stream || m_muted.load(std::memory_order_relaxed)) return;

    const std::size_t idx = static_cast<std::size_t>(kind);
    if (idx >= kCueCount || m_pools[idx].variants.empty()) return;

    auto& pool = m_pools[idx];
    const std::uint8_t variant = pickVariant(pool);
    float pitch = pitchScale * nextJitter(pool.jitterAmount);
    float effGain = gain;

    using K = game::AudioCueKind;
    const bool isOverdrive = (flags & game::AudioCueFlag::OverdriveX2) != 0u;
    const bool isRapidQ    = (flags & game::AudioCueFlag::RapidQ) != 0u;
    const bool isElectro   = (flags & game::AudioCueFlag::ElectroMode) != 0u;

    switch (kind) {
        case K::CastQ:
        case K::CastRainQ:
            if (isRapidQ)    pitch *= 1.12f;
            if (isOverdrive) pitch *= 1.045f;
            break;

        case K::QHitmarker: {
            const int s = std::max(0, static_cast<int>(stepIndex) - 1);
            const int inPhrase = s % 5;
            const int tier = std::min(s / 5, 4);
            const float semi = kPentatonicSemitones[inPhrase] + static_cast<float>(tier) * 0.85f + (isOverdrive ? 2.0f : 0.0f);
            pitch *= semitonesToRatio(semi);
            effGain *= m_hitmarkerVolume.load(std::memory_order_relaxed);
            break;
        }

        case K::QCollateral: {
            const int tier = std::clamp(static_cast<int>(stepIndex) / 5, 0, 4);
            pitch *= semitonesToRatio(static_cast<float>(tier) * 1.0f);
            effGain *= m_hitmarkerVolume.load(std::memory_order_relaxed);
            break;
        }

        case K::StreakMilestone: {
            const int tierIdx = std::clamp(static_cast<int>(stepIndex) - 1, 0, 4);
            pitch *= semitonesToRatio(kPentatonicSemitones[tierIdx]);
            break;
        }

        case K::StreakBroken:
            if (isOverdrive) {
                pitch *= 0.88f;
                effGain *= 1.20f;
            }
            break;

        case K::CoinStep: {
            const int noteIdx = std::clamp(static_cast<int>(stepIndex), 0, 4);
            pitch *= semitonesToRatio(kPentatonicSemitones[noteIdx]);
            break;
        }

        case K::NpcDeath:
        case K::ShortCircuitBlast: {
            const double nowSec = static_cast<double>(SDL_GetTicks()) * 0.001;
            if (nowSec - m_lastKillTimeSec < 1.20) {
                m_rapidKillStreak = std::min(m_rapidKillStreak + 1, 5);
            } else {
                m_rapidKillStreak = 0;
            }
            m_lastKillTimeSec = nowSec;
            pitch *= semitonesToRatio(kPentatonicSemitones[m_rapidKillStreak] * 0.38f);
            break;
        }

        case K::DeathClimaxPop:
            if (isElectro) pitch *= 1.38f;
            break;

        case K::ScoreTallyTick: {
            const int st = std::clamp(static_cast<int>(stepIndex), 0, 18);
            pitch *= semitonesToRatio(static_cast<float>(st) * 0.65f);
            break;
        }

        default:
            break;
    }

    const float p = std::clamp(pan, -0.72f, 0.72f);
    const float angle = (p + 1.0f) * 0.25f * kPi;
    const float panL = std::cos(angle) * 1.41421356f;
    const float panR = std::sin(angle) * 1.41421356f;
    const float wideMix = (flags & game::AudioCueFlag::StereoWide) ? 0.12f : 0.22f;

    std::lock_guard<std::mutex> lock(m_voiceMutex);

    switch (kind) {
        case K::FireballImpact:
        case K::ShortCircuitBlast:
            m_worldDuck.trigger(0.62f, 0.045f, 11.0f);
            break;
        case K::QHitmarker:
            m_worldDuck.trigger(0.72f, 0.025f, 16.0f);
            break;
        case K::CastF:
        case K::NearMissDodge:
        case K::ShieldBreak:
            m_worldDuck.trigger(0.50f, 0.075f, 9.5f);
            m_combatDuck.trigger(0.74f, 0.050f, 12.0f);
            break;
        case K::CastR:
        case K::CastStormR:
        case K::ReviveExplosion:
        case K::CastigoSmite:
        case K::BossSpawn:
            m_worldDuck.trigger(0.32f, 0.180f, 5.5f);
            m_combatDuck.trigger(0.58f, 0.110f, 8.0f);
            break;
        case K::HeartPickup:
        case K::StreakOverdriveX2:
        case K::NewRecordFanfare:
        case K::BossDefeated:
            m_worldDuck.trigger(0.42f, 0.220f, 5.0f);
            m_combatDuck.trigger(0.68f, 0.140f, 7.0f);
            break;
        default:
            break;
    }

    std::size_t slot = kMaxVoices;
    double bestStealScore = -1e9;
    std::size_t stealSlot = 0;
    for (std::size_t i = 0; i < kMaxVoices; ++i) {
        if (!m_voices[i].active) {
            slot = i;
            break;
        }
        const auto& vp = m_pools[m_voices[i].clipIndex].variants[m_voices[i].variantIndex];
        const double len = static_cast<double>(std::max<std::size_t>(1, vp.frameCount()));
        const double prog = m_voices[i].cursor / len;
        const double busPenalty = (m_voices[i].bus == AudioBus::HeroPriority) ? -2.0 : 0.0;
        const double score = prog + busPenalty;
        if (score > bestStealScore) {
            bestStealScore = score;
            stealSlot = i;
        }
    }
    if (slot == kMaxVoices) slot = stealSlot;

    Voice& v = m_voices[slot];
    v.clipIndex = static_cast<std::uint8_t>(idx);
    v.variantIndex = variant;
    v.bus = pool.bus;
    v.cursor = 0.0;
    v.step = std::clamp(static_cast<double>(pitch), 0.45, 2.25);
    v.gainL = effGain * panL * (1.0f - wideMix);
    v.gainR = effGain * panR * (1.0f - wideMix);
    v.gainCrossL = effGain * panL * wideMix;
    v.gainCrossR = effGain * panR * wideMix;
    v.active = true;
}

void SoundEngine::stepAmbient(float dt, float& outL, float& outR) {
    const bool wantOn = m_ambientEnabled.load(std::memory_order_relaxed) &&
                        m_ambientActive.load(std::memory_order_relaxed);
    const float targetVol = wantOn ? m_ambientVolume.load(std::memory_order_relaxed) : 0.0f;
    m_ambient.fadeGain += (targetVol - m_ambient.fadeGain) * std::min(1.0f, dt * 3.5f);

    if (m_ambient.fadeGain <= 0.0005f) {
        outL = 0.0f;
        outR = 0.0f;
        return;
    }

    auto randAmb = [&]() -> float {
        std::uint32_t x = m_ambient.rng;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        m_ambient.rng = x;
        return static_cast<float>(static_cast<std::int32_t>(x)) * (1.0f / 2147483648.0f);
    };

    const float nL = randAmb();
    const float nR = randAmb();
    m_ambient.pinkL0 = 0.997f * m_ambient.pinkL0 + nL * 0.029f;
    m_ambient.pinkL1 = 0.985f * m_ambient.pinkL1 + nL * 0.032f;
    m_ambient.pinkL2 = 0.950f * m_ambient.pinkL2 + nL * 0.048f;
    m_ambient.pinkR0 = 0.997f * m_ambient.pinkR0 + nR * 0.029f;
    m_ambient.pinkR1 = 0.985f * m_ambient.pinkR1 + nR * 0.032f;
    m_ambient.pinkR2 = 0.950f * m_ambient.pinkR2 + nR * 0.048f;

    const float pL = (m_ambient.pinkL0 + m_ambient.pinkL1 + m_ambient.pinkL2);
    const float pR = (m_ambient.pinkR0 + m_ambient.pinkR1 + m_ambient.pinkR2);

    m_ambient.breezePhase += dt * 0.42f;
    if (m_ambient.breezePhase > kTwoPi) m_ambient.breezePhase -= kTwoPi;

    const std::uint8_t mode = m_ambientMode.load(std::memory_order_relaxed);
    if (mode == 0u) {
        const float breeze = 0.72f + 0.28f * std::sin(m_ambient.breezePhase);
        m_ambient.lpL += (pL - m_ambient.lpL) * 0.08f;
        m_ambient.lpR += (pR - m_ambient.lpR) * 0.075f;
        const float waterL = m_ambient.lpL * 0.22f * breeze;
        const float waterR = m_ambient.lpR * 0.16f * breeze;
        const float airL   = (pL - m_ambient.lpL) * 0.06f;
        const float airR   = (pR - m_ambient.lpR) * 0.06f;

        outL = (waterL + airL) * m_ambient.fadeGain;
        outR = (waterR + airR) * m_ambient.fadeGain;
    } else {
        m_ambient.humPhase += kTwoPi * 60.0f * dt;
        if (m_ambient.humPhase > kTwoPi) m_ambient.humPhase -= kTwoPi;
        const float hum = (std::sin(m_ambient.humPhase) * 0.040f + std::sin(m_ambient.humPhase * 2.0f) * 0.022f);

        m_ambient.lpL += (pL - m_ambient.lpL) * 0.055f;
        m_ambient.lpR += (pR - m_ambient.lpR) * 0.055f;

        if (m_ambient.sparkleEnv <= 0.0005f && (m_ambient.rng & 0x3FFFFu) == 0u) {
            m_ambient.sparkleEnv = 0.09f;
            m_ambient.sparkleFreq = 2600.0f + static_cast<float>(m_ambient.rng & 0x3FFu);
        }
        float sp = 0.0f;
        if (m_ambient.sparkleEnv > 0.0005f) {
            m_ambient.shimmerPhase += kTwoPi * m_ambient.sparkleFreq * dt;
            sp = std::sin(m_ambient.shimmerPhase) * m_ambient.sparkleEnv * (nL > 0.0f ? 1.0f : 0.25f);
            m_ambient.sparkleEnv *= std::exp(-dt * 45.0f);
        }

        outL = (hum + m_ambient.lpL * 0.12f + sp * 0.85f) * m_ambient.fadeGain;
        outR = (hum + m_ambient.lpR * 0.12f + sp * 0.45f) * m_ambient.fadeGain;
    }
}

void SDLCALL SoundEngine::audioCallback(void* userdata, SDL_AudioStream* stream, int additionalAmount, int /*totalAmount*/) {
    if (additionalAmount <= 0) return;
    auto* self = static_cast<SoundEngine*>(userdata);
    const int totalFrames = additionalAmount / static_cast<int>(2 * sizeof(float));
    if (totalFrames <= 0) return;

    constexpr int kChunkFrames = 512;
    float mixBuf[kChunkFrames * 2];

    int remaining = totalFrames;
    while (remaining > 0) {
        const int n = std::min(remaining, kChunkFrames);
        self->mixFrames(mixBuf, n);
        SDL_PutAudioStreamData(stream, mixBuf, n * static_cast<int>(2 * sizeof(float)));
        remaining -= n;
    }
}

void SoundEngine::mixFrames(float* outStereo, int frameCount) {
    for (int i = 0; i < frameCount * 2; ++i) {
        outStereo[i] = 0.0f;
    }

    const float master = m_muted.load(std::memory_order_relaxed) ? 0.0f : m_masterVolume.load(std::memory_order_relaxed);
    if (master <= 0.0001f) {
        m_peakLTelemetry.store(0.0f, std::memory_order_relaxed);
        m_peakRTelemetry.store(0.0f, std::memory_order_relaxed);
        return;
    }

    constexpr float kInvSr = 1.0f / static_cast<float>(kSampleRate);
    float busHeroL[512]{}, busHeroR[512]{};
    float busCombatL[512]{}, busCombatR[512]{};
    float busWorldL[512]{}, busWorldR[512]{};
    float busUiL[512]{}, busUiR[512]{};

    int activeCount = 0;
    float worldDuckEnd = 1.0f;
    float combatDuckEnd = 1.0f;

    {
        std::lock_guard<std::mutex> lock(m_voiceMutex);

        for (auto& v : m_voices) {
            if (!v.active) continue;
            const auto& clip = m_pools[v.clipIndex].variants[v.variantIndex];
            const std::size_t len = clip.frameCount();
            if (len < 2) {
                v.active = false;
                continue;
            }
            ++activeCount;

            float* dstL = busCombatL;
            float* dstR = busCombatR;
            switch (v.bus) {
                case AudioBus::HeroPriority: dstL = busHeroL;   dstR = busHeroR;   break;
                case AudioBus::Combat:       dstL = busCombatL; dstR = busCombatR; break;
                case AudioBus::World:        dstL = busWorldL;  dstR = busWorldR;  break;
                case AudioBus::Ui:           dstL = busUiL;     dstR = busUiR;     break;
            }

            for (int f = 0; f < frameCount; ++f) {
                const std::size_t i0 = static_cast<std::size_t>(v.cursor);
                if (i0 + 1 >= len) {
                    v.active = false;
                    break;
                }
                const float frac = static_cast<float>(v.cursor - static_cast<double>(i0));
                const std::size_t idx0 = i0 * 2;
                const std::size_t idx1 = (i0 + 1) * 2;
                const float sL = clip.samples[idx0 + 0] + (clip.samples[idx1 + 0] - clip.samples[idx0 + 0]) * frac;
                const float sR = clip.samples[idx0 + 1] + (clip.samples[idx1 + 1] - clip.samples[idx0 + 1]) * frac;
                dstL[f] += sL * v.gainL + sR * v.gainCrossL;
                dstR[f] += sR * v.gainR + sL * v.gainCrossR;
                v.cursor += v.step;
            }
        }

        auto stepDuck = [&](DuckChannel& d, float dt) -> float {
            if (d.holdSec > 0.0f) {
                d.holdSec = std::max(0.0f, d.holdSec - dt);
                d.currentGain += (d.targetGain - d.currentGain) * std::min(1.0f, dt * 320.0f);
            } else {
                d.targetGain = 1.0f;
                d.currentGain += (1.0f - d.currentGain) * std::min(1.0f, dt * d.releaseRate);
            }
            return d.currentGain;
        };

        float peakL = 0.0f, peakR = 0.0f;
        for (int f = 0; f < frameCount; ++f) {
            const float wDuck = stepDuck(m_worldDuck, kInvSr);
            const float cDuck = stepDuck(m_combatDuck, kInvSr);
            worldDuckEnd = wDuck;
            combatDuckEnd = cDuck;

            float ambL = 0.0f, ambR = 0.0f;
            stepAmbient(kInvSr, ambL, ambR);

            const float sumL = busHeroL[f] + busCombatL[f] * cDuck + (busWorldL[f] + ambL) * wDuck + busUiL[f];
            const float sumR = busHeroR[f] + busCombatR[f] * cDuck + (busWorldR[f] + ambR) * wDuck + busUiR[f];

            const float outL = softKneeLimit(sumL * master);
            const float outR = softKneeLimit(sumR * master);
            outStereo[f * 2 + 0] = outL;
            outStereo[f * 2 + 1] = outR;
            peakL = std::max(peakL, std::abs(outL));
            peakR = std::max(peakR, std::abs(outR));
        }

        const float prevPL = m_peakLTelemetry.load(std::memory_order_relaxed);
        const float prevPR = m_peakRTelemetry.load(std::memory_order_relaxed);
        m_peakLTelemetry.store(std::max(peakL, prevPL * 0.86f), std::memory_order_relaxed);
        m_peakRTelemetry.store(std::max(peakR, prevPR * 0.86f), std::memory_order_relaxed);
    }

    m_activeVoicesTelemetry.store(activeCount, std::memory_order_relaxed);
    const float wDb = 20.0f * std::log10(std::max(0.05f, worldDuckEnd));
    const float cDb = 20.0f * std::log10(std::max(0.05f, combatDuckEnd));
    m_worldDuckDbTelemetry.store(wDb, std::memory_order_relaxed);
    m_combatDuckDbTelemetry.store(cDb, std::memory_order_relaxed);
}

} // namespace sandshot::audio
