/* Film a 30-second demo of the site.
 *
 *   node tools/demo-film.mjs <framesDir> <fps> <seconds>
 *
 * Serves the real site, opens it in headless Chrome, seals a set of clearly-labelled example
 * books, then walks the pages on a fixed timeline so the pictures line up with the narration.
 * Writes one PNG per frame. Invents nothing that reaches the site itself.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] || "/tmp/sp-frames";
const FPS = Number(process.argv[3] || 20);
const SECS = Number(process.argv[4] || 30);
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PW = "example books passphrase";
const W = 1280, H = 800;
const SCALE = Number(process.env.SP_SCALE || 2);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

const PORT = await freePort(), CDP_PORT = await freePort();
const profile = path.join("/tmp", `sp-film-${process.pid}`);
const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", ROOT], { stdio: "ignore" });
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--force-color-profile=srgb",
  "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const shutdown = () => { try { server.kill(); } catch {} try { chrome.kill(); } catch {} try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on("exit", shutdown);

async function connect() {
  let targets;
  for (let i = 0; i < 60; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); if (targets.some(t => t.type === "page")) break; } catch {}
    await sleep(250);
  }
  const page = targets.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener("open", r, { once: true }));
  let id = 0; const waiting = new Map();
  ws.addEventListener("message", e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  return (method, params = {}) => new Promise(res => { const n = ++id; waiting.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
}
const send = await connect();
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });

const run = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails));
  return r.result && r.result.result ? r.result.result.value : undefined;
};
const goto = async () => {
  await send("Page.navigate", { url: `http://localhost:${PORT}/index.html` });
  for (let i = 0; i < 80; i++) { await sleep(150); if (await run("return document.readyState==='complete' && !!window.SPSync;").catch(() => false)) return; }
  throw new Error("page did not load");
};

const BOOKS = {
  settings: {
    name: "The Scot Shop", type: "Nonprofit-supporting shop",
    goal: "the end-of-year check to the Sports Club",
    reserve: 40000, horizon: 90, caution: 60, big: 1500, dupDays: 3,
    categories: ["Inventory", "Supplies", "Payroll", "Income taxes", "Sales taxes",
      "End-of-year distribution: Sports Club", "End-of-year distribution: management"],
    nextYearInv: 28000, mgmtPct: 20,
  },
  cash: [{ date: "2026-10-26", balance: 71450 }],
  sales: [
    { week: "2026-09-06", net: 1980 }, { week: "2026-09-13", net: 3420 }, { week: "2026-09-20", net: 2610 },
    { week: "2026-09-27", net: 4180 }, { week: "2026-10-04", net: 3150 }, { week: "2026-10-11", net: 2240 },
    { week: "2026-10-18", net: 3870 }, { week: "2026-10-25", net: 2960 },
  ],
  recurring: [
    { id: 1, uid: "r1", name: "Payroll", cat: "Payroll", amount: 5200, due: "2026-11-15", freq: "monthly", notes: "" },
    { id: 2, uid: "r2", name: "Sales tax to the state", cat: "Sales taxes", amount: 2140, due: "2026-12-20", freq: "quarterly", notes: "" },
  ],
  ledger: [
    { id: 1, uid: "l1", date: "2026-10-02", vendor: "Nike", desc: "fall team order", cat: "Inventory", amount: 4200, status: "paid", due: "", note: "", ok: true },
    { id: 2, uid: "l2", date: "2026-10-09", vendor: "Jostens", desc: "class ring display", cat: "Supplies", amount: 310, status: "paid", due: "", note: "", ok: true },
    { id: 3, uid: "l3", date: "2026-10-14", vendor: "UPS", desc: "shipping", cat: "Supplies", amount: 86.4, status: "paid", due: "", note: "", ok: true },
    { id: 4, uid: "l4", date: "2026-10-20", vendor: "Gatorade", desc: "concession stock", cat: "Inventory", amount: 240, status: "paid", due: "", note: "", ok: true },
    { id: 5, uid: "l5", date: "2026-10-22", vendor: "Gatorade", desc: "concession stock", cat: "Inventory", amount: 240, status: "paid", due: "", note: "", ok: false },
    { id: 6, uid: "l6", date: "2026-10-24", vendor: "Russell Athletic", desc: "winter order", cat: "Inventory", amount: 2750, status: "unpaid", due: "2026-11-20", note: "", ok: false },
  ],
  mgmt: [{ id: 1, uid: "m1", name: "Store manager", share: 60 }, { id: 2, uid: "m2", name: "Assistant manager", share: 40 }],
  nextId: 7, nextRecId: 3, nextMgmtId: 3, deleted: {},
};

const settle = `await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));`;
const tab = n => run(`document.querySelector('[data-tab=${n}]').click(); window.scrollTo(0,0); ${settle} return true;`);
const scrollTo = y => run(`const m = Math.max(0, document.documentElement.scrollHeight - innerHeight);
  window.scrollTo(0, Math.min(${y}, m)); ${settle} return true;`);

// ---- open on the lock screen ----
await goto();
await run("localStorage.clear(); return true;");
await goto();

// ---- seal example books so there is something to unlock into ----
await run(`
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(${JSON.stringify(PW)}, salt);
  const v = await sealVault(key, salt, ${JSON.stringify(BOOKS)});
  v.savedAt = new Date().toISOString();
  localStorage.setItem('silentPartner.vault', JSON.stringify(v));
  return true;`);
await goto();

const unlock = async () => {
  await run(`document.getElementById('unlockPw').value=${JSON.stringify(PW)};
    document.getElementById('unlockForm').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})); return true;`);
  for (let i = 0; i < 60; i++) { await sleep(100); if (await run("return !document.body.classList.contains('locked');")) break; }
};

// type into the password box, one character at a time, so the lock screen is alive
let typed = 0;
const typePw = async () => {
  typed = Math.min(typed + 1, 12);
  await run(`document.getElementById('unlockPw').value = ${JSON.stringify("•".repeat(0))} + "${"x".repeat(typed)}"; return true;`);
};

/* ---------- the timeline ----------
 * CLICKS happen once, at a moment. SCROLLS glide between two positions with an ease, so the
 * page drifts the way a hand moves it instead of jumping.
 */
