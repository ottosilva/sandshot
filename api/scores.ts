// Optional Vercel Serverless shared leaderboard endpoint (/api/scores).
// Automatically uses Vercel KV / Upstash Redis if KV_REST_API_URL + KV_REST_API_TOKEN
// (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) are configured in Vercel.
// Otherwise returns { mode: "local" } so the client seamlessly uses localStorage with zero errors.

interface ScoreRecord {
  id: string;
  alias: string;
  score: number;
  survivalTime: number;
  difficulty: number;
  kills: number;
  bestStreak: number;
  distanceKm: number;
  createdAt: string;
}

const MAX_STORED = 200;
const KEY_SCORES = "sandshot:scores:v1";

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
  if (!res.ok) {
    throw new Error(`Redis HTTP ${res.status}`);
  }
  const data = (await res.json()) as { result?: unknown };
  return data.result;
}

function sanitizeAlias(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 20);
}

function sortScores(rows: ScoreRecord[]): ScoreRecord[] {
  return [...rows].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.survivalTime !== a.survivalTime) return b.survivalTime - a.survivalTime;
    return a.id.localeCompare(b.id);
  });
}

async function readAllScores(cfg: { url: string; token: string }): Promise<ScoreRecord[]> {
  const raw = await redisCmd(cfg, ["GET", KEY_SCORES]);
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScoreRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeAllScores(cfg: { url: string; token: string }, rows: ScoreRecord[]): Promise<void> {
  const trimmed = sortScores(rows).slice(0, MAX_STORED);
  await redisCmd(cfg, ["SET", KEY_SCORES, JSON.stringify(trimmed)]);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function handler(req: any, res: any): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const cfg = getRedisConfig();
  if (!cfg) {
    res.status(200).json({ mode: "local", scores: [] });
    return;
  }

  try {
    if (req.method === "GET") {
      const diffParam = req.query?.difficulty;
      const diff = diffParam !== undefined ? Number(diffParam) : -1;
      const limit = Math.max(1, Math.min(50, Number(req.query?.limit ?? 10) || 10));
      const all = sortScores(await readAllScores(cfg));
      const filtered = diff >= 0 && diff <= 2 ? all.filter((r) => r.difficulty === diff) : all;
      res.status(200).json({
        mode: "shared",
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
      const difficulty = Math.max(0, Math.min(2, Math.round(Number(body.difficulty) || 1)));
      const kills = Math.max(0, Math.min(100000, Math.round(Number(body.kills) || 0)));
      const bestStreak = Math.max(0, Math.min(100000, Math.round(Number(body.bestStreak) || 0)));
      const distanceKm = Math.max(0, Math.min(10000, Number(body.distanceKm) || 0));

      const all = await readAllScores(cfg);
      const entry: ScoreRecord = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        alias,
        score,
        survivalTime,
        difficulty,
        kills,
        bestStreak,
        distanceKm,
        createdAt: new Date().toISOString(),
      };
      all.push(entry);
      const sorted = sortScores(all);
      await writeAllScores(cfg, sorted);
      const rank = sorted.findIndex((r) => r.id === entry.id) + 1;
      res.status(200).json({ mode: "shared", entry, rank, scores: sorted.slice(0, 10) });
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
      const all = await readAllScores(cfg);
      const target = all.find((r) => r.id === id);
      if (target) {
        target.alias = alias;
        await writeAllScores(cfg, all);
      }
      res.status(200).json({ mode: "shared", updated: Boolean(target) });
      return;
    }

    res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    res.status(200).json({
      mode: "local",
      scores: [],
      warning: err instanceof Error ? err.message : "storage error",
    });
  }
}
