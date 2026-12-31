#pragma once

#include "game/types.hpp"

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

struct sqlite3;

namespace sandshot::core {

struct ScoreEntry {
    std::int64_t id{0};
    std::string alias;
    std::uint32_t score{0};
    float survivalTime{0.0f};
    game::Difficulty difficulty{game::Difficulty::Medium};
    game::GameMode gameMode{game::GameMode::Classic};
    std::uint32_t rocksBroken{0};
    std::uint32_t kills{0};
    std::uint32_t bestStreak{0};
    float distanceKm{0.0f};
    std::string createdAt;
};

class ScoreDb {
public:
    static constexpr std::size_t kMaxAliasChars = 20;
    static constexpr std::size_t kMaxAliasBytes = 44;

    ScoreDb() = default;
    ~ScoreDb();

    ScoreDb(const ScoreDb&) = delete;
    ScoreDb& operator=(const ScoreDb&) = delete;

    bool open(const std::string& path = "sandshot_scores.db");
    void close();
    bool isOpen() const { return m_db != nullptr; }
    const std::string& path() const { return m_path; }

    // Trims whitespace, removes control characters, and caps safely on a UTF-8 boundary.
    static std::string sanitizeAlias(std::string_view raw);

    // Persisted active player alias ("siempre se asume que juega el mismo jugador").
    std::string loadLastAlias() const;
    bool saveLastAlias(std::string_view alias);

    // Records a finished match and returns its row id (0 on error).
    std::int64_t recordRun(
        std::string_view alias,
        std::uint32_t score,
        float survivalTime,
        game::Difficulty difficulty,
        std::uint32_t rocksBroken,
        std::uint32_t kills = 0,
        std::uint32_t bestStreak = 0,
        float distanceKm = 0.0f,
        game::GameMode gameMode = game::GameMode::Classic
    );

    // Reassigns the alias of an already-recorded match (e.g., after changing alias at Game Over).
    bool updateRunAlias(std::int64_t runId, std::string_view newAlias);

    // Returns Top N scores sorted by score DESC, survival_time DESC, id ASC.
    // difficultyFilter < 0 queries across all difficulties; 0=Easy, 1=Medium, 2=Hard, 3=Hardcore.
    // gameModeFilter < 0 queries across all modes; 0=Classic, 1=ElectroCoop.
    std::vector<ScoreEntry> topScores(int limit = 10, int difficultyFilter = -1, int gameModeFilter = -1) const;

    // Best persisted score (optionally filtered by difficulty, alias, and/or game mode).
    std::uint32_t bestScore(int difficultyFilter = -1, std::string_view alias = {}, int gameModeFilter = -1) const;

    // 1-based rank of a saved run (0 if not found or excluded by filter).
    int rankOfRun(std::int64_t runId, int difficultyFilter = -1, int gameModeFilter = -1) const;

    // Most recently used player aliases for quick switching.
    std::vector<std::string> recentAliases(int limit = 8) const;

private:
    bool initSchema();
    bool execSql(const char* sql);
    void touchPlayer(std::string_view cleanAlias);

    sqlite3* m_db{nullptr};
    std::string m_path;
};

} // namespace sandshot::core