const CLICKS = [
  [1.30, typePw], [1.55, typePw], [1.80, typePw], [2.05, typePw], [2.30, typePw], [2.55, typePw],
  [3.20, unlock],
  [3.70, async () => { await tab("home"); }],
  [11.30, async () => { await tab("afford"); }],
  [12.30, async () => { await run(`document.getElementById('affordWhat').value='a new display case and winter stock'; return true;`); }],
  [12.70, async () => { await run(`document.getElementById('affordAmount').value='18'; return true;`); }],
  [12.95, async () => { await run(`document.getElementById('affordAmount').value='18,0'.replace(',',''); return true;`); }],
  [13.20, async () => { await run(`document.getElementById('affordAmount').value='18000'; return true;`); }],
  [13.70, async () => { await run(`document.getElementById('affordForm').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})); return true;`); }],
  [16.80, async () => { await tab("club"); }],
  [23.50, async () => { await tab("mgmt"); }],
  [24.60, async () => { await tab("home"); }],
];

// [startSec, endSec, fromY, toY]
const SCROLLS = [
  [5.20,  8.40,  0,   300],
  [8.80,  11.05, 300, 620],
  [14.00, 16.50, 0,   420],
  [17.60, 20.60, 0,   300],
  [20.90, 23.35, 300, 560],
  [25.20, 28.60, 0,   700],
];
const ease = x => x < 0.5 ? 4*x*x*x : 1 - Math.pow(-2*x + 2, 3) / 2;
function scrollAt(t) {
  let y = null;
  for (const [t0, t1, a, b] of SCROLLS) {
    if (t >= t1) y = b;                                   // stays where it was left
    else if (t >= t0) { y = a + (b - a) * ease((t - t0) / (t1 - t0)); break; }
  }
  return y;
}

const TOTAL = Math.round(FPS * SECS);
let next = 0, lastY = null;
console.log(`Filming ${TOTAL} frames at ${FPS} fps (${SECS}s, ${SCALE}x) into ${OUT}`);
for (let i = 0; i < TOTAL; i++) {
  const t = i / FPS;
  while (next < CLICKS.length && CLICKS[next][0] <= t) { await CLICKS[next][1](); next++; lastY = null; }
  const y = scrollAt(t);
  if (y !== null && Math.round(y) !== lastY) { await scrollTo(Math.round(y)); lastY = Math.round(y); }
  const res = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  if (!res.result || !res.result.data) throw new Error(`frame ${i}: no image`);
  fs.writeFileSync(path.join(OUT, String(i).padStart(5, "0") + ".png"), Buffer.from(res.result.data, "base64"));
  if (i % (FPS * 5) === 0) console.log(`  ${t.toFixed(0)}s`);
}
console.log(`Done: ${TOTAL} frames`);
process.exit(0);
