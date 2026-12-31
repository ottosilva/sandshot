// Vercel Serverless shared leaderboard endpoint (/api/scores).
// Priority 1: Neon Postgres (DATABASE_URL / POSTGRES_URL via Neon HTTP SQL API — ACID, zero deps!)
// Priority 2: Vercel KV / Upstash Redis (KV_REST_API_URL / UPSTASH_REDIS_REST_URL)
// Fallback:   Returns { mode: "local" } so the client seamlessly uses localStorage.

interface ScoreRecord {
  id: string;
  alias: string;
  score: number;
  survivalTime: number;
  difficulty: number;
  gameMode: number;
  kills: number;
  bestStreak: number;
  distanceKm: number;
  createdAt: string;
}

const MAX_REDIS_STORED = 200;
const KEY_SCORES = "sandshot:scores:v1";

function sanitizeAlias(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 20);
}

const MAX_DIFFICULTY = 3; // 0=Easy, 1=Medium, 2=Hard, 3=Hardcore

// 0 (Easy) is a valid value, so only missing or non-numeric input falls back to Medium.
function parseDifficulty(raw: unknown): number {
  const n = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_DIFFICULTY, Math.round(n))) : 1;
}

function sortScores(rows: ScoreRecord[]): ScoreRecord[] {
  return [...rows].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.survivalTime !== a.survivalTime) return b.survivalTime - a.survivalTime;
    return a.id.localeCompare(b.id);
  });
}

