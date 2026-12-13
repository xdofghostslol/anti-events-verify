import crypto from "node:crypto";
import { MongoClient } from "mongodb";

// ONE serverless function for everything the verify activity needs.
// The page sends POST /api with { a: "token" | "challenge" | "verify" | "status", ... }.

// ---------- shared helpers ----------
const fail = (res, status, error) => res.status(status).json({ error });

function configError(needDiscord = false) {
  for (const k of ["MONGODB_URI", "VERIFY_SECRET"]) if (!process.env[k]) return `Server setup is incomplete (${k} is missing).`;
  if (process.env.VERIFY_SECRET.length < 16) return "VERIFY_SECRET is too short (use 32+ characters).";
  if (needDiscord) for (const k of ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"]) if (!process.env[k]) return `Server setup is incomplete (${k} is missing).`;
  return null;
}

// who is calling: ask Discord who owns the bearer token
async function getUser(req) {
  const auth = String(req.headers.authorization || "");
  if (!auth.startsWith("Bearer ")) return null;
  const r = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json().catch(() => null);
  return u && /^\d{15,22}$/.test(String(u.id)) ? u : null;
}

// signed challenge tokens (HMAC), so no session storage is needed
const mac = (body) => crypto.createHmac("sha256", process.env.VERIFY_SECRET).update(body).digest("base64url");
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${mac(body)}`;
}
function unsign(token) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(mac(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
}

// the same MongoDB the bot uses; "verify_passes" is picked up by the bot every couple of seconds
let clientPromise;
async function passes() {
  clientPromise ||= new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 }).connect();
  try { return (await clientPromise).db().collection("verify_passes"); }
  catch (err) { clientPromise = null; throw err; }
}

const rint = (n) => crypto.randomInt(n);
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = rint(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------- token: swaps the Discord login code for an access token ----------
async function token(req, res) {
  const bad = configError(true);
  if (bad) return fail(res, 500, bad);
  const code = String(req.body?.code || "");
  if (!code) return fail(res, 400, "Missing login code.");
  const r = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID,
      client_secret: process.env.DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code
    })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) return fail(res, 400, "Discord login failed. Close this and press Verify again.");
  return res.status(200).json({ access_token: data.access_token });
}

// ---------- challenge: hands out a challenge; the answer rides inside a signed token ----------
const EMOJI = ["🍎", "🐸", "⭐", "🚗", "🎈", "🐟", "🌙", "🍩", "🔑", "🌵", "🎲", "🐝"];
async function challenge(req, res) {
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

// ---------- verify: checks the answer, then leaves a "pass" for the bot (the bot gives the role) ----------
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
async function verify(req, res) {
  const cfg = configError();
  if (cfg) return fail(res, 500, cfg);
  const user = await getUser(req);
  if (!user) return fail(res, 401, "Your login expired. Close this and press Verify again.");

  const { guildId, token: tok, answer } = req.body || {};
  if (!/^\d{15,22}$/.test(String(guildId || ""))) return fail(res, 400, "Open this from the server's verify panel.");
  const c = unsign(tok);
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

// ---------- status: the page polls this until the bot has handled the pass ----------
async function status(req, res) {
  const cfg = configError();
  if (cfg) return fail(res, 500, cfg);
  const user = await getUser(req);
  if (!user) return fail(res, 401, "Your login expired.");
  const id = String(req.body?.id || "");
  if (!/^[0-9a-f]{24}$/.test(id)) return fail(res, 400, "Bad id.");
  try {
    const doc = await (await passes()).findOne({ _id: id, userId: user.id });
    if (!doc) return fail(res, 404, "Not found.");
    return res.status(200).json({ status: doc.status === "ok" || doc.status === "failed" ? doc.status : "pending", why: doc.why || null });
  } catch (err) {
    console.error("[status] mongo", err.message);
    return fail(res, 500, "Couldn't reach the database.");
  }
}

// ---------- the one entry point ----------
const actions = { token, challenge, verify, status };
export default async function handler(req, res) {
  if (req.method !== "POST") return fail(res, 405, "POST only.");
  const name = String(req.body?.a || "");
  if (!Object.hasOwn(actions, name)) return fail(res, 404, "Unknown request.");
  try { return await actions[name](req, res); }
  catch (err) { console.error("[api]", name, err); return fail(res, 500, "Something went wrong. Try again."); }
}
