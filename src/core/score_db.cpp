#include "core/score_db.hpp"

#include <sqlite3.h>

#include <algorithm>
#include <iostream>

namespace sandshot::core {

namespace {

struct StmtGuard {
    sqlite3_stmt* stmt{nullptr};
    ~StmtGuard() {
        if (stmt) {
            sqlite3_finalize(stmt);
        }
    }
    StmtGuard() = default;
    StmtGuard(const StmtGuard&) = delete;
    StmtGuard& operator=(const StmtGuard&) = delete;
};

std::string columnText(sqlite3_stmt* stmt, int col) {
    const unsigned char* raw = sqlite3_column_text(stmt, col);
    if (!raw) return {};
    const int bytes = sqlite3_column_bytes(stmt, col);
    return std::string(reinterpret_cast<const char*>(raw), static_cast<std::size_t>(std::max(0, bytes)));
}

} // namespace

ScoreDb::~ScoreDb() {
    close();
}

std::string ScoreDb::sanitizeAlias(std::string_view raw) {
    std::string out;
    out.reserve(std::min(raw.size(), kMaxAliasBytes));

    std::size_t charCount = 0;
    bool pendingSpace = false;
    std::size_t i = 0;

    while (i < raw.size() && charCount < kMaxAliasChars) {
        const unsigned char b = static_cast<unsigned char>(raw[i]);
        if (b < 0x20u || b == 0x7Fu || b == ' ') {
            if (!out.empty()) {
                pendingSpace = true;
            }
            ++i;
            continue;
        }

        std::size_t seqLen = 1;
        if ((b & 0x80u) == 0x00u) {
            seqLen = 1;
        } else if ((b & 0xE0u) == 0xC0u) {
            seqLen = 2;
        } else if ((b & 0xF0u) == 0xE0u) {
            seqLen = 3;
        } else if ((b & 0xF8u) == 0xF0u) {
            seqLen = 4;
        } else {
            ++i;
            continue;
        }

        if (i + seqLen > raw.size()) {
            break;
        }
        bool validUtf8 = true;
        for (std::size_t k = 1; k < seqLen; ++k) {
            const unsigned char cont = static_cast<unsigned char>(raw[i + k]);
            if ((cont & 0xC0u) != 0x80u) {
                validUtf8 = false;
                break;
            }
        }
        if (!validUtf8) {
            ++i;
            continue;
        }

        const std::size_t extraSpace = pendingSpace ? 1u : 0u;
        if (charCount + extraSpace + 1u > kMaxAliasChars) {
            break;
        }
        if (out.size() + extraSpace + seqLen > kMaxAliasBytes) {
            break;
        }

        if (pendingSpace) {
            out.push_back(' ');
            ++charCount;
            pendingSpace = false;
        }
        out.append(raw.substr(i, seqLen));
        ++charCount;
        i += seqLen;
    }

    return out;
}

bool ScoreDb::open(const std::string& path) {
    close();
    m_path = path;

    const int flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE;
    if (sqlite3_open_v2(path.c_str(), &m_db, flags, nullptr) != SQLITE_OK) {
        std::cerr << "[ScoreDb] Failed to open '" << path << "': "
                  << (m_db ? sqlite3_errmsg(m_db) : "out of memory") << "\n";
        close();
        return false;
    }

    sqlite3_busy_timeout(m_db, 3000);
    execSql("PRAGMA journal_mode = WAL;");
    execSql("PRAGMA synchronous = NORMAL;");

    if (!initSchema()) {
        close();
        return false;
    }
    return true;
}

void ScoreDb::close() {
    if (m_db) {
        sqlite3_close(m_db);
        m_db = nullptr;
    }
}

bool ScoreDb::execSql(const char* sql) {
    if (!m_db) return false;
    char* errMsg = nullptr;
    const int rc = sqlite3_exec(m_db, sql, nullptr, nullptr, &errMsg);
    if (rc != SQLITE_OK) {
        std::cerr << "[ScoreDb] SQL error: " << (errMsg ? errMsg : sqlite3_errmsg(m_db)) << "\n";
        if (errMsg) sqlite3_free(errMsg);
        return false;
    }
    return true;
}

bool ScoreDb::initSchema() {
    constexpr const char* kSchemaSql = R"SQL(
        CREATE TABLE IF NOT EXISTS high_scores (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            alias TEXT NOT NULL,
            score INTEGER NOT NULL,
            survival_time REAL NOT NULL,
            difficulty INTEGER NOT NULL,
            rocks_broken INTEGER NOT NULL DEFAULT 0,
            kills INTEGER NOT NULL DEFAULT 0,
            best_streak INTEGER NOT NULL DEFAULT 0,
            distance_km REAL NOT NULL DEFAULT 0.0,
            game_mode INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE INDEX IF NOT EXISTS idx_high_scores_rank
            ON high_scores (score DESC, survival_time DESC, id ASC);
        CREATE INDEX IF NOT EXISTS idx_high_scores_diff_rank
            ON high_scores (difficulty, score DESC, survival_time DESC, id ASC);
        CREATE TABLE IF NOT EXISTS app_state (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS players (
            alias TEXT PRIMARY KEY,
            last_used_seq INTEGER NOT NULL
        );
    )SQL";
    if (!execSql(kSchemaSql)) {
        return false;
    }

    // Safe additive migration for pre-existing databases lacking newer stat columns
    auto ensureColumn = [&](const char* colName, const char* alterSql) {
        StmtGuard guard;
        if (sqlite3_prepare_v2(m_db, "PRAGMA table_info(high_scores);", -1, &guard.stmt, nullptr) != SQLITE_OK) {
            return;
        }
        bool exists = false;
        while (sqlite3_step(guard.stmt) == SQLITE_ROW) {
            if (columnText(guard.stmt, 1) == colName) {
                exists = true;
                break;
            }
        }
        if (!exists) {
            execSql(alterSql);
        }
    };
    ensureColumn("kills", "ALTER TABLE high_scores ADD COLUMN kills INTEGER NOT NULL DEFAULT 0;");
    ensureColumn("best_streak", "ALTER TABLE high_scores ADD COLUMN best_streak INTEGER NOT NULL DEFAULT 0;");
    ensureColumn("distance_km", "ALTER TABLE high_scores ADD COLUMN distance_km REAL NOT NULL DEFAULT 0.0;");
    ensureColumn("game_mode", "ALTER TABLE high_scores ADD COLUMN game_mode INTEGER NOT NULL DEFAULT 0;");
    return true;
}

void ScoreDb::touchPlayer(std::string_view cleanAlias) {
    if (!m_db || cleanAlias.empty()) return;

    constexpr const char* kSql =
        "INSERT OR REPLACE INTO players (alias, last_used_seq) "
        "VALUES (?1, COALESCE((SELECT MAX(last_used_seq) FROM players), 0) + 1);";

    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        return;
    }
    sqlite3_bind_text(guard.stmt, 1, cleanAlias.data(), static_cast<int>(cleanAlias.size()), SQLITE_TRANSIENT);
    sqlite3_step(guard.stmt);
}

std::string ScoreDb::loadLastAlias() const {
    if (!m_db) return {};

    constexpr const char* kSql = "SELECT value FROM app_state WHERE key = 'last_alias';";
    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        return {};
    }
    if (sqlite3_step(guard.stmt) == SQLITE_ROW) {
        return sanitizeAlias(columnText(guard.stmt, 0));
    }
    return {};
}