// ============================================================================
// Backend 1: Neon Serverless Postgres (built-in HTTPS /sql endpoint)
// ============================================================================
function getNeonUrl(): string {
  return (process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
}

let neonSchemaReady = false;

async function neonQuery<T extends Record<string, unknown>>(
  connStr: string,
  query: string,
  params: (string | number)[] = []
): Promise<T[]> {
  const parsed = new URL(connStr);
  const endpoint = `https://${parsed.hostname}/sql`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Neon-Connection-String": connStr,
      "Neon-Array-Mode": "false",
    },
    body: JSON.stringify({ query, params }),
  });
  if (!res.ok) {
    const errTxt = await res.text().catch(() => "");
    throw new Error(`Neon HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
  }
  const data = (await res.json()) as { rows?: T[] };
  return Array.isArray(data.rows) ? data.rows : [];
}

async function ensureNeonSchema(connStr: string): Promise<void> {
  if (neonSchemaReady) return;
  await neonQuery(
    connStr,
    `CREATE TABLE IF NOT EXISTS sandshot_scores (
      id TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      score INTEGER NOT NULL,
      survival_time DOUBLE PRECISION NOT NULL,
      difficulty INTEGER NOT NULL,
      game_mode INTEGER NOT NULL DEFAULT 0,
      kills INTEGER NOT NULL DEFAULT 0,
      best_streak INTEGER NOT NULL DEFAULT 0,
      distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`
  );
  await neonQuery(
    connStr,
    `ALTER TABLE sandshot_scores ADD COLUMN IF NOT EXISTS game_mode INTEGER NOT NULL DEFAULT 0`
  );
  await neonQuery(
    connStr,
    `CREATE INDEX IF NOT EXISTS idx_sandshot_scores_rank
     ON sandshot_scores (score DESC, survival_time DESC, id ASC)`
  );
  await neonQuery(
    connStr,
    `CREATE INDEX IF NOT EXISTS idx_sandshot_scores_diff
     ON sandshot_scores (difficulty, score DESC, survival_time DESC, id ASC)`
  );
  await neonQuery(
    connStr,
    `CREATE INDEX IF NOT EXISTS idx_sandshot_scores_mode
     ON sandshot_scores (game_mode, difficulty, score DESC, survival_time DESC, id ASC)`
  );
  neonSchemaReady = true;
}

function mapPgRow(r: Record<string, unknown>): ScoreRecord {
  return {
    id: String(r.id ?? ""),
    alias: String(r.alias ?? "Jugador"),
    score: Number(r.score) || 0,
    survivalTime: Number(r.survival_time) || 0,
    difficulty: parseDifficulty(r.difficulty),
    gameMode: Number(r.game_mode) === 1 ? 1 : 0,
    kills: Number(r.kills) || 0,
    bestStreak: Number(r.best_streak) || 0,
    distanceKm: Number(r.distance_km) || 0,
    createdAt: r.created_at ? String(r.created_at) : new Date().toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleNeon(connStr: string, req: any, res: any): Promise<void> {
  await ensureNeonSchema(connStr);

  if (req.method === "GET") {
    const diffParam = req.query?.difficulty;
    const diff = diffParam !== undefined ? Number(diffParam) : -1;
    const modeParam = req.query?.mode;
    const gameMode = modeParam !== undefined ? Number(modeParam) : -1;
    const limit = Math.max(1, Math.min(50, Number(req.query?.limit ?? 10) || 10));

    const where: string[] = [];
    const params: (string | number)[] = [];
    if (diff >= 0 && diff <= MAX_DIFFICULTY) {
      params.push(diff);
      where.push(`difficulty = $${params.length}`);
    }
    if (gameMode === 0 || gameMode === 1) {
      params.push(gameMode);
      where.push(`game_mode = $${params.length}`);
    }
    params.push(limit);
    const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const rows = await neonQuery(
      connStr,
      `SELECT id, alias, score, survival_time, difficulty, game_mode, kills, best_streak, distance_km, created_at
       FROM sandshot_scores
       ${whereClause}
       ORDER BY score DESC, survival_time DESC, id ASC
       LIMIT $${params.length}`,
      params
    );

    const scores = rows.map(mapPgRow);
    res.status(200).json({
      mode: "shared",
      backend: "neon",
      scores,
      bestScore: scores[0]?.score ?? 0,
    });
    return;
  }

  if (req.method === "POST") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const alias = sanitizeAlias(body.alias) || "Jugador";
    const score = Math.max(0, Math.min(1000000, Math.round(Number(body.score) || 0)));
    const survivalTime = Math.max(0, Math.min(86400, Number(body.survivalTime) || 0));
    const difficulty = parseDifficulty(body.difficulty);
    const gameMode = Number(body.gameMode) === 1 ? 1 : 0;
    const kills = Math.max(0, Math.min(100000, Math.round(Number(body.kills) || 0)));
    const bestStreak = Math.max(0, Math.min(10000, Math.round(Number(body.bestStreak) || 0)));
    const distanceKm = Math.max(0, Math.min(10000, Number(body.distanceKm) || 0));
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const createdAt = new Date().toISOString();

    await neonQuery(
      connStr,
      `INSERT INTO sandshot_scores
         (id, alias, score, survival_time, difficulty, game_mode, kills, best_streak, distance_km, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, alias, score, survivalTime, difficulty, gameMode, kills, bestStreak, distanceKm, createdAt]
    );

    const rankRows = await neonQuery<{ ahead: number }>(
      connStr,
      `SELECT COUNT(*)::int AS ahead
       FROM sandshot_scores
       WHERE game_mode = $4
         AND (score > $1
           OR (score = $1 AND survival_time > $2)
           OR (score = $1 AND survival_time = $2 AND id < $3))`,
      [score, survivalTime, id, gameMode]
    );
    const rank = (Number(rankRows[0]?.ahead) || 0) + 1;

    const topRows = await neonQuery(
      connStr,
      `SELECT id, alias, score, survival_time, difficulty, game_mode, kills, best_streak, distance_km, created_at
       FROM sandshot_scores
       WHERE game_mode = $1
       ORDER BY score DESC, survival_time DESC, id ASC
       LIMIT 10`,
      [gameMode]
    );

    const entry: ScoreRecord = {
      id,
      alias,
      score,
      survivalTime,
      difficulty,
      gameMode,
      kills,
      bestStreak,
      distanceKm,
      createdAt,
    };
    res.status(200).json({
      mode: "shared",
      backend: "neon",
      entry,
      rank,
      scores: topRows.map(mapPgRow),
    });
    return;
  }

  if (req.method === "PATCH") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const alias = sanitizeAlias(body.alias);
    if (!id || !alias) {
      res.status(400).json({ error: "Missing id or alias" });
      return;
    }
    const updated = await neonQuery(
      connStr,
      `UPDATE sandshot_scores SET alias = $1 WHERE id = $2 RETURNING id`,
      [alias, id]
    );
    res.status(200).json({ mode: "shared", backend: "neon", updated: updated.length > 0 });
    return;
  }

  res.status(405).json({ error: "Method not allowed" });
}

