import { DiscordSDK } from "@discord/embedded-app-sdk";

const CLIENT_ID = import.meta.env.VITE_DISCORD_CLIENT_ID;
const app = document.getElementById("app");
const sdk = new DiscordSDK(CLIENT_ID);
let token = null;

// Inside Discord every request to this site has to go through the /.proxy/ prefix
async function api(name, body) {
  const res = await fetch("/.proxy/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ ...(body || {}), a: name })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function show(...nodes) {
  const card = el("div", "card");
  card.append(...nodes);
  app.replaceChildren(card);
}
function button(label, cls, onClick) {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = onClick;
  return b;
}
function notice(title, text, kind = "", extra = []) {
  show(el("h1", kind, title), el("p", "muted", text), ...extra);
}

async function start() {
  await sdk.ready();
  if (!sdk.guildId) return notice("Open it from the server", "Press Verify on the server's verify panel to start.");
  const { code } = await sdk.commands.authorize({
    client_id: CLIENT_ID, response_type: "code", state: "", prompt: "none", scope: ["identify"]
  });
  const { access_token } = await api("token", { code });
  await sdk.commands.authenticate({ access_token });
  token = access_token;
  chooser();
}

function chooser() {
  const tap = button("", "choice", () => run("tap"));
  tap.append(el("strong", "", "Tap 1 → 5"), el("span", "muted", "Tap the numbers in order"));
  const emoji = button("", "choice", () => run("emoji"));
  emoji.append(el("strong", "", "Match the emoji"), el("span", "muted", "Tap every tile that matches"));
  show(el("h1", "", "Verify you're human"), el("p", "muted", "Pick one. It takes a few seconds."), el("div", "choices"));
  app.querySelector(".choices").append(tap, emoji);
}

async function run(kind) {
  notice("Loading…", "");
  try {
    const ch = await api("challenge", { kind });
    kind === "tap" ? tapScreen(ch) : emojiScreen(ch);
  } catch (e) { failed(e.message, kind); }
}

function tapScreen(ch) {
  const board = el("div", "board");
  const t0 = performance.now();
  const taps = [];
  let next = 1;
  for (const { n, x, y } of ch.points) {
    const dot = button(String(n), "dot", (ev) => {
      if (n !== next) return failed("Wrong order. Start again and go 1, 2, 3, 4, 5.", "tap");
      const r = board.getBoundingClientRect();
      taps.push({
        n,
        x: +(((ev.clientX - r.left) / r.width) * 100).toFixed(2),
        y: +(((ev.clientY - r.top) / r.height) * 100).toFixed(2),
        t: Math.round(performance.now() - t0)
      });
      dot.classList.add("done");
      dot.disabled = true;
      next++;
      if (next > 5) submit(ch, taps, "tap");
    });
    dot.style.left = `${x}%`;
    dot.style.top = `${y}%`;
    board.append(dot);
  }
  show(el("h1", "", "Tap 1 to 5 in order"), el("p", "muted", "Start at 1 and go up to 5."), board);
}

function emojiScreen(ch) {
  const picked = new Set();
  const t0 = performance.now();
  const grid = el("div", "grid");
  ch.tiles.forEach((emo, i) => {
    const tile = button(emo, "tile", () => {
      picked.has(i) ? picked.delete(i) : picked.add(i);
      tile.classList.toggle("on");
    });
    grid.append(tile);
  });
  const done = button("Done", "primary", () => submit(ch, { picks: [...picked], t: Math.round(performance.now() - t0) }, "emoji"));
  show(el("h1", "", `Tap every ${ch.target}`), el("p", "muted", `There ${ch.count === 1 ? "is" : "are"} ${ch.count}.`), grid, done);
}

async function submit(ch, answer, kind) {
  notice("Checking…", "");
  try {
    const { id } = await api("verify", { guildId: sdk.guildId, token: ch.token, answer });
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 1000));
      const s = await api("status", { id });
      if (s.status === "ok") {
        return notice("You're verified ✓", "The server should open up for you now.", "ok",
          [button("Close", "primary", () => sdk.close(1000, "Verified"))]);
      }
      if (s.status === "failed") return failed(s.why || "Something went wrong.", kind, false);
    }
    notice("Almost there", "You passed. The bot is a bit slow right now, your role should show up in a moment.", "ok",
      [button("Close", "primary", () => sdk.close(1000, "Verified"))]);
  } catch (e) { failed(e.message, kind); }
}

function failed(message, kind, canRetry = true) {
  const buttons = [];
  if (canRetry && kind) buttons.push(button("Try again", "primary", () => run(kind)));
  buttons.push(button(canRetry ? "Pick another check" : "Back", "ghost", chooser));
  notice("Not verified", message, "bad", [el("div", "row", ""), ]);
  app.querySelector(".row").append(...buttons);
}

start().catch((e) => notice("Couldn't start", e.message || "Close this and press Verify again.", "bad"));
