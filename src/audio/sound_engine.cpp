#include "audio/sound_engine.hpp"

#include <SDL3/SDL.h>

#include <algorithm>
#include <cmath>
#include <iostream>

namespace sandshot::audio {

namespace {

constexpr float kPi = 3.14159265358979323846f;
constexpr float kTwoPi = 6.28318530717958647692f;

struct NoiseGen {
    std::uint32_t state{0x12345678u};
    float next() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return static_cast<float>(static_cast<std::int32_t>(state)) * (1.0f / 2147483648.0f);
    }
};

// Simple 1-pole & resonant state-variable filter for warm, punchy synthesis
struct SvfFilter {
    float low{0.0f};
    float band{0.0f};
    void reset() { low = 0.0f; band = 0.0f; }
    void step(float in, float cutoffHz, float q, float sr, float& outLp, float& outBp, float& outHp) {
        const float f = std::clamp(2.0f * std::sin(kPi * cutoffHz / sr), 0.001f, 0.92f);
        const float damp = 1.0f / std::max(0.5f, q);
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

void normalizePeak(std::vector<float>& buf, float targetPeak) {
    float peak = 0.0001f;
    for (float s : buf) peak = std::max(peak, std::abs(s));
    const float scale = targetPeak / peak;
    for (float& s : buf) s *= scale;
}

std::vector<float> makeClip(float durationSec) {
    return std::vector<float>(static_cast<std::size_t>(durationSec * static_cast<float>(SoundEngine::kSampleRate)), 0.0f);
}

// 0. Q Fireball Cast: zero-lag crisp arcane ignition snap + immediate downward fiery whoosh
std::vector<float> synthCastQ(float sr) {
    auto buf = makeClip(0.19f);
    NoiseGen rng{0xA101u};
    SvfFilter filt{};
    float phase = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        // Instant punchy ignition transient peaking at t = 0..2ms (520 -> 88 Hz fast drop)
        const float freq = 88.0f + 430.0f * std::exp(-t * 58.0f);
        phase += kTwoPi * freq / sr;
        const float thump = std::sin(phase) * std::exp(-t * 28.0f) * 0.95f;

        // Immediate bright flame burst sweeping down (3400 -> 520 Hz) — zero laggy ramp!
        const float n = rng.next();
        const float cutoff = 520.0f + 2900.0f * std::exp(-t * 16.0f);
        float lp, bp, hp;
        filt.step(n, cutoff, 1.7f, sr, lp, bp, hp);
        const float whooshEnv = std::min(1.0f, t / 0.0018f) * std::exp(-t * 16.0f);

        // Sharp spark pop right on sample 0
        const float crackle = hp * std::exp(-t * 75.0f) * 0.55f;

        buf[i] = softSat(thump + bp * whooshEnv * 0.95f + crackle, 1.40f);
    }
    normalizePeak(buf, 0.86f);
    return buf;
}

// 1. W Volley Cast: 3 tight staggered arcane fan bursts + immediate airy sweep
std::vector<float> synthCastW(float sr) {
    auto buf = makeClip(0.22f);
    NoiseGen rng{0xB202u};
    SvfFilter filt{};
    float ph[3]{0.0f, 0.0f, 0.0f};
    const float delays[3]{0.0f, 0.015f, 0.030f};
    const float baseFreqs[3]{540.0f, 670.0f, 820.0f};

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        float sig = 0.0f;
        for (int k = 0; k < 3; ++k) {
            const float lt = t - delays[k];
            if (lt < 0.0f) continue;
            const float f = baseFreqs[k] * (0.36f + 0.98f * std::exp(-lt * 34.0f));
            ph[k] += kTwoPi * f / sr;
            const float env = std::min(1.0f, lt / 0.0015f) * std::exp(-lt * 26.0f);
            sig += (std::sin(ph[k]) + 0.35f * std::sin(ph[k] * 2.0f)) * env * 0.44f;
        }
        float lp, bp, hp;
        filt.step(rng.next(), 1500.0f + 1900.0f * std::exp(-t * 14.0f), 1.7f, sr, lp, bp, hp);
        const float airEnv = std::min(1.0f, t / 0.002f) * std::exp(-t * 13.5f);
        buf[i] = softSat(sig + bp * airEnv * 0.72f, 1.28f);
    }
    normalizePeak(buf, 0.84f);
    return buf;
}

// 2. E Flash / Arcane Shift: crystalline golden blink shimmer + vacuum sub-pop
std::vector<float> synthCastE(float sr) {
    auto buf = makeClip(0.30f);
    NoiseGen rng{0xC303u};
    SvfFilter filt{};
    float phSub = 0.0f, phHi1 = 0.0f, phHi2 = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        // Vacuum blink pop (195 -> 48 Hz)
        const float fSub = 48.0f + 150.0f * std::exp(-t * 34.0f);
        phSub += kTwoPi * fSub / sr;
        const float sub = std::sin(phSub) * std::exp(-t * 18.0f) * 0.90f;

        // Rising crystalline sparkle harmonics
        const float f1 = 980.0f + 1450.0f * (1.0f - std::exp(-t * 22.0f));
        const float f2 = f1 * 1.498f; // fifth shimmer
        phHi1 += kTwoPi * f1 / sr;
        phHi2 += kTwoPi * f2 / sr;
        const float chimeEnv = std::min(1.0f, t / 0.005f) * std::exp(-t * 11.0f);
        const float chime = (std::sin(phHi1) * 0.55f + std::sin(phHi2) * 0.35f) * chimeEnv;

        // Bright golden airy tail
        float lp, bp, hp;
        filt.step(rng.next(), 3600.0f * std::exp(-t * 4.5f) + 600.0f, 1.4f, sr, lp, bp, hp);
        const float tail = (bp * 0.5f + hp * 0.35f) * std::exp(-t * 13.0f);

        buf[i] = softSat(sub + chime * 0.72f + tail * 0.65f, 1.3f);
    }
    normalizePeak(buf, 0.88f);
    return buf;
}

