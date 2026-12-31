import { DIFFICULTY_COUNT, Difficulty, GameMode } from "../game/types";

export interface ScoreEntry {
  id: string;
  alias: string;
  score: number;
  survivalTime: number;
  difficulty: Difficulty;
  gameMode: GameMode;
  kills: number;
  bestStreak: number;
  distanceKm: number;
  createdAt: string;
}

const KEY_SCORES = "sandshot_web_scores_v1";
const KEY_LAST_ALIAS = "sandshot_web_last_alias_v1";
const KEY_RECENT_ALIASES = "sandshot_web_recent_aliases_v1";

export function sanitizeAlias(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 20);
}

function sortScores(rows: ScoreEntry[]): ScoreEntry[] {
  return [...rows].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.survivalTime !== a.survivalTime) return b.survivalTime - a.survivalTime;
    return a.id.localeCompare(b.id);
  });
}

function normalizeEntry(raw: Partial<ScoreEntry>): ScoreEntry {
  return {
    id: String(raw.id ?? ""),
    alias: String(raw.alias ?? "Jugador"),
    score: Number(raw.score) || 0,
    survivalTime: Number(raw.survivalTime) || 0,
    difficulty: (typeof raw.difficulty === "number" ? raw.difficulty : Difficulty.Medium) as Difficulty,
    gameMode: (raw.gameMode === GameMode.ElectroCoop ? GameMode.ElectroCoop : GameMode.Classic) as GameMode,
    kills: Number(raw.kills) || 0,
    bestStreak: Number(raw.bestStreak) || 0,
    distanceKm: Number(raw.distanceKm) || 0,
    createdAt: raw.createdAt ? String(raw.createdAt) : new Date().toISOString(),
  };
}

export class ScoreStore {
  public sharedMode = false;

  loadLastAlias(): string {
    try {
      return sanitizeAlias(localStorage.getItem(KEY_LAST_ALIAS) || "");
    } catch {
      return "";
    }
  }

  saveLastAlias(alias: string): string {
    const clean = sanitizeAlias(alias);
    if (!clean) return "";
    try {
      localStorage.setItem(KEY_LAST_ALIAS, clean);
      const recents = this.recentAliases().filter((a) => a !== clean);
      recents.unshift(clean);
      localStorage.setItem(KEY_RECENT_ALIASES, JSON.stringify(recents.slice(0, 8)));
    } catch {
      // ignore
    }
    return clean;
  }

  recentAliases(): string[] {
    try {
      const raw = localStorage.getItem(KEY_RECENT_ALIASES);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  private readLocal(): ScoreEntry[] {
    try {
      const raw = localStorage.getItem(KEY_SCORES);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.map((r) => normalizeEntry(r as Partial<ScoreEntry>)) : [];
    } catch {
      return [];
    }
  }

  private writeLocal(rows: ScoreEntry[]): void {
    try {
      localStorage.setItem(KEY_SCORES, JSON.stringify(sortScores(rows).slice(0, 120)));
    } catch {
      // ignore
    }
  }

  async topScores(difficultyFilter = -1, limit = 10, modeFilter = -1): Promise<ScoreEntry[]> {
    try {
      const q = new URLSearchParams({ limit: String(limit) });
      if (difficultyFilter >= 0 && difficultyFilter < DIFFICULTY_COUNT) q.set("difficulty", String(difficultyFilter));
      if (modeFilter === 0 || modeFilter === 1) q.set("mode", String(modeFilter));
      const res = await fetch(`/api/scores?${q.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { mode?: string; scores?: Partial<ScoreEntry>[] };
        if (data.mode === "shared" && Array.isArray(data.scores)) {
          this.sharedMode = true;
          return data.scores.map(normalizeEntry);
        }
      }
    } catch {
      // Offline / local dev without serverless API
    }
    this.sharedMode = false;
    let filtered = sortScores(this.readLocal());
    if (difficultyFilter >= 0 && difficultyFilter < DIFFICULTY_COUNT) {
      filtered = filtered.filter((r) => r.difficulty === difficultyFilter);
    }
    if (modeFilter === 0 || modeFilter === 1) {
      filtered = filtered.filter((r) => r.gameMode === modeFilter);
    }
    return filtered.slice(0, limit);
  }

  async bestScore(difficultyFilter = -1, modeFilter = -1): Promise<number> {
    const top = await this.topScores(difficultyFilter, 1, modeFilter);
    return top[0]?.score ?? 0;
  }

  async recordRun(params: {
    alias: string;
    score: number;
    survivalTime: number;
    difficulty: Difficulty;
    gameMode: GameMode;
    kills: number;
    bestStreak: number;
    distanceKm: number;
  }): Promise<{ entry: ScoreEntry; rank: number }> {
    const clean = sanitizeAlias(params.alias) || "Jugador";
    this.saveLastAlias(clean);

    const localRows = this.readLocal();
    const localEntry: ScoreEntry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      alias: clean,
      score: Math.max(0, Math.round(params.score)),
      survivalTime: Math.max(0, params.survivalTime),
      difficulty: params.difficulty,
      gameMode: params.gameMode,
      kills: params.kills,
      bestStreak: params.bestStreak,
      distanceKm: params.distanceKm,
      createdAt: new Date().toISOString(),
    };
    localRows.push(localEntry);
    const localSorted = sortScores(localRows);
    this.writeLocal(localSorted);
    const modeSorted = localSorted.filter((r) => r.gameMode === params.gameMode);
    const localRank = modeSorted.findIndex((r) => r.id === localEntry.id) + 1;

    try {
      const res = await fetch("/api/scores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      if (res.ok) {
        const data = (await res.json()) as { mode?: string; entry?: Partial<ScoreEntry>; rank?: number };
        if (data.mode === "shared" && data.entry) {
          this.sharedMode = true;
          return { entry: normalizeEntry(data.entry), rank: data.rank ?? 0 };
        }
      }
    } catch {
      // local mode fallback
    }
    return { entry: localEntry, rank: localRank };
  }

  async updateRunAlias(runId: string, newAlias: string): Promise<boolean> {
    const clean = sanitizeAlias(newAlias);
    if (!runId || !clean) return false;
    this.saveLastAlias(clean);

    const localRows = this.readLocal();
    const found = localRows.find((r) => r.id === runId);
    if (found) {
      found.alias = clean;
      this.writeLocal(localRows);
    }

    if (this.sharedMode) {
      try {
        const res = await fetch("/api/scores", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: runId, alias: clean }),
        });
        if (res.ok) return true;
      } catch {
        // ignore
      }
    }
    return Boolean(found);
  }
}
