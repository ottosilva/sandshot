#pragma once

#include "game/types.hpp"
#include "sim/gpu_types.hpp"

#include <SDL3/SDL_scancode.h>
#include <SDL3/SDL_keyboard.h>

#include <algorithm>
#include <fstream>
#include <sstream>
#include <string>

namespace sandshot::core {

struct KeyBindings {
    SDL_Scancode castQ{SDL_SCANCODE_Q};
    SDL_Scancode castE{SDL_SCANCODE_E};
    SDL_Scancode castF{SDL_SCANCODE_F};
    SDL_Scancode castR{SDL_SCANCODE_R};
    SDL_Scancode stopMove{SDL_SCANCODE_X};
    SDL_Scancode toggleHitboxes{SDL_SCANCODE_H};
    SDL_Scancode toggleMute{SDL_SCANCODE_M};
    SDL_Scancode restart{SDL_SCANCODE_F5};

    void resetDefaults() {
        *this = KeyBindings{};
    }

    static std::string keyName(SDL_Scancode sc) {
        const char* name = SDL_GetScancodeName(sc);
        if (!name || !name[0]) return "?";
        return std::string(name);
    }
};

struct UserSettings {
    game::GameMode gameMode{game::GameMode::Classic};
    game::Difficulty difficulty{game::Difficulty::Medium};
    KeyBindings keys{};
    float masterVolume{0.72f};
    float hitmarkerVolume{1.00f};
    float ambientVolume{0.28f};
    bool ambientEnabled{true};
    bool audioMuted{false};
    bool fullscreen{true};
    int qualityPreset{sim::kDefaultQualityPreset};

    void save(const std::string& path = "sandshot_settings.cfg") const {
        std::ofstream f(path);
        if (!f) return;
        f << "game_mode=" << static_cast<int>(gameMode) << "\n"
          << "difficulty=" << static_cast<int>(difficulty) << "\n"
          << "key_q=" << static_cast<int>(keys.castQ) << "\n"
          << "key_e=" << static_cast<int>(keys.castE) << "\n"
          << "key_f=" << static_cast<int>(keys.castF) << "\n"
          << "key_r=" << static_cast<int>(keys.castR) << "\n"
          << "key_stop=" << static_cast<int>(keys.stopMove) << "\n"
          << "key_hitboxes=" << static_cast<int>(keys.toggleHitboxes) << "\n"
          << "key_mute=" << static_cast<int>(keys.toggleMute) << "\n"
          << "key_restart=" << static_cast<int>(keys.restart) << "\n"
          << "volume=" << masterVolume << "\n"
          << "hitmarker_volume=" << hitmarkerVolume << "\n"
          << "ambient_volume=" << ambientVolume << "\n"
          << "ambient_enabled=" << (ambientEnabled ? 1 : 0) << "\n"
          << "muted=" << (audioMuted ? 1 : 0) << "\n"
          << "fullscreen=" << (fullscreen ? 1 : 0) << "\n"
          << "quality_preset=" << qualityPreset << "\n";
    }

    void load(const std::string& path = "sandshot_settings.cfg") {
        std::ifstream f(path);
        if (!f) return;
        std::string line;
        while (std::getline(f, line)) {
            const auto eq = line.find('=');
            if (eq == std::string::npos) continue;
            const std::string k = line.substr(0, eq);
            const std::string v = line.substr(eq + 1);
            try {
                if (k == "game_mode") gameMode = static_cast<game::GameMode>(std::clamp(std::stoi(v), 0, 1));
                else if (k == "difficulty") difficulty = static_cast<game::Difficulty>(std::clamp(std::stoi(v), 0, game::kDifficultyCount - 1));
                else if (k == "key_q") keys.castQ = static_cast<SDL_Scancode>(std::stoi(v));
                else if (k == "key_e") keys.castE = static_cast<SDL_Scancode>(std::stoi(v));
                else if (k == "key_f") keys.castF = static_cast<SDL_Scancode>(std::stoi(v));
                else if (k == "key_r") keys.castR = static_cast<SDL_Scancode>(std::stoi(v));
                else if (k == "key_stop") {
                    const auto sc = static_cast<SDL_Scancode>(std::stoi(v));
                    // Migrate old default S (or any WASD key) to X so WASD movement works out-of-the-box!
                    if (sc == SDL_SCANCODE_W || sc == SDL_SCANCODE_A || sc == SDL_SCANCODE_S || sc == SDL_SCANCODE_D) {
                        keys.stopMove = SDL_SCANCODE_X;
                    } else {
                        keys.stopMove = sc;
                    }
                }
                else if (k == "key_hitboxes") keys.toggleHitboxes = static_cast<SDL_Scancode>(std::stoi(v));
                else if (k == "key_mute") keys.toggleMute = static_cast<SDL_Scancode>(std::stoi(v));
                else if (k == "key_restart") keys.restart = static_cast<SDL_Scancode>(std::stoi(v));
                else if (k == "volume") masterVolume = std::clamp(std::stof(v), 0.0f, 1.5f);
                else if (k == "hitmarker_volume") hitmarkerVolume = std::clamp(std::stof(v), 0.0f, 1.5f);
                else if (k == "ambient_volume") ambientVolume = std::clamp(std::stof(v), 0.0f, 1.0f);
                else if (k == "ambient_enabled") ambientEnabled = (std::stoi(v) != 0);
                else if (k == "muted") audioMuted = (std::stoi(v) != 0);
                else if (k == "fullscreen") fullscreen = (std::stoi(v) != 0);
                else if (k == "quality_preset") qualityPreset = std::clamp(std::stoi(v), 0, sim::kQualityPresetCount - 1);
            } catch (...) {}
        }
    }
};

} // namespace sandshot::core