// 3. Fireball Impact / Explosion: deep punchy sub-boom + crackling flame burst
std::vector<float> synthFireballImpact(float sr) {
    auto buf = makeClip(0.38f);
    NoiseGen rng{0xD404u};
    SvfFilter filtLow{}, filtFire{};
    float phBoom = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        const float fBoom = 34.0f + 110.0f * std::exp(-t * 26.0f);
        phBoom += kTwoPi * fBoom / sr;
        const float boom = std::sin(phBoom) * std::exp(-t * 10.5f) * 1.25f;

        const float n = rng.next();
        float lp1, bp1, hp1, lp2, bp2, hp2;
        filtLow.step(n, 280.0f + 650.0f * std::exp(-t * 18.0f), 1.0f, sr, lp1, bp1, hp1);
        filtFire.step(n, 1650.0f + 1800.0f * std::exp(-t * 12.0f), 2.0f, sr, lp2, bp2, hp2);

        const float blast = lp1 * std::exp(-t * 9.0f) * 1.1f;
        // Sizzling ember crackle tail
        const float sizzleGate = (std::abs(n) > 0.55f) ? 1.35f : 0.45f;
        const float fire = bp2 * std::exp(-t * 11.5f) * sizzleGate * 0.70f;
        const float transient = hp2 * std::exp(-t * 65.0f) * 0.55f;

        buf[i] = softSat(boom + blast + fire + transient, 1.55f);
    }
    normalizePeak(buf, 0.94f);
    return buf;
}

// 4. Volley Bolt Impact: crisp snappy arcane hit
std::vector<float> synthVolleyImpact(float sr) {
    auto buf = makeClip(0.16f);
    NoiseGen rng{0xE505u};
    SvfFilter filt{};
    float ph = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 140.0f + 560.0f * std::exp(-t * 40.0f);
        ph += kTwoPi * f / sr;
        const float tone = std::sin(ph) * std::exp(-t * 26.0f);

        float lp, bp, hp;
        filt.step(rng.next(), 2100.0f * std::exp(-t * 14.0f) + 450.0f, 1.8f, sr, lp, bp, hp);
        const float snap = (bp * 0.8f + hp * 0.4f) * std::exp(-t * 28.0f);
        buf[i] = softSat(tone * 0.9f + snap * 0.85f, 1.4f);
    }
    normalizePeak(buf, 0.82f);
    return buf;
}

// 5. NPC Death: metallic plate armor shatter crunch + crisp rewarding kill chime
std::vector<float> synthNpcDeath(float sr) {
    auto buf = makeClip(0.28f);
    NoiseGen rng{0xF606u};
    SvfFilter filt{};
    float p1 = 0.0f, p2 = 0.0f, p3 = 0.0f, pChime = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        // Inharmonic metallic armor clink / shatter partials
        p1 += kTwoPi * 890.0f / sr;
        p2 += kTwoPi * 1435.0f / sr;
        p3 += kTwoPi * 2240.0f / sr;
        const float metalEnv = std::exp(-t * 22.0f);
        const float metal = (std::sin(p1) * 0.45f + std::sin(p2) * 0.35f + std::sin(p3) * 0.25f) * metalEnv;

        // Crunchy armor debris burst
        float lp, bp, hp;
        filt.step(rng.next(), 1800.0f + 1600.0f * std::exp(-t * 24.0f), 1.6f, sr, lp, bp, hp);
        const float crunch = (bp * 0.85f + hp * 0.45f) * std::exp(-t * 19.0f);

        // Subtle crisp kill-confirm bell ping (clean musical fifth)
        const float chimeF = (t < 0.045f) ? 660.0f : 880.0f;
        pChime += kTwoPi * chimeF / sr;
        const float chimeEnv = std::min(1.0f, t / 0.008f) * std::exp(-t * 12.5f);
        const float chime = std::sin(pChime) * chimeEnv * 0.32f;

        buf[i] = softSat(metal * 0.65f + crunch * 0.90f + chime, 1.3f);
    }
    normalizePeak(buf, 0.84f);
    return buf;
}

// 6. Rock Impact: dense stony thud + sharp chip ricochet
std::vector<float> synthRockImpact(float sr) {
    auto buf = makeClip(0.15f);
    NoiseGen rng{0x1707u};
    SvfFilter filt{};
    float ph = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 92.0f + 210.0f * std::exp(-t * 48.0f);
        ph += kTwoPi * f / sr;
        const float thud = std::sin(ph) * std::exp(-t * 28.0f);

        float lp, bp, hp;
        filt.step(rng.next(), 950.0f + 1500.0f * std::exp(-t * 35.0f), 2.5f, sr, lp, bp, hp);
        const float grit = (bp * 0.7f + hp * 0.45f) * std::exp(-t * 32.0f);
        buf[i] = softSat(thud * 0.95f + grit * 0.75f, 1.35f);
    }
    normalizePeak(buf, 0.78f);
    return buf;
}

// 7. Right-Click Move: ultra-subtle tactile tactical tick
std::vector<float> synthMoveClick(float sr) {
    auto buf = makeClip(0.045f);
    float ph = 0.0f;
    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 420.0f + 240.0f * std::exp(-t * 90.0f);
        ph += kTwoPi * f / sr;
        const float env = std::min(1.0f, t / 0.002f) * std::exp(-t * 85.0f);
        buf[i] = std::sin(ph) * env * 0.45f;
    }
    normalizePeak(buf, 0.24f);
    return buf;
}

