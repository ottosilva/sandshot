#pragma once

#include "game/types.hpp"

#include <SDL3/SDL_audio.h>

#include <array>
#include <atomic>
#include <cstdint>
#include <mutex>
#include <vector>

namespace sandshot::audio {

class SoundEngine {
public:
    static constexpr int kSampleRate = 48000;
    static constexpr std::size_t kMaxVoices = 48;
    static constexpr std::size_t kCueCount = 21;

    SoundEngine() = default;
    ~SoundEngine();

    SoundEngine(const SoundEngine&) = delete;
    SoundEngine& operator=(const SoundEngine&) = delete;

    bool init(bool silent = false);
    void shutdown();

    // pan in [-1, 1] (left to right), pitchScale around 1.0
    void play(game::AudioCueKind kind, float pan = 0.0f, float gain = 1.0f, float pitchScale = 1.0f);

    void setMasterVolume(float vol);
    float masterVolume() const { return m_masterVolume.load(std::memory_order_relaxed); }

    void setMuted(bool muted) { m_muted.store(muted, std::memory_order_relaxed); }
    bool isMuted() const { return m_muted.load(std::memory_order_relaxed); }
    bool isReady() const { return m_stream != nullptr; }

private:
    struct Voice {
        std::uint8_t clipIndex{0};
        double cursor{0.0};
        double step{1.0};
        float gainL{0.0f};
        float gainR{0.0f};
        bool active{false};
    };

    void synthesizeAllClips();
    float nextJitter();

    static void SDLCALL audioCallback(void* userdata, SDL_AudioStream* stream, int additionalAmount, int totalAmount);
    void mixFrames(float* outStereo, int frameCount);

    SDL_AudioStream* m_stream{nullptr};
    std::array<std::vector<float>, kCueCount> m_clips{};
    std::array<Voice, kMaxVoices> m_voices{};
    std::mutex m_voiceMutex;

    std::atomic<float> m_masterVolume{0.72f};
    std::atomic<bool> m_muted{false};
    std::uint32_t m_rng{0x91E10DA5u};
    double m_lastKillTimeSec{-10.0};
    int m_killStreak{0};
};

} // namespace sandshot::audio
