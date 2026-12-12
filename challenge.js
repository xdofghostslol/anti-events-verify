import crypto from "node:crypto";
import { configError, getUser, sign, rint, shuffle, fail } from "./_lib.js";

const EMOJI = ["🍎", "🐸", "⭐", "🚗", "🎈", "🐟", "🌙", "🍩", "🔑", "🌵", "🎲", "🐝"];

// Hands out a challenge. The answer rides inside a signed token that /api/verify checks later.
export default async function handler(req, res) {
  if (req.method !== "POST") return fail(res, 405, "POST only.");
  const bad = configError();
  if (bad) return fail(res, 500, bad);
  const user = await getUser(req);
  if (!user) return fail(res, 401, "Your login expired. Close this and press Verify again.");

  const kind = req.body?.kind === "emoji" ? "emoji" : "tap";
  const base = { u: user.id, k: kind, iat: Date.now(), nonce: crypto.randomBytes(12).toString("hex") };

  if (kind === "tap") {
    // five numbers placed so no two are close together (percent of the square board)
    const points = [];
    for (let tries = 0; points.length < 5 && tries < 2000; tries++) {
      const x = 12 + rint(77), y = 12 + rint(77);
      if (points.every(p => Math.hypot(p.x - x, p.y - y) >= 24)) points.push({ n: points.length + 1, x, y });
    }
    if (points.length < 5) return fail(res, 500, "Couldn't build a challenge. Try again.");
    return res.status(200).json({ kind, points, token: sign({ ...base, p: points }) });
  }

  const pool = shuffle(EMOJI);
  const target = pool[0], others = pool.slice(1, 6);
  const count = 2 + rint(2); // 2 or 3 matching tiles
  const slots = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]).slice(0, count).sort((a, b) => a - b);
  const tiles = Array.from({ length: 9 }, (_, i) => (slots.includes(i) ? target : others[rint(others.length)]));
  return res.status(200).json({ kind, target, count, tiles, token: sign({ ...base, a: slots }) });
}