// 8. Player Defeated: heavy dramatic impact + descending dark bass
std::vector<float> synthPlayerDefeated(float sr) {
    auto buf = makeClip(0.55f);
    NoiseGen rng{0x2808u};
    SvfFilter filt{};
    float ph1 = 0.0f, ph2 = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f1 = 40.0f + 110.0f * std::exp(-t * 6.5f);
        const float f2 = 62.0f + 140.0f * std::exp(-t * 8.0f);
        ph1 += kTwoPi * f1 / sr;
        ph2 += kTwoPi * f2 / sr;
        const float bass = (std::sin(ph1) * 0.7f + std::sin(ph2) * 0.45f) * std::exp(-t * 4.5f);

        float lp, bp, hp;
        filt.step(rng.next(), 420.0f * std::exp(-t * 5.0f) + 90.0f, 1.2f, sr, lp, bp, hp);
        const float slam = lp * std::exp(-t * 8.0f) * 0.9f;
        buf[i] = softSat(bass + slam, 1.5f);
    }
    normalizePeak(buf, 0.92f);
    return buf;
}

// 9. R Chaos Ultimate Explosion: seismic shockwave drop + blazing arcane roar
std::vector<float> synthCastR(float sr) {
    auto buf = makeClip(0.85f);
    NoiseGen rng{0x3909u};
    SvfFilter filtLow{}, filtRoar{};
    float phSub = 0.0f, phRing = 0.0f, phHarm = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        // Massive seismic sub-drop (150 -> 28 Hz)
        const float fSub = 28.0f + 125.0f * std::exp(-t * 14.0f);
        phSub += kTwoPi * fSub / sr;
        const float sub = std::sin(phSub) * std::exp(-t * 3.8f) * 1.35f;

        // Resonant arcane shockwave choir / ring
        const float fRing = 220.0f + 440.0f * std::exp(-t * 9.0f);
        phRing += kTwoPi * fRing / sr;
        phHarm += kTwoPi * (fRing * 1.5f) / sr;
        const float shock = (std::sin(phRing) * 0.55f + std::sin(phHarm) * 0.35f) *
                            std::min(1.0f, t / 0.008f) * std::exp(-t * 5.8f);

        const float n = rng.next();
        float lp1, bp1, hp1, lp2, bp2, hp2;
        filtLow.step(n, 240.0f + 900.0f * std::exp(-t * 7.0f), 1.1f, sr, lp1, bp1, hp1);
        filtRoar.step(n, 1400.0f + 2200.0f * std::exp(-t * 4.5f), 1.8f, sr, lp2, bp2, hp2);

        const float blast = lp1 * std::exp(-t * 4.2f) * 1.25f;
        const float roar = (bp2 * 0.75f + hp2 * 0.30f) * std::exp(-t * 4.8f);

        buf[i] = softSat(sub + shock + blast + roar, 1.65f);
    }
    normalizePeak(buf, 0.98f);
    return buf;
}

// 10. Rock Break: heavy boulder crack + tumbling rubble avalanche
std::vector<float> synthRockBreak(float sr) {
    auto buf = makeClip(0.42f);
    NoiseGen rng{0x4A0Au};
    SvfFilter filtLow{}, filtGravel{};
    float ph = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 45.0f + 165.0f * std::exp(-t * 28.0f);
        ph += kTwoPi * f / sr;
        const float crack = std::sin(ph) * std::exp(-t * 14.0f) * 1.15f;

        const float n = rng.next();
        float lp1, bp1, hp1, lp2, bp2, hp2;
        filtLow.step(n, 320.0f + 480.0f * std::exp(-t * 10.0f), 1.3f, sr, lp1, bp1, hp1);
        filtGravel.step(n, 1200.0f + 1600.0f * std::exp(-t * 8.0f), 2.2f, sr, lp2, bp2, hp2);

        // Stuttered rocky clatter impulses
        const float clatter = (std::sin(t * 95.0f) > 0.25f || std::sin(t * 143.0f) > 0.45f) ? 1.25f : 0.42f;
        const float rubble = (lp1 * 0.95f + bp2 * 0.70f * clatter + hp2 * 0.25f) * std::exp(-t * 7.5f);

        buf[i] = softSat(crack + rubble, 1.45f);
    }
    normalizePeak(buf, 0.90f);
    return buf;
}

// 11. Rock Spawn: deep earthen rumble as new boulders erupt from the ground
std::vector<float> synthRockSpawn(float sr) {
    auto buf = makeClip(0.36f);
    NoiseGen rng{0x5B0Bu};
    SvfFilter filt{};
    float ph = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float f = 52.0f + 58.0f * (1.0f - std::exp(-t * 12.0f));
        ph += kTwoPi * f / sr;
        const float env = std::min(1.0f, t / 0.06f) * std::exp(-t * 7.5f);
        const float rumble = std::sin(ph) * env * 0.95f;

        float lp, bp, hp;
        filt.step(rng.next(), 260.0f + 420.0f * env, 1.4f, sr, lp, bp, hp);
        buf[i] = softSat(rumble + (lp * 0.9f + bp * 0.4f) * env, 1.3f);
    }
    normalizePeak(buf, 0.76f);
    return buf;
}

