import { configError, getUser, passes, fail } from "./_lib.js";

// The activity polls this until the bot has handled the pass.
export default async function handler(req, res) {
  if (req.method !== "POST") return fail(res, 405, "POST only.");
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
