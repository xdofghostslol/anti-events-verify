import crypto from "node:crypto";
import { MongoClient } from "mongodb";

// ---- setup check ----
export function configError(needSecret = false) {
  for (const k of ["MONGODB_URI", "VERIFY_SECRET"]) if (!process.env[k]) return `Server setup is incomplete (${k} is missing).`;
  if (process.env.VERIFY_SECRET.length < 16) return "VERIFY_SECRET is too short (use 32+ characters).";
  if (needSecret) for (const k of ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"]) if (!process.env[k]) return `Server setup is incomplete (${k} is missing).`;
  return null;
}

// ---- who is calling: ask Discord who owns the bearer token ----
export async function getUser(req) {
  const auth = String(req.headers.authorization || "");
  if (!auth.startsWith("Bearer ")) return null;
  const r = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json().catch(() => null);
  return u && /^\d{15,22}$/.test(String(u.id)) ? u : null;
}

// ---- signed challenge tokens (HMAC), so the server needs no session storage ----
const mac = (body) => crypto.createHmac("sha256", process.env.VERIFY_SECRET).update(body).digest("base64url");
export function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${mac(body)}`;
}
export function unsign(token) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(mac(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
}

// ---- the same MongoDB the bot uses; "verify_passes" is picked up by the bot every couple of seconds ----
let clientPromise;
export async function passes() {
  clientPromise ||= new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 }).connect();
  try { return (await clientPromise).db().collection("verify_passes"); }
  catch (err) { clientPromise = null; throw err; }
}

export const rint = (n) => crypto.randomInt(n);
export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = rint(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const fail = (res, status, error) => res.status(status).json({ error });