// 12. Heart Pickup: GLORIOUS heavenly triumph fanfare (rapid golden harp arpeggio + warm choir/brass chord swell + bell shimmer!)
std::vector<float> synthHeartPickup(float sr) {
    auto buf = makeClip(1.25f);
    NoiseGen rng{0x8E0Eu};
    SvfFilter filtAir{};

    // Sparkling D-major triumphant arpeggio (D5 -> F#5 -> A5 -> D6 -> F#6)
    const float arpNotes[5]{587.33f, 739.99f, 880.00f, 1174.66f, 1479.98f};
    const float arpStarts[5]{0.000f, 0.048f, 0.096f, 0.148f, 0.210f};
    float arpPh[5]{};

    // Glorious swelling angelic choir / brass chord (D3 + A3 + D4 + F#4 + A4 + D5, detuned pair for lush chorus!)
    const float padFreqs[6]{146.83f, 220.00f, 293.66f, 369.99f, 440.00f, 587.33f};
    float padPhA[6]{};
    float padPhB[6]{};

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        // 1. Crystalline golden harp/celesta cascade
        float arp = 0.0f;
        for (int k = 0; k < 5; ++k) {
            const float lt = t - arpStarts[k];
            if (lt < 0.0f) continue;
            arpPh[k] += kTwoPi * arpNotes[k] / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * (k == 4 ? 3.2f : 5.2f));
            const float bell = std::sin(arpPh[k]) * 0.62f
                             + std::sin(arpPh[k] * 2.0f) * 0.26f
                             + std::sin(arpPh[k] * 3.0f) * 0.12f;
            arp += bell * env * (k == 4 ? 0.52f : 0.36f);
        }

        // 2. Radiant heavenly chord swell (blooms open then sustains gloriously!)
        const float swellAttack = std::min(1.0f, t / 0.14f);
        const float swellTail   = std::exp(-std::max(0.0f, t - 0.26f) * 2.35f);
        const float padEnv      = swellAttack * swellTail;
        float pad = 0.0f;
        for (int k = 0; k < 6; ++k) {
            // Subtle warm chorus detuning (+-0.35%)
            padPhA[k] += kTwoPi * (padFreqs[k] * 0.9965f) / sr;
            padPhB[k] += kTwoPi * (padFreqs[k] * 1.0035f) / sr;
            const float voice = 0.5f * (std::sin(padPhA[k]) + std::sin(padPhB[k]))
                              + 0.22f * std::sin(padPhA[k] * 2.0f) * (0.4f + 0.6f * swellAttack)
                              + 0.08f * std::sin(padPhB[k] * 3.0f);
            const float weight = (k == 0) ? 0.34f : (k == 5 ? 0.22f : 0.26f);
            pad += voice * weight;
        }
        pad *= padEnv * 0.68f;

        // 3. Soft shimmering celestial air halo
        float lp, bp, hp;
        filtAir.step(rng.next(), 3400.0f + 2200.0f * swellAttack, 1.8f, sr, lp, bp, hp);
        const float halo = (bp * 0.55f + hp * 0.35f) * std::min(1.0f, t / 0.05f) * std::exp(-t * 3.4f) * 0.22f;

        buf[i] = softSat(arp + pad + halo, 1.25f);
    }
    normalizePeak(buf, 0.94f);
    return buf;
}

// 15. Heart Spawn Alert: crisp mystical 2-note crystalline bell so you notice the Heart dropped!
std::vector<float> synthHeartSpawn(float sr) {
    auto buf = makeClip(0.38f);
    const float notes[2]{783.99f, 1174.66f}; // G5 -> D6
    const float starts[2]{0.0f, 0.075f};
    float ph[2]{};
    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        float sig = 0.0f;
        for (int k = 0; k < 2; ++k) {
            const float lt = t - starts[k];
            if (lt < 0.0f) continue;
            ph[k] += kTwoPi * notes[k] / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * 8.5f);
            sig += (std::sin(ph[k]) * 0.72f + std::sin(ph[k] * 2.0f) * 0.28f) * env;
        }
        buf[i] = softSat(sig * 0.70f, 1.15f);
    }
    normalizePeak(buf, 0.78f);
    return buf;
}

// 13. Revive Explosion: epic thunderclap + crackling electric arc discharge + power-up chord
std::vector<float> synthReviveExplosion(float sr) {
    auto buf = makeClip(0.95f);
    NoiseGen rng{0x6C0Cu};
    SvfFilter filtThunder{}, filtZap{};
    float phSub = 0.0f, phBuzz = 0.0f, phChord1 = 0.0f, phChord2 = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        // Seismic thunder drop (170 -> 30 Hz)
        const float fSub = 30.0f + 145.0f * std::exp(-t * 13.0f);
        phSub += kTwoPi * fSub / sr;
        const float sub = std::sin(phSub) * std::exp(-t * 3.4f) * 1.35f;

        // Crackling high-voltage electric arc modulation
        const float fBuzz = 120.0f + 380.0f * std::exp(-t * 6.0f);
        phBuzz += kTwoPi * fBuzz / sr;
        const float arc = (std::sin(phBuzz) > 0.0f ? 1.0f : -1.0f) * 0.35f;

        const float n = rng.next();
        float lp1, bp1, hp1, lp2, bp2, hp2;
        filtThunder.step(n, 220.0f + 850.0f * std::exp(-t * 6.0f), 1.1f, sr, lp1, bp1, hp1);
        filtZap.step(n + arc * 0.45f, 2600.0f + 2400.0f * std::sin(t * 75.0f), 2.4f, sr, lp2, bp2, hp2);

        const float crackleGate = (std::abs(std::sin(t * 62.0f + n * 2.5f)) > 0.52f) ? 1.35f : 0.35f;
        const float thunder = lp1 * std::exp(-t * 3.8f) * 1.15f;
        const float lightning = (bp2 * 0.85f + hp2 * 0.55f) * crackleGate * std::exp(-t * 4.4f);

        // Rising awakened power chord (A4 + E5)
        phChord1 += kTwoPi * 440.0f / sr;
        phChord2 += kTwoPi * 659.25f / sr;
        const float chordEnv = std::min(1.0f, t / 0.03f) * std::exp(-t * 4.0f);
        const float chord = (std::sin(phChord1) * 0.40f + std::sin(phChord2) * 0.32f) * chordEnv;

        buf[i] = softSat(sub + thunder + lightning + chord, 1.60f);
    }
    normalizePeak(buf, 0.98f);
    return buf;
}

