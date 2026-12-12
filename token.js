import { configError, fail } from "./_lib.js";

// Swaps the one-time code from the Discord login for an access token (needs the client secret, so it lives here).
export default async function handler(req, res) {
  if (req.method !== "POST") return fail(res, 405, "POST only.");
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
