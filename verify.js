import { configError, getUser, unsign, passes, fail } from "./_lib.js";

const MAX_AGE_MS = 2 * 60_000;

const bad = (why) => ({ pass: false, why });
function checkTap(c, taps) {
  if (!Array.isArray(taps) || taps.length !== 5) return bad("Tap all five numbers.");
  let prev = 150; // the first tap can't come before a human could have read the board
  for (let i = 0; i < 5; i++) {
    const tap = taps[i], target = c.p?.[i];
    if (!tap || !target || tap.n !== i + 1) return bad("Wrong order. Try again.");
    if (Math.hypot(Number(tap.x) - target.x, Number(tap.y) - target.y) > 10) return bad("A tap missed its number. Try again.");
    const t = Number(tap.t);
    if (!Number.isFinite(t) || t - prev < 90) return bad("That was too fast to be a person. Try again.");
    prev = t;
  }
  return { pass: true };
}
function checkEmoji(c, ans) {
  const picks = Array.isArray(ans?.picks) ? ans.picks.map(Number).sort((a, b) => a - b) : null;
  if (!picks || picks.length !== c.a.length || picks.some((p, i) => p !== c.a[i])) return bad("Not quite. Tap only the matching tiles.");
  if (!(Number(ans.t) >= 700)) return bad("That was too fast to be a person. Try again.");
  return { pass: true };
}

// Checks the answer, then leaves a "pass" for the bot. The bot is the one that gives the role.
export default async function handler(req, res) {
  if (req.method !== "POST") return fail(res, 405, "POST only.");
  const cfg = configError();
  if (cfg) return fail(res, 500, cfg);
  const user = await getUser(req);
  if (!user) return fail(res, 401, "Your login expired. Close this and press Verify again.");

  const { guildId, token, answer } = req.body || {};
  if (!/^\d{15,22}$/.test(String(guildId || ""))) return fail(res, 400, "Open this from the server's verify panel.");
  const c = unsign(token);
  if (!c || c.u !== user.id) return fail(res, 400, "That challenge isn't valid. Start again.");
  if (Date.now() - c.iat > MAX_AGE_MS) return fail(res, 400, "That took too long and expired. Try again.");

  const result = c.k === "tap" ? checkTap(c, answer) : checkEmoji(c, answer);
  if (!result.pass) return fail(res, 400, result.why);

  try {
    // _id = the challenge's nonce, so one challenge can only ever be turned into one pass
    await (await passes()).insertOne({
      _id: c.nonce, guildId: String(guildId), userId: user.id, method: c.k,
      status: "pending", why: null, createdAt: new Date(), expireAt: new Date(Date.now() + 24 * 3600_000)
    });
  } catch (err) {
    if (err?.code === 11000) return fail(res, 400, "That challenge was already used. Start again.");
    console.error("[verify] mongo", err.message);
    return fail(res, 500, "Couldn't reach the database. Try again in a moment.");
  }
  return res.status(200).json({ id: c.nonce });
}
