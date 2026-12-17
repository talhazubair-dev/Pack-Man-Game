/**
 * api/leaderboard.js — Vercel Serverless Function for Upstash Redis Leaderboard
 *
 * Connects automatically to the Vercel-integrated Upstash Redis store using
 * standard REST env vars injected by Vercel Storage:
 *   - UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
 *   - KV_REST_API_URL / KV_REST_API_TOKEN (Vercel Upstash KV integration)
 *
 * Redis Keys (namespaced under `pacman:` so shared stores stay completely isolated):
 *   - pacman:lb:all      (Sorted Set: member = normalizedName, score = bestScore)
 *   - pacman:lb:easy     (Sorted Set: Easy stage rankings)
 *   - pacman:lb:normal   (Sorted Set: Normal stage rankings)
 *   - pacman:lb:hard     (Sorted Set: Hard stage rankings)
 *   - pacman:meta        (Hash: member = normalizedName -> JSON { name, score, stage, updatedAt })
 */

const VALID_STAGES = new Set(["easy", "normal", "hard"]);

function getRedisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
  return { url: url.replace(/\/$/, ""), token };
}

async function redisPipeline(commands) {
  const { url, token } = getRedisConfig();
  if (!url || !token) return null;

  const res = await fetch(`${url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Upstash REST error (${res.status}): ${text}`);
  }
  return res.json();
}

function sanitizeName(raw) {
  return String(raw || "")
    .replace(/[^A-Za-z0-9 _\-]/g, "")
    .trim()
    .slice(0, 16);
}

function sanitizeStage(raw) {
  const s = String(raw || "easy").toLowerCase().trim();
  return VALID_STAGES.has(s) ? s : "easy";
}

async function fetchLeaderboard(filterStage = "all", limit = 25) {
  const key = VALID_STAGES.has(filterStage) ? `pacman:lb:${filterStage}` : "pacman:lb:all";
  const pipeRes = await redisPipeline([
    ["ZREVRANGE", key, "0", String(limit - 1), "WITHSCORES"],
    ["HGETALL", "pacman:meta"],
  ]);

  if (!pipeRes) return { configured: false, scores: [] };

  const rawZset = pipeRes[0]?.result || [];
  const rawMeta = pipeRes[1]?.result || [];

  // Parse HGETALL array [k1, v1, k2, v2, ...] into map
  const metaMap = new Map();
  for (let i = 0; i < rawMeta.length; i += 2) {
    try {
      metaMap.set(rawMeta[i], JSON.parse(rawMeta[i + 1]));
    } catch (_) {
      metaMap.set(rawMeta[i], { name: rawMeta[i], stage: "easy" });
    }
  }

  const scores = [];
  for (let i = 0; i < rawZset.length; i += 2) {
    const member = rawZset[i];
    const scoreVal = Number(rawZset[i + 1]) || 0;
    const meta = metaMap.get(member) || {};
    scores.push({
      rank: scores.length + 1,
      name: meta.name || member,
      score: scoreVal,
      stage: VALID_STAGES.has(filterStage) ? filterStage : (meta.stage || "easy"),
    });
  }

  return { configured: true, scores };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const { url, token } = getRedisConfig();
  if (!url || !token) {
    return res.status(200).json({
      ok: false,
      configured: false,
      source: "unconfigured",
      scores: [],
      message: "Upstash Redis env vars not linked to this Vercel project yet.",
    });
  }

  try {
    if (req.method === "GET") {
      const stageParam = String(req.query?.stage || "all").toLowerCase();
      const filter = VALID_STAGES.has(stageParam) ? stageParam : "all";
      const data = await fetchLeaderboard(filter, 25);
      return res.status(200).json({
        ok: true,
        configured: true,
        source: "upstash-redis",
        stage: filter,
        scores: data.scores,
      });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const name = sanitizeName(body.name);
      const score = Math.max(0, Math.min(9999999, Math.floor(Number(body.score) || 0)));
      const stage = sanitizeStage(body.stage);

      if (!name) {
        return res.status(400).json({ ok: false, error: "Player name is required." });
      }
      // Realism & anti-cheat validation: must be > 0, <= 50,000, and a multiple of 10
      if (score <= 0) {
        return res.status(200).json({
          ok: true,
          configured: true,
          source: "upstash-redis",
          saved: false,
          skippedZero: true,
          rank: null,
        });
      }
      if (score > 50000 || score % 10 !== 0) {
        return res.status(400).json({ ok: false, error: "Invalid arcade score value." });
      }

      const member = name.toLowerCase();

      // Check existing best scores so a lower run never overwrites a player's personal best
      const existing = await redisPipeline([
        ["ZSCORE", "pacman:lb:all", member],
        ["ZSCORE", `pacman:lb:${stage}`, member],
      ]);

      const prevAll = existing[0]?.result !== null && existing[0]?.result !== undefined
        ? Number(existing[0].result)
        : -1;
      const prevStage = existing[1]?.result !== null && existing[1]?.result !== undefined
        ? Number(existing[1].result)
        : -1;

      const isNewBest = score >= prevAll;
      const cmds = [];

      if (score >= prevAll) {
        cmds.push(["ZADD", "pacman:lb:all", String(score), member]);
        cmds.push([
          "HSET",
          "pacman:meta",
          member,
          JSON.stringify({ name, score, stage, updatedAt: Date.now() }),
        ]);
      } else {
        // Ensure display name exists in meta hash
        cmds.push(["HSETNX", "pacman:meta", member, JSON.stringify({ name, score: prevAll, stage, updatedAt: Date.now() })]);
      }

      if (score >= prevStage) {
        cmds.push(["ZADD", `pacman:lb:${stage}`, String(score), member]);
      }

      cmds.push(["ZREVRANK", "pacman:lb:all", member]);

      const writeRes = await redisPipeline(cmds);
      const rankZeroBased = writeRes[writeRes.length - 1]?.result;
      const playerRank = typeof rankZeroBased === "number" ? rankZeroBased + 1 : null;

      const updated = await fetchLeaderboard("all", 25);

      return res.status(200).json({
        ok: true,
        configured: true,
        source: "upstash-redis",
        saved: true,
        isNewBest,
        rank: playerRank,
        scores: updated.scores,
      });
    }

    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    console.error("Leaderboard API error:", err);
    return res.status(500).json({ ok: false, error: "Leaderboard database error." });
  }
};