// 14. Ricochet Q: crisp electric plasma zzip-ping bounce!
std::vector<float> synthRicochetQ(float sr) {
    auto buf = makeClip(0.16f);
    NoiseGen rng{0x7D0Du};
    SvfFilter filt{};
    float ph = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        // Fast rising-then-snapping electric ping (650 -> 1950 -> 980 Hz)
        const float f = 950.0f + 1150.0f * std::exp(-t * 38.0f) * std::sin(t * 140.0f + 1.2f);
        ph += kTwoPi * std::max(280.0f, f) / sr;
        const float ping = std::sin(ph) * std::min(1.0f, t / 0.0015f) * std::exp(-t * 24.0f);

        float lp, bp, hp;
        filt.step(rng.next(), 3200.0f * std::exp(-t * 14.0f) + 800.0f, 2.2f, sr, lp, bp, hp);
        const float zap = (bp * 0.7f + hp * 0.5f) * std::exp(-t * 32.0f);
        buf[i] = softSat(ping * 0.95f + zap * 0.75f, 1.35f);
    }
    normalizePeak(buf, 0.86f);
    return buf;
}

// 16. F Instant LoL-style Flash: iconic sharp photonic snap + bright ascending golden chime + clean spatial whoosh!
std::vector<float> synthCastF(float sr) {
    auto buf = makeClip(0.36f);
    NoiseGen rng{0x9F0Fu};
    SvfFilter filtSnap{}, filtAir{};
    float phPunch = 0.0f, phC1 = 0.0f, phC2 = 0.0f, phC3 = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;

        // Instant photonic teleport snap right on t = 0..14ms (380 -> 110 Hz crisp pop)
        const float fPunch = 110.0f + 280.0f * std::exp(-t * 85.0f);
        phPunch += kTwoPi * fPunch / sr;
        const float punch = std::sin(phPunch) * std::exp(-t * 42.0f) * 0.72f;

        // Signature bright golden summoner flash shimmer (E6 + B6 + E7 rising swiftly into crystalline sparkle)
        const float glide = 1.0f + 0.14f * (1.0f - std::exp(-t * 45.0f));
        phC1 += kTwoPi * (1318.5f * glide) / sr;
        phC2 += kTwoPi * (1975.5f * glide) / sr;
        phC3 += kTwoPi * (2637.0f * glide) / sr;
        const float shimmerEnv = std::min(1.0f, t / 0.0025f) * std::exp(-t * 10.5f);
        const float shimmer = (std::sin(phC1) * 0.48f + std::sin(phC2) * 0.34f + std::sin(phC3) * 0.24f) * shimmerEnv;

        // High-frequency photonic crack / zip ("PSH-SHING!")
        const float n = rng.next();
        float lp1, bp1, hp1, lp2, bp2, hp2;
        filtSnap.step(n, 2200.0f + 3600.0f * std::exp(-t * 28.0f), 2.1f, sr, lp1, bp1, hp1);
        filtAir.step(n, 820.0f + 3400.0f * std::exp(-t * 9.5f), 1.3f, sr, lp2, bp2, hp2);

        const float snap = (bp1 * 0.85f + hp1 * 0.65f) * std::min(1.0f, t / 0.001f) * std::exp(-t * 36.0f);
        const float air  = (bp2 * 0.62f + hp2 * 0.28f) * std::min(1.0f, t / 0.008f) * std::exp(-t * 10.0f);

        buf[i] = softSat(punch + shimmer * 0.92f + snap * 0.95f + air * 0.62f, 1.35f);
    }
    normalizePeak(buf, 0.92f);
    return buf;
}

// 17. Water Evaporation Steam: pressurized sizzling hiss when Chaos R boils the stream/pools!
std::vector<float> synthWaterSteam(float sr) {
    auto buf = makeClip(0.76f);
    NoiseGen rng{0xAA10u};
    SvfFilter filtHiss{}, filtBoil{};

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float n = rng.next();
        float lp1, bp1, hp1, lp2, bp2, hp2;
        filtHiss.step(n, 2400.0f + 2600.0f * std::exp(-t * 4.5f), 1.2f, sr, lp1, bp1, hp1);
        filtBoil.step(n, 720.0f + 980.0f * std::exp(-t * 5.0f), 1.9f, sr, lp2, bp2, hp2);

        const float env = std::min(1.0f, t / 0.025f) * std::exp(-t * 4.0f);
        const float sizzle = (std::abs(n) > 0.48f) ? 1.35f : 0.55f;
        const float sig = (hp1 * 0.52f * sizzle + bp1 * 0.68f + bp2 * 0.45f) * env;
        buf[i] = softSat(sig, 1.25f);
    }
    normalizePeak(buf, 0.84f);
    return buf;
}