bool ScoreDb::saveLastAlias(std::string_view alias) {
    if (!m_db) return false;
    const std::string clean = sanitizeAlias(alias);
    if (clean.empty()) return false;

    constexpr const char* kSql =
        "INSERT OR REPLACE INTO app_state (key, value) VALUES ('last_alias', ?1);";
    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        std::cerr << "[ScoreDb] Failed to prepare saveLastAlias: " << sqlite3_errmsg(m_db) << "\n";
        return false;
    }
    sqlite3_bind_text(guard.stmt, 1, clean.data(), static_cast<int>(clean.size()), SQLITE_TRANSIENT);
    if (sqlite3_step(guard.stmt) != SQLITE_DONE) {
        std::cerr << "[ScoreDb] Failed to execute saveLastAlias: " << sqlite3_errmsg(m_db) << "\n";
        return false;
    }
    touchPlayer(clean);
    return true;
}

std::int64_t ScoreDb::recordRun(
    std::string_view alias,
    std::uint32_t score,
    float survivalTime,
    game::Difficulty difficulty,
    std::uint32_t rocksBroken,
    std::uint32_t kills,
    std::uint32_t bestStreak,
    float distanceKm,
    game::GameMode gameMode
) {
    if (!m_db) return 0;

    std::string clean = sanitizeAlias(alias);
    if (clean.empty()) {
        clean = "Jugador";
    }
    const double clampedTime = std::max(0.0, static_cast<double>(survivalTime));
    const double clampedKm = std::max(0.0, static_cast<double>(distanceKm));
    const int diffInt = std::clamp(static_cast<int>(difficulty), 0, game::kDifficultyCount - 1);
    const int modeInt = std::clamp(static_cast<int>(gameMode), 0, 1);

    constexpr const char* kSql =
        "INSERT INTO high_scores (alias, score, survival_time, difficulty, rocks_broken, kills, best_streak, distance_km, game_mode) "
        "VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9);";

    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        std::cerr << "[ScoreDb] Failed to prepare recordRun: " << sqlite3_errmsg(m_db) << "\n";
        return 0;
    }

    sqlite3_bind_text(guard.stmt, 1, clean.data(), static_cast<int>(clean.size()), SQLITE_TRANSIENT);
    sqlite3_bind_int64(guard.stmt, 2, static_cast<sqlite3_int64>(score));
    sqlite3_bind_double(guard.stmt, 3, clampedTime);
    sqlite3_bind_int(guard.stmt, 4, diffInt);
    sqlite3_bind_int64(guard.stmt, 5, static_cast<sqlite3_int64>(rocksBroken));
    sqlite3_bind_int64(guard.stmt, 6, static_cast<sqlite3_int64>(kills));
    sqlite3_bind_int64(guard.stmt, 7, static_cast<sqlite3_int64>(bestStreak));
    sqlite3_bind_double(guard.stmt, 8, clampedKm);
    sqlite3_bind_int(guard.stmt, 9, modeInt);

    if (sqlite3_step(guard.stmt) != SQLITE_DONE) {
        std::cerr << "[ScoreDb] Failed to insert score: " << sqlite3_errmsg(m_db) << "\n";
        return 0;
    }

    const std::int64_t rowId = static_cast<std::int64_t>(sqlite3_last_insert_rowid(m_db));
    touchPlayer(clean);
    return rowId;
}

