# antievents-verify (Verification V2 activity)

The Discord Activity behind **/captcha → Verification V2**. Members press **Verify**, this opens inside
Discord, they pick a check (tap 1→5, or match the emoji), and the bot gives them the verified role.

How it fits together:

1. The bot's Verify button opens this activity.
2. The activity logs the member in with Discord (identify only) and asks `/api/challenge` for a challenge.
3. `/api/verify` checks the answer (order, position, human-speed timing) and writes a "pass" into the
   `verify_passes` collection of **the bot's own MongoDB**.
4. The bot (index.js) picks the pass up within ~2.5 seconds and gives the role. It does all the usual
   checks (V2 turned on in that server, jailed members refused, role hierarchy, remove-role).

The activity never has the bot token, so a leaked deployment can't be used to take over the bot.

## Setup (all free)

**1. Put this folder on GitHub** (its own repo, or a folder in one).

**2. Deploy it on Vercel**: New Project → import the repo → framework "Vite" (auto) → before deploying add
these Environment Variables (see `.env.example`):

| Name | Value |
|---|---|
| `VITE_DISCORD_CLIENT_ID` | your application id |
| `DISCORD_CLIENT_ID` | same application id |
| `DISCORD_CLIENT_SECRET` | Developer Portal → OAuth2 → Reset/Copy Client Secret |
| `MONGODB_URI` | the exact same string the bot uses |
| `VERIFY_SECRET` | any random 32+ character string |

If your Atlas cluster only allows certain IPs, allow `0.0.0.0/0` (Vercel's IPs change).
Deploy, then copy the domain, for example `antievents-verify.vercel.app`.

**3. Developer Portal → your application:**

- **Activities → Settings**: turn on **Enable Activities**, and tick the platforms you want (Desktop, iOS, Android).
- **Activities → URL Mappings**: add `/` → your Vercel domain (without `https://`), e.g. `antievents-verify.vercel.app`.
- **OAuth2 → Redirects**: add `https://127.0.0.1` (Discord needs one to exist).
- Enabling Activities adds a default "Launch" command to the bot. Anyone can run it, but a pass only
  counts in servers where Verification V2 is switched on.

**4. In your server:** run **/captcha**, set the verified role + channel, press **Verification V2: Off** to
turn it on, then **Post Panel** (or Update Panel). The panel now shows **Verify** (opens this activity) and
**Use a Code Instead** (the image code, so nobody gets stuck if the activity won't open).

Restart the bot after uploading the new index.js. Nothing else to install on the bot side.

## Notes

- The first launch asks the member to authorise the app (it only reads their Discord id).
- The members must be able to *Use Activities* in the verify channel. `/verifyrolecreate` sets that
  automatically on the verify channel it manages.
- Finished passes delete themselves after a day.
- Test locally: `npm install`, then `npx vercel dev` (API) and `npm run dev` (page). Discord only loads
  the real thing from the URL mapping, so a deployed copy is the easy way to try it.