// 18. Mode B Q Water Skillshot Cast: snappy zero-lag pressurized hydro-jet pop + bright liquid splash whoosh!
std::vector<float> synthCastRainQ(float sr) {
    auto buf = makeClip(0.21f);
    NoiseGen rng{0xBB11u};
    SvfFilter filtJet{}, filtSpray{};
    float phBubble = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float n = rng.next();

        // Crisp liquid pressure pop right at t = 0..8ms (rising bubble-gulp sweep 320 -> 960 Hz!)
        const float fBub = 320.0f + 680.0f * (1.0f - std::exp(-t * 54.0f));
        phBubble += kTwoPi * fBub / sr;
        const float pop = std::sin(phBubble) * std::min(1.0f, t / 0.0018f) * std::exp(-t * 26.0f) * 0.78f;

        // Fast pressurized water jet whoosh sweeping downward (3800 -> 780 Hz)
        float lp1, bp1, hp1, lp2, bp2, hp2;
        filtJet.step(n, 780.0f + 3000.0f * std::exp(-t * 17.0f), 1.8f, sr, lp1, bp1, hp1);
        filtSpray.step(n, 3600.0f + 1600.0f * std::exp(-t * 22.0f), 1.4f, sr, lp2, bp2, hp2);

        const float jetEnv = std::min(1.0f, t / 0.002f) * std::exp(-t * 15.5f);
        const float splash = (bp1 * 0.95f + hp2 * 0.42f) * jetEnv;

        buf[i] = softSat(pop + splash, 1.32f);
    }
    normalizePeak(buf, 0.86f);
    return buf;
}

// 19. Mode B High-Voltage Short-Circuit Explosion: AC 120Hz arc-flash + violent crackle + transformer boom + glitchy robo-chicken bzzzt!
std::vector<float> synthShortCircuitBlast(float sr) {
    auto buf = makeClip(0.56f);
    NoiseGen rng{0xCC12u};
    SvfFilter filtBoom{}, filtArc{}, filtSpark{};
    float phSub = 0.0f, phAc = 0.0f, phSquawk = 0.0f, phMod = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float n = rng.next();

        // 1. Instant blinding arc-flash SNAP + deep concussive transformer blowout boom
        const float fSub = 32.0f + 135.0f * std::exp(-t * 24.0f);
        phSub += kTwoPi * fSub / sr;
        const float boom = std::sin(phSub) * std::exp(-t * 7.8f) * 1.25f;

        // 2. Authentic high-voltage 120Hz/240Hz/360Hz AC mains electrical short-circuit buzz!
        phAc += kTwoPi * 120.0f / sr;
        const float acRaw = (std::sin(phAc) > 0.0f ? 0.55f : -0.55f)
                          + 0.35f * std::sin(phAc * 2.0f)
                          + 0.25f * std::sin(phAc * 3.0f);
        const float arcGate = (std::abs(std::sin(t * 74.0f + n * 3.2f)) > 0.38f) ? 1.45f : 0.22f;
        const float acEnv = std::min(1.0f, t / 0.002f) * std::exp(-t * 8.5f);

        // 3. Brief glitchy metallic robot-chicken distress chirp cut short by detonation (0..75ms)!
        float squawk = 0.0f;
        if (t < 0.085f) {
            phMod += kTwoPi * 52.0f / sr;
            const float fSq = (940.0f - 420.0f * (t / 0.085f)) + 160.0f * std::sin(phMod);
            phSquawk += kTwoPi * fSq / sr;
            const float sqWave = (std::sin(phSquawk) > 0.0f ? 1.0f : -1.0f) * 0.55f + 0.45f * std::sin(phSquawk * 1.5f);
            squawk = sqWave * std::min(1.0f, t / 0.003f) * std::exp(-t * 28.0f) * 0.48f;
        }

        // 4. Broadband electrical plasma crackle + sizzling burnt-wire sparks
        float lp1, bp1, hp1, lp2, bp2, hp2, lp3, bp3, hp3;
        filtBoom.step(n, 240.0f + 780.0f * std::exp(-t * 15.0f), 1.0f, sr, lp1, bp1, hp1);
        filtArc.step(n * 0.7f + acRaw * 0.65f, 1950.0f + 2800.0f * std::exp(-t * 10.0f), 2.3f, sr, lp2, bp2, hp2);
        filtSpark.step(n, 4400.0f, 1.8f, sr, lp3, bp3, hp3);

        const float blastNoise = lp1 * std::exp(-t * 7.2f) * 1.15f;
        const float hvArc = (bp2 * 0.95f + hp2 * 0.55f) * arcGate * acEnv * 0.95f;
        const float snap = hp3 * std::exp(-t * 95.0f) * 0.95f;
        const float sizzle = (std::abs(n) > 0.76f ? hp3 : 0.0f) * std::exp(-t * 5.8f) * 0.55f;

        buf[i] = softSat(boom + blastNoise + hvArc + snap + squawk + sizzle, 1.65f);
    }
    normalizePeak(buf, 0.96f);
    return buf;
}

// 20. Mode B R Monsoon Overload: colossal thunderclap + high-voltage substation blowout + heavy rain surge
std::vector<float> synthCastStormR(float sr) {
    auto buf = makeClip(1.05f);
    NoiseGen rng{0xDD13u};
    SvfFilter filtSub{}, filtArc{}, filtRain{};
    float phSub = 0.0f, phAc = 0.0f;

    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float n = rng.next();

        const float fSub = 26.0f + 145.0f * std::exp(-t * 11.0f);
        phSub += kTwoPi * fSub / sr;
        const float sub = std::sin(phSub) * std::exp(-t * 3.1f) * 1.38f;

        phAc += kTwoPi * 120.0f / sr;
        const float acBuzz = (std::sin(phAc) > 0.0f ? 0.6f : -0.6f) + 0.35f * std::sin(phAc * 3.0f);

        float lp1, bp1, hp1, lp2, bp2, hp2, lp3, bp3, hp3;
        filtSub.step(n, 180.0f + 720.0f * std::exp(-t * 4.5f), 1.0f, sr, lp1, bp1, hp1);
        filtArc.step(n * 0.65f + acBuzz * 0.55f, 2400.0f + 2200.0f * std::sin(t * 58.0f), 2.4f, sr, lp2, bp2, hp2);
        filtRain.step(n, 2600.0f + 1800.0f * std::exp(-t * 2.8f), 0.9f, sr, lp3, bp3, hp3);

        const float crackle = (std::abs(std::sin(t * 68.0f + n * 2.8f)) > 0.45f) ? 1.4f : 0.3f;
        const float thunder = lp1 * std::exp(-t * 2.8f) * 1.25f;
        const float arc = (bp2 * 0.85f + hp2 * 0.55f) * crackle * std::exp(-t * 4.2f);
        const float monsoon = (bp3 * 0.62f + hp3 * 0.38f) * std::min(1.0f, t / 0.02f) * std::exp(-t * 2.4f);

        buf[i] = softSat(sub + thunder + arc + monsoon, 1.65f);
    }
    normalizePeak(buf, 0.98f);
    return buf;
}