bool ScoreDb::updateRunAlias(std::int64_t runId, std::string_view newAlias) {
    if (!m_db || runId <= 0) return false;
    const std::string clean = sanitizeAlias(newAlias);
    if (clean.empty()) return false;

    constexpr const char* kSql = "UPDATE high_scores SET alias = ?1 WHERE id = ?2;";
    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        std::cerr << "[ScoreDb] Failed to prepare updateRunAlias: " << sqlite3_errmsg(m_db) << "\n";
        return false;
    }

    sqlite3_bind_text(guard.stmt, 1, clean.data(), static_cast<int>(clean.size()), SQLITE_TRANSIENT);
    sqlite3_bind_int64(guard.stmt, 2, static_cast<sqlite3_int64>(runId));

    if (sqlite3_step(guard.stmt) != SQLITE_DONE) {
        std::cerr << "[ScoreDb] Failed to update run alias: " << sqlite3_errmsg(m_db) << "\n";
        return false;
    }

    const bool updated = sqlite3_changes(m_db) > 0;
    if (updated) {
        touchPlayer(clean);
    }
    return updated;
}

std::vector<ScoreEntry> ScoreDb::topScores(int limit, int difficultyFilter, int gameModeFilter) const {
    std::vector<ScoreEntry> rows;
    if (!m_db || limit <= 0) return rows;

    const int normDiff = (difficultyFilter >= 0 && difficultyFilter < game::kDifficultyCount) ? difficultyFilter : -1;
    const int normMode = (gameModeFilter >= 0 && gameModeFilter <= 1) ? gameModeFilter : -1;
    constexpr const char* kSql =
        "SELECT id, alias, score, survival_time, difficulty, rocks_broken, kills, best_streak, distance_km, game_mode, created_at "
        "FROM high_scores "
        "WHERE (?1 < 0 OR difficulty = ?1) "
        "  AND (?2 < 0 OR game_mode = ?2) "
        "ORDER BY score DESC, survival_time DESC, id ASC "
        "LIMIT ?3;";

    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        std::cerr << "[ScoreDb] Failed to prepare topScores: " << sqlite3_errmsg(m_db) << "\n";
        return rows;
    }

    sqlite3_bind_int(guard.stmt, 1, normDiff);
    sqlite3_bind_int(guard.stmt, 2, normMode);
    sqlite3_bind_int(guard.stmt, 3, limit);

    rows.reserve(static_cast<std::size_t>(limit));
    while (sqlite3_step(guard.stmt) == SQLITE_ROW) {
        ScoreEntry entry{};
        entry.id = static_cast<std::int64_t>(sqlite3_column_int64(guard.stmt, 0));
        entry.alias = columnText(guard.stmt, 1);
        entry.score = static_cast<std::uint32_t>(std::max<sqlite3_int64>(0, sqlite3_column_int64(guard.stmt, 2)));
        entry.survivalTime = static_cast<float>(std::max(0.0, sqlite3_column_double(guard.stmt, 3)));
        entry.difficulty = static_cast<game::Difficulty>(std::clamp(sqlite3_column_int(guard.stmt, 4), 0, game::kDifficultyCount - 1));
        entry.rocksBroken = static_cast<std::uint32_t>(std::max<sqlite3_int64>(0, sqlite3_column_int64(guard.stmt, 5)));
        entry.kills = static_cast<std::uint32_t>(std::max<sqlite3_int64>(0, sqlite3_column_int64(guard.stmt, 6)));
        entry.bestStreak = static_cast<std::uint32_t>(std::max<sqlite3_int64>(0, sqlite3_column_int64(guard.stmt, 7)));
        entry.distanceKm = static_cast<float>(std::max(0.0, sqlite3_column_double(guard.stmt, 8)));
        entry.gameMode = static_cast<game::GameMode>(std::clamp(sqlite3_column_int(guard.stmt, 9), 0, 1));
        entry.createdAt = columnText(guard.stmt, 10);
        rows.push_back(std::move(entry));
    }

    return rows;
}

