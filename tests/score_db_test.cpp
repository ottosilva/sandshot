#include "core/score_db.hpp"

#include <cmath>
#include <filesystem>
#include <iostream>
#include <string>

namespace {

int gFailures = 0;

void check(bool cond, const char* expr, int line) {
    if (!cond) {
        std::cerr << "[FAIL] line " << line << ": " << expr << "\n";
        ++gFailures;
    }
}

#define CHECK(expr) check((expr), #expr, __LINE__)

} // namespace

int main() {
    using sandshot::core::ScoreDb;
    using sandshot::game::Difficulty;

    // 1. Alias sanitization (trim, whitespace collapse, control chars, UTF-8 safety)
    CHECK(ScoreDb::sanitizeAlias("   Otto   ") == "Otto");
    CHECK(ScoreDb::sanitizeAlias("Ana\t\n  Maria") == "Ana Maria");
    CHECK(ScoreDb::sanitizeAlias("   \r\n\t  ").empty());
    CHECK(ScoreDb::sanitizeAlias("Ñandú Ágil") == "Ñandú Ágil");
    {
        const std::string longAlias = ScoreDb::sanitizeAlias("ABCDEFGHIJKLMNOPQRSTUVWXYZ123456");
        CHECK(longAlias.size() == ScoreDb::kMaxAliasChars);
    }

    const auto tmpDir = std::filesystem::temp_directory_path();
    const auto dbPath = tmpDir / "sandshot_score_db_unit_test.db";
    std::error_code ec;
    std::filesystem::remove(dbPath, ec);
    std::filesystem::remove(dbPath.string() + "-wal", ec);
    std::filesystem::remove(dbPath.string() + "-shm", ec);

    std::int64_t idTop = 0;
    std::int64_t idTieLonger = 0;
    std::int64_t idTieShorter = 0;
    std::int64_t idReassign = 0;

    // 2. Fresh database open, alias persistence, and inserting 12 scores
    {
        ScoreDb db;
        CHECK(db.open(dbPath.string()));
        CHECK(db.isOpen());
        CHECK(db.loadLastAlias().empty());
        CHECK(db.bestScore() == 0u);
        CHECK(db.topScores(10).empty());

        CHECK(db.saveLastAlias("  Otto  "));
        CHECK(db.loadLastAlias() == "Otto");

        idTop        = db.recordRun("Otto", 95, 142.5f, Difficulty::Hard, 12);
        idTieShorter = db.recordRun("Ana", 50, 61.0f, Difficulty::Medium, 5);
        idTieLonger  = db.recordRun("Lucas", 50, 88.4f, Difficulty::Medium, 7);
        idReassign   = db.recordRun("Otto", 72, 99.2f, Difficulty::Easy, 4);

        for (int i = 0; i < 8; ++i) {
            const std::int64_t id = db.recordRun(
                "Player" + std::to_string(i),
                static_cast<std::uint32_t>(10 + i * 3),
                20.0f + static_cast<float>(i) * 4.5f,
                static_cast<Difficulty>(i % 3),
                static_cast<std::uint32_t>(i)
            );
            CHECK(id > 0);
        }

        CHECK(idTop > 0);
        CHECK(idTieLonger > 0);
        CHECK(idTieShorter > 0);
        CHECK(idReassign > 0);

        // Verify Top 10 cap and sort order (score DESC, survival_time DESC)
        const auto top = db.topScores(10);
        CHECK(top.size() == 10u);
        CHECK(top[0].id == idTop);
        CHECK(top[0].alias == "Otto");
        CHECK(top[0].score == 95u);
        CHECK(std::fabs(top[0].survivalTime - 142.5f) < 0.01f);

        CHECK(top[1].id == idReassign);
        CHECK(top[1].score == 72u);

        CHECK(top[2].id == idTieLonger);
        CHECK(top[2].alias == "Lucas");
        CHECK(top[3].id == idTieShorter);
        CHECK(top[3].alias == "Ana");

        // Verify rankOfRun matches Top 10 positions
        CHECK(db.rankOfRun(idTop) == 1);
        CHECK(db.rankOfRun(idReassign) == 2);
        CHECK(db.rankOfRun(idTieLonger) == 3);
        CHECK(db.rankOfRun(idTieShorter) == 4);
        CHECK(db.rankOfRun(999999) == 0);

        // Verify difficulty filter
        const auto hardTop = db.topScores(10, static_cast<int>(Difficulty::Hard));
        CHECK(!hardTop.empty());
        CHECK(hardTop[0].id == idTop);
        CHECK(db.rankOfRun(idTop, static_cast<int>(Difficulty::Hard)) == 1);
        CHECK(db.rankOfRun(idTop, static_cast<int>(Difficulty::Easy)) == 0);

        // Hardcore keeps its own level instead of being folded into Hard
        const auto hardcoreId = db.recordRun("Otto", 8, 70.0f, Difficulty::Hardcore, 0);
        const auto hardcoreTop = db.topScores(10, static_cast<int>(Difficulty::Hardcore));
        CHECK(hardcoreTop.size() == 1u && hardcoreTop[0].id == hardcoreId);
        CHECK(hardcoreTop[0].difficulty == Difficulty::Hardcore);

        // Verify reassigning alias on a finished run + switching active player
        CHECK(db.saveLastAlias("Sofia"));
        CHECK(db.loadLastAlias() == "Sofia");
        CHECK(db.updateRunAlias(idReassign, "Sofia"));

        // Verify gameMode recording & filtering (Mode A vs Mode B)
        const auto electroId = db.recordRun("Otto", 140, 110.0f, Difficulty::Medium, 0, 120, 15, 0.85f, sandshot::game::GameMode::ElectroCoop);
        CHECK(electroId > 0);
        const auto electroTop = db.topScores(10, -1, static_cast<int>(sandshot::game::GameMode::ElectroCoop));
        CHECK(electroTop.size() == 1u);
        CHECK(electroTop[0].id == electroId);
        CHECK(electroTop[0].gameMode == sandshot::game::GameMode::ElectroCoop);
        const auto classicTop = db.topScores(10, -1, static_cast<int>(sandshot::game::GameMode::Classic));
        CHECK(!classicTop.empty() && classicTop[0].id == idTop);
        CHECK(db.bestScore(-1, {}, static_cast<int>(sandshot::game::GameMode::ElectroCoop)) == 140u);
        CHECK(db.bestScore(-1, {}, static_cast<int>(sandshot::game::GameMode::Classic)) == 95u);

        // Verify SQL injection attempt stays literal text and doesn't break schema
        const std::string evil = "'; DROP TABLE high_scores; --";
        CHECK(db.saveLastAlias(evil));
        const auto evilId = db.recordRun(evil, 12, 15.0f, Difficulty::Easy, 1);
        CHECK(evilId > 0);
        CHECK(db.topScores(10).size() == 10u);

        // Restore active alias to Sofia for reopen check
        CHECK(db.saveLastAlias("Sofia"));
    }

    // 3. Reopen database and verify persistence across restarts
    {
        ScoreDb db;
        CHECK(db.open(dbPath.string()));
        CHECK(db.loadLastAlias() == "Sofia");
        CHECK(db.bestScore() == 140u);
        CHECK(db.bestScore(-1, "Sofia") == 72u);

        const auto top = db.topScores(10, -1, static_cast<int>(sandshot::game::GameMode::Classic));
        CHECK(top.size() == 10u);
        CHECK(top[1].id == idReassign);
        CHECK(top[1].alias == "Sofia");

        const auto recents = db.recentAliases(5);
        CHECK(!recents.empty());
        CHECK(recents[0] == "Sofia");
    }

    std::filesystem::remove(dbPath, ec);
    std::filesystem::remove(dbPath.string() + "-wal", ec);
    std::filesystem::remove(dbPath.string() + "-shm", ec);

    if (gFailures == 0) {
        std::cout << "[PASS] All ScoreDb SQLite persistence tests passed.\n";
        return 0;
    }
    std::cerr << "[FAIL] " << gFailures << " ScoreDb test(s) failed.\n";
    return 1;
}