// 21. Pickup Treasure (Golden Coin Cascade & Solar Sparkle Chord)
std::vector<float> synthPickupTreasure(float sr) {
    auto buf = makeClip(0.56f);
    const float freqs[4] = {1046.5f, 1318.5f, 1568.0f, 2093.0f};
    const float delays[4] = {0.00f, 0.045f, 0.090f, 0.140f};
    float ph[4]{0, 0, 0, 0};
    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        float s = 0.0f;
        for (int k = 0; k < 4; ++k) {
            const float lt = t - delays[k];
            if (lt < 0.0f) continue;
            ph[k] += kTwoPi * freqs[k] / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * (k == 3 ? 6.2f : 9.5f));
            s += (std::sin(ph[k]) + 0.32f * std::sin(ph[k] * 2.0f) + 0.14f * std::sin(ph[k] * 3.0f)) * env * 0.34f;
        }
        buf[i] = softSat(s, 1.22f);
    }
    normalizePeak(buf, 0.88f);
    return buf;
}

// 22. Pickup Attack (Fiery Punch + Electric Rising Power Chord)
std::vector<float> synthPickupAttack(float sr) {
    auto buf = makeClip(0.50f);
    NoiseGen rng{0xA419u};
    SvfFilter filt{};
    float phSub = 0.0f, ph1 = 0.0f, ph2 = 0.0f;
    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        const float fSub = 68.0f + 185.0f * std::exp(-t * 24.0f);
        phSub += kTwoPi * fSub / sr;
        const float sub = std::sin(phSub) * std::exp(-t * 11.0f) * 0.85f;

        const float f1 = 440.0f + 440.0f * (1.0f - std::exp(-t * 14.0f));
        const float f2 = f1 * 1.498f;
        ph1 += kTwoPi * f1 / sr;
        ph2 += kTwoPi * f2 / sr;
        const float chordEnv = std::min(1.0f, t / 0.004f) * std::exp(-t * 6.8f);
        const float chord = (std::sin(ph1) * 0.55f + std::sin(ph2) * 0.42f + 0.22f * std::sin(ph1 * 2.0f)) * chordEnv;

        float lp, bp, hp;
        filt.step(rng.next(), 2400.0f * std::exp(-t * 7.0f) + 650.0f, 1.8f, sr, lp, bp, hp);
        const float spark = (bp * 0.45f + hp * 0.35f) * std::exp(-t * 12.0f);
        buf[i] = softSat(sub + chord * 0.85f + spark * 0.55f, 1.35f);
    }
    normalizePeak(buf, 0.90f);
    return buf;
}

// 23. Pickup Control (Crystalline Glacial Frost Bell & Shimmer)
std::vector<float> synthPickupControl(float sr) {
    auto buf = makeClip(0.58f);
    NoiseGen rng{0xC020u};
    SvfFilter filt{};
    const float freqs[3] = {1174.66f, 1760.0f, 2349.32f};
    float ph[3]{0, 0, 0};
    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        float bell = 0.0f;
        for (int k = 0; k < 3; ++k) {
            const float lt = t - static_cast<float>(k) * 0.032f;
            if (lt < 0.0f) continue;
            ph[k] += kTwoPi * freqs[k] / sr;
            const float env = std::min(1.0f, lt / 0.004f) * std::exp(-lt * (5.2f + static_cast<float>(k) * 1.4f));
            bell += (std::sin(ph[k]) + 0.25f * std::sin(ph[k] * 2.756f)) * env * 0.38f;
        }
        float lp, bp, hp;
        filt.step(rng.next(), 3600.0f + 1200.0f * std::exp(-t * 6.0f), 2.2f, sr, lp, bp, hp);
        const float frost = hp * std::min(1.0f, t / 0.015f) * std::exp(-t * 8.0f) * 0.38f;
        buf[i] = softSat(bell + frost, 1.18f);
    }
    normalizePeak(buf, 0.86f);
    return buf;
}