// ============================================================================
// Backend 2: Upstash / Vercel KV Redis (optional alternative)
// ============================================================================
function getRedisConfig(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

async function redisCmd(cfg: { url: string; token: string }, args: (string | number)[]): Promise<unknown> {
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);
  const data = (await res.json()) as { result?: unknown };
  return data.result;
}

async function readAllRedisScores(cfg: { url: string; token: string }): Promise<ScoreRecord[]> {
  const raw = await redisCmd(cfg, ["GET", KEY_SCORES]);
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScoreRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeAllRedisScores(cfg: { url: string; token: string }, rows: ScoreRecord[]): Promise<void> {
  await redisCmd(cfg, ["SET", KEY_SCORES, JSON.stringify(sortScores(rows).slice(0, MAX_REDIS_STORED))]);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleRedis(cfg: { url: string; token: string }, req: any, res: any): Promise<void> {
  if (req.method === "GET") {
    const diffParam = req.query?.difficulty;
    const diff = diffParam !== undefined ? Number(diffParam) : -1;
    const modeParam = req.query?.mode;
    const gameMode = modeParam !== undefined ? Number(modeParam) : -1;
    const limit = Math.max(1, Math.min(50, Number(req.query?.limit ?? 10) || 10));
    let filtered = sortScores(await readAllRedisScores(cfg));
    if (diff >= 0 && diff <= MAX_DIFFICULTY) filtered = filtered.filter((r) => r.difficulty === diff);
    if (gameMode === 0 || gameMode === 1) filtered = filtered.filter((r) => (r.gameMode === 1 ? 1 : 0) === gameMode);
    res.status(200).json({
      mode: "shared",
      backend: "redis",
      scores: filtered.slice(0, limit),
      bestScore: filtered[0]?.score ?? 0,
    });
    return;
  }

  if (req.method === "POST") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const alias = sanitizeAlias(body.alias) || "Jugador";
    const score = Math.max(0, Math.min(1000000, Math.round(Number(body.score) || 0)));
    const survivalTime = Math.max(0, Math.min(86400, Number(body.survivalTime) || 0));
    const difficulty = parseDifficulty(body.difficulty);
    const gameMode = Number(body.gameMode) === 1 ? 1 : 0;
    const kills = Math.max(0, Math.min(100000, Math.round(Number(body.kills) || 0)));
    const bestStreak = Math.max(0, Math.min(10000, Math.round(Number(body.bestStreak) || 0)));
    const distanceKm = Math.max(0, Math.min(10000, Number(body.distanceKm) || 0));

    const all = await readAllRedisScores(cfg);
    const entry: ScoreRecord = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      alias,
      score,
      survivalTime,
      difficulty,
      gameMode,
      kills,
      bestStreak,
      distanceKm,
      createdAt: new Date().toISOString(),
    };
    all.push(entry);
    const sorted = sortScores(all);
    await writeAllRedisScores(cfg, sorted);
    const modeSorted = sorted.filter((r) => (r.gameMode === 1 ? 1 : 0) === gameMode);
    const rank = modeSorted.findIndex((r) => r.id === entry.id) + 1;
    res.status(200).json({ mode: "shared", backend: "redis", entry, rank, scores: modeSorted.slice(0, 10) });
    return;
  }

  if (req.method === "PATCH") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const id = typeof body.id === "string" ? body.id : "";
    const alias = sanitizeAlias(body.alias);
    if (!id || !alias) {
      res.status(400).json({ error: "Missing id or alias" });
      return;
    }
    const all = await readAllRedisScores(cfg);
    const target = all.find((r) => r.id === id);
    if (target) {
      target.alias = alias;
      await writeAllRedisScores(cfg, all);
    }
    res.status(200).json({ mode: "shared", backend: "redis", updated: Boolean(target) });
    return;
  }

  res.status(405).json({ error: "Method not allowed" });
}

// ============================================================================
// Main Serverless Handler
// ============================================================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function handler(req: any, res: any): Promise<void> {
  res.setHeader("Cache-Control", "no-store");

  try {
    const neonUrl = getNeonUrl();
    if (neonUrl) {
      await handleNeon(neonUrl, req, res);
      return;
    }

    const redisCfg = getRedisConfig();
    if (redisCfg) {
      await handleRedis(redisCfg, req, res);
      return;
    }

    res.status(200).json({ mode: "local", scores: [] });
  } catch (err) {
    res.status(200).json({
      mode: "local",
      scores: [],
      warning: err instanceof Error ? err.message : "storage error",
    });
  }
}
