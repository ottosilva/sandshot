#pragma once

#include "game/types.hpp"

#include <SDL3/SDL_audio.h>

#include <array>
#include <atomic>
#include <cstdint>
#include <mutex>
#include <vector>

namespace sandshot::audio {

enum class AudioBus : std::uint8_t {
    HeroPriority = 0, // Hitmarkers, Overdrive x2, F Flash, R Ulti, Heart, ShieldBreak, NearMiss, Boss/Castigo
    Combat       = 1, // Q/E casts, impacts, enemy deaths, Boss attacks
    World        = 2, // MoveClick, WaterStep, Pickups, Cooldowns
    Ui           = 3, // Hover, Click, Score Tally
};

class SoundEngine {
public:
    static constexpr int kSampleRate = 48000;
    static constexpr std::size_t kMaxVoices = 64;
    static constexpr std::size_t kCueCount = static_cast<std::size_t>(game::AudioCueKind::Count);

    SoundEngine() = default;
    ~SoundEngine();

    SoundEngine(const SoundEngine&) = delete;
    SoundEngine& operator=(const SoundEngine&) = delete;

    bool init(bool silent = false);
    void shutdown();

    // Rich contextual cue playback (stereo pan in [-1, 1], round-robin, buses, micro-ducking)
    void playCue(const game::AudioCue& cue, float pan = 0.0f);

    // Direct playback convenience helper (used by UI / Sound Lab / quick triggers)
    void play(game::AudioCueKind kind,
              float pan = 0.0f,
              float gain = 1.0f,
              float pitchScale = 1.0f,
              std::int16_t stepIndex = 0,
              std::uint8_t flags = 0);

    void setMasterVolume(float vol);
    float masterVolume() const { return m_masterVolume.load(std::memory_order_relaxed); }

    void setHitmarkerVolume(float vol);
    float hitmarkerVolume() const { return m_hitmarkerVolume.load(std::memory_order_relaxed); }

    void setAmbientVolume(float vol);
    float ambientVolume() const { return m_ambientVolume.load(std::memory_order_relaxed); }

    void setAmbientEnabled(bool enabled) { m_ambientEnabled.store(enabled, std::memory_order_relaxed); }
    bool isAmbientEnabled() const { return m_ambientEnabled.load(std::memory_order_relaxed); }

    void setAmbientMode(game::GameMode mode) {
        m_ambientMode.store(static_cast<std::uint8_t>(mode), std::memory_order_relaxed);
    }
    void setAmbientActive(bool active) { m_ambientActive.store(active, std::memory_order_relaxed); }

    void setMuted(bool muted) { m_muted.store(muted, std::memory_order_relaxed); }
    bool isMuted() const { return m_muted.load(std::memory_order_relaxed); }
    bool isReady() const { return m_stream != nullptr; }

    // Live mixer telemetry for the Sound Lab panel
    int activeVoiceCount() const { return m_activeVoicesTelemetry.load(std::memory_order_relaxed); }
    float worldDuckDb() const { return m_worldDuckDbTelemetry.load(std::memory_order_relaxed); }
    float combatDuckDb() const { return m_combatDuckDbTelemetry.load(std::memory_order_relaxed); }
    float peakLevelL() const { return m_peakLTelemetry.load(std::memory_order_relaxed); }
    float peakLevelR() const { return m_peakRTelemetry.load(std::memory_order_relaxed); }

private:
    struct StereoClip {
        std::vector<float> samples; // Interleaved L, R float samples
        std::size_t frameCount() const { return samples.size() / 2; }
    };

    struct ClipPool {
        std::vector<StereoClip> variants;
        std::uint8_t lastPlayed{255};
        AudioBus bus{AudioBus::Combat};
        float jitterAmount{0.045f};
    };

    struct Voice {
        std::uint8_t clipIndex{0};
        std::uint8_t variantIndex{0};
        AudioBus bus{AudioBus::Combat};
        double cursor{0.0};
        double step{1.0};
        float gainL{0.0f};
        float gainR{0.0f};
        float gainCrossL{0.0f};
        float gainCrossR{0.0f};
        bool active{false};
    };

    struct DuckChannel {
        float currentGain{1.0f};
        float targetGain{1.0f};
        float holdSec{0.0f};
        float releaseRate{10.0f};

        void trigger(float minGain, float hold, float release) {
            if (minGain < targetGain) {
                targetGain = minGain;
            }
            holdSec = std::max(holdSec, hold);
            releaseRate = release;
        }
    };

    struct AmbientState {
        std::uint32_t rng{0x4711900Du};
        float pinkL0{0.0f}, pinkL1{0.0f}, pinkL2{0.0f};
        float pinkR0{0.0f}, pinkR1{0.0f}, pinkR2{0.0f};
        float lpL{0.0f}, lpR{0.0f};
        float breezePhase{0.0f};
        float humPhase{0.0f};
        float shimmerPhase{0.0f};
        float sparkleEnv{0.0f};
        float sparkleFreq{1174.66f};
        float fadeGain{0.0f};
    };

    void synthesizeAllClips();
    std::uint32_t nextRandU32();
    float nextRandFloat();
    float nextJitter(float amount);
    std::uint8_t pickVariant(ClipPool& pool);

    static void SDLCALL audioCallback(void* userdata, SDL_AudioStream* stream, int additionalAmount, int totalAmount);
    void mixFrames(float* outStereo, int frameCount);
    void stepAmbient(float dt, float& outL, float& outR);

    SDL_AudioStream* m_stream{nullptr};
    std::array<ClipPool, kCueCount> m_pools{};
    std::array<Voice, kMaxVoices> m_voices{};
    std::mutex m_voiceMutex;

    DuckChannel m_worldDuck{};
    DuckChannel m_combatDuck{};
    AmbientState m_ambient{};

    std::atomic<float> m_masterVolume{0.72f};
    std::atomic<float> m_hitmarkerVolume{1.00f};
    std::atomic<float> m_ambientVolume{0.28f};
    std::atomic<bool> m_ambientEnabled{true};
    std::atomic<bool> m_ambientActive{false};
    std::atomic<std::uint8_t> m_ambientMode{0};
    std::atomic<bool> m_muted{false};

    std::atomic<int> m_activeVoicesTelemetry{0};
    std::atomic<float> m_worldDuckDbTelemetry{0.0f};
    std::atomic<float> m_combatDuckDbTelemetry{0.0f};
    std::atomic<float> m_peakLTelemetry{0.0f};
    std::atomic<float> m_peakRTelemetry{0.0f};

    std::uint32_t m_rng{0x91E10DA5u};
    double m_lastKillTimeSec{-10.0};
    int m_rapidKillStreak{0};
};

} // namespace sandshot::audio