// 24. Pickup Tempo (Rising Emerald-Violet Chrono Sweep & Reset Chime)
std::vector<float> synthPickupTempo(float sr) {
    auto buf = makeClip(0.56f);
    NoiseGen rng{0xE721u};
    SvfFilter filt{};
    const float freqs[4] = {783.99f, 987.77f, 1174.66f, 1567.98f};
    float ph[4]{0, 0, 0, 0};
    for (std::size_t i = 0; i < buf.size(); ++i) {
        const float t = static_cast<float>(i) / sr;
        float arp = 0.0f;
        for (int k = 0; k < 4; ++k) {
            const float lt = t - static_cast<float>(k) * 0.036f;
            if (lt < 0.0f) continue;
            ph[k] += kTwoPi * freqs[k] / sr;
            const float env = std::min(1.0f, lt / 0.003f) * std::exp(-lt * (k == 3 ? 5.6f : 10.5f));
            arp += (std::sin(ph[k]) + 0.30f * std::sin(ph[k] * 2.0f)) * env * 0.36f;
        }
        float lp, bp, hp;
        filt.step(rng.next(), 900.0f + 3200.0f * (1.0f - std::exp(-t * 9.0f)), 2.0f, sr, lp, bp, hp);
        const float sweep = bp * std::min(1.0f, t / 0.01f) * std::exp(-t * 7.5f) * 0.55f;
        buf[i] = softSat(arp + sweep, 1.24f);
    }
    normalizePeak(buf, 0.88f);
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
    m_clips[static_cast<std::size_t>(game::AudioCueKind::CastQ)]          = synthCastQ(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::CastW)]          = synthCastW(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::CastE)]          = synthCastE(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::FireballImpact)] = synthFireballImpact(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::VolleyImpact)]   = synthVolleyImpact(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::NpcDeath)]       = synthNpcDeath(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::RockImpact)]     = synthRockImpact(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::MoveClick)]      = synthMoveClick(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::PlayerDefeated)] = synthPlayerDefeated(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::CastR)]          = synthCastR(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::RockBreak)]       = synthRockBreak(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::RockSpawn)]       = synthRockSpawn(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::HeartPickup)]     = synthHeartPickup(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::ReviveExplosion)] = synthReviveExplosion(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::RicochetQ)]       = synthRicochetQ(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::HeartSpawn)]      = synthHeartSpawn(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::CastF)]             = synthCastF(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::WaterSteam)]        = synthWaterSteam(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::CastRainQ)]         = synthCastRainQ(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::ShortCircuitBlast)] = synthShortCircuitBlast(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::CastStormR)]        = synthCastStormR(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::PickupTreasure)]    = synthPickupTreasure(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::PickupAttack)]      = synthPickupAttack(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::PickupControl)]     = synthPickupControl(sr);
    m_clips[static_cast<std::size_t>(game::AudioCueKind::PickupTempo)]       = synthPickupTempo(sr);
}

void SoundEngine::setMasterVolume(float vol) {
    m_masterVolume.store(std::clamp(vol, 0.0f, 1.5f), std::memory_order_relaxed);
}

float SoundEngine::nextJitter() {
    m_rng ^= m_rng << 13;
    m_rng ^= m_rng >> 17;
    m_rng ^= m_rng << 5;
    const float u = static_cast<float>(m_rng & 0xFFFFu) / 65536.0f; // [0, 1)
    return 0.94f + u * 0.12f; // +-6% organic variation so rapid shots never sound robotic
}

void SoundEngine::play(game::AudioCueKind kind, float pan, float gain, float pitchScale) {
    if (!m_stream || m_muted.load(std::memory_order_relaxed)) return;

    const std::size_t idx = static_cast<std::size_t>(kind);
    if (idx >= kCueCount || m_clips[idx].empty()) return;

    float pitch = pitchScale * nextJitter();
    if (kind == game::AudioCueKind::NpcDeath || kind == game::AudioCueKind::ShortCircuitBlast) {
        // Subtle musical pitch lift on rapid multi-kills!
        const double nowSec = static_cast<double>(SDL_GetTicks()) * 0.001;
        if (nowSec - m_lastKillTimeSec < 1.35) {
            m_killStreak = std::min(m_killStreak + 1, 6);
        } else {
            m_killStreak = 0;
        }
        m_lastKillTimeSec = nowSec;
        pitch *= std::pow(1.059463f, static_cast<float>(m_killStreak)); // semitone steps
    }

    const float p = std::clamp(pan, -0.70f, 0.70f);
    const float angle = (p + 1.0f) * 0.25f * kPi; // equal-power stereo panning
    const float gL = std::cos(angle) * gain;
    const float gR = std::sin(angle) * gain;

    std::lock_guard<std::mutex> lock(m_voiceMutex);
    // Find free slot, or steal the furthest-along voice
    std::size_t slot = kMaxVoices;
    double maxProgress = -1.0;
    std::size_t stealSlot = 0;
    for (std::size_t i = 0; i < kMaxVoices; ++i) {
        if (!m_voices[i].active) {
            slot = i;
            break;
        }
        const double len = static_cast<double>(m_clips[m_voices[i].clipIndex].size());
        const double prog = m_voices[i].cursor / std::max(1.0, len);
        if (prog > maxProgress) {
            maxProgress = prog;
            stealSlot = i;
        }
    }
    if (slot == kMaxVoices) slot = stealSlot;

    Voice& v = m_voices[slot];
    v.clipIndex = static_cast<std::uint8_t>(idx);
    v.cursor = 0.0;
    v.step = std::clamp(static_cast<double>(pitch), 0.5, 2.0);
    v.gainL = gL;
    v.gainR = gR;
    v.active = true;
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
        return;
    }

    std::lock_guard<std::mutex> lock(m_voiceMutex);
    for (auto& v : m_voices) {
        if (!v.active) continue;
        const auto& clip = m_clips[v.clipIndex];
        const std::size_t len = clip.size();
        if (len < 2) {
            v.active = false;
            continue;
        }

        for (int f = 0; f < frameCount; ++f) {
            const std::size_t i0 = static_cast<std::size_t>(v.cursor);
            if (i0 + 1 >= len) {
                v.active = false;
                break;
            }
            const float frac = static_cast<float>(v.cursor - static_cast<double>(i0));
            const float sample = clip[i0] + (clip[i0 + 1] - clip[i0]) * frac;
            outStereo[f * 2 + 0] += sample * v.gainL;
            outStereo[f * 2 + 1] += sample * v.gainR;
            v.cursor += v.step;
        }
    }

    // Master gain + gentle tanh limiter so overlapping Chaos explosions stay clean and punchy
    for (int i = 0; i < frameCount * 2; ++i) {
        outStereo[i] = std::tanh(outStereo[i] * master);
    }
}

} // namespace sandshot::audio