std::uint32_t ScoreDb::bestScore(int difficultyFilter, std::string_view alias, int gameModeFilter) const {
    if (!m_db) return 0;

    const int normDiff = (difficultyFilter >= 0 && difficultyFilter < game::kDifficultyCount) ? difficultyFilter : -1;
    const int normMode = (gameModeFilter >= 0 && gameModeFilter <= 1) ? gameModeFilter : -1;
    const std::string cleanAlias = sanitizeAlias(alias);
    const bool filterAlias = !cleanAlias.empty();

    const char* sql = filterAlias
        ? "SELECT COALESCE(MAX(score), 0) FROM high_scores WHERE (?1 < 0 OR difficulty = ?1) AND (?2 < 0 OR game_mode = ?2) AND alias = ?3;"
        : "SELECT COALESCE(MAX(score), 0) FROM high_scores WHERE (?1 < 0 OR difficulty = ?1) AND (?2 < 0 OR game_mode = ?2);";

    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, sql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        return 0;
    }

    sqlite3_bind_int(guard.stmt, 1, normDiff);
    sqlite3_bind_int(guard.stmt, 2, normMode);
    if (filterAlias) {
        sqlite3_bind_text(guard.stmt, 3, cleanAlias.data(), static_cast<int>(cleanAlias.size()), SQLITE_TRANSIENT);
    }

    if (sqlite3_step(guard.stmt) == SQLITE_ROW) {
        return static_cast<std::uint32_t>(std::max<sqlite3_int64>(0, sqlite3_column_int64(guard.stmt, 0)));
    }
    return 0;
}

int ScoreDb::rankOfRun(std::int64_t runId, int difficultyFilter, int gameModeFilter) const {
    if (!m_db || runId <= 0) return 0;

    const int normalizedFilter = (difficultyFilter >= 0 && difficultyFilter < game::kDifficultyCount) ? difficultyFilter : -1;
    const int normalizedMode = (gameModeFilter >= 0 && gameModeFilter <= 1) ? gameModeFilter : -1;
    constexpr const char* kSql =
        "SELECT ("
        "    SELECT 1 + COUNT(*) "
        "    FROM high_scores h "
        "    WHERE (?2 < 0 OR h.difficulty = ?2) "
        "      AND (?3 < 0 OR h.game_mode = ?3) "
        "      AND ( "
        "          h.score > target.score "
        "          OR (h.score = target.score AND h.survival_time > target.survival_time) "
        "          OR (h.score = target.score AND h.survival_time = target.survival_time AND h.id < target.id) "
        "      )"
        ") "
        "FROM high_scores target "
        "WHERE target.id = ?1 AND (?2 < 0 OR target.difficulty = ?2) AND (?3 < 0 OR target.game_mode = ?3);";

    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        return 0;
    }
    sqlite3_bind_int64(guard.stmt, 1, static_cast<sqlite3_int64>(runId));
    sqlite3_bind_int(guard.stmt, 2, normalizedFilter);
    sqlite3_bind_int(guard.stmt, 3, normalizedMode);

    if (sqlite3_step(guard.stmt) == SQLITE_ROW) {
        return sqlite3_column_int(guard.stmt, 0);
    }
    return 0;
}

std::vector<std::string> ScoreDb::recentAliases(int limit) const {
    std::vector<std::string> out;
    if (!m_db || limit <= 0) return out;

    constexpr const char* kSql =
        "SELECT alias FROM ("
        "    SELECT alias, last_used_seq AS ord FROM players "
        "    UNION ALL "
        "    SELECT alias, 0 AS ord FROM high_scores"
        ") "
        "GROUP BY alias "
        "ORDER BY MAX(ord) DESC, alias ASC "
        "LIMIT ?1;";

    StmtGuard guard;
    if (sqlite3_prepare_v2(m_db, kSql, -1, &guard.stmt, nullptr) != SQLITE_OK) {
        return out;
    }
    sqlite3_bind_int(guard.stmt, 1, limit);

    out.reserve(static_cast<std::size_t>(limit));
    while (sqlite3_step(guard.stmt) == SQLITE_ROW) {
        std::string a = sanitizeAlias(columnText(guard.stmt, 0));
        if (!a.empty()) {
            out.push_back(std::move(a));
        }
    }
    return out;
}

} // namespace sandshot::core
